'use strict';

var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var Engine = require('../shared/engine');
var LocalQR = require('../public/qr');
var ServerMod = require('../server');

function httpRequest(port, method, reqPath, bodyObj) {
  return new Promise(function (resolve, reject) {
    var payload = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
    var headers = {};
    if (payload !== null) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    var req = http.request({
      hostname: '127.0.0.1',
      port: port,
      path: reqPath,
      method: method,
      headers: headers
    }, function (res) {
      var chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        var raw = Buffer.concat(chunks).toString('utf8');
        var json = null;
        try { json = JSON.parse(raw); } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, raw: raw, json: json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

function connectSseClient(port, roomCode, clientId, name) {
  return new Promise(function (resolve, reject) {
    var events = [];
    var namedEvents = [];
    var waiters = [];
    var namedWaiters = [];
    var buffer = '';

    var req = http.get({
      hostname: '127.0.0.1',
      port: port,
      path: '/api/rooms/' + roomCode + '/events?clientId=' + encodeURIComponent(clientId) + '&name=' + encodeURIComponent(name)
    }, function (res) {
      if (res.statusCode !== 200) {
        reject(new Error('Expected 200 SSE, got ' + res.statusCode));
        return;
      }

      res.on('data', function (chunk) {
        buffer += chunk.toString('utf8');
        var parts = buffer.split('\n\n');
        buffer = parts.pop();
        for (var i = 0; i < parts.length; i++) {
          var lines = parts[i].split('\n');
          var evName = 'message';
          var dataStr = null;
          for (var j = 0; j < lines.length; j++) {
            if (lines[j].indexOf('event: ') === 0) evName = lines[j].slice(7).trim();
            if (lines[j].indexOf('data: ') === 0) dataStr = lines[j].slice(6);
          }
          if (dataStr !== null) {
            var parsed = JSON.parse(dataStr);
            namedEvents.push({ event: evName, data: parsed });
            var remNamed = [];
            for (var nw = 0; nw < namedWaiters.length; nw++) {
              if (namedWaiters[nw].predicate(evName, parsed)) {
                clearTimeout(namedWaiters[nw].timer);
                namedWaiters[nw].resolve({ event: evName, data: parsed });
              } else {
                remNamed.push(namedWaiters[nw]);
              }
            }
            namedWaiters = remNamed;

            if (evName === 'state') {
              events.push(parsed);
              var remaining = [];
              for (var w = 0; w < waiters.length; w++) {
                if (waiters[w].predicate(parsed)) {
                  clearTimeout(waiters[w].timer);
                  waiters[w].resolve(parsed);
                } else {
                  remaining.push(waiters[w]);
                }
              }
              waiters = remaining;
            }
          }
        }
      });

      var client = {
        events: events,
        waitFor: function (predicate, timeoutMs) {
          for (var i = 0; i < events.length; i++) {
            if (predicate(events[i])) return Promise.resolve(events[i]);
          }
          return new Promise(function (resWait, rejWait) {
            var timer = setTimeout(function () {
              rejWait(new Error('Timed out waiting for SSE state event'));
            }, timeoutMs || 3000);
            waiters.push({ predicate: predicate, resolve: resWait, timer: timer });
          });
        },
        waitForNamed: function (predicate, timeoutMs) {
          for (var i = 0; i < namedEvents.length; i++) {
            if (predicate(namedEvents[i].event, namedEvents[i].data)) {
              return Promise.resolve(namedEvents[i]);
            }
          }
          return new Promise(function (resWait, rejWait) {
            var timer = setTimeout(function () {
              rejWait(new Error('Timed out waiting for SSE named event'));
            }, timeoutMs || 3000);
            namedWaiters.push({ predicate: predicate, resolve: resWait, timer: timer });
          });
        },
        close: function () {
          req.destroy();
        }
      };

      resolve(client);
    });

    req.on('error', reject);
  });
}

function testEngine() {
  var st = Engine.createInitialState();
  var totalPieces = 0;
  for (var p = 0; p < 4; p++) {
    var cnt = Engine.countPlayerPieces(st, p);
    assert.strictEqual(cnt, 16, 'Each player starts with 16 pieces');
    totalPieces += cnt;
  }
  assert.strictEqual(totalPieces, 64);

  for (var bp = 0; bp < 4; bp++) {
    var colors = [];
    for (var r = 0; r < 12; r++) {
      for (var c = 0; c < 12; c++) {
        var cell = st.board[r][c];
        if (cell && cell.player === bp && cell.type === 'B') {
          colors.push((r + c) % 2);
        }
      }
    }
    colors.sort();
    assert.deepStrictEqual(colors, [0, 1], 'Player ' + bp + ' has 1 light and 1 dark bishop');
  }

  for (var k = 0; k < 4; k++) {
    var mapped = Engine.rotateCW(11, 0, k);
    var kingCell = st.board[mapped[0]][mapped[1]];
    assert(kingCell && kingCell.type === 'K' && kingCell.player === k);
  }

  assert.strictEqual(st.logs.length, 0, 'Initial move history must be empty (no fluff)');

  var res1 = Engine.applyMove(st, 8, 0, 6, 0);
  assert.strictEqual(res1.ok, true);
  assert.strictEqual(st.board[6][0].lockedAxis, 'v');
  assert(st.enPassant[0] && st.enPassant[0].skipR === 7 && st.enPassant[0].skipC === 0);
  assert.strictEqual(st.turn, 1);
  assert.strictEqual(st.logs.length, 1);
  assert.strictEqual(st.logs[0].text, 'Blue: P a4 → a6');

  assert.strictEqual(Engine.applyMove(st, 8, 1, 7, 1).ok, false);
  assert.strictEqual(Engine.applyUndo(st).ok, true);
  assert.strictEqual(st.turn, 0);
  assert.strictEqual(st.logs.length, 0, 'Undo must restore logs cleanly without fluff entry');
  assert(st.board[8][0] && st.board[8][0].type === 'P' && st.board[6][0] === null);

  // King Toppling + Victory
  var custom = Engine.createInitialState();
  for (var cr = 0; cr < 12; cr++) {
    for (var cc = 0; cc < 12; cc++) custom.board[cr][cc] = null;
  }
  custom.board[11][0] = { type: 'K', player: 0, team: 0, hasMoved: false, lockedAxis: null };
  custom.board[2][0] = { type: 'Q', player: 0, team: 0, hasMoved: true, lockedAxis: null };
  custom.board[0][0] = { type: 'K', player: 1, team: 1, hasMoved: false, lockedAxis: null };
  custom.board[0][1] = { type: 'R', player: 1, team: 1, hasMoved: false, lockedAxis: null };
  custom.board[11][11] = { type: 'K', player: 3, team: 1, hasMoved: false, lockedAxis: null };
  custom.board[0][11] = { type: 'K', player: 2, team: 0, hasMoved: false, lockedAxis: null };

  assert.strictEqual(Engine.applyMove(custom, 2, 0, 0, 0).ok, true);
  assert.strictEqual(custom.kingAlive[1], false);
  assert.strictEqual(custom.winnerTeam, null);
  assert.strictEqual(custom.turn, 1);

  assert.strictEqual(Engine.applyMove(custom, 0, 1, 1, 1).ok, true);
  assert.strictEqual(Engine.applyMove(custom, 0, 11, 0, 10).ok, true);
  assert.strictEqual(Engine.applyMove(custom, 11, 11, 11, 10).ok, true);
  custom.board[11][8] = { type: 'Q', player: 0, team: 0, hasMoved: true, lockedAxis: null };
  assert.strictEqual(Engine.applyMove(custom, 11, 8, 11, 10).ok, true);
  assert.strictEqual(custom.winnerTeam, 0);

  // Promotion
  var promoGame = Engine.createInitialState();
  for (var pr = 0; pr < 12; pr++) {
    for (var pc = 0; pc < 12; pc++) promoGame.board[pr][pc] = null;
  }
  promoGame.board[11][0] = { type: 'K', player: 0, team: 0, hasMoved: false, lockedAxis: null };
  promoGame.board[1][2] = { type: 'P', player: 0, team: 0, hasMoved: true, lockedAxis: 'v' };
  promoGame.board[0][11] = { type: 'K', player: 2, team: 0, hasMoved: false, lockedAxis: null };
  promoGame.board[0][0] = { type: 'K', player: 1, team: 1, hasMoved: false, lockedAxis: null };
  promoGame.board[11][11] = { type: 'K', player: 3, team: 1, hasMoved: false, lockedAxis: null };

  var pm = Engine.applyMove(promoGame, 1, 2, 0, 2);
  assert.strictEqual(pm.ok, true);
  assert.strictEqual(pm.pendingPromo, true);
  assert.strictEqual(Engine.applyPromotion(promoGame, 'Q').ok, true);
  assert.strictEqual(promoGame.board[0][2].type, 'Q');
  assert.strictEqual(promoGame.turn, 1);
  assert.strictEqual(promoGame.logs[0].text, 'Blue: P c11 → c12 =Q (Check)', 'Promotion appends =Q and Check without emoticons/fluff');

  // 1-Turn Checkmate Freeze (Max 1 consecutive skip, then unfreeze)
  var freezeGame = Engine.createInitialState();
  for (var fr = 0; fr < 12; fr++) {
    for (var fc = 0; fc < 12; fc++) freezeGame.board[fr][fc] = null;
  }
  freezeGame.board[11][0] = { type: 'K', player: 0, team: 0, hasMoved: false, lockedAxis: null };
  freezeGame.board[1][4]  = { type: 'R', player: 0, team: 0, hasMoved: true,  lockedAxis: null };
  freezeGame.board[3][3]  = { type: 'R', player: 0, team: 0, hasMoved: true,  lockedAxis: null };
  freezeGame.board[0][0]  = { type: 'K', player: 1, team: 1, hasMoved: false, lockedAxis: null };
  freezeGame.board[8][8]  = { type: 'N', player: 1, team: 1, hasMoved: true,  lockedAxis: null }; // has pseudo moves, cannot rescue (0,0)
  freezeGame.board[0][11] = { type: 'K', player: 2, team: 0, hasMoved: false, lockedAxis: null };
  freezeGame.board[11][11]= { type: 'K', player: 3, team: 1, hasMoved: false, lockedAxis: null };

  // Blue delivers inescapable checkmate to Amber -> Amber is skipped ONCE and turn jumps to Teal (2)
  assert.strictEqual(Engine.applyMove(freezeGame, 3, 3, 0, 3).ok, true);
  assert.strictEqual(freezeGame.checkmateSkipUsed[1], true, 'Amber checkmate freeze flag must be set');
  assert.strictEqual(freezeGame.turn, 2, 'Amber must be skipped on 1st checkmate turn -> Teal to move');
  assert.strictEqual(freezeGame.logs[0].text, 'Blue: R d9 → d12 (Checkmate)', 'Checkmate move annotated cleanly with no freeze fluff');

  // Check alerts must NEVER show TEAMMATE RESCUE (only CHECK or CHECKMATE!)
  var alertsCheck = Engine.getCheckAlerts(freezeGame);
  assert(alertsCheck.alerts.length === 1 && alertsCheck.alerts[0].text === 'Amber: CHECKMATE!' && alertsCheck.alerts[0].cls === 'badge-mate',
    'Alerts must show CHECKMATE! without ally save text');

  // Teal, Crimson, Blue do NOT capture Amber King (attempting freeze-farm)
  assert.strictEqual(Engine.applyMove(freezeGame, 0, 11, 0, 10).ok, true);
  assert.strictEqual(freezeGame.logs[0].text, 'Teal: K l12 → k12', 'Unrelated move must not repeat (Checkmate)');
  assert.strictEqual(Engine.applyMove(freezeGame, 11, 11, 11, 10).ok, true);
  assert.strictEqual(Engine.applyMove(freezeGame, 11, 0, 11, 1).ok, true);

  // Amber MUST unfreeze on their next turn (not skipped a 2nd consecutive time!)
  assert.strictEqual(freezeGame.turn, 1, 'Amber must unfreeze on 2nd consecutive checkmate turn');
  assert.strictEqual(Engine.applyMove(freezeGame, 8, 8, 7, 10).ok, true, 'Unfrozen Amber can make a pseudo-legal move');

  // Lift check -> checkmateSkipUsed resets when Amber gets a safe turn
  assert.strictEqual(Engine.applyMove(freezeGame, 0, 10, 0, 11).ok, true);
  assert.strictEqual(Engine.applyMove(freezeGame, 11, 10, 11, 11).ok, true);
  assert.strictEqual(Engine.applyMove(freezeGame, 0, 3, 2, 3).ok, true);
  assert.strictEqual(freezeGame.turn, 1);
  assert.strictEqual(freezeGame.checkmateSkipUsed[1], false, 'checkmateSkipUsed resets once out of checkmate');

  // Undo restores checkmateSkipUsed cleanly
  assert.strictEqual(Engine.applyUndo(freezeGame).ok, true);
  assert.strictEqual(freezeGame.checkmateSkipUsed[1], true, 'Undo must restore prior checkmateSkipUsed flag');

  // 2nd player in checkmate ends game immediately (Case A: 1st king already down, Teal checkmates Crimson)
  var mate2a = Engine.createInitialState();
  for (var m2r = 0; m2r < 12; m2r++) {
    for (var m2c = 0; m2c < 12; m2c++) mate2a.board[m2r][m2c] = null;
  }
  mate2a.kingAlive = [true, false, true, true];
  mate2a.turn = 2;
  mate2a.board[11][0]  = { type: 'K', player: 0, team: 0, hasMoved: false, lockedAxis: null };
  mate2a.board[0][11]  = { type: 'K', player: 2, team: 0, hasMoved: false, lockedAxis: null };
  mate2a.board[10][8]  = { type: 'R', player: 2, team: 0, hasMoved: true,  lockedAxis: null };
  mate2a.board[8][9]   = { type: 'R', player: 2, team: 0, hasMoved: true,  lockedAxis: null };
  mate2a.board[11][11] = { type: 'K', player: 3, team: 1, hasMoved: false, lockedAxis: null };
  assert.strictEqual(Engine.applyMove(mate2a, 8, 9, 11, 9).ok, true);
  assert.strictEqual(mate2a.winnerTeam, 0, '2nd player in checkmate (with teammate king down) must end game immediately');
  assert(mate2a.logs[0].text.indexOf('(Checkmate)') !== -1, 'Winning checkmate move logged with (Checkmate)');

  // 2nd player in checkmate ends game immediately (Case B: 1st king down + 0 pieces, Blue checkmates Crimson directly)
  var mate2b = Engine.createInitialState();
  for (var b2r = 0; b2r < 12; b2r++) {
    for (var b2c = 0; b2c < 12; b2c++) mate2b.board[b2r][b2c] = null;
  }
  mate2b.kingAlive = [true, false, true, true];
  mate2b.turn = 0;
  mate2b.board[11][0]  = { type: 'K', player: 0, team: 0, hasMoved: false, lockedAxis: null };
  mate2b.board[0][11]  = { type: 'K', player: 2, team: 0, hasMoved: false, lockedAxis: null };
  mate2b.board[10][8]  = { type: 'R', player: 0, team: 0, hasMoved: true,  lockedAxis: null };
  mate2b.board[8][9]   = { type: 'R', player: 0, team: 0, hasMoved: true,  lockedAxis: null };
  mate2b.board[11][11] = { type: 'K', player: 3, team: 1, hasMoved: false, lockedAxis: null };
  assert.strictEqual(Engine.applyMove(mate2b, 8, 9, 11, 9).ok, true);
  assert.strictEqual(mate2b.winnerTeam, 0, 'Checkmating last enemy king when toppled teammate has 0 pieces must end game immediately');

  // 2nd player in checkmate ends game immediately (Case C: both enemy kings alive, both checkmated)
  var mate2c = Engine.createInitialState();
  for (var c2r = 0; c2r < 12; c2r++) {
    for (var c2c = 0; c2c < 12; c2c++) mate2c.board[c2r][c2c] = null;
  }
  mate2c.board[11][0]  = { type: 'K', player: 0, team: 0, hasMoved: false, lockedAxis: null };
  mate2c.board[1][4]   = { type: 'R', player: 0, team: 0, hasMoved: true,  lockedAxis: null };
  mate2c.board[3][3]   = { type: 'R', player: 0, team: 0, hasMoved: true,  lockedAxis: null };
  mate2c.board[0][0]   = { type: 'K', player: 1, team: 1, hasMoved: false, lockedAxis: null };
  mate2c.board[0][11]  = { type: 'K', player: 2, team: 0, hasMoved: false, lockedAxis: null };
  mate2c.board[10][8]  = { type: 'R', player: 2, team: 0, hasMoved: true,  lockedAxis: null };
  mate2c.board[8][9]   = { type: 'R', player: 2, team: 0, hasMoved: true,  lockedAxis: null };
  mate2c.board[11][11] = { type: 'K', player: 3, team: 1, hasMoved: false, lockedAxis: null };
  // Blue checkmates Amber (1st) -> Amber freezes, Teal's turn
  assert.strictEqual(Engine.applyMove(mate2c, 3, 3, 0, 3).ok, true);
  assert.strictEqual(mate2c.winnerTeam, null, '1st enemy checkmate does not end game');
  assert.strictEqual(mate2c.turn, 2);
  // Teal checkmates Crimson (2nd) -> Game ends immediately!
  assert.strictEqual(Engine.applyMove(mate2c, 8, 9, 11, 9).ok, true);
  assert.strictEqual(mate2c.winnerTeam, 0, '2nd enemy king checkmated while 1st is in checkmate must end game immediately');

  // Check alert with teammate acting before checked king: must show CHECK, never TEAMMATE RESCUE
  var alertGame = Engine.createInitialState();
  for (var ar = 0; ar < 12; ar++) {
    for (var ac = 0; ac < 12; ac++) alertGame.board[ar][ac] = null;
  }
  alertGame.turn = 1; // Amber acts before Crimson (3)
  alertGame.board[11][0]  = { type: 'K', player: 0, team: 0, hasMoved: false, lockedAxis: null };
  alertGame.board[0][0]   = { type: 'K', player: 1, team: 1, hasMoved: false, lockedAxis: null };
  alertGame.board[0][11]  = { type: 'K', player: 2, team: 0, hasMoved: false, lockedAxis: null };
  alertGame.board[11][11] = { type: 'K', player: 3, team: 1, hasMoved: false, lockedAxis: null };
  alertGame.board[11][8]  = { type: 'R', player: 0, team: 0, hasMoved: true,  lockedAxis: null };
  alertGame.board[8][8]   = { type: 'R', player: 1, team: 1, hasMoved: true,  lockedAxis: null }; // Amber can capture rook at (11,8)
  var alertRes = Engine.getCheckAlerts(alertGame);
  assert.strictEqual(alertRes.alerts.length, 1);
  assert.strictEqual(alertRes.alerts[0].text, 'Crimson: CHECK', 'Must show CHECK, never TEAMMATE RESCUE');
  assert.strictEqual(alertRes.alerts[0].cls, 'badge-check');

  // Threefold Repetition Draw (normal chess repeat loop)
  var repGame = Engine.createInitialState();
  // Cycle Knights out and back for all 4 players twice -> 3rd occurrence of initial position = Draw!
  // Initial knights: P0 (9,1)->(7,0), P1 (1,2)->(0,4), P2 (2,10)->(4,11), P3 (10,9)->(11,7)
  function playKnightCycle(g) {
    assert.strictEqual(Engine.applyMove(g, 9, 1, 7, 0).ok, true);
    assert.strictEqual(Engine.applyMove(g, 1, 2, 0, 4).ok, true);
    assert.strictEqual(Engine.applyMove(g, 2, 10, 4, 11).ok, true);
    assert.strictEqual(Engine.applyMove(g, 10, 9, 11, 7).ok, true);
    assert.strictEqual(Engine.applyMove(g, 7, 0, 9, 1).ok, true);
    assert.strictEqual(Engine.applyMove(g, 0, 4, 1, 2).ok, true);
    assert.strictEqual(Engine.applyMove(g, 4, 11, 2, 10).ok, true);
    assert.strictEqual(Engine.applyMove(g, 11, 7, 10, 9).ok, true);
  }
  playKnightCycle(repGame); // 2nd occurrence of initial position
  assert.strictEqual(repGame.drawReason, null, '2nd occurrence must not draw yet');
  assert.strictEqual(Engine.serializePublicState(repGame).repetitionCount, 2);
  playKnightCycle(repGame); // 3rd occurrence of initial position -> DRAW!
  assert(repGame.drawReason && repGame.drawReason.indexOf('Threefold Repetition') !== -1,
    '3rd identical position must trigger Threefold Repetition draw');
  assert.strictEqual(Engine.applyUndo(repGame).ok, true, 'Undo from repetition draw works');
  assert.strictEqual(repGame.drawReason, null);

  console.log('✓ Engine rules verified (checkmate-end, threefold repetition, pure logs, no ally-save alerts)');
}

function testQRCode() {
  assert.strictEqual(LocalQR._internal.computeFormatBits(0, 0), 0x5412);
  assert.strictEqual(LocalQR._internal.computeFormatBits(0, 1), 0x5125);
  assert.strictEqual(LocalQR._internal.computeFormatBits(0, 2), 0x5e7c);
  assert.strictEqual(LocalQR._internal.computeFormatBits(0, 3), 0x5b4b);

  var GF_EXP = new Array(512);
  var GF_LOG = new Array(256);
  var x = 1;
  for (var i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (var j = 255; j < 512; j++) GF_EXP[j] = GF_EXP[j - 255];

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  var samples = [
    'http://10.0.0.5:3000/?room=AB12',
    'http://192.168.43.1:3000/?room=K7XP',
    'http://192.168.100.254:3000/?room=WXYZ99&extra=test_v4_multiblock_payload'
  ];

  for (var s = 0; s < samples.length; s++) {
    var text = samples[s];
    var res = LocalQR.encodeMatrix(text);
    assert(res.version >= 1 && res.version <= 6);
    assert.strictEqual(res.matrix[res.size - 8][8], 1);
    assert.strictEqual(res.matrix[0][0], 1);
    assert.strictEqual(res.matrix[6][8], 1);

    var bytes = Array.from(Buffer.from(text, 'utf8'));
    var spec = LocalQR._internal.pickVersion(bytes.length);
    var cws = LocalQR._internal.buildCodewords(bytes, spec);
    for (var b = 0; b < spec.blocks; b++) {
      var blockPoly = [];
      for (var di = 0; di < spec.dataPerBlock; di++) blockPoly.push(cws[di * spec.blocks + b]);
      var ecStart = spec.dataPerBlock * spec.blocks;
      for (var ei = 0; ei < spec.ecPerBlock; ei++) blockPoly.push(cws[ecStart + ei * spec.blocks + b]);
      for (var root = 0; root < spec.ecPerBlock; root++) {
        var alpha = GF_EXP[root];
        var acc = 0;
        for (var k = 0; k < blockPoly.length; k++) acc = gfMul(acc, alpha) ^ blockPoly[k];
        assert.strictEqual(acc, 0);
      }
    }

    var svg = LocalQR.toSVG(text);
    assert(svg.indexOf('<svg ') === 0 && svg.indexOf('</svg>') !== -1);
  }

  console.log('✓ In-house QR encoder verified (BCH format + RS syndromes)');
}

async function testServerSyncPersistenceAndTimeout() {
  var tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'corner-chess-test-'));
  var dataFile = path.join(tmpDir, 'rooms.json');

  try {
    // --- Server Instance 1: live sync + save to disk ---
    var srv1 = ServerMod.createAppServer({ port: 0, dataFile: dataFile, idleTimeoutMs: 0, silent: true });
    await new Promise(function (resolve) { srv1.listen(0, '127.0.0.1', resolve); });
    var port1 = srv1.address().port;
    var roomCode;

    try {
      var paths = ['/', '/styles.css', '/client.js', '/qr.js', '/shared/engine.js', '/manifest.json', '/icon.svg'];
      for (var i = 0; i < paths.length; i++) {
        var stRes = await httpRequest(port1, 'GET', paths[i]);
        assert.strictEqual(stRes.status, 200, 'Expected 200 for ' + paths[i]);
      }

      var trav = await httpRequest(port1, 'GET', '/..%2Fserver.js');
      assert(trav.status === 403 || trav.status === 404);

      var info = await httpRequest(port1, 'GET', '/api/server-info');
      assert.strictEqual(info.status, 200);
      assert.strictEqual(info.json.persistenceEnabled, true);

      var createRes = await httpRequest(port1, 'POST', '/api/rooms', {
        clientId: 'alice_phone',
        name: 'Alice',
        seat: 0
      });
      assert.strictEqual(createRes.status, 201);
      roomCode = createRes.json.room.code;

      var sseAlice = await connectSseClient(port1, roomCode, 'alice_phone', 'Alice');
      var sseBob = await connectSseClient(port1, roomCode, 'bob_phone', 'Bob');
      try {
        await sseAlice.waitFor(function (r) { return r.onlineCount >= 2; });
        await sseBob.waitFor(function (r) { return r.onlineCount >= 2; });

        var claimBob = await httpRequest(port1, 'POST', '/api/rooms/' + roomCode + '/action', {
          clientId: 'bob_phone',
          name: 'Bob',
          type: 'claim_seat',
          seat: 1
        });
        assert.strictEqual(claimBob.status, 200);

        // Out-of-turn rejected
        var badMove = await httpRequest(port1, 'POST', '/api/rooms/' + roomCode + '/action', {
          clientId: 'bob_phone',
          name: 'Bob',
          type: 'move',
          fromR: 8, fromC: 0, toR: 6, toC: 0
        });
        assert.strictEqual(badMove.status, 403);

        // Legal move broadcasts to Bob
        var moveA = await httpRequest(port1, 'POST', '/api/rooms/' + roomCode + '/action', {
          clientId: 'alice_phone',
          name: 'Alice',
          type: 'move',
          fromR: 8, fromC: 0, toR: 6, toC: 0
        });
        assert.strictEqual(moveA.status, 200);

        var bobSynced = await sseBob.waitFor(function (r) {
          return r.game.turn === 1 && r.game.board[6][0] && r.game.board[6][0].player === 0;
        });
        assert.strictEqual(bobSynced.game.turn, 1);

        // Non-host (Bob) cannot undo or reset (403)
        var bobUndo = await httpRequest(port1, 'POST', '/api/rooms/' + roomCode + '/action', {
          clientId: 'bob_phone', name: 'Bob', type: 'undo'
        });
        assert.strictEqual(bobUndo.status, 403, 'Non-host must not be allowed to undo');

        var bobReset = await httpRequest(port1, 'POST', '/api/rooms/' + roomCode + '/action', {
          clientId: 'bob_phone', name: 'Bob', type: 'reset'
        });
        assert.strictEqual(bobReset.status, 403, 'Non-host must not be allowed to reset');
      } finally {
        sseAlice.close();
        sseBob.close();
      }
    } finally {
      await new Promise(function (resolve) { srv1.close(resolve); });
    }

    assert(fs.existsSync(dataFile), 'rooms.json must exist on disk after gameplay');

    // --- Server Instance 2: restore saved game & test idle auto-shutdown ---
    var idleFired = false;
    var srv2 = ServerMod.createAppServer({
      port: 0,
      dataFile: dataFile,
      idleTimeoutMs: 450,
      silent: true,
      onIdleShutdown: function () {
        idleFired = true;
      }
    });
    assert.strictEqual(srv2.restoredRoomCount, 1, 'Server 2 must restore 1 saved room from disk');

    await new Promise(function (resolve) { srv2.listen(0, '127.0.0.1', resolve); });
    var port2 = srv2.address().port;

    // Verify restored room state & continue Bob's turn!
    var restored = await httpRequest(port2, 'GET', '/api/rooms/' + roomCode);
    assert.strictEqual(restored.status, 200);
    assert.strictEqual(restored.json.room.game.turn, 1);
    assert(restored.json.room.game.board[6][0] && restored.json.room.game.board[6][0].player === 0);
    assert.strictEqual(restored.json.room.seats[0].name, 'Alice');
    assert.strictEqual(restored.json.room.seats[1].name, 'Bob');

    // Bob plays Amber pawn move after server restart
    var moveB = await httpRequest(port2, 'POST', '/api/rooms/' + roomCode + '/action', {
      clientId: 'bob_phone',
      name: 'Bob',
      type: 'move',
      fromR: 0, fromC: 3, toR: 0, toC: 5
    });
    assert.strictEqual(moveB.status, 200);
    assert.strictEqual(moveB.json.room.game.turn, 2);

    // Connect SSE listener and wait for idle auto-shutdown event!
    var sseWatch = await connectSseClient(port2, roomCode, 'alice_phone', 'Alice');
    try {
      var shutdownEv = await sseWatch.waitForNamed(function (evName) {
        return evName === 'server_shutdown';
      }, 2500);
      assert.strictEqual(shutdownEv.data.reason, 'idle_timeout');
      assert.strictEqual(shutdownEv.data.saved, true);
    } finally {
      sseWatch.close();
    }

    // Give srv2.close callback a brief tick
    await new Promise(function (resolve) { setTimeout(resolve, 100); });
    assert.strictEqual(idleFired, true, 'onIdleShutdown callback must have fired');

    // --- Server Instance 3: verify move made before idle timeout was saved & DELETE works ---
    var srv3 = ServerMod.createAppServer({ port: 0, dataFile: dataFile, idleTimeoutMs: 0, silent: true });
    await new Promise(function (resolve) { srv3.listen(0, '127.0.0.1', resolve); });
    var port3 = srv3.address().port;
    try {
      var afterIdle = await httpRequest(port3, 'GET', '/api/rooms/' + roomCode);
      assert.strictEqual(afterIdle.status, 200);
      assert.strictEqual(afterIdle.json.room.game.turn, 2, 'State after Bob move persisted across idle shutdown');
      assert(afterIdle.json.room.game.board[0][5] && afterIdle.json.room.game.board[0][5].player === 1);

      // Host (Alice) CAN undo and reset
      var aliceUndo = await httpRequest(port3, 'POST', '/api/rooms/' + roomCode + '/action', {
        clientId: 'alice_phone', name: 'Alice', type: 'undo'
      });
      assert.strictEqual(aliceUndo.status, 200, 'Host must be allowed to undo');
      assert.strictEqual(aliceUndo.json.room.game.turn, 1);

      var aliceReset = await httpRequest(port3, 'POST', '/api/rooms/' + roomCode + '/action', {
        clientId: 'alice_phone', name: 'Alice', type: 'reset'
      });
      assert.strictEqual(aliceReset.status, 200, 'Host must be allowed to reset');
      assert.strictEqual(aliceReset.json.room.game.turn, 0);
      assert.strictEqual(aliceReset.json.room.game.logs.length, 0, 'Reset must not add fluff log');

      // Resign flow:
      // 1. Bob cannot resign seat 0 (Alice's seat) -> 403
      var badResign = await httpRequest(port3, 'POST', '/api/rooms/' + roomCode + '/action', {
        clientId: 'bob_phone', name: 'Bob', type: 'resign', seat: 0
      });
      assert.strictEqual(badResign.status, 403, 'Cannot resign seat you do not control');

      // 2. Charlie claims seat 2 (Teal, Alice's teammate). Both Team A kings are up.
      //    Alice resigns seat 0 -> ownership transfers to Charlie, game continues!
      var claimCharlie = await httpRequest(port3, 'POST', '/api/rooms/' + roomCode + '/action', {
        clientId: 'charlie_phone', name: 'Charlie', type: 'claim_seat', seat: 2
      });
      assert.strictEqual(claimCharlie.status, 200);

      var aliceResign = await httpRequest(port3, 'POST', '/api/rooms/' + roomCode + '/action', {
        clientId: 'alice_phone', name: 'Alice', type: 'resign', seat: 0
      });
      assert.strictEqual(aliceResign.status, 200);
      assert.strictEqual(aliceResign.json.outcome, 'transferred', 'Resigning with both kings up transfers ownership to teammate');
      assert.strictEqual(aliceResign.json.transferredTo, 'Charlie');
      assert.strictEqual(aliceResign.json.room.seats[0].clientId, 'charlie_phone');
      assert.strictEqual(aliceResign.json.room.game.winnerTeam, null, 'Game continues after teammate handoff');

      // 3. Now Charlie controls BOTH Team A seats (0 & 2). Charlie resigns seat 0 -> game ends (Team B wins)!
      var charlieResign = await httpRequest(port3, 'POST', '/api/rooms/' + roomCode + '/action', {
        clientId: 'charlie_phone', name: 'Charlie', type: 'resign', seat: 0
      });
      assert.strictEqual(charlieResign.status, 200);
      assert.strictEqual(charlieResign.json.outcome, 'ended', 'Resigning when same user controls teammate ends game');
      assert.strictEqual(charlieResign.json.room.game.winnerTeam, 1, 'Team B wins on Team A resignation');
      assert.strictEqual(charlieResign.json.room.game.logs[0].text, 'Blue: Resigned');

      // Host can undo resignation cleanly
      var undoResign = await httpRequest(port3, 'POST', '/api/rooms/' + roomCode + '/action', {
        clientId: 'alice_phone', name: 'Alice', type: 'undo'
      });
      assert.strictEqual(undoResign.status, 200);
      assert.strictEqual(undoResign.json.room.game.winnerTeam, null);

      var delRes = await httpRequest(port3, 'DELETE', '/api/rooms/' + roomCode);
      assert.strictEqual(delRes.status, 200);
      var goneRes = await httpRequest(port3, 'GET', '/api/rooms/' + roomCode);
      assert.strictEqual(goneRes.status, 404);
    } finally {
      await new Promise(function (resolve) { srv3.close(resolve); });
    }
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }

  console.log('✓ Server API, SSE sync, disk persistence, resume, and idle auto-shutdown verified');
}

function testAndroidProjectIntegrity() {
  var root = path.resolve(__dirname, '..');
  var requiredFiles = [
    'android/settings.gradle',
    'android/build.gradle',
    'android/gradle.properties',
    'android/app/build.gradle',
    'android/app/src/main/AndroidManifest.xml',
    'android/app/src/main/res/values/strings.xml',
    'android/app/src/main/res/values/styles.xml',
    'android/app/src/main/res/drawable/ic_launcher.xml',
    'android/app/src/main/java/com/cornerchess/host/CornerChessEngine.java',
    'android/app/src/main/java/com/cornerchess/host/CornerChessHttpServer.java',
    'android/app/src/main/java/com/cornerchess/host/HostServerService.java',
    'android/app/src/main/java/com/cornerchess/host/MainActivity.java',
    '.github/workflows/build-android-apk.yml'
  ];

  for (var i = 0; i < requiredFiles.length; i++) {
    var full = path.join(root, requiredFiles[i]);
    assert(fs.existsSync(full), 'Missing Android project file: ' + requiredFiles[i]);
  }

  // Confirm 0 third-party dependencies in app/build.gradle
  var appGradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
  assert(!/implementation\s*\(/.test(appGradle) && !/implementation\s+['"]/.test(appGradle),
    'Android app/build.gradle must have 0 third-party implementation dependencies');

  // Confirm synced web assets match public/ and shared/engine.js byte-for-byte
  var assetPairs = [
    ['public/index.html', 'android/app/src/main/assets/web/index.html'],
    ['public/styles.css', 'android/app/src/main/assets/web/styles.css'],
    ['public/client.js', 'android/app/src/main/assets/web/client.js'],
    ['public/qr.js', 'android/app/src/main/assets/web/qr.js'],
    ['public/manifest.json', 'android/app/src/main/assets/web/manifest.json'],
    ['public/icon.svg', 'android/app/src/main/assets/web/icon.svg'],
    ['shared/engine.js', 'android/app/src/main/assets/web/shared/engine.js']
  ];
  for (var j = 0; j < assetPairs.length; j++) {
    var srcBuf = fs.readFileSync(path.join(root, assetPairs[j][0]));
    var dstBuf = fs.readFileSync(path.join(root, assetPairs[j][1]));
    assert(srcBuf.equals(dstBuf), 'Android asset out of sync: ' + assetPairs[j][1]);
  }

  console.log('✓ Zero-dependency Android host project & synced web assets verified');
}

(async function main() {
  try {
    testEngine();
    testQRCode();
    await testServerSyncPersistenceAndTimeout();
    testAndroidProjectIntegrity();
    console.log('\nALL TESTS PASSED!');
  } catch (err) {
    console.error('\nTEST FAILED:', err);
    process.exit(1);
  }
})();
