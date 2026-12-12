(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CornerChessEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var BOARD_SIZE = 12;
  var FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];
  var PROMO_TYPES = ['Q', 'R', 'B', 'N'];

  var PLAYERS = [
    {
      id: 0,
      name: 'P1 Blue',
      short: 'Blue',
      corner: 'BL',
      team: 0,
      teamName: 'Team A',
      color: '#3b82f6',
      stroke: '#0f172a',
      vertDir: [-1, 0],
      horizDir: [0, 1],
      promoRow: 0,
      promoCol: 11
    },
    {
      id: 1,
      name: 'P2 Amber',
      short: 'Amber',
      corner: 'TL',
      team: 1,
      teamName: 'Team B',
      color: '#f59e0b',
      stroke: '#0f172a',
      vertDir: [1, 0],
      horizDir: [0, 1],
      promoRow: 11,
      promoCol: 11
    },
    {
      id: 2,
      name: 'P3 Teal',
      short: 'Teal',
      corner: 'TR',
      team: 0,
      teamName: 'Team A',
      color: '#14b8a6',
      stroke: '#0f172a',
      vertDir: [1, 0],
      horizDir: [0, -1],
      promoRow: 11,
      promoCol: 0
    },
    {
      id: 3,
      name: 'P4 Crimson',
      short: 'Crimson',
      corner: 'BR',
      team: 1,
      teamName: 'Team B',
      color: '#f43f5e',
      stroke: '#0f172a',
      vertDir: [-1, 0],
      horizDir: [0, -1],
      promoRow: 0,
      promoCol: 0
    }
  ];

  // Asymmetric Bottom-Left 4x4 setup (1 Light + 1 Dark Bishop per player)
  var BASE_LAYOUT = [
    [8, 0, 'P'],  [8, 1, 'P'],  [8, 2, 'P'],  [8, 3, 'P'],
    [9, 0, 'B'],  [9, 1, 'N'],  [9, 2, 'P'],  [9, 3, 'P'],
    [10, 0, 'R'], [10, 1, 'Q'], [10, 2, 'B'], [10, 3, 'P'],
    [11, 0, 'K'], [11, 1, 'R'], [11, 2, 'N'], [11, 3, 'P']
  ];

  function inBounds(r, c) {
    return r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE;
  }

  function isVoid(r, c) {
    return (r === 5 || r === 6) && (c === 5 || c === 6);
  }

  function coordName(r, c) {
    return FILES[c] + String(BOARD_SIZE - r);
  }

  // 90-degree clockwise rotation: (r, c) -> (c, 11 - r)
  function rotateCW(r, c, times) {
    var rr = r;
    var cc = c;
    var steps = ((times % 4) + 4) % 4;
    for (var i = 0; i < steps; i++) {
      var nextR = cc;
      var nextC = BOARD_SIZE - 1 - rr;
      rr = nextR;
      cc = nextC;
    }
    return [rr, cc];
  }

  function createInitialState() {
    var board = [];
    for (var r = 0; r < BOARD_SIZE; r++) {
      var row = [];
      for (var c = 0; c < BOARD_SIZE; c++) {
        row.push(null);
      }
      board.push(row);
    }

    for (var p = 0; p < 4; p++) {
      for (var i = 0; i < BASE_LAYOUT.length; i++) {
        var item = BASE_LAYOUT[i];
        var pos = rotateCW(item[0], item[1], p);
        board[pos[0]][pos[1]] = {
          type: item[2],
          player: p,
          team: PLAYERS[p].team,
          hasMoved: false,
          lockedAxis: null
        };
      }
    }

    var initialState = {
      board: board,
      turn: 0,
      kingAlive: [true, true, true, true],
      checkmateSkipUsed: [false, false, false, false],
      enPassant: [null, null, null, null],
      captured: [[], [], [], []],
      lastMove: null,
      winnerTeam: null,
      winReason: null,
      drawReason: null,
      positionCounts: {},
      history: [],
      logs: [],
      pendingPromo: null
    };
    recordPosition(initialState);
    return initialState;
  }

  function clonePositionCounts(counts) {
    var copy = {};
    if (!counts || typeof counts !== 'object') return copy;
    var keys = Object.keys(counts);
    for (var i = 0; i < keys.length; i++) {
      copy[keys[i]] = counts[keys[i]];
    }
    return copy;
  }

  function getPositionKey(state) {
    var parts = [String(state.turn)];
    parts.push(
      (state.kingAlive[0] ? '1' : '0') +
      (state.kingAlive[1] ? '1' : '0') +
      (state.kingAlive[2] ? '1' : '0') +
      (state.kingAlive[3] ? '1' : '0')
    );
    var csu = state.checkmateSkipUsed || [false, false, false, false];
    parts.push(
      (csu[0] ? '1' : '0') +
      (csu[1] ? '1' : '0') +
      (csu[2] ? '1' : '0') +
      (csu[3] ? '1' : '0')
    );
    var epParts = [];
    for (var e = 0; e < 4; e++) {
      var ep = state.enPassant && state.enPassant[e];
      epParts.push(ep ? (ep.skipR + ',' + ep.skipC + ',' + ep.pawnR + ',' + ep.pawnC) : '-');
    }
    parts.push(epParts.join(';'));

    var rows = [];
    for (var r = 0; r < BOARD_SIZE; r++) {
      var rowStr = '';
      var empty = 0;
      for (var c = 0; c < BOARD_SIZE; c++) {
        var p = state.board[r][c];
        if (!p) {
          empty++;
        } else {
          if (empty > 0) {
            rowStr += String(empty);
            empty = 0;
          }
          rowStr += p.type + String(p.player) + (p.lockedAxis || '');
        }
      }
      if (empty > 0) rowStr += String(empty);
      rows.push(rowStr);
    }
    parts.push(rows.join('/'));
    return parts.join('|');
  }

  function recordPosition(state) {
    if (!state.positionCounts || typeof state.positionCounts !== 'object') {
      state.positionCounts = {};
    }
    var key = getPositionKey(state);
    var nextCount = (state.positionCounts[key] || 0) + 1;
    state.positionCounts[key] = nextCount;
    return nextCount;
  }

  function snapshotState(state) {
    return JSON.stringify({
      board: state.board,
      turn: state.turn,
      kingAlive: state.kingAlive,
      checkmateSkipUsed: state.checkmateSkipUsed || [false, false, false, false],
      enPassant: state.enPassant,
      captured: state.captured,
      lastMove: state.lastMove,
      winnerTeam: state.winnerTeam,
      winReason: state.winReason || null,
      drawReason: state.drawReason,
      positionCounts: clonePositionCounts(state.positionCounts),
      logs: state.logs
    });
  }

  function serializePublicState(state) {
    var curKey = getPositionKey(state);
    var repCount = (state.positionCounts && state.positionCounts[curKey]) || 1;
    return {
      board: state.board,
      turn: state.turn,
      kingAlive: state.kingAlive,
      checkmateSkipUsed: state.checkmateSkipUsed || [false, false, false, false],
      enPassant: state.enPassant,
      captured: state.captured,
      lastMove: state.lastMove,
      winnerTeam: state.winnerTeam,
      winReason: state.winReason || null,
      drawReason: state.drawReason,
      repetitionCount: repCount,
      logs: state.logs.slice(0, 60),
      pendingPromo: state.pendingPromo,
      canUndo: state.history.length > 0 && !state.pendingPromo,
      historyLength: state.history.length
    };
  }

  function updatePawnLockedAxis(piece, r, c) {
    if (piece.type !== 'P' || piece.lockedAxis) return;
    var pInfo = PLAYERS[piece.player];
    var vDr = pInfo.vertDir[0];
    var hDc = pInfo.horizDir[1];

    var reachedRowBand = (vDr === -1) ? (r <= 6) : (r >= 5);
    var reachedColBand = (hDc === 1) ? (c >= 5) : (c <= 6);

    if (reachedRowBand && !reachedColBand) {
      piece.lockedAxis = 'v';
    } else if (reachedColBand && !reachedRowBand) {
      piece.lockedAxis = 'h';
    }
  }

  function getAllowedPawnDirections(piece, r, c) {
    var pInfo = PLAYERS[piece.player];
    var vertDir = pInfo.vertDir;
    var horizDir = pInfo.horizDir;

    if (piece.lockedAxis === 'v') {
      return [vertDir];
    }
    if (piece.lockedAxis === 'h') {
      return [horizDir];
    }

    var vDr = vertDir[0];
    var hDc = horizDir[1];
    var reachedRowBand = (vDr === -1) ? (r <= 6) : (r >= 5);
    var reachedColBand = (hDc === 1) ? (c >= 5) : (c <= 6);

    if (reachedRowBand && !reachedColBand) {
      return [vertDir];
    }
    if (reachedColBand && !reachedRowBand) {
      return [horizDir];
    }

    return [vertDir, horizDir];
  }

  function getMovesForPiece(state, r, c, boardOverride, enPassantOverride) {
    var b = boardOverride || state.board;
    var epList = (enPassantOverride !== undefined) ? enPassantOverride : state.enPassant;
    var piece = b[r][c];
    if (!piece) return [];

    var moves = [];
    var type = piece.type;

    if (type === 'R' || type === 'B' || type === 'Q') {
      var dirs = [];
      if (type === 'R' || type === 'Q') {
        dirs.push([-1, 0], [1, 0], [0, -1], [0, 1]);
      }
      if (type === 'B' || type === 'Q') {
        dirs.push([-1, -1], [-1, 1], [1, -1], [1, 1]);
      }
      for (var d = 0; d < dirs.length; d++) {
        var dr = dirs[d][0];
        var dc = dirs[d][1];
        var step = 1;
        while (true) {
          var nr = r + dr * step;
          var nc = c + dc * step;
          if (!inBounds(nr, nc) || isVoid(nr, nc)) break;
          var target = b[nr][nc];
          if (!target) {
            moves.push({ r: nr, c: nc, capture: false });
          } else {
            if (target.team !== piece.team) {
              moves.push({ r: nr, c: nc, capture: true });
            }
            break;
          }
          step++;
        }
      }
    } else if (type === 'N') {
      var jumps = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2],
        [1, -2],  [1, 2],  [2, -1],  [2, 1]
      ];
      for (var j = 0; j < jumps.length; j++) {
        var jr = r + jumps[j][0];
        var jc = c + jumps[j][1];
        if (!inBounds(jr, jc) || isVoid(jr, jc)) continue;
        var jt = b[jr][jc];
        if (!jt) {
          moves.push({ r: jr, c: jc, capture: false });
        } else if (jt.team !== piece.team) {
          moves.push({ r: jr, c: jc, capture: true });
        }
      }
    } else if (type === 'K') {
      for (var kr = -1; kr <= 1; kr++) {
        for (var kc = -1; kc <= 1; kc++) {
          if (kr === 0 && kc === 0) continue;
          var tr = r + kr;
          var tc = c + kc;
          if (!inBounds(tr, tc) || isVoid(tr, tc)) continue;
          var kt = b[tr][tc];
          if (!kt) {
            moves.push({ r: tr, c: tc, capture: false });
          } else if (kt.team !== piece.team) {
            moves.push({ r: tr, c: tc, capture: true });
          }
        }
      }
    } else if (type === 'P') {
      var forwardDirs = getAllowedPawnDirections(piece, r, c);

      for (var f = 0; f < forwardDirs.length; f++) {
        var fdr = forwardDirs[f][0];
        var fdc = forwardDirs[f][1];
        var fr1 = r + fdr;
        var fc1 = c + fdc;
        if (inBounds(fr1, fc1) && !isVoid(fr1, fc1) && !b[fr1][fc1]) {
          moves.push({ r: fr1, c: fc1, capture: false });
          if (!piece.hasMoved) {
            var fr2 = r + fdr * 2;
            var fc2 = c + fdc * 2;
            if (inBounds(fr2, fc2) && !isVoid(fr2, fc2) && !b[fr2][fc2]) {
              moves.push({ r: fr2, c: fc2, capture: false, doubleStep: true });
            }
          }
        }
      }

      var capDirs = [];
      var seenCap = {};
      for (var fd = 0; fd < forwardDirs.length; fd++) {
        var dR = forwardDirs[fd][0];
        var dC = forwardDirs[fd][1];
        var candidates = (dR !== 0)
          ? [[dR, -1], [dR, 1]]
          : [[-1, dC], [1, dC]];
        for (var ci = 0; ci < candidates.length; ci++) {
          var key = candidates[ci][0] + ',' + candidates[ci][1];
          if (!seenCap[key]) {
            seenCap[key] = true;
            capDirs.push(candidates[ci]);
          }
        }
      }

      for (var k = 0; k < capDirs.length; k++) {
        var cr = r + capDirs[k][0];
        var cc = c + capDirs[k][1];
        if (!inBounds(cr, cc) || isVoid(cr, cc)) continue;
        var ct = b[cr][cc];
        if (ct && ct.team !== piece.team) {
          moves.push({ r: cr, c: cc, capture: true });
        } else if (!ct && epList) {
          for (var e = 0; e < epList.length; e++) {
            var ep = epList[e];
            if (ep && ep.team !== piece.team && ep.skipR === cr && ep.skipC === cc) {
              var epPawn = b[ep.pawnR][ep.pawnC];
              if (epPawn && epPawn.type === 'P' && epPawn.player === ep.player) {
                moves.push({
                  r: cr,
                  c: cc,
                  capture: true,
                  enPassant: true,
                  epTargetR: ep.pawnR,
                  epTargetC: ep.pawnC,
                  epPlayer: ep.player
                });
              }
            }
          }
        }
      }
    }

    return moves;
  }

  function countPlayerPieces(state, playerIndex, boardOverride) {
    var b = boardOverride || state.board;
    var count = 0;
    for (var r = 0; r < BOARD_SIZE; r++) {
      for (var c = 0; c < BOARD_SIZE; c++) {
        if (b[r][c] && b[r][c].player === playerIndex) {
          count++;
        }
      }
    }
    return count;
  }

  function isInsufficientMatingMaterial(board) {
    var teamMinors = [0, 0];
    for (var r = 0; r < BOARD_SIZE; r++) {
      for (var c = 0; c < BOARD_SIZE; c++) {
        var p = board[r][c];
        if (!p) continue;
        if (p.type === 'P' || p.type === 'Q' || p.type === 'R') {
          return false;
        }
        if (p.type === 'B' || p.type === 'N') {
          teamMinors[p.team]++;
          if (teamMinors[p.team] > 1) {
            return false;
          }
        }
      }
    }
    return true;
  }

  function findKing(playerIndex, board) {
    for (var r = 0; r < BOARD_SIZE; r++) {
      for (var c = 0; c < BOARD_SIZE; c++) {
        var p = board[r][c];
        if (p && p.type === 'K' && p.player === playerIndex) {
          return { r: r, c: c };
        }
      }
    }
    return null;
  }

  function isSquareAttackedByTeam(state, r, c, attackingTeam, boardOverride) {
    var b = boardOverride || state.board;
    for (var rr = 0; rr < BOARD_SIZE; rr++) {
      for (var cc = 0; cc < BOARD_SIZE; cc++) {
        var p = b[rr][cc];
        if (p && p.team === attackingTeam) {
          var moves = getMovesForPiece(state, rr, cc, b, null);
          for (var i = 0; i < moves.length; i++) {
            if (moves[i].r === r && moves[i].c === c) {
              return true;
            }
          }
        }
      }
    }
    return false;
  }

  function isKingInCheck(state, playerIndex, boardOverride) {
    if (!state.kingAlive[playerIndex]) return false;
    var b = boardOverride || state.board;
    var kPos = findKing(playerIndex, b);
    if (!kPos) return false;
    var enemyTeam = 1 - PLAYERS[playerIndex].team;
    return isSquareAttackedByTeam(state, kPos.r, kPos.c, enemyTeam, b);
  }

  function cloneBoard(board) {
    var copy = [];
    for (var r = 0; r < BOARD_SIZE; r++) {
      var row = [];
      for (var c = 0; c < BOARD_SIZE; c++) {
        var cell = board[r][c];
        row.push(cell ? {
          type: cell.type,
          player: cell.player,
          team: cell.team,
          hasMoved: cell.hasMoved,
          lockedAxis: cell.lockedAxis || null
        } : null);
      }
      copy.push(row);
    }
    return copy;
  }

  function simulateMoveLeavesKingInCheck(state, fr, fc, move, playerIndex, board) {
    if (!state.kingAlive[playerIndex]) return false;
    var sim = cloneBoard(board);
    sim[move.r][move.c] = sim[fr][fc];
    sim[fr][fc] = null;
    if (move.enPassant) {
      sim[move.epTargetR][move.epTargetC] = null;
    }
    var kPos = findKing(playerIndex, sim);
    if (!kPos) return false;
    var enemyTeam = 1 - PLAYERS[playerIndex].team;
    return isSquareAttackedByTeam(state, kPos.r, kPos.c, enemyTeam, sim);
  }

  function getSafeMovesForPiece(state, r, c, boardOverride, enPassantOverride) {
    var b = boardOverride || state.board;
    var ep = (enPassantOverride !== undefined) ? enPassantOverride : state.enPassant;
    var piece = b[r][c];
    if (!piece) return [];
    var pseudo = getMovesForPiece(state, r, c, b, ep);
    if (!state.kingAlive[piece.player]) return pseudo;

    var safe = [];
    for (var i = 0; i < pseudo.length; i++) {
      if (!simulateMoveLeavesKingInCheck(state, r, c, pseudo[i], piece.player, b)) {
        safe.push(pseudo[i]);
      }
    }
    return safe;
  }

  function hasAnySafeMove(state, playerIndex, boardOverride, enPassantOverride) {
    var b = boardOverride || state.board;
    var ep = (enPassantOverride !== undefined) ? enPassantOverride : state.enPassant;
    for (var r = 0; r < BOARD_SIZE; r++) {
      for (var c = 0; c < BOARD_SIZE; c++) {
        var p = b[r][c];
        if (p && p.player === playerIndex) {
          if (getSafeMovesForPiece(state, r, c, b, ep).length > 0) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function hasAnyPseudoMove(state, playerIndex, boardOverride, enPassantOverride) {
    var b = boardOverride || state.board;
    var ep = (enPassantOverride !== undefined) ? enPassantOverride : state.enPassant;
    for (var r = 0; r < BOARD_SIZE; r++) {
      for (var c = 0; c < BOARD_SIZE; c++) {
        var p = b[r][c];
        if (p && p.player === playerIndex) {
          if (getMovesForPiece(state, r, c, b, ep).length > 0) {
            return true;
          }
        }
      }
    }
    return false;
  }

  function getLegalMovesForPiece(state, r, c, boardOverride, enPassantOverride) {
    var b = boardOverride || state.board;
    var ep = (enPassantOverride !== undefined) ? enPassantOverride : state.enPassant;
    var piece = b[r][c];
    if (!piece) return [];
    var safe = getSafeMovesForPiece(state, r, c, b, ep);
    if (safe.length > 0) return safe;

    if (isKingInCheck(state, piece.player, b) && !hasAnySafeMove(state, piece.player, b, ep)) {
      return getMovesForPiece(state, r, c, b, ep);
    }
    return [];
  }

  function isPlayerInCheckmate(state, playerIndex) {
    return Boolean(
      state.kingAlive[playerIndex] &&
      isKingInCheck(state, playerIndex, state.board) &&
      !hasAnySafeMove(state, playerIndex, state.board, state.enPassant)
    );
  }

  function isTeamDefeatedByCheckmate(state, team) {
    var p1 = team === 0 ? 0 : 1;
    var p2 = p1 + 2;
    var p1Out = !state.kingAlive[p1] || isPlayerInCheckmate(state, p1);
    var p2Out = !state.kingAlive[p2] || isPlayerInCheckmate(state, p2);
    return p1Out && p2Out;
  }

  function getCheckAlerts(state) {
    var alerts = [];
    var checkedKings = {};
    if (state.winnerTeam !== null || state.drawReason !== null) {
      return { alerts: alerts, checkedKings: checkedKings };
    }

    for (var p = 0; p < 4; p++) {
      if (!state.kingAlive[p]) continue;
      var kPos = findKing(p, state.board);
      if (!kPos) continue;
      var enemyTeam = 1 - PLAYERS[p].team;
      if (isSquareAttackedByTeam(state, kPos.r, kPos.c, enemyTeam, state.board)) {
        checkedKings[kPos.r + ',' + kPos.c] = true;
        var selfEscape = hasAnySafeMove(state, p, state.board, state.enPassant);
        if (!selfEscape) {
          alerts.push({ text: PLAYERS[p].short + ': CHECKMATE!', cls: 'badge-mate' });
        } else {
          alerts.push({ text: PLAYERS[p].short + ': CHECK', cls: 'badge-check' });
        }
      }
    }
    return { alerts: alerts, checkedKings: checkedKings };
  }

  function checkEndgameDraws(state) {
    if (state.winnerTeam !== null || state.drawReason !== null) return true;

    if (isInsufficientMatingMaterial(state.board)) {
      state.drawReason = 'Insufficient Mating Material: neither team can force a King topple.';
      return true;
    }

    return false;
  }

  function captureEnemyCheckSnapshot(state, moverTeam) {
    var snap = {};
    for (var p = 0; p < 4; p++) {
      if (PLAYERS[p].team === moverTeam) continue;
      var inCheck = isKingInCheck(state, p, state.board);
      var inMate = inCheck && !hasAnySafeMove(state, p, state.board, state.enPassant);
      snap[p] = { check: inCheck, mate: inMate };
    }
    return snap;
  }

  function annotateMoveCheckStatus(state, moverTeam, prevSnap, endedByCheckmate) {
    if (!state.logs || state.logs.length === 0) return;
    var newlyMated = false;
    var newlyChecked = false;
    for (var p = 0; p < 4; p++) {
      if (PLAYERS[p].team === moverTeam || !state.kingAlive[p]) continue;
      var inCheck = isKingInCheck(state, p, state.board);
      if (!inCheck) continue;
      var inMate = !hasAnySafeMove(state, p, state.board, state.enPassant);
      var prev = prevSnap && prevSnap[p] ? prevSnap[p] : { check: false, mate: false };
      if (inMate && (!prev.mate || endedByCheckmate)) {
        newlyMated = true;
      } else if (!prev.check) {
        newlyChecked = true;
      }
    }
    if (newlyMated || endedByCheckmate) {
      state.logs[0].text += ' (Checkmate)';
    } else if (newlyChecked) {
      state.logs[0].text += ' (Check)';
    }
  }

  function advanceTurn(state, moverTeam) {
    if (state.winnerTeam !== null || state.drawReason !== null) return false;
    if (checkEndgameDraws(state)) return false;
    if (!Array.isArray(state.checkmateSkipUsed) || state.checkmateSkipUsed.length !== 4) {
      state.checkmateSkipUsed = [false, false, false, false];
    }

    for (var attempts = 0; attempts < 8; attempts++) {
      state.turn = (state.turn + 1) % 4;
      state.enPassant[state.turn] = null;

      if (moverTeam !== undefined && PLAYERS[state.turn].team === moverTeam) {
        var oppTeam = 1 - moverTeam;
        if (isTeamDefeatedByCheckmate(state, oppTeam)) {
          state.winnerTeam = moverTeam;
          var oppTeamName = oppTeam === 0 ? 'Team A' : 'Team B';
          state.winReason = 'Checkmate! ' + oppTeamName + ' has no remaining unmated Kings.';
          return true;
        }
      }

      var pieceCount = countPlayerPieces(state, state.turn, state.board);
      if (pieceCount === 0) {
        state.checkmateSkipUsed[state.turn] = false;
        continue;
      }

      var kingActive = state.kingAlive[state.turn];
      var inCheck = isKingInCheck(state, state.turn, state.board);
      var hasSafe = hasAnySafeMove(state, state.turn, state.board, state.enPassant);

      if (!kingActive && !hasSafe) {
        state.checkmateSkipUsed[state.turn] = false;
        continue;
      }

      if (kingActive && !inCheck && !hasSafe) {
        state.checkmateSkipUsed[state.turn] = false;
        state.drawReason = 'Stalemate: ' + PLAYERS[state.turn].name + ' has no legal moves.';
        return false;
      }

      if (kingActive && inCheck && !hasSafe) {
        var mate = (state.turn + 2) % 4;
        if (!state.kingAlive[mate] || isPlayerInCheckmate(state, mate)) {
          state.winnerTeam = 1 - PLAYERS[state.turn].team;
          if (!state.kingAlive[mate]) {
            state.winReason = 'Checkmate! ' + PLAYERS[state.turn].short + ' is in checkmate and ' + PLAYERS[mate].short + '\'s King is already down.';
          } else {
            state.winReason = 'Checkmate! Both ' + PLAYERS[state.turn].teamName + ' Kings are in checkmate.';
          }
          return true;
        }

        if (!state.checkmateSkipUsed[state.turn]) {
          state.checkmateSkipUsed[state.turn] = true;
          continue;
        }
        if (!hasAnyPseudoMove(state, state.turn, state.board, state.enPassant)) {
          continue;
        }
        return false;
      }

      state.checkmateSkipUsed[state.turn] = false;
      return false;
    }

    state.drawReason = 'No players have remaining playable moves.';
    return false;
  }

  function finishTurnAndCheckRepetition(state, moverTeam, prevSnap, isIrreversible) {
    if (isIrreversible) {
      state.positionCounts = {};
    }
    var endedByCheckmate = advanceTurn(state, moverTeam);
    annotateMoveCheckStatus(state, moverTeam, prevSnap, endedByCheckmate);
    if (state.winnerTeam !== null || state.drawReason !== null) {
      return true;
    }
    var repCount = recordPosition(state);
    if (repCount >= 3) {
      state.drawReason = 'Threefold Repetition: the same board position occurred 3 times.';
      return true;
    }
    return false;
  }

  function applyMove(state, fr, fc, tr, tc) {
    if (state.winnerTeam !== null || state.drawReason !== null) {
      return { ok: false, error: 'Game has already ended.' };
    }
    if (state.pendingPromo) {
      return { ok: false, error: 'Waiting for pawn promotion choice.' };
    }
    if (!inBounds(fr, fc) || !inBounds(tr, tc) || isVoid(fr, fc) || isVoid(tr, tc)) {
      return { ok: false, error: 'Coordinates out of bounds.' };
    }

    var piece = state.board[fr][fc];
    if (!piece || piece.player !== state.turn) {
      return { ok: false, error: 'It is ' + PLAYERS[state.turn].name + '\'s turn.' };
    }

    var legal = getLegalMovesForPiece(state, fr, fc);
    var moveObj = null;
    for (var i = 0; i < legal.length; i++) {
      if (legal[i].r === tr && legal[i].c === tc) {
        moveObj = legal[i];
        break;
      }
    }
    if (!moveObj) {
      return { ok: false, error: 'Illegal move.' };
    }

    state.history.push(snapshotState(state));

    var prevEnemySnap = captureEnemyCheckSnapshot(state, piece.team);
    var target = state.board[tr][tc];
    var pInfo = PLAYERS[piece.player];
    var isEP = Boolean(moveObj.enPassant);
    var isPawnMove = piece.type === 'P';
    var isCapture = Boolean(target) || isEP;

    piece.hasMoved = true;
    updatePawnLockedAxis(piece, tr, tc);

    if (!isEP) {
      for (var epIdx = 0; epIdx < 4; epIdx++) {
        var activeEp = state.enPassant[epIdx];
        if (activeEp && activeEp.skipR === tr && activeEp.skipC === tc) {
          state.enPassant[epIdx] = null;
        }
      }
    }

    for (var epOwn = 0; epOwn < 4; epOwn++) {
      var ownEp = state.enPassant[epOwn];
      if (ownEp && ((ownEp.pawnR === fr && ownEp.pawnC === fc) || (ownEp.pawnR === tr && ownEp.pawnC === tc))) {
        state.enPassant[epOwn] = null;
      }
    }

    state.board[tr][tc] = piece;
    state.board[fr][fc] = null;
    state.lastMove = { fromR: fr, fromC: fc, toR: tr, toC: tc };

    if (isEP) {
      var epVictim = state.board[moveObj.epTargetR][moveObj.epTargetC];
      if (epVictim) {
        state.captured[piece.player].push({ type: epVictim.type, player: epVictim.player });
      }
      state.board[moveObj.epTargetR][moveObj.epTargetC] = null;
      state.enPassant[moveObj.epPlayer] = null;
      state.logs.unshift({
        text: pInfo.short + ': P ' + coordName(fr, fc) + ' ×P ' + coordName(tr, tc) + ' e.p.',
        color: pInfo.color
      });
    } else {
      if (target) {
        state.captured[piece.player].push({ type: target.type, player: target.player });
      }
      var sym = target ? ' ×' + target.type + ' ' : ' → ';
      state.logs.unshift({
        text: pInfo.short + ': ' + piece.type + ' ' + coordName(fr, fc) + sym + coordName(tr, tc),
        color: pInfo.color
      });
    }

    if (piece.type === 'P' && (Math.abs(tr - fr) === 2 || Math.abs(tc - fc) === 2)) {
      state.enPassant[piece.player] = {
        skipR: (fr + tr) / 2,
        skipC: (fc + tc) / 2,
        pawnR: tr,
        pawnC: tc,
        player: piece.player,
        team: piece.team
      };
    }

    if (target && target.type === 'K') {
      state.kingAlive[target.player] = false;
      if (Array.isArray(state.checkmateSkipUsed)) {
        state.checkmateSkipUsed[target.player] = false;
      }

      var enemyTeam = target.team;
      var enemyAlive = false;
      for (var p = 0; p < 4; p++) {
        if (PLAYERS[p].team === enemyTeam && state.kingAlive[p]) {
          enemyAlive = true;
        }
      }
      if (!enemyAlive) {
        state.winnerTeam = piece.team;
        state.winReason = 'Both opposing Kings have been toppled.';
        return { ok: true, ended: true };
      }
    }

    if (piece.type === 'P' && (tr === pInfo.promoRow || tc === pInfo.promoCol)) {
      state.pendingPromo = {
        r: tr,
        c: tc,
        player: piece.player,
        prevEnemySnap: prevEnemySnap
      };
      return { ok: true, pendingPromo: true };
    }

    if (checkEndgameDraws(state)) {
      annotateMoveCheckStatus(state, piece.team, prevEnemySnap, false);
      return { ok: true, ended: true };
    }

    var ended = finishTurnAndCheckRepetition(state, piece.team, prevEnemySnap, isPawnMove || isCapture);
    return ended ? { ok: true, ended: true } : { ok: true };
  }

  function applyPromotion(state, newType) {
    if (!state.pendingPromo) {
      return { ok: false, error: 'No pending pawn promotion.' };
    }
    if (PROMO_TYPES.indexOf(newType) === -1) {
      return { ok: false, error: 'Invalid promotion piece type.' };
    }

    var r = state.pendingPromo.r;
    var c = state.pendingPromo.c;
    var player = state.pendingPromo.player;
    var prevEnemySnap = state.pendingPromo.prevEnemySnap || null;
    if (state.board[r][c]) {
      state.board[r][c].type = newType;
      state.board[r][c].lockedAxis = null;
      if (state.logs && state.logs.length > 0) {
        state.logs[0].text += ' =' + newType;
      } else {
        state.logs.unshift({
          text: PLAYERS[player].short + ': ' + coordName(r, c) + ' =' + newType,
          color: PLAYERS[player].color
        });
      }
    }
    state.pendingPromo = null;

    var moverTeam = PLAYERS[player].team;
    if (checkEndgameDraws(state)) {
      annotateMoveCheckStatus(state, moverTeam, prevEnemySnap, false);
      return { ok: true, ended: true };
    }
    var ended = finishTurnAndCheckRepetition(state, moverTeam, prevEnemySnap, true);
    return ended ? { ok: true, ended: true } : { ok: true };
  }

  function applyResign(state, playerIndex) {
    if (state.winnerTeam !== null || state.drawReason !== null) {
      return { ok: false, error: 'Game has already ended.' };
    }
    if (typeof playerIndex !== 'number' || playerIndex < 0 || playerIndex > 3 || Math.floor(playerIndex) !== playerIndex) {
      return { ok: false, error: 'Invalid player index.' };
    }

    state.history.push(snapshotState(state));
    state.pendingPromo = null;
    var pInfo = PLAYERS[playerIndex];
    state.winnerTeam = 1 - pInfo.team;
    state.winReason = pInfo.short + ' resigned.';
    state.logs.unshift({
      text: pInfo.short + ': Resigned',
      color: pInfo.color
    });
    return { ok: true, ended: true };
  }

  function applyUndo(state) {
    if (state.history.length === 0 || state.pendingPromo) {
      return { ok: false, error: 'Cannot undo right now.' };
    }
    var snap = JSON.parse(state.history.pop());
    state.board = snap.board;
    state.turn = snap.turn;
    state.kingAlive = snap.kingAlive;
    state.checkmateSkipUsed = Array.isArray(snap.checkmateSkipUsed)
      ? snap.checkmateSkipUsed
      : [false, false, false, false];
    state.enPassant = snap.enPassant;
    state.captured = snap.captured;
    state.lastMove = snap.lastMove;
    state.winnerTeam = snap.winnerTeam;
    state.winReason = snap.winReason || null;
    state.drawReason = snap.drawReason || null;
    state.positionCounts = clonePositionCounts(snap.positionCounts);
    state.logs = snap.logs;
    return { ok: true };
  }

  return {
    BOARD_SIZE: BOARD_SIZE,
    FILES: FILES,
    PLAYERS: PLAYERS,
    BASE_LAYOUT: BASE_LAYOUT,
    PROMO_TYPES: PROMO_TYPES,
    inBounds: inBounds,
    isVoid: isVoid,
    coordName: coordName,
    rotateCW: rotateCW,
    createInitialState: createInitialState,
    serializePublicState: serializePublicState,
    getPositionKey: getPositionKey,
    getMovesForPiece: getMovesForPiece,
    getSafeMovesForPiece: getSafeMovesForPiece,
    getLegalMovesForPiece: getLegalMovesForPiece,
    hasAnySafeMove: hasAnySafeMove,
    countPlayerPieces: countPlayerPieces,
    isKingInCheck: isKingInCheck,
    isPlayerInCheckmate: isPlayerInCheckmate,
    getCheckAlerts: getCheckAlerts,
    applyMove: applyMove,
    applyPromotion: applyPromotion,
    applyResign: applyResign,
    applyUndo: applyUndo
  };
});
