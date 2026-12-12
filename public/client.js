(function () {
  'use strict';

  var Engine = window.CornerChessEngine;
  var LocalQR = window.LocalQR;
  var BOARD_SIZE = Engine.BOARD_SIZE;
  var FILES = Engine.FILES;
  var PLAYERS = Engine.PLAYERS;

  var STORAGE_CLIENT_ID = 'corner_chess_client_id';
  var STORAGE_PLAYER_NAME = 'corner_chess_player_name';

  // Safe localStorage helpers (iOS Safari private mode friendly)
  function storageGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function storageSet(key, val) {
    try { window.localStorage.setItem(key, val); } catch (e) {}
  }

  function getOrCreateClientId() {
    var existing = storageGet(STORAGE_CLIENT_ID);
    if (existing && /^[a-zA-Z0-9_-]{8,48}$/.test(existing)) return existing;
    var generated = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    storageSet(STORAGE_CLIENT_ID, generated);
    return generated;
  }

  function getSavedName() {
    return storageGet(STORAGE_PLAYER_NAME) || '';
  }

  function saveNameLocal(name) {
    storageSet(STORAGE_PLAYER_NAME, name);
  }

  // App state
  var app = {
    mode: 'lobby', // 'lobby' | 'online' | 'offline'
    clientId: getOrCreateClientId(),
    playerName: getSavedName(),
    roomCode: null,
    room: null,            // online room snapshot
    offlineGame: null,     // local pass-and-play game state
    selected: null,
    validMoves: [],
    viewRotation: 0,       // 0=Blue BL, 1=Amber BL, 2=Teal BL, 3=Crimson BL
    autoOrient: false,
    eventSource: null,
    connStatus: 'offline', // 'connected' | 'reconnecting' | 'offline'
    serverInfo: null,
    selectedBaseUrl: null,
    lastEndSignature: null,
    lastWasMyTurn: false,
    busyAction: false,
    pendingResignSeat: null,
    toastTimer: null
  };

  // DOM references
  var el = {};

  function showToast(msg, isError) {
    el.toast.textContent = msg;
    el.toast.className = 'toast show' + (isError ? ' error' : '');
    if (app.toastTimer) clearTimeout(app.toastTimer);
    app.toastTimer = setTimeout(function () {
      el.toast.classList.remove('show');
    }, 2600);
  }

  function getPieceSVG(type, playerIndex, extraClass) {
    var fill = PLAYERS[playerIndex].color;
    var stroke = PLAYERS[playerIndex].stroke;
    var cls = extraClass ? ' class="' + extraClass + '"' : '';
    var inner = '';

    if (type === 'K') {
      inner =
        '<path d="M22.5 11.63V6M20 8h5" stroke="' + stroke + '" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0" fill="none" stroke="' + stroke + '" stroke-width="1.5"/>';
    } else if (type === 'Q') {
      inner =
        '<circle cx="6" cy="12" r="2.6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.5"/>' +
        '<circle cx="14" cy="9" r="2.6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.5"/>' +
        '<circle cx="22.5" cy="8" r="2.6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.5"/>' +
        '<circle cx="31" cy="9" r="2.6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.5"/>' +
        '<circle cx="39" cy="12" r="2.6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.5"/>' +
        '<path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>';
    } else if (type === 'R') {
      inner =
        '<path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M34 14l-3 3H14l-3-3" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M31 17v12.5H14V17" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M31 29.5l1.5 2.5h-20l1.5-2.5" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>';
    } else if (type === 'B') {
      inner =
        '<path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<circle cx="22.5" cy="8" r="2.6" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.6"/>' +
        '<path d="M17.5 26h10M15 30h15M22.5 15.5v5M20 18h5" stroke="' + stroke + '" stroke-width="1.6" stroke-linecap="round"/>';
    } else if (type === 'N') {
      inner =
        '<path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>' +
        '<circle cx="15" cy="15.5" r="1.4" fill="' + stroke + '"/>';
    } else {
      inner =
        '<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="1.8" stroke-linejoin="round"/>';
    }

    return '<svg' + cls + ' viewBox="0 0 45 45" width="85%" height="85%" aria-hidden="true">' + inner + '</svg>';
  }

  function getActiveGame() {
    if (app.mode === 'offline') return app.offlineGame;
    if (app.mode === 'online' && app.room) return app.room.game;
    return null;
  }

  function getMySeats() {
    if (app.mode !== 'online' || !app.room) return [];
    var seats = [];
    for (var i = 0; i < 4; i++) {
      if (app.room.seats[i] && app.room.seats[i].clientId === app.clientId) {
        seats.push(i);
      }
    }
    return seats;
  }

  function canIControlSeat(seatIndex) {
    if (app.mode === 'offline') return true;
    if (!app.room) return false;
    if (app.room.freeControl) return true;
    var s = app.room.seats[seatIndex];
    return Boolean(s && s.clientId === app.clientId);
  }

  function isMyTurn() {
    var game = getActiveGame();
    if (!game || game.winnerTeam !== null || game.drawReason !== null) return false;
    if (app.mode === 'offline') return true;
    if (game.pendingPromo) {
      return canIControlSeat(game.pendingPromo.player);
    }
    return canIControlSeat(game.turn);
  }

  function isHost() {
    return app.mode === 'online' && app.room && app.room.hostClientId === app.clientId;
  }

  function apiFetch(path, options) {
    return fetch(path, options).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.error || ('Request failed (' + res.status + ')'));
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  function loadServerInfo() {
    return apiFetch('/api/server-info').then(function (info) {
      app.serverInfo = info;
      if (!app.selectedBaseUrl) {
        // If user opened via a LAN IP already, keep their current origin unless it's localhost
        var host = window.location.hostname;
        var isLocal = (host === 'localhost' || host === '127.0.0.1' || host === '::1');
        if (!isLocal && window.location.origin) {
          app.selectedBaseUrl = window.location.origin;
        } else {
          app.selectedBaseUrl = info.primaryUrl || window.location.origin;
        }
      }
      renderLanBanner();
      if (!el.shareModal.classList.contains('hidden')) {
        renderShareModalContent();
      }
    }).catch(function () {});
  }

  function renderLanBanner() {
    if (!app.serverInfo || !app.serverInfo.primaryUrl) {
      el.lanBanner.classList.add('hidden');
      return;
    }
    el.lanBannerUrl.textContent = app.serverInfo.primaryUrl;
    var metaParts = [];
    if (app.serverInfo.persistenceEnabled) metaParts.push('Auto-saves games');
    if (app.serverInfo.idleTimeoutMinutes > 0) {
      metaParts.push('Auto-pauses after ' + app.serverInfo.idleTimeoutMinutes + 'm idle');
    }
    el.serverMetaNote.textContent = metaParts.join(' · ');
    el.lanBanner.classList.remove('hidden');
  }

  function loadActiveRooms() {
    apiFetch('/api/rooms').then(function (data) {
      var rooms = data.rooms || [];
      el.activeRoomsList.innerHTML = '';
      if (rooms.length === 0) {
        el.activeRoomsList.innerHTML = '<div class="empty-rooms">No active or saved rooms yet. Tap "Create Local Multiplayer Room" to start one!</div>';
        return;
      }
      for (var i = 0; i < rooms.length; i++) {
        (function (rm) {
          var row = document.createElement('div');
          row.className = 'room-list-item';

          var meta = document.createElement('div');
          meta.className = 'room-list-meta';
          var statusNote = rm.winnerTeam !== null
            ? 'Finished'
            : (rm.drawReason ? 'Draw' : (PLAYERS[rm.turn].short + '\'s turn'));
          var savedTag = rm.onlineCount === 0 && rm.moveCount > 0 ? ' · Saved' : '';
          meta.innerHTML =
            '<span class="room-list-code">ROOM ' + rm.code + '</span>' +
            '<span class="room-list-sub">' +
              rm.onlineCount + ' online · ' + rm.seatsFilled + '/4 seats · ' +
              rm.moveCount + ' moves · ' + statusNote + savedTag +
            '</span>';

          var actions = document.createElement('div');
          actions.className = 'room-list-actions';

          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn btn-sm btn-success';
          btn.textContent = (rm.onlineCount === 0 && rm.moveCount > 0) ? 'Resume' : 'Join';
          btn.addEventListener('click', function () {
            enterOnlineRoom(rm.code, false);
          });
          actions.appendChild(btn);

          if (rm.onlineCount === 0) {
            var delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'btn btn-sm btn-ghost';
            delBtn.title = 'Delete saved room';
            delBtn.textContent = '×';
            delBtn.addEventListener('click', function () {
              if (!window.confirm('Delete saved room ' + rm.code + '?')) return;
              apiFetch('/api/rooms/' + encodeURIComponent(rm.code), { method: 'DELETE' })
                .then(function () {
                  showToast('Deleted room ' + rm.code);
                  loadActiveRooms();
                })
                .catch(function (err) {
                  showToast(err.message || 'Could not delete room.', true);
                });
            });
            actions.appendChild(delBtn);
          }

          row.appendChild(meta);
          row.appendChild(actions);
          el.activeRoomsList.appendChild(row);
        })(rooms[i]);
      }
    }).catch(function () {
      el.activeRoomsList.innerHTML = '<div class="empty-rooms">Could not reach local server.</div>';
    });
  }

  function setUrlRoomParam(code) {
    try {
      var u = new URL(window.location.href);
      if (code) u.searchParams.set('room', code);
      else u.searchParams.delete('room');
      window.history.replaceState({}, '', u.toString());
    } catch (e) {}
  }

  function closeEventSource() {
    if (app.eventSource) {
      app.eventSource.close();
      app.eventSource = null;
    }
  }

  function updateAutoOrientation() {
    if (!app.autoOrient || app.mode !== 'online') return;
    var mySeats = getMySeats();
    if (mySeats.length === 1) {
      app.viewRotation = mySeats[0];
    } else if (mySeats.length > 1) {
      var game = getActiveGame();
      if (game && mySeats.indexOf(game.turn) !== -1) {
        app.viewRotation = game.turn;
      } else {
        app.viewRotation = mySeats[0];
      }
    }
  }

  function applyIncomingRoom(newRoom) {
    if (app.room && newRoom.code === app.room.code && newRoom.version < app.room.version) {
      return;
    }

    var prevTurn = app.room && app.room.game ? app.room.game.turn : null;
    var prevHist = app.room && app.room.game ? app.room.game.historyLength : null;
    app.room = newRoom;

    // Clear selection if board moved or turn changed
    if (prevTurn !== newRoom.game.turn || prevHist !== newRoom.game.historyLength) {
      app.selected = null;
      app.validMoves = [];
    }

    updateAutoOrientation();

    var nowMyTurn = isMyTurn();
    if (nowMyTurn && !app.lastWasMyTurn && newRoom.game.historyLength > 0 && !newRoom.freeControl) {
      if (navigator.vibrate) {
        try { navigator.vibrate(35); } catch (e) {}
      }
    }
    app.lastWasMyTurn = nowMyTurn;

    renderAll();
  }

  function connectSse(code) {
    closeEventSource();
    app.connStatus = 'reconnecting';
    renderTopBar();

    var q = '?clientId=' + encodeURIComponent(app.clientId) +
            '&name=' + encodeURIComponent(app.playerName || 'Player');
    var es = new EventSource('/api/rooms/' + encodeURIComponent(code) + '/events' + q);
    app.eventSource = es;

    es.onopen = function () {
      app.connStatus = 'connected';
      el.serverPausedBanner.classList.add('hidden');
      renderTopBar();
    };

    es.addEventListener('state', function (ev) {
      try {
        var data = JSON.parse(ev.data);
        app.connStatus = 'connected';
        el.serverPausedBanner.classList.add('hidden');
        applyIncomingRoom(data);
      } catch (e) {}
    });

    es.addEventListener('server_shutdown', function (ev) {
      var info = {};
      try { info = JSON.parse(ev.data); } catch (e) {}
      closeEventSource();
      app.connStatus = 'offline';
      el.serverPausedMsg.textContent = info.message || 'The host server paused and saved the game. Restart the host and tap Reconnect to continue.';
      el.serverPausedBanner.classList.remove('hidden');
      renderTopBar();
    });

    es.onerror = function () {
      if (app.mode !== 'online') return;
      app.connStatus = 'reconnecting';
      renderTopBar();
    };
  }

  function resyncCurrentRoom() {
    if (app.mode !== 'online' || !app.roomCode) return;
    apiFetch('/api/rooms/' + encodeURIComponent(app.roomCode)).then(function (data) {
      if (data.room) applyIncomingRoom(data.room);
      if (!app.eventSource || app.eventSource.readyState === 2) {
        connectSse(app.roomCode);
      }
    }).catch(function () {});
  }

  function enterOnlineRoom(rawCode, openShareAfter) {
    var code = String(rawCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) {
      showToast('Enter a valid room code.', true);
      return;
    }

    var typedName = el.lobbyNameInput.value.trim();
    if (typedName) {
      app.playerName = typedName;
      saveNameLocal(typedName);
    }

    apiFetch('/api/rooms/' + encodeURIComponent(code)).then(function (data) {
      app.mode = 'online';
      app.roomCode = data.room.code;
      app.room = null;
      app.selected = null;
      app.validMoves = [];
      app.lastEndSignature = null;
      setUrlRoomParam(app.roomCode);
      el.inGameNameInput.value = app.playerName;

      showGameView();
      applyIncomingRoom(data.room);
      connectSse(app.roomCode);

      if (openShareAfter) {
        openShareModal();
      }
    }).catch(function (err) {
      showToast(err.message || 'Room not found.', true);
      setUrlRoomParam(null);
      showLobbyView();
    });
  }

  function createOnlineRoom() {
    var typedName = el.lobbyNameInput.value.trim();
    if (typedName) {
      app.playerName = typedName;
      saveNameLocal(typedName);
    }
    var nameToUse = app.playerName || 'Host';

    el.createRoomBtn.disabled = true;
    apiFetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: app.clientId,
        name: nameToUse,
        seat: 0 // Auto-claim P1 Blue for room creator
      })
    }).then(function (data) {
      app.mode = 'online';
      app.roomCode = data.room.code;
      app.room = null;
      app.selected = null;
      app.validMoves = [];
      app.lastEndSignature = null;
      app.viewRotation = 0;
      setUrlRoomParam(app.roomCode);
      el.inGameNameInput.value = app.playerName || nameToUse;

      showGameView();
      applyIncomingRoom(data.room);
      connectSse(app.roomCode);
      openShareModal();
      showToast('Room ' + app.roomCode + ' created! You are P1 Blue.');
    }).catch(function (err) {
      showToast(err.message || 'Could not create room.', true);
    }).finally(function () {
      el.createRoomBtn.disabled = false;
    });
  }

  function startOfflinePassAndPlay() {
    closeEventSource();
    app.mode = 'offline';
    app.roomCode = null;
    app.room = null;
    app.offlineGame = Engine.createInitialState();
    app.selected = null;
    app.validMoves = [];
    app.lastEndSignature = null;
    app.viewRotation = 0;
    app.connStatus = 'offline';
    setUrlRoomParam(null);
    el.serverPausedBanner.classList.add('hidden');
    showGameView();
    renderAll();
  }

  function returnToLobby() {
    closeEventSource();
    app.mode = 'lobby';
    app.roomCode = null;
    app.room = null;
    app.selected = null;
    app.validMoves = [];
    app.connStatus = 'offline';
    setUrlRoomParam(null);
    el.promoModal.classList.add('hidden');
    el.victoryModal.classList.add('hidden');
    el.shareModal.classList.add('hidden');
    el.resetModal.classList.add('hidden');
    el.resignModal.classList.add('hidden');
    app.pendingResignSeat = null;
    el.serverPausedBanner.classList.add('hidden');
    showLobbyView();
    loadActiveRooms();
    loadServerInfo();
  }

  function showLobbyView() {
    el.lobbyView.classList.remove('hidden');
    el.gameView.classList.add('hidden');
    renderTopBar();
  }

  function showGameView() {
    el.lobbyView.classList.add('hidden');
    el.gameView.classList.remove('hidden');
    renderTopBar();
  }

  function sendRoomAction(payload) {
    if (app.mode !== 'online' || !app.roomCode) return Promise.resolve();
    if (app.busyAction) return Promise.resolve();
    app.busyAction = true;

    var full = Object.assign({
      clientId: app.clientId,
      name: app.playerName || 'Player'
    }, payload);

    return apiFetch('/api/rooms/' + encodeURIComponent(app.roomCode) + '/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(full)
    }).then(function (data) {
      if (data.room) applyIncomingRoom(data.room);
      return data;
    }).catch(function (err) {
      showToast(err.message || 'Action failed.', true);
      throw err;
    }).finally(function () {
      app.busyAction = false;
    });
  }

  function handleTileTap(r, c) {
    var game = getActiveGame();
    if (!game) return;
    if (game.winnerTeam !== null || game.drawReason !== null || game.pendingPromo || Engine.isVoid(r, c)) {
      return;
    }

    if (app.selected) {
      for (var i = 0; i < app.validMoves.length; i++) {
        var m = app.validMoves[i];
        if (m.r === r && m.c === c) {
          var fr = app.selected.r;
          var fc = app.selected.c;
          app.selected = null;
          app.validMoves = [];

          if (app.mode === 'offline') {
            var res = Engine.applyMove(app.offlineGame, fr, fc, r, c);
            if (!res.ok) showToast(res.error, true);
            renderAll();
          } else {
            renderBoard();
            sendRoomAction({ type: 'move', fromR: fr, fromC: fc, toR: r, toC: c }).catch(function () {
              resyncCurrentRoom();
            });
          }
          return;
        }
      }
    }

    var piece = game.board[r][c];
    if (piece && piece.player === game.turn) {
      if (!canIControlSeat(game.turn)) {
        var seat = app.room && app.room.seats[game.turn];
        if (seat) {
          showToast('Waiting for ' + seat.name + ' (' + PLAYERS[game.turn].short + ') to move.');
        } else {
          showToast('Claim ' + PLAYERS[game.turn].name + ' below to move!', true);
        }
        app.selected = null;
        app.validMoves = [];
        renderBoard();
        return;
      }

      if (app.selected && app.selected.r === r && app.selected.c === c) {
        app.selected = null;
        app.validMoves = [];
      } else {
        app.selected = { r: r, c: c };
        app.validMoves = Engine.getLegalMovesForPiece(game, r, c);
      }
    } else {
      app.selected = null;
      app.validMoves = [];
    }
    renderBoard();
  }

  function handlePromotionChoice(pieceType) {
    if (app.mode === 'offline') {
      Engine.applyPromotion(app.offlineGame, pieceType);
      renderAll();
    } else {
      sendRoomAction({ type: 'promote', pieceType: pieceType }).catch(function () {});
    }
  }

  function handleUndo() {
    if (app.mode === 'offline') {
      Engine.applyUndo(app.offlineGame);
      app.selected = null;
      app.validMoves = [];
      el.victoryModal.classList.add('hidden');
      renderAll();
    } else {
      sendRoomAction({ type: 'undo' }).catch(function () {});
    }
  }

  function handleReset() {
    if (app.mode === 'online' && !isHost()) {
      showToast('Only the room host can reset the game.', true);
      return;
    }
    el.resetModal.classList.remove('hidden');
  }

  function performReset() {
    el.resetModal.classList.add('hidden');
    el.resignModal.classList.add('hidden');
    app.pendingResignSeat = null;
    if (app.mode === 'offline') {
      app.offlineGame = Engine.createInitialState();
      app.selected = null;
      app.validMoves = [];
      app.lastEndSignature = null;
      el.victoryModal.classList.add('hidden');
      renderAll();
    } else {
      app.lastEndSignature = null;
      el.victoryModal.classList.add('hidden');
      sendRoomAction({ type: 'reset' }).catch(function () {});
    }
  }

  function openResignModal(seatIndex) {
    var game = getActiveGame();
    if (!game || game.winnerTeam !== null || game.drawReason !== null) return;
    if (!canIControlSeat(seatIndex)) {
      showToast('You can only resign a player you control.', true);
      return;
    }

    var p = PLAYERS[seatIndex];
    var mateIdx = (seatIndex + 2) % 4;
    var mate = PLAYERS[mateIdx];
    var oppTeamName = p.team === 0 ? 'Team B (Amber & Crimson)' : 'Team A (Blue & Teal)';
    var mateSeat = (app.mode === 'online' && app.room) ? app.room.seats[mateIdx] : null;
    var willTransfer =
      app.mode === 'online' &&
      app.room &&
      !app.room.freeControl &&
      game.kingAlive[mateIdx] &&
      Boolean(mateSeat && mateSeat.clientId && mateSeat.clientId !== app.clientId);

    app.pendingResignSeat = seatIndex;
    el.resignModalTitle.textContent = 'Resign ' + p.name + '?';

    if (willTransfer) {
      el.resignModalDesc.textContent =
        'Control of ' + p.name + ' will be transferred to ' + mateSeat.name + ' (' + mate.short + ').';
      el.confirmResignBtn.textContent = 'Transfer Seat';
    } else if (!game.kingAlive[mateIdx]) {
      el.resignModalDesc.textContent =
        mate.name + '\'s King is already down. Resigning will end the game and ' + oppTeamName + ' will win.';
      el.confirmResignBtn.textContent = 'Resign Game';
    } else if (mateSeat && mateSeat.clientId === app.clientId) {
      el.resignModalDesc.textContent =
        'You also control ' + mate.name + '. Resigning will end the game and ' + oppTeamName + ' will win.';
      el.confirmResignBtn.textContent = 'Resign Game';
    } else {
      el.resignModalDesc.textContent =
        'Resigning will end the game and ' + oppTeamName + ' will win.';
      el.confirmResignBtn.textContent = 'Resign Game';
    }

    el.resignModal.classList.remove('hidden');
  }

  function performResign() {
    var seatIndex = app.pendingResignSeat;
    app.pendingResignSeat = null;
    el.resignModal.classList.add('hidden');
    if (seatIndex === null || seatIndex === undefined) return;

    if (app.mode === 'offline') {
      var res = Engine.applyResign(app.offlineGame, seatIndex);
      if (!res.ok) {
        showToast(res.error || 'Could not resign.', true);
      } else {
        app.selected = null;
        app.validMoves = [];
      }
      renderAll();
    } else {
      sendRoomAction({ type: 'resign', seat: seatIndex }).then(function (data) {
        if (data && data.outcome === 'transferred' && data.transferredTo) {
          showToast('Transferred ' + PLAYERS[seatIndex].name + ' to ' + data.transferredTo + '.');
        }
      }).catch(function () {});
    }
  }

  function getShareUrl() {
    var base = app.selectedBaseUrl || window.location.origin;
    base = base.replace(/\/+$/, '');
    return base + '/?room=' + encodeURIComponent(app.roomCode || '');
  }

  function renderShareModalContent() {
    var joinUrl = getShareUrl();
    el.shareUrlBox.textContent = joinUrl;

    try {
      el.qrContainer.innerHTML = LocalQR.toSVG(joinUrl, { margin: 4 });
    } catch (e) {
      el.qrContainer.innerHTML = '<div style="color:#111;font-size:0.8rem;padding:12px;">Link too long for QR. Use Copy Link below.</div>';
    }

    if (app.serverInfo && app.serverInfo.addresses && app.serverInfo.addresses.length > 1) {
      el.adapterSelect.innerHTML = '';
      for (var i = 0; i < app.serverInfo.addresses.length; i++) {
        var addr = app.serverInfo.addresses[i];
        var opt = document.createElement('option');
        opt.value = addr.url;
        opt.textContent = addr.ip + ' (' + addr.name + ')' + (addr.preferred ? ' ★' : '');
        if (addr.url === app.selectedBaseUrl) opt.selected = true;
        el.adapterSelect.appendChild(opt);
      }
      el.adapterPickerWrap.classList.remove('hidden');
    } else {
      el.adapterPickerWrap.classList.add('hidden');
    }

    if (navigator.share) {
      el.nativeShareBtn.classList.remove('hidden');
    } else {
      el.nativeShareBtn.classList.add('hidden');
    }
  }

  function openShareModal() {
    if (app.mode !== 'online' || !app.roomCode) return;
    renderShareModalContent();
    el.shareModal.classList.remove('hidden');
    loadServerInfo();
  }

  function copyShareLink() {
    var urlText = getShareUrl();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(urlText).then(function () {
        showToast('Join link copied!');
      }).catch(function () {
        fallbackCopy(urlText);
      });
    } else {
      fallbackCopy(urlText);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    if (ok) showToast('Join link copied!');
    else showToast('Select and copy the link above.', true);
  }

  // Renderers
  function renderTopBar() {
    var inGame = app.mode !== 'lobby';
    var canAdminGame = app.mode === 'offline' || isHost();
    el.lobbyBtn.classList.toggle('hidden', !inGame);
    el.undoBtn.classList.toggle('hidden', !inGame || !canAdminGame);
    el.resetBtn.classList.toggle('hidden', !inGame || !canAdminGame);
    el.shareBtn.classList.toggle('hidden', app.mode !== 'online');

    if (app.mode === 'online' && app.roomCode) {
      el.roomChip.classList.remove('hidden', 'offline-chip');
      el.roomChipText.textContent = 'ROOM ' + app.roomCode;
      el.connDot.className = 'conn-dot' + (app.connStatus === 'reconnecting' ? ' reconnecting' : '');
    } else if (app.mode === 'offline') {
      el.roomChip.classList.remove('hidden');
      el.roomChip.classList.add('offline-chip');
      el.roomChipText.textContent = 'PASS & PLAY';
      el.connDot.className = 'conn-dot offline';
    } else {
      el.roomChip.classList.add('hidden');
    }
  }

  function renderBoard() {
    var game = getActiveGame();
    if (!game) return;

    var checkInfo = Engine.getCheckAlerts(game);
    var checkedKings = checkInfo.checkedKings;

    var moveMap = {};
    for (var i = 0; i < app.validMoves.length; i++) {
      var mv = app.validMoves[i];
      moveMap[mv.r + ',' + mv.c] = mv;
    }

    var frag = document.createDocumentFragment();
    for (var vr = 0; vr < BOARD_SIZE; vr++) {
      for (var vc = 0; vc < BOARD_SIZE; vc++) {
        var mapped = Engine.rotateCW(vr, vc, app.viewRotation);
        var r = mapped[0];
        var c = mapped[1];

        var tile = document.createElement('div');
        tile.dataset.r = String(r);
        tile.dataset.c = String(c);

        if (Engine.isVoid(r, c)) {
          tile.className = 'tile void';
          frag.appendChild(tile);
          continue;
        }

        var isLight = (r + c) % 2 === 0;
        var cls = 'tile ' + (isLight ? 'light' : 'dark');

        if (app.selected && app.selected.r === r && app.selected.c === c) {
          cls += ' selected';
        }
        if (game.lastMove) {
          if (game.lastMove.fromR === r && game.lastMove.fromC === c) cls += ' last-from';
          if (game.lastMove.toR === r && game.lastMove.toC === c) cls += ' last-to';
        }
        if (checkedKings[r + ',' + c]) {
          cls += ' king-check';
        }
        tile.className = cls;

        if (vc === 0) {
          var rl = document.createElement('span');
          rl.className = 'coord-label coord-rank';
          rl.textContent = String(BOARD_SIZE - r);
          tile.appendChild(rl);
        }
        if (vr === BOARD_SIZE - 1) {
          var fl = document.createElement('span');
          fl.className = 'coord-label coord-file';
          fl.textContent = FILES[c];
          tile.appendChild(fl);
        }

        var piece = game.board[r][c];
        if (piece) {
          tile.insertAdjacentHTML('beforeend', getPieceSVG(piece.type, piece.player, 'piece-svg'));
        }

        var move = moveMap[r + ',' + c];
        if (move) {
          var ind = document.createElement('div');
          if (move.enPassant) {
            ind.className = 'ep-ring';
            ind.textContent = 'e.p.';
          } else if (move.capture) {
            ind.className = 'capture-ring';
          } else {
            ind.className = 'move-dot';
          }
          tile.appendChild(ind);
        }

        frag.appendChild(tile);
      }
    }

    el.chessBoard.innerHTML = '';
    el.chessBoard.appendChild(frag);
    el.autoOrientBtn.textContent = 'Auto-Orient: ' + (app.autoOrient ? 'On' : 'Off');
    renderStatus(checkInfo.alerts);
  }

  function renderStatus(alerts) {
    var game = getActiveGame();
    if (!game) return;

    var cur = PLAYERS[game.turn];
    el.turnDot.style.backgroundColor = cur.color;
    el.turnDot.style.color = cur.color;

    var myTurn = isMyTurn() && app.mode === 'online' && app.room && !app.room.freeControl;
    el.statusBanner.classList.toggle('your-turn', myTurn);

    if (game.winnerTeam !== null) {
      var winName = game.winnerTeam === 0 ? 'Team A (Blue & Teal)' : 'Team B (Amber & Crimson)';
      el.turnText.textContent = winName + ' Wins!';
    } else if (game.drawReason !== null) {
      el.turnText.textContent = 'DRAW — ' + game.drawReason;
    } else if (game.pendingPromo) {
      var pp = PLAYERS[game.pendingPromo.player];
      el.turnText.textContent = 'Waiting for ' + pp.name + ' to promote pawn…';
    } else {
      var holderSuffix = '';
      if (app.mode === 'online' && app.room && app.room.seats[game.turn]) {
        holderSuffix = ' · ' + app.room.seats[game.turn].name;
      }
      el.turnText.textContent = cur.name + ' (' + cur.teamName + ')' + holderSuffix + ' to move';
    }

    el.alertBadges.innerHTML = '';

    if (myTurn && !game.pendingPromo) {
      var ytSpan = document.createElement('span');
      ytSpan.className = 'badge badge-your-turn';
      ytSpan.textContent = 'YOUR TURN';
      el.alertBadges.appendChild(ytSpan);
    }

    if (game.pendingPromo) {
      var prSpan = document.createElement('span');
      prSpan.className = 'badge badge-promo';
      prSpan.textContent = 'PROMOTING';
      el.alertBadges.appendChild(prSpan);
    }

    if (game.drawReason !== null) {
      var dSpan = document.createElement('span');
      dSpan.className = 'badge badge-draw';
      dSpan.textContent = 'DRAW';
      el.alertBadges.appendChild(dSpan);
    } else if (game.winnerTeam === null) {
      if (Engine.isKingInCheck(game, game.turn) && !Engine.hasAnySafeMove(game, game.turn)) {
        var incSpan = document.createElement('span');
        incSpan.className = 'badge badge-mate';
        incSpan.textContent = 'CHECKMATE (UNFROZEN) — PLAY ANY MOVE';
        el.alertBadges.appendChild(incSpan);
      }
      for (var i = 0; i < alerts.length; i++) {
        var span = document.createElement('span');
        span.className = 'badge ' + alerts[i].cls;
        span.textContent = alerts[i].text;
        el.alertBadges.appendChild(span);
      }
    }

    var repCount = typeof game.repetitionCount === 'number'
      ? game.repetitionCount
      : ((game.positionCounts && Engine.getPositionKey) ? (game.positionCounts[Engine.getPositionKey(game)] || 1) : 1);
    if (game.winnerTeam === null && game.drawReason === null && repCount >= 2) {
      var repSpan = document.createElement('span');
      repSpan.className = 'progress-counter warn';
      repSpan.title = 'Same board position repeated (draw at 3)';
      repSpan.textContent = 'Repeat: ' + repCount + ' / 3';
      el.alertBadges.appendChild(repSpan);
    }
  }

  function renderPlayers() {
    var game = getActiveGame();
    if (!game) return;

    var online = app.mode === 'online' && app.room;
    el.identityRow.classList.toggle('hidden', !online);
    el.onlineCountBadge.classList.toggle('hidden', !online);

    if (online) {
      el.onlineCountBadge.textContent = app.room.onlineCount + ' online';
    }

    // Match the 2x2 grid positions (TL, TR, BL, BR) to the current board rotation
    var rot = app.viewRotation;
    var visualOrder = [
      (rot + 1) % 4, // Top-Left
      (rot + 2) % 4, // Top-Right
      rot % 4,       // Bottom-Left
      (rot + 3) % 4  // Bottom-Right
    ];
    var visualCorners = ['TL', 'TR', 'BL', 'BR'];

    el.playersGrid.innerHTML = '';
    for (var i = 0; i < visualOrder.length; i++) {
      (function (p, cornerLabel) {
        var card = document.createElement('div');
        var isActive = game.turn === p.id && game.winnerTeam === null && game.drawReason === null;
        var seat = online ? app.room.seats[p.id] : null;
        var isMine = Boolean(seat && seat.clientId === app.clientId);

        card.className = 'player-card' + (isActive ? ' active' : '') + (isMine ? ' mine' : '');

        var head = document.createElement('div');
        head.className = 'player-head';
        head.innerHTML =
          '<div class="player-name"><span class="swatch" style="background:' + p.color + ';"></span>' + p.name + '</div>' +
          '<span class="team-tag">' + p.teamName + ' · ' + cornerLabel + '</span>';
        card.appendChild(head);

        if (online) {
          var seatRow = document.createElement('div');
          seatRow.className = 'seat-holder';

          var left = document.createElement('div');
          left.className = 'seat-holder-name';
          if (seat) {
            var dot = document.createElement('span');
            dot.className = 'presence-dot' + (seat.online ? '' : ' away');
            dot.title = seat.online ? 'Online' : 'Offline';
            left.appendChild(dot);

            var nm = document.createElement('span');
            nm.textContent = seat.name;
            left.appendChild(nm);

            if (isMine) {
              var you = document.createElement('span');
              you.className = 'you-tag';
              you.textContent = 'YOU';
              left.appendChild(you);
            }
          } else {
            var openLbl = document.createElement('span');
            openLbl.className = 'open-seat-label';
            openLbl.textContent = 'Open seat';
            left.appendChild(openLbl);
          }
          seatRow.appendChild(left);

          var actionBtn = document.createElement('button');
          actionBtn.type = 'button';
          actionBtn.className = 'btn seat-btn';

          if (isMine) {
            actionBtn.textContent = 'Leave';
            actionBtn.addEventListener('click', function () {
              sendRoomAction({ type: 'release_seat', seat: p.id }).catch(function () {});
            });
            seatRow.appendChild(actionBtn);
          } else if (!seat || !seat.online) {
            actionBtn.className = 'btn btn-primary seat-btn';
            actionBtn.textContent = seat ? 'Take Over' : 'Claim';
            actionBtn.addEventListener('click', function () {
              sendRoomAction({ type: 'claim_seat', seat: p.id }).then(function () {
                showToast('Claimed ' + p.name + '!');
              }).catch(function () {});
            });
            seatRow.appendChild(actionBtn);
          } else if (isHost()) {
            actionBtn.textContent = 'Vacate';
            actionBtn.addEventListener('click', function () {
              sendRoomAction({ type: 'release_seat', seat: p.id }).catch(function () {});
            });
            seatRow.appendChild(actionBtn);
          }

          card.appendChild(seatRow);
        }

        var pieceCount = Engine.countPlayerPieces(game, p.id);
        var statusEl = document.createElement('div');
        if (pieceCount === 0) {
          statusEl.className = 'no-pieces-badge';
          statusEl.textContent = 'NO PIECES — TURN SKIPPED';
        } else if (game.kingAlive[p.id]) {
          statusEl.className = 'alive-badge';
          statusEl.textContent = 'King Active · ' + pieceCount + ' pcs';
        } else {
          statusEl.className = 'toppled-badge';
          statusEl.textContent = 'KING TOPPLED — STILL ACTIVE (' + pieceCount + ' pcs)';
        }
        card.appendChild(statusEl);

        var capsRow = document.createElement('div');
        capsRow.className = 'captured-row';
        var caps = game.captured[p.id] || [];
        var capsHtml = '';
        for (var j = 0; j < caps.length; j++) {
          capsHtml += '<span class="cap-icon">' + getPieceSVG(caps[j].type, caps[j].player) + '</span>';
        }
        capsRow.innerHTML = capsHtml;
        card.appendChild(capsRow);

        var gameOngoing = game.winnerTeam === null && game.drawReason === null;
        if (gameOngoing && canIControlSeat(p.id)) {
          var resignRow = document.createElement('div');
          resignRow.className = 'player-card-actions';
          var resignBtn = document.createElement('button');
          resignBtn.type = 'button';
          resignBtn.className = 'btn btn-danger seat-btn resign-btn';
          resignBtn.textContent = 'Resign';
          resignBtn.addEventListener('click', function () {
            openResignModal(p.id);
          });
          resignRow.appendChild(resignBtn);
          card.appendChild(resignRow);
        }

        el.playersGrid.appendChild(card);
      })(PLAYERS[visualOrder[i]], visualCorners[i]);
    }
  }

  function renderHistory() {
    var game = getActiveGame();
    if (!game) return;

    el.historyList.innerHTML = '';
    var logs = game.logs || [];
    var limit = Math.min(logs.length, 45);
    for (var i = 0; i < limit; i++) {
      var item = document.createElement('div');
      item.className = 'history-item';
      item.style.borderLeftColor = logs[i].color;
      item.textContent = logs[i].text;
      el.historyList.appendChild(item);
    }

    var canUndo = (app.mode === 'offline')
      ? (game.history.length > 0 && !game.pendingPromo)
      : Boolean(game.canUndo);
    el.undoBtn.disabled = !canUndo;
  }

  function renderModals() {
    var game = getActiveGame();
    if (!game) return;

    // Promotion modal: show ONLY to player who controls the promoting pawn
    if (game.pendingPromo && canIControlSeat(game.pendingPromo.player)) {
      var pIdx = game.pendingPromo.player;
      el.promoGrid.innerHTML = '';
      var choices = [
        { type: 'Q', label: 'Queen' },
        { type: 'R', label: 'Rook' },
        { type: 'B', label: 'Bishop' },
        { type: 'N', label: 'Knight' }
      ];
      for (var i = 0; i < choices.length; i++) {
        (function (ch) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'promo-btn';
          btn.innerHTML = getPieceSVG(ch.type, pIdx) + '<span>' + ch.label + '</span>';
          btn.addEventListener('click', function () {
            handlePromotionChoice(ch.type);
          });
          el.promoGrid.appendChild(btn);
        })(choices[i]);
      }
      el.promoModal.classList.remove('hidden');
    } else {
      el.promoModal.classList.add('hidden');
    }

    // Victory / Draw modal
    var endSig = null;
    if (game.winnerTeam !== null) {
      endSig = 'W:' + game.winnerTeam + ':' + (game.historyLength || (game.history && game.history.length) || 0);
      var teamName = game.winnerTeam === 0 ? 'Team A (Blue & Teal)' : 'Team B (Amber & Crimson)';
      el.victoryTitle.textContent = teamName + ' Wins!';
      el.victoryDesc.textContent = game.winReason || 'Both opposing Kings have been toppled.';
    } else if (game.drawReason !== null) {
      endSig = 'D:' + game.drawReason + ':' + (game.historyLength || (game.history && game.history.length) || 0);
      el.victoryTitle.textContent = 'Draw!';
      el.victoryDesc.textContent = game.drawReason;
    }

    if (endSig) {
      el.resignModal.classList.add('hidden');
      app.pendingResignSeat = null;
    }

    var canResetNow = app.mode === 'offline' || isHost();
    el.playAgainBtn.classList.toggle('hidden', !canResetNow);

    if (endSig) {
      if (app.lastEndSignature !== endSig) {
        app.lastEndSignature = endSig;
        el.victoryModal.classList.remove('hidden');
      }
    } else {
      app.lastEndSignature = null;
      el.victoryModal.classList.add('hidden');
    }
  }

  function renderAll() {
    renderTopBar();
    renderBoard();
    renderPlayers();
    renderHistory();
    renderModals();
  }

  document.addEventListener('DOMContentLoaded', function () {
    el = {
      roomChip: document.getElementById('roomChip'),
      connDot: document.getElementById('connDot'),
      roomChipText: document.getElementById('roomChipText'),
      shareBtn: document.getElementById('shareBtn'),
      lobbyBtn: document.getElementById('lobbyBtn'),
      undoBtn: document.getElementById('undoBtn'),
      resetBtn: document.getElementById('resetBtn'),

      lobbyView: document.getElementById('lobbyView'),
      lobbyNameInput: document.getElementById('lobbyNameInput'),
      createRoomBtn: document.getElementById('createRoomBtn'),
      joinRoomForm: document.getElementById('joinRoomForm'),
      joinCodeInput: document.getElementById('joinCodeInput'),
      lanBanner: document.getElementById('lanBanner'),
      lanBannerUrl: document.getElementById('lanBannerUrl'),
      serverMetaNote: document.getElementById('serverMetaNote'),
      refreshRoomsBtn: document.getElementById('refreshRoomsBtn'),
      activeRoomsList: document.getElementById('activeRoomsList'),
      passPlayBtn: document.getElementById('passPlayBtn'),

      gameView: document.getElementById('gameView'),
      serverPausedBanner: document.getElementById('serverPausedBanner'),
      serverPausedMsg: document.getElementById('serverPausedMsg'),
      reconnectRoomBtn: document.getElementById('reconnectRoomBtn'),
      statusBanner: document.getElementById('statusBanner'),
      turnDot: document.getElementById('turnDot'),
      turnText: document.getElementById('turnText'),
      alertBadges: document.getElementById('alertBadges'),
      chessBoard: document.getElementById('chessBoard'),
      autoOrientBtn: document.getElementById('autoOrientBtn'),
      rotateBoardBtn: document.getElementById('rotateBoardBtn'),

      onlineCountBadge: document.getElementById('onlineCountBadge'),
      playersGrid: document.getElementById('playersGrid'),
      identityRow: document.getElementById('identityRow'),
      inGameNameInput: document.getElementById('inGameNameInput'),
      saveNameBtn: document.getElementById('saveNameBtn'),
      historyList: document.getElementById('historyList'),

      shareModal: document.getElementById('shareModal'),
      qrContainer: document.getElementById('qrContainer'),
      shareUrlBox: document.getElementById('shareUrlBox'),
      adapterPickerWrap: document.getElementById('adapterPickerWrap'),
      adapterSelect: document.getElementById('adapterSelect'),
      copyLinkBtn: document.getElementById('copyLinkBtn'),
      nativeShareBtn: document.getElementById('nativeShareBtn'),
      closeShareBtn: document.getElementById('closeShareBtn'),

      resetModal: document.getElementById('resetModal'),
      cancelResetBtn: document.getElementById('cancelResetBtn'),
      confirmResetBtn: document.getElementById('confirmResetBtn'),

      resignModal: document.getElementById('resignModal'),
      resignModalTitle: document.getElementById('resignModalTitle'),
      resignModalDesc: document.getElementById('resignModalDesc'),
      cancelResignBtn: document.getElementById('cancelResignBtn'),
      confirmResignBtn: document.getElementById('confirmResignBtn'),

      promoModal: document.getElementById('promoModal'),
      promoGrid: document.getElementById('promoGrid'),
      victoryModal: document.getElementById('victoryModal'),
      victoryTitle: document.getElementById('victoryTitle'),
      victoryDesc: document.getElementById('victoryDesc'),
      playAgainBtn: document.getElementById('playAgainBtn'),
      dismissVictoryBtn: document.getElementById('dismissVictoryBtn'),
      toast: document.getElementById('toast')
    };

    el.lobbyNameInput.value = app.playerName;
    el.inGameNameInput.value = app.playerName;

    // Board taps
    el.chessBoard.addEventListener('click', function (e) {
      var tile = e.target.closest('.tile');
      if (!tile || !el.chessBoard.contains(tile)) return;
      var r = parseInt(tile.dataset.r, 10);
      var c = parseInt(tile.dataset.c, 10);
      if (!isNaN(r) && !isNaN(c)) {
        handleTileTap(r, c);
      }
    });

    // Lobby events
    el.createRoomBtn.addEventListener('click', createOnlineRoom);
    el.joinRoomForm.addEventListener('submit', function (e) {
      e.preventDefault();
      enterOnlineRoom(el.joinCodeInput.value, false);
    });
    el.refreshRoomsBtn.addEventListener('click', loadActiveRooms);
    el.passPlayBtn.addEventListener('click', startOfflinePassAndPlay);

    // Top bar events
    el.shareBtn.addEventListener('click', openShareModal);
    el.lobbyBtn.addEventListener('click', returnToLobby);
    el.undoBtn.addEventListener('click', handleUndo);
    el.resetBtn.addEventListener('click', handleReset);
    el.reconnectRoomBtn.addEventListener('click', function () {
      if (!app.roomCode) return;
      showToast('Reconnecting to room ' + app.roomCode + '...');
      resyncCurrentRoom();
    });

    // Board view orientation
    el.rotateBoardBtn.addEventListener('click', function () {
      app.autoOrient = false;
      app.viewRotation = (app.viewRotation + 1) % 4;
      renderBoard();
      renderPlayers();
    });

    el.autoOrientBtn.addEventListener('click', function () {
      app.autoOrient = !app.autoOrient;
      updateAutoOrientation();
      renderBoard();
      renderPlayers();
    });

    // Name save in-game
    el.saveNameBtn.addEventListener('click', function () {
      var val = el.inGameNameInput.value.trim();
      if (!val) {
        showToast('Please enter a name.', true);
        return;
      }
      app.playerName = val;
      saveNameLocal(val);
      el.lobbyNameInput.value = val;
      sendRoomAction({ type: 'set_name', name: val }).then(function () {
        showToast('Name updated to ' + val);
      }).catch(function () {});
    });

    // Share modal events
    el.copyLinkBtn.addEventListener('click', copyShareLink);
    el.nativeShareBtn.addEventListener('click', function () {
      if (!navigator.share) return;
      navigator.share({
        title: '4-Player 2v2 Corner Chess',
        text: 'Join my Corner Chess game (Room ' + app.roomCode + ')',
        url: getShareUrl()
      }).catch(function () {});
    });
    el.adapterSelect.addEventListener('change', function () {
      app.selectedBaseUrl = el.adapterSelect.value;
      renderShareModalContent();
    });
    el.closeShareBtn.addEventListener('click', function () {
      el.shareModal.classList.add('hidden');
    });
    el.shareModal.addEventListener('click', function (e) {
      if (e.target === el.shareModal) el.shareModal.classList.add('hidden');
    });

    // Reset confirmation modal events
    el.cancelResetBtn.addEventListener('click', function () {
      el.resetModal.classList.add('hidden');
    });
    el.confirmResetBtn.addEventListener('click', performReset);
    el.resetModal.addEventListener('click', function (e) {
      if (e.target === el.resetModal) el.resetModal.classList.add('hidden');
    });

    // Resign confirmation modal events
    el.cancelResignBtn.addEventListener('click', function () {
      el.resignModal.classList.add('hidden');
      app.pendingResignSeat = null;
    });
    el.confirmResignBtn.addEventListener('click', performResign);
    el.resignModal.addEventListener('click', function (e) {
      if (e.target === el.resignModal) {
        el.resignModal.classList.add('hidden');
        app.pendingResignSeat = null;
      }
    });

    // Victory modal events
    el.playAgainBtn.addEventListener('click', performReset);
    el.dismissVictoryBtn.addEventListener('click', function () {
      el.victoryModal.classList.add('hidden');
    });

    // Mobile wake / reconnect hooks (crucial for iOS Safari & Android Chrome)
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        if (app.mode === 'online') resyncCurrentRoom();
        else if (app.mode === 'lobby') loadActiveRooms();
      }
    });
    window.addEventListener('online', function () {
      if (app.mode === 'online') resyncCurrentRoom();
    });

    // Initial boot: check ?room=XXXX query parameter
    loadServerInfo();
    var params = new URLSearchParams(window.location.search);
    var roomParam = params.get('room');
    if (roomParam) {
      enterOnlineRoom(roomParam, false);
    } else {
      showLobbyView();
      loadActiveRooms();
    }
  });
})();
