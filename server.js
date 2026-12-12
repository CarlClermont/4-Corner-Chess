'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var os = require('os');
var crypto = require('crypto');
var Engine = require('./shared/engine');

var PUBLIC_DIR = path.join(__dirname, 'public');
var SHARED_ENGINE_PATH = path.join(__dirname, 'shared', 'engine.js');
var DEFAULT_DATA_FILE = path.join(__dirname, 'data', 'rooms.json');
var MAX_BODY_BYTES = 64 * 1024;
var ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
var DEFAULT_IDLE_TIMEOUT_MINUTES = 15;
var SAVED_ROOM_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // Keep saved games up to 7 days

var MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 24);
}

function sanitizeClientId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
}

function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return '';
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function generateRoomCode(existingRooms) {
  for (var attempt = 0; attempt < 50; attempt++) {
    var bytes = crypto.randomBytes(4);
    var code = '';
    for (var i = 0; i < 4; i++) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!existingRooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function scoreInterface(ifaceName, ip) {
  var lower = (ifaceName || '').toLowerCase();
  var score = 0;

  if (ip.indexOf('192.168.') === 0) score += 50;
  else if (ip.indexOf('10.') === 0) score += 40;
  else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) score += 30;
  else if (ip.indexOf('169.254.') === 0) score -= 80;

  if (/(wi-?fi|wlan|wireless|airport|en0|ap0)/.test(lower)) score += 40;
  else if (/(ethernet|eth0|lan)/.test(lower)) score += 25;

  if (/(vethernet|wsl|hyper-v|docker|vmware|virtualbox|vbox|loopback|tailscale|zerotier|hamachi|nordlynx|wireguard|tun|tap|bluetooth)/.test(lower)) {
    score -= 70;
  }

  return score;
}

function getLanAddresses(port) {
  var nets = os.networkInterfaces();
  var list = [];

  Object.keys(nets).forEach(function (name) {
    var entries = nets[name] || [];
    for (var i = 0; i < entries.length; i++) {
      var addr = entries[i];
      if (!addr) continue;
      var family = typeof addr.family === 'string' ? addr.family : (addr.family === 4 ? 'IPv4' : '');
      if (family === 'IPv4' && !addr.internal) {
        list.push({
          name: name,
          ip: addr.address,
          url: 'http://' + addr.address + ':' + port,
          score: scoreInterface(name, addr.address)
        });
      }
    }
  });

  list.sort(function (a, b) {
    return b.score - a.score;
  });

  return list.map(function (item, idx) {
    return {
      name: item.name,
      ip: item.ip,
      url: item.url,
      preferred: idx === 0
    };
  });
}

function readJsonBody(req, callback) {
  var chunks = [];
  var total = 0;
  var done = false;

  req.on('data', function (chunk) {
    if (done) return;
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      done = true;
      callback(new Error('Request body too large.'));
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on('end', function () {
    if (done) return;
    done = true;
    var raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) {
      callback(null, {});
      return;
    }
    try {
      callback(null, JSON.parse(raw));
    } catch (e) {
      callback(new Error('Invalid JSON payload.'));
    }
  });

  req.on('error', function (err) {
    if (done) return;
    done = true;
    callback(err);
  });
}

function sendJson(res, statusCode, payload) {
  var body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function serveFile(res, filePath) {
  fs.readFile(filePath, function (err, data) {
    if (err) {
      sendJson(res, 404, { error: 'Not found.' });
      return;
    }
    var ext = path.extname(filePath).toLowerCase();
    var mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-cache',
      'Content-Length': data.length
    });
    res.end(data);
  });
}

function createAppServer(options) {
  var opts = options || {};
  var rooms = new Map();
  var serverPort = opts.port || 3000;
  var dataFile = opts.dataFile === null ? null : (opts.dataFile || DEFAULT_DATA_FILE);
  var idleTimeoutMs = typeof opts.idleTimeoutMs === 'number'
    ? opts.idleTimeoutMs
    : DEFAULT_IDLE_TIMEOUT_MINUTES * 60 * 1000;
  var onIdleShutdown = typeof opts.onIdleShutdown === 'function' ? opts.onIdleShutdown : null;
  var lastActivityAt = Date.now();
  var shuttingDown = false;

  function touchActivity() {
    lastActivityAt = Date.now();
  }

  function getIdleRemainingMs() {
    if (idleTimeoutMs <= 0) return null;
    var remaining = idleTimeoutMs - (Date.now() - lastActivityAt);
    return remaining > 0 ? remaining : 0;
  }

  function persistRoomsToDisk() {
    if (!dataFile) return;
    try {
      var dir = path.dirname(dataFile);
      fs.mkdirSync(dir, { recursive: true });
      var saved = [];
      var now = Date.now();
      rooms.forEach(function (room) {
        if ((now - room.updatedAt) > SAVED_ROOM_MAX_AGE_MS) return;
        saved.push({
          code: room.code,
          createdAt: room.createdAt,
          updatedAt: room.updatedAt,
          version: room.version,
          hostClientId: room.hostClientId,
          freeControl: room.freeControl,
          seats: room.seats,
          game: room.game
        });
      });

      var payload = JSON.stringify({
        schemaVersion: 1,
        savedAt: now,
        rooms: saved
      });
      var tmpFile = dataFile + '.tmp';
      fs.writeFileSync(tmpFile, payload, 'utf8');
      fs.renameSync(tmpFile, dataFile);
    } catch (e) {
      // Do not crash gameplay on disk write errors
      if (!opts.silent) {
        console.error('[Save Warning] Could not save room state:', e.message);
      }
    }
  }

  function loadRoomsFromDisk() {
    if (!dataFile) return 0;
    try {
      if (!fs.existsSync(dataFile)) return 0;
      var raw = fs.readFileSync(dataFile, 'utf8');
      if (!raw.trim()) return 0;
      var parsed = JSON.parse(raw);
      var list = Array.isArray(parsed.rooms) ? parsed.rooms : [];
      var now = Date.now();
      var loaded = 0;

      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (!r || !r.code || !r.game || !Array.isArray(r.game.board)) continue;
        if ((now - (r.updatedAt || 0)) > SAVED_ROOM_MAX_AGE_MS) continue;

        var code = normalizeRoomCode(r.code);
        if (!code) continue;

        var seats = Array.isArray(r.seats) && r.seats.length === 4 ? r.seats : [null, null, null, null];
        var room = {
          code: code,
          createdAt: r.createdAt || now,
          updatedAt: r.updatedAt || now,
          version: (typeof r.version === 'number' ? r.version : 1) + 1,
          hostClientId: r.hostClientId || null,
          freeControl: Boolean(r.freeControl),
          seats: seats,
          clients: new Map(),
          game: r.game
        };
        if (!Array.isArray(room.game.history)) room.game.history = [];
        if (!Array.isArray(room.game.logs)) room.game.logs = [];
        if (!room.game.positionCounts || typeof room.game.positionCounts !== 'object') {
          room.game.positionCounts = {};
        }
        if (room.game.winReason === undefined) room.game.winReason = null;
        rooms.set(code, room);
        loaded++;
      }
      return loaded;
    } catch (e) {
      if (!opts.silent) {
        console.error('[Load Warning] Could not load saved rooms:', e.message);
      }
      return 0;
    }
  }

  var restoredRoomCount = loadRoomsFromDisk();

  function isClientOnline(room, clientId) {
    if (!clientId) return false;
    var entry = room.clients.get(clientId);
    return Boolean(entry && entry.sseResponses.size > 0);
  }

  function getClientName(room, clientId) {
    var entry = room.clients.get(clientId);
    if (entry && entry.name) return entry.name;
    for (var i = 0; i < 4; i++) {
      if (room.seats[i] && room.seats[i].clientId === clientId && room.seats[i].name) {
        return room.seats[i].name;
      }
    }
    return 'Player';
  }

  function ensureClient(room, clientId, providedName) {
    if (!clientId) return null;
    var existing = room.clients.get(clientId);
    var cleanName = sanitizeName(providedName);
    if (!existing) {
      existing = {
        clientId: clientId,
        name: cleanName || 'Player',
        connectedAt: Date.now(),
        lastSeen: Date.now(),
        sseResponses: new Set(),
        disconnectTimer: null
      };
      room.clients.set(clientId, existing);
    } else {
      existing.lastSeen = Date.now();
      if (cleanName) {
        existing.name = cleanName;
      }
    }

    if (cleanName) {
      for (var i = 0; i < 4; i++) {
        if (room.seats[i] && room.seats[i].clientId === clientId) {
          room.seats[i].name = cleanName;
        }
      }
    }
    return existing;
  }

  function serializeRoom(room) {
    var seats = [];
    for (var i = 0; i < 4; i++) {
      var s = room.seats[i];
      if (!s) {
        seats.push(null);
      } else {
        seats.push({
          clientId: s.clientId,
          name: s.name || getClientName(room, s.clientId),
          online: isClientOnline(room, s.clientId)
        });
      }
    }

    var connectedList = [];
    room.clients.forEach(function (c) {
      if (c.sseResponses.size > 0) {
        connectedList.push({
          clientId: c.clientId,
          name: c.name
        });
      }
    });

    return {
      code: room.code,
      version: room.version,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      hostClientId: room.hostClientId,
      freeControl: room.freeControl,
      seats: seats,
      onlineCount: connectedList.length,
      onlineUsers: connectedList,
      game: Engine.serializePublicState(room.game)
    };
  }

  function broadcastRoom(room, shouldPersist) {
    room.version++;
    room.updatedAt = Date.now();
    if (shouldPersist) {
      persistRoomsToDisk();
    }
    var payload = JSON.stringify(serializeRoom(room));
    var frame = 'event: state\ndata: ' + payload + '\n\n';

    room.clients.forEach(function (client) {
      client.sseResponses.forEach(function (sseRes) {
        try {
          sseRes.write(frame);
        } catch (e) {
          client.sseResponses.delete(sseRes);
        }
      });
    });
  }

  function broadcastShutdownNotice(reason, message) {
    var frame = 'event: server_shutdown\ndata: ' + JSON.stringify({
      reason: reason,
      saved: Boolean(dataFile),
      message: message
    }) + '\n\n';

    rooms.forEach(function (room) {
      room.clients.forEach(function (client) {
        client.sseResponses.forEach(function (sseRes) {
          try {
            sseRes.write(frame);
            sseRes.end();
          } catch (e) {}
        });
        client.sseResponses.clear();
      });
    });
  }

  function createRoom(creatorId, creatorName, freeControl) {
    var code = generateRoomCode(rooms);
    var room = {
      code: code,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      version: 1,
      hostClientId: creatorId || null,
      freeControl: Boolean(freeControl),
      seats: [null, null, null, null],
      clients: new Map(),
      game: Engine.createInitialState()
    };
    if (creatorId) {
      ensureClient(room, creatorId, creatorName);
    }
    rooms.set(code, room);
    touchActivity();
    persistRoomsToDisk();
    return room;
  }

  function clientControlsSeat(room, clientId, seatIndex) {
    if (room.freeControl) return true;
    var seat = room.seats[seatIndex];
    return Boolean(seat && seat.clientId === clientId);
  }

  function clientIsSeatedOrHost(room, clientId) {
    if (room.freeControl) return true;
    if (room.hostClientId && room.hostClientId === clientId) return true;
    for (var i = 0; i < 4; i++) {
      if (room.seats[i] && room.seats[i].clientId === clientId) return true;
    }
    return false;
  }

  function handleRoomAction(room, body) {
    var clientId = sanitizeClientId(body.clientId);
    if (!clientId) {
      return { status: 400, error: 'Missing clientId.' };
    }
    var cleanName = sanitizeName(body.name);
    var client = ensureClient(room, clientId, cleanName);
    if (!room.hostClientId) {
      room.hostClientId = clientId;
    }

    touchActivity();
    var type = body.type;

    if (type === 'set_name') {
      if (!cleanName) {
        return { status: 400, error: 'Name cannot be empty.' };
      }
      client.name = cleanName;
      for (var sn = 0; sn < 4; sn++) {
        if (room.seats[sn] && room.seats[sn].clientId === clientId) {
          room.seats[sn].name = cleanName;
        }
      }
      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    if (type === 'claim_seat') {
      var seatsToClaim = [];
      if (Array.isArray(body.seats)) {
        seatsToClaim = body.seats;
      } else if (typeof body.seat === 'number') {
        seatsToClaim = [body.seat];
      } else {
        return { status: 400, error: 'Invalid seat index.' };
      }

      for (var i = 0; i < seatsToClaim.length; i++) {
        var idx = seatsToClaim[i];
        if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
          return { status: 400, error: 'Seat must be 0, 1, 2, or 3.' };
        }
        var current = room.seats[idx];
        if (current && current.clientId !== clientId && isClientOnline(room, current.clientId)) {
          return { status: 409, error: Engine.PLAYERS[idx].name + ' is already claimed by ' + current.name + '.' };
        }
      }

      if (body.replace) {
        for (var r = 0; r < 4; r++) {
          if (room.seats[r] && room.seats[r].clientId === clientId) {
            room.seats[r] = null;
          }
        }
      }

      for (var c = 0; c < seatsToClaim.length; c++) {
        var sIdx = seatsToClaim[c];
        room.seats[sIdx] = {
          clientId: clientId,
          name: client.name,
          claimedAt: Date.now()
        };
      }

      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    if (type === 'release_seat') {
      if (body.seat === 'all') {
        for (var ra = 0; ra < 4; ra++) {
          if (room.seats[ra] && room.seats[ra].clientId === clientId) {
            room.seats[ra] = null;
          }
        }
      } else {
        var relIdx = body.seat;
        if (!Number.isInteger(relIdx) || relIdx < 0 || relIdx > 3) {
          return { status: 400, error: 'Invalid seat index.' };
        }
        var curSeat = room.seats[relIdx];
        if (!curSeat) {
          return { status: 200, room: serializeRoom(room) };
        }
        var canVacate =
          curSeat.clientId === clientId ||
          room.hostClientId === clientId ||
          !isClientOnline(room, curSeat.clientId);
        if (!canVacate) {
          return { status: 403, error: 'Only the seated player or room host can vacate an active seat.' };
        }
        room.seats[relIdx] = null;
      }

      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    if (type === 'set_free_control') {
      if (!clientIsSeatedOrHost(room, clientId)) {
        return { status: 403, error: 'Claim a seat or be room host to change table mode.' };
      }
      room.freeControl = Boolean(body.enabled);
      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    if (type === 'move') {
      var fr = body.fromR;
      var fc = body.fromC;
      var tr = body.toR;
      var tc = body.toC;
      if (![fr, fc, tr, tc].every(Number.isInteger)) {
        return { status: 400, error: 'Invalid move coordinates.' };
      }

      var activeSeat = room.game.turn;
      if (!clientControlsSeat(room, clientId, activeSeat)) {
        var holder = room.seats[activeSeat];
        var msg = holder
          ? 'Waiting for ' + holder.name + ' (' + Engine.PLAYERS[activeSeat].short + ') to move.'
          : 'Claim ' + Engine.PLAYERS[activeSeat].name + ' (or enable Free Control) to make this move.';
        return { status: 403, error: msg };
      }

      var moveResult = Engine.applyMove(room.game, fr, fc, tr, tc);
      if (!moveResult.ok) {
        return { status: 400, error: moveResult.error };
      }
      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    if (type === 'promote') {
      if (!room.game.pendingPromo) {
        return { status: 400, error: 'No pending promotion.' };
      }
      var promoPlayer = room.game.pendingPromo.player;
      if (!clientControlsSeat(room, clientId, promoPlayer)) {
        return { status: 403, error: 'Only ' + Engine.PLAYERS[promoPlayer].name + ' can choose the promotion piece.' };
      }
      var promoResult = Engine.applyPromotion(room.game, body.pieceType);
      if (!promoResult.ok) {
        return { status: 400, error: promoResult.error };
      }
      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    if (type === 'resign') {
      var resignSeat = body.seat;
      if (!Number.isInteger(resignSeat) || resignSeat < 0 || resignSeat > 3) {
        return { status: 400, error: 'Invalid seat index.' };
      }
      if (room.game.winnerTeam !== null || room.game.drawReason !== null) {
        return { status: 400, error: 'Game has already ended.' };
      }
      if (!clientControlsSeat(room, clientId, resignSeat)) {
        return { status: 403, error: 'You can only resign a player you control.' };
      }

      var mateIdx = (resignSeat + 2) % 4;
      var mateSeat = room.seats[mateIdx];
      var canTransferToMate =
        room.game.kingAlive[mateIdx] &&
        !room.freeControl &&
        Boolean(mateSeat && mateSeat.clientId && mateSeat.clientId !== clientId);

      if (canTransferToMate) {
        room.seats[resignSeat] = {
          clientId: mateSeat.clientId,
          name: mateSeat.name || getClientName(room, mateSeat.clientId),
          claimedAt: Date.now()
        };
        broadcastRoom(room, true);
        return {
          status: 200,
          room: serializeRoom(room),
          outcome: 'transferred',
          transferredTo: room.seats[resignSeat].name
        };
      }

      var resignResult = Engine.applyResign(room.game, resignSeat);
      if (!resignResult.ok) {
        return { status: 400, error: resignResult.error };
      }
      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room), outcome: 'ended' };
    }

    if (type === 'undo') {
      if (room.hostClientId !== clientId) {
        return { status: 403, error: 'Only the room host can undo moves.' };
      }
      var undoResult = Engine.applyUndo(room.game);
      if (!undoResult.ok) {
        return { status: 400, error: undoResult.error };
      }
      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    if (type === 'reset') {
      if (room.hostClientId !== clientId) {
        return { status: 403, error: 'Only the room host can reset the game.' };
      }
      room.game = Engine.createInitialState();
      broadcastRoom(room, true);
      return { status: 200, room: serializeRoom(room) };
    }

    return { status: 400, error: 'Unknown action type: ' + String(type) };
  }

  function handleSse(req, res, room, query) {
    var clientId = sanitizeClientId(query.clientId) || ('guest_' + crypto.randomBytes(6).toString('hex'));
    var name = sanitizeName(query.name);
    var client = ensureClient(room, clientId, name);
    touchActivity();

    if (client.disconnectTimer) {
      clearTimeout(client.disconnectTimer);
      client.disconnectTimer = null;
    }

    var wasOffline = client.sseResponses.size === 0;

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write('retry: 2000\n\n');

    client.sseResponses.add(res);

    var initialFrame = 'event: state\ndata: ' + JSON.stringify(serializeRoom(room)) + '\n\n';
    res.write(initialFrame);

    if (wasOffline) {
      broadcastRoom(room, false);
    }

    var heartbeat = setInterval(function () {
      try {
        res.write(': ping ' + Date.now() + '\n\n');
      } catch (e) {
        clearInterval(heartbeat);
      }
    }, 15000);

    req.on('close', function () {
      clearInterval(heartbeat);
      client.sseResponses.delete(res);
      if (client.sseResponses.size === 0 && !shuttingDown) {
        client.disconnectTimer = setTimeout(function () {
          client.disconnectTimer = null;
          if (client.sseResponses.size === 0 && !shuttingDown) {
            broadcastRoom(room, false);
          }
        }, 1500);
      }
    });
  }

  var server = http.createServer(function (req, res) {
    var parsed;
    try {
      parsed = new URL(req.url || '/', 'http://localhost');
    } catch (e) {
      sendJson(res, 400, { error: 'Malformed URL.' });
      return;
    }
    var pathname = parsed.pathname || '/';
    var method = req.method || 'GET';

    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        rooms: rooms.size,
        idleTimeoutMs: idleTimeoutMs,
        idleRemainingMs: getIdleRemainingMs()
      });
      return;
    }

    if (pathname === '/api/server-info' && method === 'GET') {
      var addrInfo = server.address();
      var activePort = (addrInfo && typeof addrInfo === 'object') ? addrInfo.port : serverPort;
      var addresses = getLanAddresses(activePort);
      var primaryUrl = addresses.length > 0 ? addresses[0].url : ('http://localhost:' + activePort);
      var remMs = getIdleRemainingMs();
      sendJson(res, 200, {
        port: activePort,
        primaryUrl: primaryUrl,
        addresses: addresses,
        persistenceEnabled: Boolean(dataFile),
        idleTimeoutMinutes: idleTimeoutMs > 0 ? Math.round((idleTimeoutMs / 60000) * 100) / 100 : 0,
        idleRemainingSeconds: remMs === null ? null : Math.ceil(remMs / 1000)
      });
      return;
    }

    if (pathname === '/api/rooms' && method === 'GET') {
      var summaries = [];
      rooms.forEach(function (room) {
        var seatsFilled = 0;
        for (var i = 0; i < 4; i++) {
          if (room.seats[i]) seatsFilled++;
        }
        var onlineCount = 0;
        room.clients.forEach(function (c) {
          if (c.sseResponses.size > 0) onlineCount++;
        });
        summaries.push({
          code: room.code,
          seatsFilled: seatsFilled,
          onlineCount: onlineCount,
          turn: room.game.turn,
          moveCount: room.game.history.length,
          freeControl: room.freeControl,
          winnerTeam: room.game.winnerTeam,
          drawReason: room.game.drawReason,
          updatedAt: room.updatedAt
        });
      });
      summaries.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      sendJson(res, 200, { rooms: summaries });
      return;
    }

    if (pathname === '/api/rooms' && method === 'POST') {
      readJsonBody(req, function (err, body) {
        if (err) {
          sendJson(res, 400, { error: err.message });
          return;
        }
        var clientId = sanitizeClientId(body.clientId) || ('host_' + crypto.randomBytes(6).toString('hex'));
        var name = sanitizeName(body.name) || 'Host';
        var room = createRoom(clientId, name, Boolean(body.freeControl));
        if (Number.isInteger(body.seat) && body.seat >= 0 && body.seat <= 3) {
          room.seats[body.seat] = {
            clientId: clientId,
            name: name,
            claimedAt: Date.now()
          };
          persistRoomsToDisk();
        }
        sendJson(res, 201, { room: serializeRoom(room) });
      });
      return;
    }

    var roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/(events|action))?$/);
    if (roomMatch) {
      var code = normalizeRoomCode(roomMatch[1]);
      var subRoute = roomMatch[2] || '';
      var room = rooms.get(code);

      if (!room) {
        sendJson(res, 404, { error: 'Room "' + code + '" was not found.' });
        return;
      }

      if (!subRoute && method === 'GET') {
        sendJson(res, 200, { room: serializeRoom(room) });
        return;
      }

      if (!subRoute && method === 'DELETE') {
        room.clients.forEach(function (client) {
          client.sseResponses.forEach(function (sseRes) {
            try { sseRes.end(); } catch (e) {}
          });
        });
        rooms.delete(code);
        touchActivity();
        persistRoomsToDisk();
        sendJson(res, 200, { ok: true });
        return;
      }

      if (subRoute === 'events' && method === 'GET') {
        handleSse(req, res, room, {
          clientId: parsed.searchParams.get('clientId') || '',
          name: parsed.searchParams.get('name') || ''
        });
        return;
      }

      if (subRoute === 'action' && method === 'POST') {
        readJsonBody(req, function (err, body) {
          if (err) {
            sendJson(res, 400, { error: err.message });
            return;
          }
          var result = handleRoomAction(room, body || {});
          if (result.error) {
            sendJson(res, result.status, { error: result.error });
          } else {
            var payload = { room: result.room };
            if (result.outcome) payload.outcome = result.outcome;
            if (result.transferredTo) payload.transferredTo = result.transferredTo;
            sendJson(res, result.status, payload);
          }
        });
        return;
      }
    }

    if (pathname === '/shared/engine.js' && method === 'GET') {
      serveFile(res, SHARED_ENGINE_PATH);
      return;
    }

    if (method === 'GET' || method === 'HEAD') {
      var relPath = pathname === '/' ? '/index.html' : pathname;
      var safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      var fullPath = path.join(PUBLIC_DIR, safePath);

      if (fullPath.indexOf(PUBLIC_DIR) !== 0) {
        sendJson(res, 403, { error: 'Forbidden.' });
        return;
      }
      serveFile(res, fullPath);
      return;
    }

    sendJson(res, 404, { error: 'Endpoint not found.' });
  });

  function gracefulShutdown(reason, message, callback) {
    if (shuttingDown) {
      if (callback) callback();
      return;
    }
    shuttingDown = true;
    persistRoomsToDisk();
    broadcastShutdownNotice(reason, message);
    server.close(function () {
      if (callback) callback();
    });
  }

  // Idle auto-shutdown watcher (checks every 1s for small test timeouts, or 10s in production)
  var checkStepMs = (idleTimeoutMs > 0 && idleTimeoutMs < 15000) ? Math.max(50, Math.floor(idleTimeoutMs / 4)) : 10000;
  var idleInterval = null;
  if (idleTimeoutMs > 0) {
    idleInterval = setInterval(function () {
      if (shuttingDown) return;
      if ((Date.now() - lastActivityAt) >= idleTimeoutMs) {
        var mins = Math.round((idleTimeoutMs / 60000) * 100) / 100;
        var msg = 'Server paused after ' + mins + ' min of inactivity. All games were saved and can be resumed when the host restarts.';
        if (!opts.silent) {
          console.log('\n[Idle Timeout] ' + msg);
        }
        gracefulShutdown('idle_timeout', msg, function () {
          if (onIdleShutdown) onIdleShutdown();
        });
      }
    }, checkStepMs);
    if (idleInterval.unref) idleInterval.unref();
  }

  server.on('close', function () {
    if (idleInterval) clearInterval(idleInterval);
    rooms.forEach(function (room) {
      room.clients.forEach(function (client) {
        if (client.disconnectTimer) clearTimeout(client.disconnectTimer);
        client.sseResponses.forEach(function (sseRes) {
          try { sseRes.end(); } catch (e) {}
        });
      });
    });
  });

  server.persistRoomsToDisk = persistRoomsToDisk;
  server.gracefulShutdown = gracefulShutdown;
  server.restoredRoomCount = restoredRoomCount;

  return server;
}

if (require.main === module) {
  var port = parseInt(process.env.PORT || '3000', 10);
  var timeoutMins = process.env.IDLE_TIMEOUT_MINUTES !== undefined
    ? parseFloat(process.env.IDLE_TIMEOUT_MINUTES)
    : DEFAULT_IDLE_TIMEOUT_MINUTES;
  var dataFile = process.env.DATA_FILE || DEFAULT_DATA_FILE;

  for (var i = 2; i < process.argv.length; i++) {
    var arg = process.argv[i];
    if ((arg === '--port' || arg === '-p') && process.argv[i + 1]) {
      port = parseInt(process.argv[++i], 10);
    } else if ((arg === '--timeout' || arg === '-t') && process.argv[i + 1]) {
      timeoutMins = parseFloat(process.argv[++i]);
    } else if (arg === '--no-timeout') {
      timeoutMins = 0;
    } else if (arg === '--data' && process.argv[i + 1]) {
      dataFile = path.resolve(process.argv[++i]);
    }
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) port = 3000;
  if (isNaN(timeoutMins) || timeoutMins < 0) timeoutMins = DEFAULT_IDLE_TIMEOUT_MINUTES;

  var appServer = createAppServer({
    port: port,
    dataFile: dataFile,
    idleTimeoutMs: Math.round(timeoutMins * 60 * 1000),
    onIdleShutdown: function () {
      process.exit(0);
    }
  });

  function onSignal(sig) {
    console.log('\n[' + sig + '] Saving games and shutting down...');
    appServer.gracefulShutdown('manual_stop', 'Host stopped the server. All games were saved.', function () {
      process.exit(0);
    });
  }
  process.on('SIGINT', function () { onSignal('SIGINT'); });
  process.on('SIGTERM', function () { onSignal('SIGTERM'); });

  appServer.listen(port, '0.0.0.0', function () {
    var addrs = getLanAddresses(port);
    console.log('');
    console.log('======================================================');
    console.log('  4-Player 2v2 Corner Chess — Local Multiplayer Server');
    console.log('======================================================');
    console.log('  This computer:  http://localhost:' + port);
    if (addrs.length > 0) {
      console.log('');
      console.log('  Share on same Wi-Fi (Android & iPhone):');
      for (var a = 0; a < addrs.length; a++) {
        var tag = addrs[a].preferred ? '  <-- Recommended' : '';
        console.log('    ' + addrs[a].url + '   (' + addrs[a].name + ')' + tag);
      }
    } else {
      console.log('  No LAN Wi-Fi/Ethernet IPv4 adapter detected.');
    }
    console.log('');
    console.log('  Saved games:    ' + dataFile + (appServer.restoredRoomCount > 0 ? ' (' + appServer.restoredRoomCount + ' resumed)' : ''));
    console.log('  Auto-stop idle: ' + (timeoutMins > 0 ? (timeoutMins + ' minutes (--timeout to change)') : 'Disabled'));
    console.log('  Zero 3rd-party dependencies · Press Ctrl+C to save & stop');
    console.log('======================================================');
    console.log('');
  });
}

module.exports = {
  createAppServer: createAppServer,
  getLanAddresses: getLanAddresses
};
