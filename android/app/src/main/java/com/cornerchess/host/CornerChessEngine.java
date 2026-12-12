package com.cornerchess.host;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Pure-Java authoritative 4-Player 2v2 Corner Chess engine.
 * Exact 1:1 rule and JSON schema match with shared/engine.js (0 external dependencies).
 */
public final class CornerChessEngine {

    public static final int BOARD_SIZE = 12;
    public static final String[] FILES = {"a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l"};
    public static final List<String> PROMO_TYPES = Arrays.asList("Q", "R", "B", "N");

    public static final class PlayerInfo {
        public final int id;
        public final String name;
        public final String shortName;
        public final String corner;
        public final int team;
        public final String teamName;
        public final String color;
        public final int vertDr;
        public final int vertDc;
        public final int horizDr;
        public final int horizDc;
        public final int promoRow;
        public final int promoCol;

        PlayerInfo(int id, String name, String shortName, String corner, int team, String teamName,
                   String color, int vertDr, int vertDc, int horizDr, int horizDc, int promoRow, int promoCol) {
            this.id = id;
            this.name = name;
            this.shortName = shortName;
            this.corner = corner;
            this.team = team;
            this.teamName = teamName;
            this.color = color;
            this.vertDr = vertDr;
            this.vertDc = vertDc;
            this.horizDr = horizDr;
            this.horizDc = horizDc;
            this.promoRow = promoRow;
            this.promoCol = promoCol;
        }
    }

    public static final PlayerInfo[] PLAYERS = new PlayerInfo[]{
        new PlayerInfo(0, "P1 Blue", "Blue", "BL", 0, "Team A", "#3b82f6", -1, 0, 0, 1, 0, 11),
        new PlayerInfo(1, "P2 Amber", "Amber", "TL", 1, "Team B", "#f59e0b", 1, 0, 0, 1, 11, 11),
        new PlayerInfo(2, "P3 Teal", "Teal", "TR", 0, "Team A", "#14b8a6", 1, 0, 0, -1, 11, 0),
        new PlayerInfo(3, "P4 Crimson", "Crimson", "BR", 1, "Team B", "#f43f5e", -1, 0, 0, -1, 0, 0)
    };

    private static final int[][] BASE_POS = {
        {8, 0}, {8, 1}, {8, 2}, {8, 3},
        {9, 0}, {9, 1}, {9, 2}, {9, 3},
        {10, 0}, {10, 1}, {10, 2}, {10, 3},
        {11, 0}, {11, 1}, {11, 2}, {11, 3}
    };
    private static final String[] BASE_TYPES = {
        "P", "P", "P", "P",
        "B", "N", "P", "P",
        "R", "Q", "B", "P",
        "K", "R", "N", "P"
    };

    public static final class Piece {
        public String type;
        public int player;
        public int team;
        public boolean hasMoved;
        public String lockedAxis; // null, "v", or "h"

        public Piece(String type, int player, int team, boolean hasMoved, String lockedAxis) {
            this.type = type;
            this.player = player;
            this.team = team;
            this.hasMoved = hasMoved;
            this.lockedAxis = lockedAxis;
        }

        public Piece copy() {
            return new Piece(type, player, team, hasMoved, lockedAxis);
        }

        public JSONObject toJson() throws JSONException {
            JSONObject obj = new JSONObject();
            obj.put("type", type);
            obj.put("player", player);
            obj.put("team", team);
            obj.put("hasMoved", hasMoved);
            obj.put("lockedAxis", lockedAxis == null ? JSONObject.NULL : lockedAxis);
            return obj;
        }

        public static Piece fromJson(JSONObject obj) {
            if (obj == null) return null;
            String axis = obj.isNull("lockedAxis") ? null : obj.optString("lockedAxis", null);
            return new Piece(
                obj.optString("type", "P"),
                obj.optInt("player", 0),
                obj.optInt("team", 0),
                obj.optBoolean("hasMoved", false),
                axis
            );
        }
    }

    public static final class EnPassant {
        public int skipR, skipC, pawnR, pawnC, player, team;

        public EnPassant(int skipR, int skipC, int pawnR, int pawnC, int player, int team) {
            this.skipR = skipR;
            this.skipC = skipC;
            this.pawnR = pawnR;
            this.pawnC = pawnC;
            this.player = player;
            this.team = team;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject o = new JSONObject();
            o.put("skipR", skipR);
            o.put("skipC", skipC);
            o.put("pawnR", pawnR);
            o.put("pawnC", pawnC);
            o.put("player", player);
            o.put("team", team);
            return o;
        }

        public static EnPassant fromJson(JSONObject o) {
            if (o == null) return null;
            return new EnPassant(
                o.optInt("skipR"), o.optInt("skipC"),
                o.optInt("pawnR"), o.optInt("pawnC"),
                o.optInt("player"), o.optInt("team")
            );
        }
    }

    public static final class CapturedPiece {
        public String type;
        public int player;

        public CapturedPiece(String type, int player) {
            this.type = type;
            this.player = player;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject o = new JSONObject();
            o.put("type", type);
            o.put("player", player);
            return o;
        }

        public static CapturedPiece fromJson(JSONObject o) {
            return new CapturedPiece(o.optString("type", "P"), o.optInt("player", 0));
        }
    }

    public static final class LastMove {
        public int fromR, fromC, toR, toC;

        public LastMove(int fromR, int fromC, int toR, int toC) {
            this.fromR = fromR;
            this.fromC = fromC;
            this.toR = toR;
            this.toC = toC;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject o = new JSONObject();
            o.put("fromR", fromR);
            o.put("fromC", fromC);
            o.put("toR", toR);
            o.put("toC", toC);
            return o;
        }

        public static LastMove fromJson(JSONObject o) {
            if (o == null) return null;
            return new LastMove(o.optInt("fromR"), o.optInt("fromC"), o.optInt("toR"), o.optInt("toC"));
        }
    }

    public static final class PendingPromo {
        public int r, c, player;
        public boolean[] prevEnemyCheck = new boolean[4];
        public boolean[] prevEnemyMate = new boolean[4];

        public PendingPromo(int r, int c, int player) {
            this.r = r;
            this.c = c;
            this.player = player;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject o = new JSONObject();
            o.put("r", r);
            o.put("c", c);
            o.put("player", player);
            return o;
        }

        public static PendingPromo fromJson(JSONObject o) {
            if (o == null) return null;
            return new PendingPromo(o.optInt("r"), o.optInt("c"), o.optInt("player"));
        }
    }

    public static final class LogEntry {
        public String text;
        public String color;

        public LogEntry(String text, String color) {
            this.text = text;
            this.color = color;
        }

        public JSONObject toJson() throws JSONException {
            JSONObject o = new JSONObject();
            o.put("text", text);
            o.put("color", color);
            return o;
        }

        public static LogEntry fromJson(JSONObject o) {
            return new LogEntry(o.optString("text", ""), o.optString("color", "#9ca3af"));
        }
    }

    public static final class MoveOption {
        public int r, c;
        public boolean capture;
        public boolean doubleStep;
        public boolean enPassant;
        public int epTargetR, epTargetC, epPlayer;

        public MoveOption(int r, int c, boolean capture) {
            this.r = r;
            this.c = c;
            this.capture = capture;
        }
    }

    public static final class ActionResult {
        public final boolean ok;
        public final String error;

        private ActionResult(boolean ok, String error) {
            this.ok = ok;
            this.error = error;
        }

        public static ActionResult success() { return new ActionResult(true, null); }
        public static ActionResult fail(String err) { return new ActionResult(false, err); }
    }

    public static final class GameState {
        public Piece[][] board = new Piece[BOARD_SIZE][BOARD_SIZE];
        public int turn = 0;
        public boolean[] kingAlive = new boolean[]{true, true, true, true};
        public boolean[] checkmateSkipUsed = new boolean[]{false, false, false, false};
        public EnPassant[] enPassant = new EnPassant[4];
        @SuppressWarnings("unchecked")
        public List<CapturedPiece>[] captured = new List[]{
            new ArrayList<>(), new ArrayList<>(), new ArrayList<>(), new ArrayList<>()
        };
        public LastMove lastMove = null;
        public Integer winnerTeam = null;
        public String winReason = null;
        public String drawReason = null;
        public Map<String, Integer> positionCounts = new HashMap<>();
        public List<String> history = new ArrayList<>();
        public List<LogEntry> logs = new ArrayList<>();
        public PendingPromo pendingPromo = null;

        public JSONObject toPublicJson() throws JSONException {
            JSONObject o = toCoreJson(60, false);
            String curKey = getPositionKey(this);
            Integer rc = positionCounts.get(curKey);
            o.put("repetitionCount", rc == null ? 1 : rc);
            o.put("pendingPromo", pendingPromo == null ? JSONObject.NULL : pendingPromo.toJson());
            o.put("canUndo", !history.isEmpty() && pendingPromo == null);
            o.put("historyLength", history.size());
            return o;
        }

        public JSONObject toFullJson() throws JSONException {
            JSONObject o = toCoreJson(Integer.MAX_VALUE, true);
            o.put("pendingPromo", pendingPromo == null ? JSONObject.NULL : pendingPromo.toJson());
            JSONArray histArr = new JSONArray();
            for (String snap : history) histArr.put(snap);
            o.put("history", histArr);
            return o;
        }

        private JSONObject toCoreJson(int maxLogs, boolean includePositionCounts) throws JSONException {
            JSONObject o = new JSONObject();
            JSONArray boardArr = new JSONArray();
            for (int r = 0; r < BOARD_SIZE; r++) {
                JSONArray rowArr = new JSONArray();
                for (int c = 0; c < BOARD_SIZE; c++) {
                    rowArr.put(board[r][c] == null ? JSONObject.NULL : board[r][c].toJson());
                }
                boardArr.put(rowArr);
            }
            o.put("board", boardArr);
            o.put("turn", turn);

            JSONArray ka = new JSONArray();
            for (int i = 0; i < 4; i++) ka.put(kingAlive[i]);
            o.put("kingAlive", ka);

            JSONArray csu = new JSONArray();
            for (int i = 0; i < 4; i++) csu.put(checkmateSkipUsed[i]);
            o.put("checkmateSkipUsed", csu);

            JSONArray ep = new JSONArray();
            for (int i = 0; i < 4; i++) ep.put(enPassant[i] == null ? JSONObject.NULL : enPassant[i].toJson());
            o.put("enPassant", ep);

            JSONArray caps = new JSONArray();
            for (int i = 0; i < 4; i++) {
                JSONArray pCaps = new JSONArray();
                for (CapturedPiece cp : captured[i]) pCaps.put(cp.toJson());
                caps.put(pCaps);
            }
            o.put("captured", caps);

            o.put("lastMove", lastMove == null ? JSONObject.NULL : lastMove.toJson());
            o.put("winnerTeam", winnerTeam == null ? JSONObject.NULL : winnerTeam);
            o.put("winReason", winReason == null ? JSONObject.NULL : winReason);
            o.put("drawReason", drawReason == null ? JSONObject.NULL : drawReason);

            if (includePositionCounts) {
                JSONObject pcObj = new JSONObject();
                for (Map.Entry<String, Integer> entry : positionCounts.entrySet()) {
                    pcObj.put(entry.getKey(), entry.getValue());
                }
                o.put("positionCounts", pcObj);
            }

            JSONArray logsArr = new JSONArray();
            int limit = Math.min(logs.size(), maxLogs);
            for (int i = 0; i < limit; i++) logsArr.put(logs.get(i).toJson());
            o.put("logs", logsArr);
            return o;
        }

        public String snapshotJson() throws JSONException {
            return toCoreJson(Integer.MAX_VALUE, true).toString();
        }

        public void applyCoreJson(JSONObject o) throws JSONException {
            JSONArray boardArr = o.getJSONArray("board");
            for (int r = 0; r < BOARD_SIZE; r++) {
                JSONArray rowArr = boardArr.getJSONArray(r);
                for (int c = 0; c < BOARD_SIZE; c++) {
                    board[r][c] = rowArr.isNull(c) ? null : Piece.fromJson(rowArr.getJSONObject(c));
                }
            }
            turn = o.optInt("turn", 0);
            JSONArray ka = o.optJSONArray("kingAlive");
            if (ka != null && ka.length() == 4) {
                for (int i = 0; i < 4; i++) kingAlive[i] = ka.optBoolean(i, true);
            }
            JSONArray csu = o.optJSONArray("checkmateSkipUsed");
            if (csu != null && csu.length() == 4) {
                for (int i = 0; i < 4; i++) checkmateSkipUsed[i] = csu.optBoolean(i, false);
            } else {
                checkmateSkipUsed = new boolean[]{false, false, false, false};
            }
            JSONArray ep = o.optJSONArray("enPassant");
            if (ep != null && ep.length() == 4) {
                for (int i = 0; i < 4; i++) {
                    enPassant[i] = ep.isNull(i) ? null : EnPassant.fromJson(ep.getJSONObject(i));
                }
            }
            JSONArray caps = o.optJSONArray("captured");
            if (caps != null && caps.length() == 4) {
                for (int i = 0; i < 4; i++) {
                    captured[i] = new ArrayList<>();
                    JSONArray pCaps = caps.getJSONArray(i);
                    for (int j = 0; j < pCaps.length(); j++) {
                        captured[i].add(CapturedPiece.fromJson(pCaps.getJSONObject(j)));
                    }
                }
            }
            lastMove = o.isNull("lastMove") ? null : LastMove.fromJson(o.optJSONObject("lastMove"));
            winnerTeam = o.isNull("winnerTeam") ? null : o.optInt("winnerTeam");
            winReason = o.isNull("winReason") ? null : o.optString("winReason", null);
            drawReason = o.isNull("drawReason") ? null : o.optString("drawReason", null);

            positionCounts = new HashMap<>();
            JSONObject pcObj = o.optJSONObject("positionCounts");
            if (pcObj != null) {
                Iterator<String> keys = pcObj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    positionCounts.put(k, pcObj.optInt(k, 1));
                }
            }

            logs = new ArrayList<>();
            JSONArray logsArr = o.optJSONArray("logs");
            if (logsArr != null) {
                for (int i = 0; i < logsArr.length(); i++) {
                    logs.add(LogEntry.fromJson(logsArr.getJSONObject(i)));
                }
            }
        }

        public static GameState fromFullJson(JSONObject o) throws JSONException {
            GameState st = new GameState();
            st.applyCoreJson(o);
            st.pendingPromo = o.isNull("pendingPromo") ? null : PendingPromo.fromJson(o.optJSONObject("pendingPromo"));
            st.history = new ArrayList<>();
            JSONArray histArr = o.optJSONArray("history");
            if (histArr != null) {
                for (int i = 0; i < histArr.length(); i++) {
                    st.history.add(histArr.getString(i));
                }
            }
            return st;
        }
    }

    public static boolean inBounds(int r, int c) {
        return r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE;
    }

    public static boolean isVoid(int r, int c) {
        return (r == 5 || r == 6) && (c == 5 || c == 6);
    }

    public static String coordName(int r, int c) {
        return FILES[c] + (BOARD_SIZE - r);
    }

    public static int[] rotateCW(int r, int c, int times) {
        int rr = r;
        int cc = c;
        int steps = ((times % 4) + 4) % 4;
        for (int i = 0; i < steps; i++) {
            int nextR = cc;
            int nextC = BOARD_SIZE - 1 - rr;
            rr = nextR;
            cc = nextC;
        }
        return new int[]{rr, cc};
    }

    public static GameState createInitialState() {
        GameState st = new GameState();
        for (int p = 0; p < 4; p++) {
            for (int i = 0; i < BASE_POS.length; i++) {
                int[] pos = rotateCW(BASE_POS[i][0], BASE_POS[i][1], p);
                st.board[pos[0]][pos[1]] = new Piece(BASE_TYPES[i], p, PLAYERS[p].team, false, null);
            }
        }
        recordPosition(st);
        return st;
    }

    public static String getPositionKey(GameState state) {
        StringBuilder sb = new StringBuilder();
        sb.append(state.turn).append('|');
        for (int i = 0; i < 4; i++) sb.append(state.kingAlive[i] ? '1' : '0');
        sb.append('|');
        for (int i = 0; i < 4; i++) sb.append(state.checkmateSkipUsed[i] ? '1' : '0');
        sb.append('|');
        for (int e = 0; e < 4; e++) {
            if (e > 0) sb.append(';');
            EnPassant ep = state.enPassant[e];
            if (ep == null) {
                sb.append('-');
            } else {
                sb.append(ep.skipR).append(',').append(ep.skipC).append(',')
                  .append(ep.pawnR).append(',').append(ep.pawnC);
            }
        }
        sb.append('|');
        for (int r = 0; r < BOARD_SIZE; r++) {
            if (r > 0) sb.append('/');
            int empty = 0;
            for (int c = 0; c < BOARD_SIZE; c++) {
                Piece p = state.board[r][c];
                if (p == null) {
                    empty++;
                } else {
                    if (empty > 0) {
                        sb.append(empty);
                        empty = 0;
                    }
                    sb.append(p.type).append(p.player);
                    if (p.lockedAxis != null) sb.append(p.lockedAxis);
                }
            }
            if (empty > 0) sb.append(empty);
        }
        return sb.toString();
    }

    private static int recordPosition(GameState state) {
        String key = getPositionKey(state);
        Integer prev = state.positionCounts.get(key);
        int next = (prev == null ? 0 : prev) + 1;
        state.positionCounts.put(key, next);
        return next;
    }

    private static void updatePawnLockedAxis(Piece piece, int r, int c) {
        if (!"P".equals(piece.type) || piece.lockedAxis != null) return;
        PlayerInfo pInfo = PLAYERS[piece.player];
        boolean reachedRowBand = (pInfo.vertDr == -1) ? (r <= 6) : (r >= 5);
        boolean reachedColBand = (pInfo.horizDc == 1) ? (c >= 5) : (c <= 6);
        if (reachedRowBand && !reachedColBand) {
            piece.lockedAxis = "v";
        } else if (reachedColBand && !reachedRowBand) {
            piece.lockedAxis = "h";
        }
    }

    private static List<int[]> getAllowedPawnDirections(Piece piece, int r, int c) {
        PlayerInfo pInfo = PLAYERS[piece.player];
        int[] vertDir = new int[]{pInfo.vertDr, pInfo.vertDc};
        int[] horizDir = new int[]{pInfo.horizDr, pInfo.horizDc};
        List<int[]> res = new ArrayList<>(2);
        if ("v".equals(piece.lockedAxis)) {
            res.add(vertDir);
            return res;
        }
        if ("h".equals(piece.lockedAxis)) {
            res.add(horizDir);
            return res;
        }
        boolean reachedRowBand = (pInfo.vertDr == -1) ? (r <= 6) : (r >= 5);
        boolean reachedColBand = (pInfo.horizDc == 1) ? (c >= 5) : (c <= 6);
        if (reachedRowBand && !reachedColBand) {
            res.add(vertDir);
            return res;
        }
        if (reachedColBand && !reachedRowBand) {
            res.add(horizDir);
            return res;
        }
        res.add(vertDir);
        res.add(horizDir);
        return res;
    }

    private static List<MoveOption> getMovesForPiece(Piece[][] b, EnPassant[] epList, int r, int c) {
        Piece piece = b[r][c];
        List<MoveOption> moves = new ArrayList<>();
        if (piece == null) return moves;

        String type = piece.type;
        if ("R".equals(type) || "B".equals(type) || "Q".equals(type)) {
            List<int[]> dirs = new ArrayList<>();
            if ("R".equals(type) || "Q".equals(type)) {
                dirs.add(new int[]{-1, 0});
                dirs.add(new int[]{1, 0});
                dirs.add(new int[]{0, -1});
                dirs.add(new int[]{0, 1});
            }
            if ("B".equals(type) || "Q".equals(type)) {
                dirs.add(new int[]{-1, -1});
                dirs.add(new int[]{-1, 1});
                dirs.add(new int[]{1, -1});
                dirs.add(new int[]{1, 1});
            }
            for (int[] d : dirs) {
                int step = 1;
                while (true) {
                    int nr = r + d[0] * step;
                    int nc = c + d[1] * step;
                    if (!inBounds(nr, nc) || isVoid(nr, nc)) break;
                    Piece target = b[nr][nc];
                    if (target == null) {
                        moves.add(new MoveOption(nr, nc, false));
                    } else {
                        if (target.team != piece.team) {
                            moves.add(new MoveOption(nr, nc, true));
                        }
                        break;
                    }
                    step++;
                }
            }
        } else if ("N".equals(type)) {
            int[][] jumps = {
                {-2, -1}, {-2, 1}, {-1, -2}, {-1, 2},
                {1, -2}, {1, 2}, {2, -1}, {2, 1}
            };
            for (int[] j : jumps) {
                int jr = r + j[0];
                int jc = c + j[1];
                if (!inBounds(jr, jc) || isVoid(jr, jc)) continue;
                Piece jt = b[jr][jc];
                if (jt == null) moves.add(new MoveOption(jr, jc, false));
                else if (jt.team != piece.team) moves.add(new MoveOption(jr, jc, true));
            }
        } else if ("K".equals(type)) {
            for (int kr = -1; kr <= 1; kr++) {
                for (int kc = -1; kc <= 1; kc++) {
                    if (kr == 0 && kc == 0) continue;
                    int tr = r + kr;
                    int tc = c + kc;
                    if (!inBounds(tr, tc) || isVoid(tr, tc)) continue;
                    Piece kt = b[tr][tc];
                    if (kt == null) moves.add(new MoveOption(tr, tc, false));
                    else if (kt.team != piece.team) moves.add(new MoveOption(tr, tc, true));
                }
            }
        } else if ("P".equals(type)) {
            List<int[]> forwardDirs = getAllowedPawnDirections(piece, r, c);
            for (int[] fd : forwardDirs) {
                int fr1 = r + fd[0];
                int fc1 = c + fd[1];
                if (inBounds(fr1, fc1) && !isVoid(fr1, fc1) && b[fr1][fc1] == null) {
                    moves.add(new MoveOption(fr1, fc1, false));
                    if (!piece.hasMoved) {
                        int fr2 = r + fd[0] * 2;
                        int fc2 = c + fd[1] * 2;
                        if (inBounds(fr2, fc2) && !isVoid(fr2, fc2) && b[fr2][fc2] == null) {
                            MoveOption m2 = new MoveOption(fr2, fc2, false);
                            m2.doubleStep = true;
                            moves.add(m2);
                        }
                    }
                }
            }

            List<int[]> capDirs = new ArrayList<>();
            Set<String> seen = new HashSet<>();
            for (int[] fd : forwardDirs) {
                int[][] candidates = (fd[0] != 0)
                    ? new int[][]{{fd[0], -1}, {fd[0], 1}}
                    : new int[][]{{-1, fd[1]}, {1, fd[1]}};
                for (int[] cand : candidates) {
                    String key = cand[0] + "," + cand[1];
                    if (seen.add(key)) capDirs.add(cand);
                }
            }

            for (int[] cd : capDirs) {
                int cr = r + cd[0];
                int cc = c + cd[1];
                if (!inBounds(cr, cc) || isVoid(cr, cc)) continue;
                Piece ct = b[cr][cc];
                if (ct != null && ct.team != piece.team) {
                    moves.add(new MoveOption(cr, cc, true));
                } else if (ct == null && epList != null) {
                    for (EnPassant ep : epList) {
                        if (ep != null && ep.team != piece.team && ep.skipR == cr && ep.skipC == cc) {
                            Piece epPawn = b[ep.pawnR][ep.pawnC];
                            if (epPawn != null && "P".equals(epPawn.type) && epPawn.player == ep.player) {
                                MoveOption epMove = new MoveOption(cr, cc, true);
                                epMove.enPassant = true;
                                epMove.epTargetR = ep.pawnR;
                                epMove.epTargetC = ep.pawnC;
                                epMove.epPlayer = ep.player;
                                moves.add(epMove);
                            }
                        }
                    }
                }
            }
        }

        return moves;
    }

    private static int countPlayerPieces(Piece[][] b, int playerIndex) {
        int count = 0;
        for (int r = 0; r < BOARD_SIZE; r++) {
            for (int c = 0; c < BOARD_SIZE; c++) {
                if (b[r][c] != null && b[r][c].player == playerIndex) count++;
            }
        }
        return count;
    }

    private static boolean isInsufficientMatingMaterial(Piece[][] b) {
        int[] teamMinors = new int[]{0, 0};
        for (int r = 0; r < BOARD_SIZE; r++) {
            for (int c = 0; c < BOARD_SIZE; c++) {
                Piece p = b[r][c];
                if (p == null) continue;
                if ("P".equals(p.type) || "Q".equals(p.type) || "R".equals(p.type)) return false;
                if ("B".equals(p.type) || "N".equals(p.type)) {
                    teamMinors[p.team]++;
                    if (teamMinors[p.team] > 1) return false;
                }
            }
        }
        return true;
    }

    private static int[] findKing(Piece[][] b, int playerIndex) {
        for (int r = 0; r < BOARD_SIZE; r++) {
            for (int c = 0; c < BOARD_SIZE; c++) {
                Piece p = b[r][c];
                if (p != null && "K".equals(p.type) && p.player == playerIndex) {
                    return new int[]{r, c};
                }
            }
        }
        return null;
    }

    private static boolean isSquareAttackedByTeam(Piece[][] b, int r, int c, int attackingTeam) {
        for (int rr = 0; rr < BOARD_SIZE; rr++) {
            for (int cc = 0; cc < BOARD_SIZE; cc++) {
                Piece p = b[rr][cc];
                if (p != null && p.team == attackingTeam) {
                    List<MoveOption> moves = getMovesForPiece(b, null, rr, cc);
                    for (MoveOption m : moves) {
                        if (m.r == r && m.c == c) return true;
                    }
                }
            }
        }
        return false;
    }

    private static boolean isKingInCheck(GameState state, int playerIndex) {
        if (!state.kingAlive[playerIndex]) return false;
        int[] kPos = findKing(state.board, playerIndex);
        if (kPos == null) return false;
        int enemyTeam = 1 - PLAYERS[playerIndex].team;
        return isSquareAttackedByTeam(state.board, kPos[0], kPos[1], enemyTeam);
    }

    private static Piece[][] cloneBoard(Piece[][] board) {
        Piece[][] copy = new Piece[BOARD_SIZE][BOARD_SIZE];
        for (int r = 0; r < BOARD_SIZE; r++) {
            for (int c = 0; c < BOARD_SIZE; c++) {
                if (board[r][c] != null) copy[r][c] = board[r][c].copy();
            }
        }
        return copy;
    }

    private static boolean simulateMoveLeavesKingInCheck(GameState state, int fr, int fc, MoveOption move, int playerIndex) {
        if (!state.kingAlive[playerIndex]) return false;
        Piece[][] sim = cloneBoard(state.board);
        sim[move.r][move.c] = sim[fr][fc];
        sim[fr][fc] = null;
        if (move.enPassant) {
            sim[move.epTargetR][move.epTargetC] = null;
        }
        int[] kPos = findKing(sim, playerIndex);
        if (kPos == null) return false;
        int enemyTeam = 1 - PLAYERS[playerIndex].team;
        return isSquareAttackedByTeam(sim, kPos[0], kPos[1], enemyTeam);
    }

    private static List<MoveOption> getSafeMovesForPiece(GameState state, int r, int c) {
        Piece piece = state.board[r][c];
        if (piece == null) return new ArrayList<>();
        List<MoveOption> pseudo = getMovesForPiece(state.board, state.enPassant, r, c);
        if (!state.kingAlive[piece.player]) return pseudo;

        List<MoveOption> safe = new ArrayList<>();
        for (MoveOption m : pseudo) {
            if (!simulateMoveLeavesKingInCheck(state, r, c, m, piece.player)) {
                safe.add(m);
            }
        }
        return safe;
    }

    private static boolean hasAnySafeMove(GameState state, int playerIndex) {
        for (int r = 0; r < BOARD_SIZE; r++) {
            for (int c = 0; c < BOARD_SIZE; c++) {
                Piece p = state.board[r][c];
                if (p != null && p.player == playerIndex) {
                    if (!getSafeMovesForPiece(state, r, c).isEmpty()) return true;
                }
            }
        }
        return false;
    }

    private static boolean hasAnyPseudoMove(GameState state, int playerIndex) {
        for (int r = 0; r < BOARD_SIZE; r++) {
            for (int c = 0; c < BOARD_SIZE; c++) {
                Piece p = state.board[r][c];
                if (p != null && p.player == playerIndex) {
                    if (!getMovesForPiece(state.board, state.enPassant, r, c).isEmpty()) return true;
                }
            }
        }
        return false;
    }

    public static List<MoveOption> getLegalMovesForPiece(GameState state, int r, int c) {
        Piece piece = state.board[r][c];
        if (piece == null) return new ArrayList<>();
        List<MoveOption> safe = getSafeMovesForPiece(state, r, c);
        if (!safe.isEmpty()) return safe;
        if (isKingInCheck(state, piece.player) && !hasAnySafeMove(state, piece.player)) {
            return getMovesForPiece(state.board, state.enPassant, r, c);
        }
        return new ArrayList<>();
    }

    private static boolean isPlayerInCheckmate(GameState state, int playerIndex) {
        return state.kingAlive[playerIndex]
            && isKingInCheck(state, playerIndex)
            && !hasAnySafeMove(state, playerIndex);
    }

    private static boolean isTeamDefeatedByCheckmate(GameState state, int team) {
        int p1 = (team == 0) ? 0 : 1;
        int p2 = p1 + 2;
        boolean p1Out = !state.kingAlive[p1] || isPlayerInCheckmate(state, p1);
        boolean p2Out = !state.kingAlive[p2] || isPlayerInCheckmate(state, p2);
        return p1Out && p2Out;
    }

    private static boolean checkEndgameDraws(GameState state) {
        if (state.winnerTeam != null || state.drawReason != null) return true;

        if (isInsufficientMatingMaterial(state.board)) {
            state.drawReason = "Insufficient Mating Material: neither team can force a King topple.";
            return true;
        }
        return false;
    }

    private static void captureEnemyCheckSnapshot(GameState state, int moverTeam, boolean[] outCheck, boolean[] outMate) {
        for (int p = 0; p < 4; p++) {
            if (PLAYERS[p].team == moverTeam) continue;
            boolean inCheck = isKingInCheck(state, p);
            boolean inMate = inCheck && !hasAnySafeMove(state, p);
            outCheck[p] = inCheck;
            outMate[p] = inMate;
        }
    }

    private static void annotateMoveCheckStatus(GameState state, int moverTeam, boolean[] prevCheck, boolean[] prevMate, boolean endedByCheckmate) {
        if (state.logs.isEmpty()) return;
        boolean newlyMated = false;
        boolean newlyChecked = false;
        for (int p = 0; p < 4; p++) {
            if (PLAYERS[p].team == moverTeam || !state.kingAlive[p]) continue;
            boolean inCheck = isKingInCheck(state, p);
            if (!inCheck) continue;
            boolean inMate = !hasAnySafeMove(state, p);
            boolean wasCheck = prevCheck != null && prevCheck[p];
            boolean wasMate = prevMate != null && prevMate[p];
            if (inMate && (!wasMate || endedByCheckmate)) {
                newlyMated = true;
            } else if (!wasCheck) {
                newlyChecked = true;
            }
        }
        if (newlyMated || endedByCheckmate) {
            state.logs.get(0).text += " (Checkmate)";
        } else if (newlyChecked) {
            state.logs.get(0).text += " (Check)";
        }
    }

    private static boolean advanceTurn(GameState state, int moverTeam) {
        if (state.winnerTeam != null || state.drawReason != null) return false;
        if (checkEndgameDraws(state)) return false;

        for (int attempts = 0; attempts < 8; attempts++) {
            state.turn = (state.turn + 1) % 4;
            state.enPassant[state.turn] = null;

            if (moverTeam >= 0 && PLAYERS[state.turn].team == moverTeam) {
                int oppTeam = 1 - moverTeam;
                if (isTeamDefeatedByCheckmate(state, oppTeam)) {
                    state.winnerTeam = moverTeam;
                    String oppTeamName = (oppTeam == 0) ? "Team A" : "Team B";
                    state.winReason = "Checkmate! " + oppTeamName + " has no remaining unmated Kings.";
                    return true;
                }
            }

            int pieceCount = countPlayerPieces(state.board, state.turn);
            if (pieceCount == 0) {
                state.checkmateSkipUsed[state.turn] = false;
                continue;
            }

            boolean kingActive = state.kingAlive[state.turn];
            boolean inCheck = isKingInCheck(state, state.turn);
            boolean hasSafe = hasAnySafeMove(state, state.turn);

            if (!kingActive && !hasSafe) {
                state.checkmateSkipUsed[state.turn] = false;
                continue;
            }

            if (kingActive && !inCheck && !hasSafe) {
                state.checkmateSkipUsed[state.turn] = false;
                state.drawReason = "Stalemate: " + PLAYERS[state.turn].name + " has no legal moves.";
                return false;
            }

            if (kingActive && inCheck && !hasSafe) {
                int mate = (state.turn + 2) % 4;
                if (!state.kingAlive[mate] || isPlayerInCheckmate(state, mate)) {
                    state.winnerTeam = 1 - PLAYERS[state.turn].team;
                    if (!state.kingAlive[mate]) {
                        state.winReason = "Checkmate! " + PLAYERS[state.turn].shortName + " is in checkmate and " + PLAYERS[mate].shortName + "'s King is already down.";
                    } else {
                        state.winReason = "Checkmate! Both " + PLAYERS[state.turn].teamName + " Kings are in checkmate.";
                    }
                    return true;
                }

                if (!state.checkmateSkipUsed[state.turn]) {
                    state.checkmateSkipUsed[state.turn] = true;
                    continue;
                }
                if (!hasAnyPseudoMove(state, state.turn)) {
                    continue;
                }
                return false;
            }

            state.checkmateSkipUsed[state.turn] = false;
            return false;
        }

        state.drawReason = "No players have remaining playable moves.";
        return false;
    }

    private static void finishTurnAndCheckRepetition(GameState state, int moverTeam, boolean[] prevCheck, boolean[] prevMate, boolean isIrreversible) {
        if (isIrreversible) {
            state.positionCounts.clear();
        }
        boolean endedByCheckmate = advanceTurn(state, moverTeam);
        annotateMoveCheckStatus(state, moverTeam, prevCheck, prevMate, endedByCheckmate);
        if (state.winnerTeam != null || state.drawReason != null) {
            return;
        }
        int repCount = recordPosition(state);
        if (repCount >= 3) {
            state.drawReason = "Threefold Repetition: the same board position occurred 3 times.";
        }
    }

    public static ActionResult applyMove(GameState state, int fr, int fc, int tr, int tc) {
        if (state.winnerTeam != null || state.drawReason != null) {
            return ActionResult.fail("Game has already ended.");
        }
        if (state.pendingPromo != null) {
            return ActionResult.fail("Waiting for pawn promotion choice.");
        }
        if (!inBounds(fr, fc) || !inBounds(tr, tc) || isVoid(fr, fc) || isVoid(tr, tc)) {
            return ActionResult.fail("Coordinates out of bounds.");
        }

        Piece piece = state.board[fr][fc];
        if (piece == null || piece.player != state.turn) {
            return ActionResult.fail("It is " + PLAYERS[state.turn].name + "'s turn.");
        }

        List<MoveOption> legal = getLegalMovesForPiece(state, fr, fc);
        MoveOption moveObj = null;
        for (MoveOption m : legal) {
            if (m.r == tr && m.c == tc) {
                moveObj = m;
                break;
            }
        }
        if (moveObj == null) {
            return ActionResult.fail("Illegal move.");
        }

        try {
            state.history.add(state.snapshotJson());
        } catch (JSONException e) {
            return ActionResult.fail("Snapshot error.");
        }

        boolean[] prevCheck = new boolean[4];
        boolean[] prevMate = new boolean[4];
        captureEnemyCheckSnapshot(state, piece.team, prevCheck, prevMate);

        Piece target = state.board[tr][tc];
        PlayerInfo pInfo = PLAYERS[piece.player];
        boolean isEP = moveObj.enPassant;
        boolean isPawnMove = "P".equals(piece.type);
        boolean isCapture = (target != null) || isEP;

        piece.hasMoved = true;
        updatePawnLockedAxis(piece, tr, tc);

        if (!isEP) {
            for (int epIdx = 0; epIdx < 4; epIdx++) {
                EnPassant activeEp = state.enPassant[epIdx];
                if (activeEp != null && activeEp.skipR == tr && activeEp.skipC == tc) {
                    state.enPassant[epIdx] = null;
                }
            }
        }

        for (int epOwn = 0; epOwn < 4; epOwn++) {
            EnPassant ownEp = state.enPassant[epOwn];
            if (ownEp != null && ((ownEp.pawnR == fr && ownEp.pawnC == fc) || (ownEp.pawnR == tr && ownEp.pawnC == tc))) {
                state.enPassant[epOwn] = null;
            }
        }

        state.board[tr][tc] = piece;
        state.board[fr][fc] = null;
        state.lastMove = new LastMove(fr, fc, tr, tc);

        if (isEP) {
            Piece epVictim = state.board[moveObj.epTargetR][moveObj.epTargetC];
            if (epVictim != null) {
                state.captured[piece.player].add(new CapturedPiece(epVictim.type, epVictim.player));
            }
            state.board[moveObj.epTargetR][moveObj.epTargetC] = null;
            state.enPassant[moveObj.epPlayer] = null;
            state.logs.add(0, new LogEntry(
                pInfo.shortName + ": P " + coordName(fr, fc) + " \u00D7P " + coordName(tr, tc) + " e.p.",
                pInfo.color
            ));
        } else {
            if (target != null) {
                state.captured[piece.player].add(new CapturedPiece(target.type, target.player));
            }
            String sym = target != null ? (" \u00D7" + target.type + " ") : " \u2192 ";
            state.logs.add(0, new LogEntry(
                pInfo.shortName + ": " + piece.type + " " + coordName(fr, fc) + sym + coordName(tr, tc),
                pInfo.color
            ));
        }

        if ("P".equals(piece.type) && (Math.abs(tr - fr) == 2 || Math.abs(tc - fc) == 2)) {
            state.enPassant[piece.player] = new EnPassant(
                (fr + tr) / 2, (fc + tc) / 2, tr, tc, piece.player, piece.team
            );
        }

        if (target != null && "K".equals(target.type)) {
            state.kingAlive[target.player] = false;
            state.checkmateSkipUsed[target.player] = false;
            int enemyTeam = target.team;
            boolean enemyAlive = false;
            for (int p = 0; p < 4; p++) {
                if (PLAYERS[p].team == enemyTeam && state.kingAlive[p]) {
                    enemyAlive = true;
                }
            }
            if (!enemyAlive) {
                state.winnerTeam = piece.team;
                state.winReason = "Both opposing Kings have been toppled.";
                return ActionResult.success();
            }
        }

        if ("P".equals(piece.type) && (tr == pInfo.promoRow || tc == pInfo.promoCol)) {
            PendingPromo promo = new PendingPromo(tr, tc, piece.player);
            promo.prevEnemyCheck = prevCheck;
            promo.prevEnemyMate = prevMate;
            state.pendingPromo = promo;
            return ActionResult.success();
        }

        if (checkEndgameDraws(state)) {
            annotateMoveCheckStatus(state, piece.team, prevCheck, prevMate, false);
            return ActionResult.success();
        }

        finishTurnAndCheckRepetition(state, piece.team, prevCheck, prevMate, isPawnMove || isCapture);
        return ActionResult.success();
    }

    public static ActionResult applyPromotion(GameState state, String newType) {
        if (state.pendingPromo == null) {
            return ActionResult.fail("No pending pawn promotion.");
        }
        if (!PROMO_TYPES.contains(newType)) {
            return ActionResult.fail("Invalid promotion piece type.");
        }

        int r = state.pendingPromo.r;
        int c = state.pendingPromo.c;
        int player = state.pendingPromo.player;
        boolean[] prevCheck = state.pendingPromo.prevEnemyCheck;
        boolean[] prevMate = state.pendingPromo.prevEnemyMate;
        if (state.board[r][c] != null) {
            state.board[r][c].type = newType;
            state.board[r][c].lockedAxis = null;
            if (!state.logs.isEmpty()) {
                state.logs.get(0).text += " =" + newType;
            } else {
                state.logs.add(0, new LogEntry(
                    PLAYERS[player].shortName + ": " + coordName(r, c) + " =" + newType,
                    PLAYERS[player].color
                ));
            }
        }
        state.pendingPromo = null;

        int moverTeam = PLAYERS[player].team;
        if (checkEndgameDraws(state)) {
            annotateMoveCheckStatus(state, moverTeam, prevCheck, prevMate, false);
            return ActionResult.success();
        }
        finishTurnAndCheckRepetition(state, moverTeam, prevCheck, prevMate, true);
        return ActionResult.success();
    }

    public static ActionResult applyResign(GameState state, int playerIndex) {
        if (state.winnerTeam != null || state.drawReason != null) {
            return ActionResult.fail("Game has already ended.");
        }
        if (playerIndex < 0 || playerIndex > 3) {
            return ActionResult.fail("Invalid player index.");
        }

        try {
            state.history.add(state.snapshotJson());
        } catch (JSONException e) {
            return ActionResult.fail("Snapshot error.");
        }

        state.pendingPromo = null;
        PlayerInfo pInfo = PLAYERS[playerIndex];
        state.winnerTeam = 1 - pInfo.team;
        state.winReason = pInfo.shortName + " resigned.";
        state.logs.add(0, new LogEntry(pInfo.shortName + ": Resigned", pInfo.color));
        return ActionResult.success();
    }

    public static ActionResult applyUndo(GameState state) {
        if (state.history.isEmpty() || state.pendingPromo != null) {
            return ActionResult.fail("Cannot undo right now.");
        }
        String snapStr = state.history.remove(state.history.size() - 1);
        try {
            state.applyCoreJson(new JSONObject(snapStr));
            return ActionResult.success();
        } catch (JSONException e) {
            return ActionResult.fail("Could not restore previous move.");
        }
    }
}
