package com.cornerchess.host;

import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * Zero-dependency HTTP/1.1 + SSE local multiplayer server for Android.
 * Matches server.js endpoints, SSE protocol, atomic persistence, and idle auto-shutdown.
 */
public final class CornerChessHttpServer {

    public interface ServerListener {
        void onStatusChanged();
        void onIdleTimeout();
    }

    public static final class LanAddress {
        public final String name;
        public final String ip;
        public final String url;
        public final int score;
        public boolean preferred;

        LanAddress(String name, String ip, String url, int score) {
            this.name = name;
            this.ip = ip;
            this.url = url;
            this.score = score;
        }
    }

    private static final String ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final long SAVED_ROOM_MAX_AGE_MS = 7L * 24L * 60L * 60L * 1000L;
    private static final int MAX_BODY_BYTES = 64 * 1024;

    private static final class SeatHolder {
        String clientId;
        String name;
        long claimedAt;

        SeatHolder(String clientId, String name, long claimedAt) {
            this.clientId = clientId;
            this.name = name;
            this.claimedAt = claimedAt;
        }
    }

    private static final class SseClient {
        final Socket socket;
        final OutputStream out;
        final String clientId;
        volatile boolean open = true;

        SseClient(Socket socket, OutputStream out, String clientId) {
            this.socket = socket;
            this.out = out;
            this.clientId = clientId;
        }

        synchronized boolean sendRaw(byte[] data) {
            if (!open) return false;
            try {
                out.write(data);
                out.flush();
                return true;
            } catch (IOException e) {
                close();
                return false;
            }
        }

        void close() {
            open = false;
            try { socket.close(); } catch (IOException ignored) {}
        }
    }

    private static final class ClientPresence {
        final String clientId;
        String name;
        final Set<SseClient> streams = new CopyOnWriteArraySet<>();

        ClientPresence(String clientId, String name) {
            this.clientId = clientId;
            this.name = name;
        }
    }

    private static final class Room {
        final String code;
        final long createdAt;
        long updatedAt;
        int version = 1;
        String hostClientId;
        boolean freeControl;
        final SeatHolder[] seats = new SeatHolder[4];
        final Map<String, ClientPresence> clients = new ConcurrentHashMap<>();
        CornerChessEngine.GameState game;

        Room(String code, long createdAt, CornerChessEngine.GameState game) {
            this.code = code;
            this.createdAt = createdAt;
            this.updatedAt = createdAt;
            this.game = game;
        }
    }

    private final AssetManager assetManager;
    private final File dataFile;
    private final int port;
    private final ServerListener listener;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Room> rooms = new ConcurrentHashMap<>();
    private final Object stateLock = new Object();

    private volatile ServerSocket serverSocket;
    private volatile boolean running = false;
    private volatile long idleTimeoutMs = 15L * 60L * 1000L;
    private volatile long lastActivityAt = System.currentTimeMillis();

    private ExecutorService requestPool;
    private ScheduledExecutorService scheduler;

    public CornerChessHttpServer(AssetManager assetManager, File dataFile, int port, int idleTimeoutMinutes, ServerListener listener) {
        this.assetManager = assetManager;
        this.dataFile = dataFile;
        this.port = port;
        this.listener = listener;
        setIdleTimeoutMinutes(idleTimeoutMinutes);
    }

    public int getPort() {
        return port;
    }

    public boolean isRunning() {
        return running;
    }

    public int getRoomCount() {
        return rooms.size();
    }

    public int getIdleTimeoutMinutes() {
        return idleTimeoutMs <= 0 ? 0 : (int) Math.round(idleTimeoutMs / 60000.0);
    }

    public void setIdleTimeoutMinutes(int minutes) {
        this.idleTimeoutMs = minutes <= 0 ? 0L : minutes * 60L * 1000L;
        touchActivity();
        notifyStatus();
    }

    public long getIdleRemainingSeconds() {
        if (idleTimeoutMs <= 0) return -1;
        long rem = idleTimeoutMs - (System.currentTimeMillis() - lastActivityAt);
        return rem > 0 ? (long) Math.ceil(rem / 1000.0) : 0;
    }

    private void touchActivity() {
        lastActivityAt = System.currentTimeMillis();
    }

    private void notifyStatus() {
        if (listener != null) {
            listener.onStatusChanged();
        }
    }

    public void start() throws IOException {
        if (running) return;
        loadRoomsFromDisk();
        touchActivity();

        ServerSocket ss = new ServerSocket();
        ss.setReuseAddress(true);
        ss.bind(new InetSocketAddress("0.0.0.0", port));
        this.serverSocket = ss;
        this.running = true;

        requestPool = Executors.newCachedThreadPool();
        scheduler = Executors.newSingleThreadScheduledExecutor();

        // Accept loop
        requestPool.execute(new Runnable() {
            @Override
            public void run() {
                while (running) {
                    try {
                        final Socket client = ss.accept();
                        requestPool.execute(new Runnable() {
                            @Override
                            public void run() {
                                handleConnection(client);
                            }
                        });
                    } catch (IOException e) {
                        if (!running) break;
                    }
                }
            }
        });

        // 15-second SSE heartbeat
        scheduler.scheduleAtFixedRate(new Runnable() {
            @Override
            public void run() {
                if (!running) return;
                byte[] ping = (": ping " + System.currentTimeMillis() + "\n\n").getBytes(StandardCharsets.UTF_8);
                for (Room room : rooms.values()) {
                    for (ClientPresence cp : room.clients.values()) {
                        for (SseClient s : cp.streams) {
                            if (!s.sendRaw(ping)) {
                                cp.streams.remove(s);
                            }
                        }
                    }
                }
            }
        }, 15, 15, TimeUnit.SECONDS);

        // Idle timeout monitor (every 5 seconds)
        scheduler.scheduleAtFixedRate(new Runnable() {
            @Override
            public void run() {
                if (!running) return;
                notifyStatus();
                long timeout = idleTimeoutMs;
                if (timeout > 0 && (System.currentTimeMillis() - lastActivityAt) >= timeout) {
                    String msg = "Phone host paused after " + getIdleTimeoutMinutes()
                        + " min of inactivity. All games were saved and can be resumed when the host restarts.";
                    stop("idle_timeout", msg);
                    if (listener != null) {
                        listener.onIdleTimeout();
                    }
                }
            }
        }, 5, 5, TimeUnit.SECONDS);

        notifyStatus();
    }

    public void stop(String reason, String message) {
        if (!running) return;
        running = false;

        synchronized (stateLock) {
            persistRoomsToDisk();
            broadcastShutdown(reason, message);
        }

        if (serverSocket != null) {
            try { serverSocket.close(); } catch (IOException ignored) {}
            serverSocket = null;
        }
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
        if (requestPool != null) {
            requestPool.shutdownNow();
            requestPool = null;
        }
        notifyStatus();
    }

    public List<LanAddress> getLanAddresses() {
        List<LanAddress> list = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback()) continue;
                String name = iface.getName() != null ? iface.getName() : "";
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        String ip = addr.getHostAddress();
                        if (ip == null) continue;
                        int score = scoreInterface(name, ip);
                        list.add(new LanAddress(name, ip, "http://" + ip + ":" + port, score));
                    }
                }
            }
        } catch (Exception ignored) {}

        Collections.sort(list, new Comparator<LanAddress>() {
            @Override
            public int compare(LanAddress a, LanAddress b) {
                return Integer.compare(b.score, a.score);
            }
        });
        for (int i = 0; i < list.size(); i++) {
            list.get(i).preferred = (i == 0);
        }
        return list;
    }

    public String getPrimaryUrl() {
        List<LanAddress> list = getLanAddresses();
        return list.isEmpty() ? ("http://127.0.0.1:" + port) : list.get(0).url;
    }

    private static int scoreInterface(String name, String ip) {
        String lower = name.toLowerCase(Locale.US);
        int score = 0;
        if (ip.startsWith("192.168.")) score += 50;
        else if (ip.startsWith("10.")) score += 40;
        else if (ip.matches("^172\\.(1[6-9]|2\\d|3[0-1])\\..*")) score += 30;
        else if (ip.startsWith("169.254.")) score -= 80;

        // Prioritize Android Hotspot (ap0, swlan0, wlan1) and Wi-Fi (wlan0)
        if (lower.startsWith("ap") || lower.startsWith("swlan") || lower.contains("wlan") || lower.contains("wifi")) {
            score += 45;
        } else if (lower.startsWith("eth")) {
            score += 20;
        }
        if (lower.contains("rmnet") || lower.contains("ccmni") || lower.contains("pdp")
            || lower.contains("tun") || lower.contains("tap") || lower.contains("dummy")) {
            score -= 80; // Avoid cellular carrier / VPN interfaces
        }
        return score;
    }

    private void handleConnection(Socket socket) {
        boolean keepSocketOpenForSse = false;
        try {
            socket.setSoTimeout(15000);
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            OutputStream out = socket.getOutputStream();

            String requestLine = readLine(in);
            if (requestLine == null || requestLine.isEmpty()) return;

            String[] reqParts = requestLine.split(" ");
            if (reqParts.length < 2) {
                sendJson(out, 400, "{\"error\":\"Bad request.\"}");
                return;
            }
            String method = reqParts[0].toUpperCase(Locale.US);
            String rawTarget = reqParts[1];

            Map<String, String> headers = new HashMap<>();
            String headerLine;
            while ((headerLine = readLine(in)) != null && !headerLine.isEmpty()) {
                int colon = headerLine.indexOf(':');
                if (colon > 0) {
                    headers.put(
                        headerLine.substring(0, colon).trim().toLowerCase(Locale.US),
                        headerLine.substring(colon + 1).trim()
                    );
                }
            }

            int contentLength = 0;
            String clStr = headers.get("content-length");
            if (clStr != null) {
                try { contentLength = Integer.parseInt(clStr); } catch (NumberFormatException ignored) {}
            }
            if (contentLength > MAX_BODY_BYTES) {
                sendJson(out, 413, "{\"error\":\"Request body too large.\"}");
                return;
            }

            byte[] bodyBytes = new byte[0];
            if (contentLength > 0) {
                bodyBytes = readExactly(in, contentLength);
            }

            String pathOnly = rawTarget;
            String queryStr = "";
            int qIdx = rawTarget.indexOf('?');
            if (qIdx >= 0) {
                pathOnly = rawTarget.substring(0, qIdx);
                queryStr = rawTarget.substring(qIdx + 1);
            }
            Map<String, String> query = parseQuery(queryStr);

            if ("GET".equals(method) && "/api/health".equals(pathOnly)) {
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("rooms", rooms.size());
                o.put("idleTimeoutMinutes", getIdleTimeoutMinutes());
                o.put("idleRemainingSeconds", getIdleRemainingSeconds());
                sendJson(out, 200, o.toString());
                return;
            }

            if ("GET".equals(method) && "/api/server-info".equals(pathOnly)) {
                List<LanAddress> addrs = getLanAddresses();
                JSONArray arr = new JSONArray();
                for (LanAddress a : addrs) {
                    JSONObject ao = new JSONObject();
                    ao.put("name", a.name);
                    ao.put("ip", a.ip);
                    ao.put("url", a.url);
                    ao.put("preferred", a.preferred);
                    arr.put(ao);
                }
                JSONObject o = new JSONObject();
                o.put("port", port);
                o.put("primaryUrl", addrs.isEmpty() ? ("http://127.0.0.1:" + port) : addrs.get(0).url);
                o.put("addresses", arr);
                o.put("persistenceEnabled", true);
                o.put("idleTimeoutMinutes", getIdleTimeoutMinutes());
                long rem = getIdleRemainingSeconds();
                o.put("idleRemainingSeconds", rem < 0 ? JSONObject.NULL : rem);
                sendJson(out, 200, o.toString());
                return;
            }

            if ("GET".equals(method) && "/api/rooms".equals(pathOnly)) {
                JSONObject o = new JSONObject();
                o.put("rooms", serializeRoomsSummary());
                sendJson(out, 200, o.toString());
                return;
            }

            if ("POST".equals(method) && "/api/rooms".equals(pathOnly)) {
                JSONObject body = parseJsonBody(bodyBytes);
                if (body == null) {
                    sendJson(out, 400, "{\"error\":\"Invalid JSON.\"}");
                    return;
                }
                JSONObject resp = handleCreateRoom(body);
                sendJson(out, 201, resp.toString());
                return;
            }

            if (pathOnly.startsWith("/api/rooms/")) {
                String rest = pathOnly.substring("/api/rooms/".length());
                String[] segs = rest.split("/");
                String code = normalizeRoomCode(segs.length > 0 ? segs[0] : "");
                String sub = segs.length > 1 ? segs[1] : "";

                Room room = rooms.get(code);
                if (room == null) {
                    sendJson(out, 404, "{\"error\":\"Room \\\"" + code + "\\\" was not found.\"}");
                    return;
                }

                if (sub.isEmpty() && "GET".equals(method)) {
                    JSONObject o = new JSONObject();
                    synchronized (stateLock) {
                        o.put("room", serializeRoom(room));
                    }
                    sendJson(out, 200, o.toString());
                    return;
                }

                if (sub.isEmpty() && "DELETE".equals(method)) {
                    synchronized (stateLock) {
                        for (ClientPresence cp : room.clients.values()) {
                            for (SseClient sc : cp.streams) sc.close();
                        }
                        rooms.remove(code);
                        touchActivity();
                        persistRoomsToDisk();
                    }
                    notifyStatus();
                    sendJson(out, 200, "{\"ok\":true}");
                    return;
                }

                if ("events".equals(sub) && "GET".equals(method)) {
                    keepSocketOpenForSse = true;
                    handleSseConnection(socket, out, room, query);
                    return;
                }

                if ("action".equals(sub) && "POST".equals(method)) {
                    JSONObject body = parseJsonBody(bodyBytes);
                    if (body == null) {
                        sendJson(out, 400, "{\"error\":\"Invalid JSON.\"}");
                        return;
                    }
                    ActionHttpResponse res = handleRoomAction(room, body);
                    sendJson(out, res.status, res.json);
                    return;
                }
            }

            if ("GET".equals(method) || "HEAD".equals(method)) {
                serveAsset(out, pathOnly, "HEAD".equals(method));
                return;
            }

            sendJson(out, 404, "{\"error\":\"Not found.\"}");
        } catch (Exception ignored) {
        } finally {
            if (!keepSocketOpenForSse) {
                try { socket.close(); } catch (IOException ignored) {}
            }
        }
    }

    private void handleSseConnection(Socket socket, OutputStream out, Room room, Map<String, String> query) {
        String clientId = sanitizeClientId(query.get("clientId"));
        if (clientId.isEmpty()) clientId = "guest_" + randomCode(6);
        String name = sanitizeName(query.get("name"));

        SseClient sseClient = new SseClient(socket, out, clientId);
        ClientPresence presence;
        boolean wasOffline;

        try {
            socket.setSoTimeout(0); // Long-lived SSE stream
            String hdr = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: text/event-stream; charset=utf-8\r\n"
                + "Cache-Control: no-cache, no-transform\r\n"
                + "Connection: keep-alive\r\n\r\n"
                + "retry: 2000\r\n\n";
            if (!sseClient.sendRaw(hdr.getBytes(StandardCharsets.UTF_8))) {
                return;
            }

            String initialFrame;
            synchronized (stateLock) {
                touchActivity();
                presence = ensureClientLocked(room, clientId, name);
                wasOffline = presence.streams.isEmpty();
                presence.streams.add(sseClient);
                initialFrame = "event: state\ndata: " + serializeRoom(room).toString() + "\n\n";
            }

            if (!sseClient.sendRaw(initialFrame.getBytes(StandardCharsets.UTF_8))) {
                presence.streams.remove(sseClient);
                return;
            }

            if (wasOffline) {
                synchronized (stateLock) {
                    broadcastRoomLocked(room, false);
                }
                notifyStatus();
            }

            // Block until client disconnects
            InputStream in = socket.getInputStream();
            byte[] sink = new byte[64];
            while (running && sseClient.open && in.read(sink) != -1) {
                // ignore incoming bytes
            }
        } catch (Exception ignored) {
        } finally {
            sseClient.close();
            synchronized (stateLock) {
                ClientPresence p = room.clients.get(clientId);
                if (p != null) {
                    p.streams.remove(sseClient);
                    if (p.streams.isEmpty() && running) {
                        try { broadcastRoomLocked(room, false); } catch (JSONException ignored) {}
                    }
                }
            }
            notifyStatus();
        }
    }

    private JSONObject handleCreateRoom(JSONObject body) throws JSONException {
        String clientId = sanitizeClientId(body.optString("clientId", ""));
        if (clientId.isEmpty()) clientId = "host_" + randomCode(6);
        String name = sanitizeName(body.optString("name", ""));
        if (name.isEmpty()) name = "Host";
        boolean freeControl = body.optBoolean("freeControl", false);

        Room room;
        JSONObject serialized;
        synchronized (stateLock) {
            String code = generateUniqueRoomCode();
            room = new Room(code, System.currentTimeMillis(), CornerChessEngine.createInitialState());
            room.hostClientId = clientId;
            room.freeControl = freeControl;
            ensureClientLocked(room, clientId, name);
            if (body.has("seat") && !body.isNull("seat")) {
                int seat = body.optInt("seat", -1);
                if (seat >= 0 && seat <= 3) {
                    room.seats[seat] = new SeatHolder(clientId, name, System.currentTimeMillis());
                }
            }
            rooms.put(code, room);
            touchActivity();
            persistRoomsToDisk();
            serialized = serializeRoom(room);
        }
        notifyStatus();
        JSONObject wrap = new JSONObject();
        wrap.put("room", serialized);
        return wrap;
    }

    private static final class ActionHttpResponse {
        final int status;
        final String json;

        ActionHttpResponse(int status, String json) {
            this.status = status;
            this.json = json;
        }
    }

    private ActionHttpResponse errorResp(int status, String message) {
        try {
            JSONObject o = new JSONObject();
            o.put("error", message);
            return new ActionHttpResponse(status, o.toString());
        } catch (JSONException e) {
            return new ActionHttpResponse(status, "{\"error\":\"Error\"}");
        }
    }

    private ActionHttpResponse okRoomResp(Room room) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("room", serializeRoom(room));
        return new ActionHttpResponse(200, o.toString());
    }

    private ActionHttpResponse handleRoomAction(Room room, JSONObject body) {
        try {
            synchronized (stateLock) {
                String clientId = sanitizeClientId(body.optString("clientId", ""));
                if (clientId.isEmpty()) return errorResp(400, "Missing clientId.");
                String cleanName = sanitizeName(body.optString("name", ""));
                ClientPresence client = ensureClientLocked(room, clientId, cleanName);
                if (room.hostClientId == null) room.hostClientId = clientId;

                touchActivity();
                String type = body.optString("type", "");

                if ("set_name".equals(type)) {
                    if (cleanName.isEmpty()) return errorResp(400, "Name cannot be empty.");
                    client.name = cleanName;
                    for (int i = 0; i < 4; i++) {
                        if (room.seats[i] != null && clientId.equals(room.seats[i].clientId)) {
                            room.seats[i].name = cleanName;
                        }
                    }
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                if ("claim_seat".equals(type)) {
                    List<Integer> seatsToClaim = new ArrayList<>();
                    if (body.has("seats") && body.optJSONArray("seats") != null) {
                        JSONArray arr = body.getJSONArray("seats");
                        for (int i = 0; i < arr.length(); i++) seatsToClaim.add(arr.getInt(i));
                    } else if (body.has("seat") && !body.isNull("seat")) {
                        seatsToClaim.add(body.getInt("seat"));
                    } else {
                        return errorResp(400, "Invalid seat index.");
                    }

                    for (int idx : seatsToClaim) {
                        if (idx < 0 || idx > 3) return errorResp(400, "Seat must be 0, 1, 2, or 3.");
                        SeatHolder cur = room.seats[idx];
                        if (cur != null && !clientId.equals(cur.clientId) && isClientOnlineLocked(room, cur.clientId)) {
                            return errorResp(409, CornerChessEngine.PLAYERS[idx].name + " is already claimed by " + cur.name + ".");
                        }
                    }

                    if (body.optBoolean("replace", false)) {
                        for (int r = 0; r < 4; r++) {
                            if (room.seats[r] != null && clientId.equals(room.seats[r].clientId)) {
                                room.seats[r] = null;
                            }
                        }
                    }

                    for (int idx : seatsToClaim) {
                        room.seats[idx] = new SeatHolder(clientId, client.name, System.currentTimeMillis());
                    }
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                if ("release_seat".equals(type)) {
                    Object seatObj = body.opt("seat");
                    if ("all".equals(seatObj)) {
                        for (int r = 0; r < 4; r++) {
                            if (room.seats[r] != null && clientId.equals(room.seats[r].clientId)) {
                                room.seats[r] = null;
                            }
                        }
                    } else {
                        int idx = body.optInt("seat", -1);
                        if (idx < 0 || idx > 3) return errorResp(400, "Invalid seat index.");
                        SeatHolder cur = room.seats[idx];
                        if (cur != null) {
                            boolean canVacate = clientId.equals(cur.clientId)
                                || clientId.equals(room.hostClientId)
                                || !isClientOnlineLocked(room, cur.clientId);
                            if (!canVacate) {
                                return errorResp(403, "Only the seated player or room host can vacate an active seat.");
                            }
                            room.seats[idx] = null;
                        }
                    }
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                if ("set_free_control".equals(type)) {
                    if (!clientIsSeatedOrHostLocked(room, clientId)) {
                        return errorResp(403, "Claim a seat or be room host to change table mode.");
                    }
                    room.freeControl = body.optBoolean("enabled", false);
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                if ("move".equals(type)) {
                    if (!body.has("fromR") || !body.has("fromC") || !body.has("toR") || !body.has("toC")) {
                        return errorResp(400, "Invalid move coordinates.");
                    }
                    int fr = body.getInt("fromR");
                    int fc = body.getInt("fromC");
                    int tr = body.getInt("toR");
                    int tc = body.getInt("toC");

                    int activeSeat = room.game.turn;
                    if (!clientControlsSeatLocked(room, clientId, activeSeat)) {
                        SeatHolder holder = room.seats[activeSeat];
                        String msg = holder != null
                            ? "Waiting for " + holder.name + " (" + CornerChessEngine.PLAYERS[activeSeat].shortName + ") to move."
                            : "Claim " + CornerChessEngine.PLAYERS[activeSeat].name + " (or enable Free Control) to make this move.";
                        return errorResp(403, msg);
                    }

                    CornerChessEngine.ActionResult res = CornerChessEngine.applyMove(room.game, fr, fc, tr, tc);
                    if (!res.ok) return errorResp(400, res.error);
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                if ("promote".equals(type)) {
                    if (room.game.pendingPromo == null) return errorResp(400, "No pending promotion.");
                    int promoPlayer = room.game.pendingPromo.player;
                    if (!clientControlsSeatLocked(room, clientId, promoPlayer)) {
                        return errorResp(403, "Only " + CornerChessEngine.PLAYERS[promoPlayer].name + " can choose the promotion piece.");
                    }
                    CornerChessEngine.ActionResult res = CornerChessEngine.applyPromotion(room.game, body.optString("pieceType", ""));
                    if (!res.ok) return errorResp(400, res.error);
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                if ("resign".equals(type)) {
                    if (!body.has("seat") || body.isNull("seat")) {
                        return errorResp(400, "Invalid seat index.");
                    }
                    int resignSeat = body.optInt("seat", -1);
                    if (resignSeat < 0 || resignSeat > 3) {
                        return errorResp(400, "Invalid seat index.");
                    }
                    if (room.game.winnerTeam != null || room.game.drawReason != null) {
                        return errorResp(400, "Game has already ended.");
                    }
                    if (!clientControlsSeatLocked(room, clientId, resignSeat)) {
                        return errorResp(403, "You can only resign a player you control.");
                    }

                    int mateIdx = (resignSeat + 2) % 4;
                    SeatHolder mateSeat = room.seats[mateIdx];
                    boolean canTransferToMate = room.game.kingAlive[mateIdx]
                        && !room.freeControl
                        && mateSeat != null
                        && mateSeat.clientId != null
                        && !clientId.equals(mateSeat.clientId);

                    if (canTransferToMate) {
                        room.seats[resignSeat] = new SeatHolder(mateSeat.clientId, mateSeat.name, System.currentTimeMillis());
                        broadcastRoomLocked(room, true);
                        JSONObject o = new JSONObject();
                        o.put("room", serializeRoom(room));
                        o.put("outcome", "transferred");
                        o.put("transferredTo", mateSeat.name);
                        return new ActionHttpResponse(200, o.toString());
                    }

                    CornerChessEngine.ActionResult res = CornerChessEngine.applyResign(room.game, resignSeat);
                    if (!res.ok) return errorResp(400, res.error);
                    broadcastRoomLocked(room, true);
                    JSONObject o = new JSONObject();
                    o.put("room", serializeRoom(room));
                    o.put("outcome", "ended");
                    return new ActionHttpResponse(200, o.toString());
                }

                if ("undo".equals(type)) {
                    if (!clientId.equals(room.hostClientId)) {
                        return errorResp(403, "Only the room host can undo moves.");
                    }
                    CornerChessEngine.ActionResult res = CornerChessEngine.applyUndo(room.game);
                    if (!res.ok) return errorResp(400, res.error);
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                if ("reset".equals(type)) {
                    if (!clientId.equals(room.hostClientId)) {
                        return errorResp(403, "Only the room host can reset the game.");
                    }
                    room.game = CornerChessEngine.createInitialState();
                    broadcastRoomLocked(room, true);
                    return okRoomResp(room);
                }

                return errorResp(400, "Unknown action type: " + type);
            }
        } catch (JSONException e) {
            return errorResp(400, "Malformed action payload.");
        } finally {
            notifyStatus();
        }
    }

    private ClientPresence ensureClientLocked(Room room, String clientId, String providedName) {
        ClientPresence cp = room.clients.get(clientId);
        if (cp == null) {
            cp = new ClientPresence(clientId, providedName.isEmpty() ? "Player" : providedName);
            room.clients.put(clientId, cp);
        } else if (!providedName.isEmpty()) {
            cp.name = providedName;
        }
        if (!providedName.isEmpty()) {
            for (int i = 0; i < 4; i++) {
                if (room.seats[i] != null && clientId.equals(room.seats[i].clientId)) {
                    room.seats[i].name = providedName;
                }
            }
        }
        return cp;
    }

    private boolean isClientOnlineLocked(Room room, String clientId) {
        ClientPresence cp = room.clients.get(clientId);
        return cp != null && !cp.streams.isEmpty();
    }

    private boolean clientControlsSeatLocked(Room room, String clientId, int seatIndex) {
        if (room.freeControl) return true;
        SeatHolder s = room.seats[seatIndex];
        return s != null && clientId.equals(s.clientId);
    }

    private boolean clientIsSeatedOrHostLocked(Room room, String clientId) {
        if (room.freeControl) return true;
        if (clientId.equals(room.hostClientId)) return true;
        for (int i = 0; i < 4; i++) {
            if (room.seats[i] != null && clientId.equals(room.seats[i].clientId)) return true;
        }
        return false;
    }

    private JSONObject serializeRoom(Room room) throws JSONException {
        JSONObject o = new JSONObject();
        o.put("code", room.code);
        o.put("version", room.version);
        o.put("createdAt", room.createdAt);
        o.put("updatedAt", room.updatedAt);
        o.put("hostClientId", room.hostClientId == null ? JSONObject.NULL : room.hostClientId);
        o.put("freeControl", room.freeControl);

        JSONArray seatsArr = new JSONArray();
        for (int i = 0; i < 4; i++) {
            SeatHolder s = room.seats[i];
            if (s == null) {
                seatsArr.put(JSONObject.NULL);
            } else {
                JSONObject so = new JSONObject();
                so.put("clientId", s.clientId);
                so.put("name", s.name);
                so.put("online", isClientOnlineLocked(room, s.clientId));
                seatsArr.put(so);
            }
        }
        o.put("seats", seatsArr);

        JSONArray users = new JSONArray();
        for (ClientPresence cp : room.clients.values()) {
            if (!cp.streams.isEmpty()) {
                JSONObject uo = new JSONObject();
                uo.put("clientId", cp.clientId);
                uo.put("name", cp.name);
                users.put(uo);
            }
        }
        o.put("onlineCount", users.length());
        o.put("onlineUsers", users);
        o.put("game", room.game.toPublicJson());
        return o;
    }

    private JSONArray serializeRoomsSummary() throws JSONException {
        List<Room> list = new ArrayList<>(rooms.values());
        Collections.sort(list, new Comparator<Room>() {
            @Override
            public int compare(Room a, Room b) {
                return Long.compare(b.updatedAt, a.updatedAt);
            }
        });
        JSONArray arr = new JSONArray();
        synchronized (stateLock) {
            for (Room room : list) {
                int seatsFilled = 0;
                for (int i = 0; i < 4; i++) if (room.seats[i] != null) seatsFilled++;
                int online = 0;
                for (ClientPresence cp : room.clients.values()) if (!cp.streams.isEmpty()) online++;

                JSONObject o = new JSONObject();
                o.put("code", room.code);
                o.put("seatsFilled", seatsFilled);
                o.put("onlineCount", online);
                o.put("turn", room.game.turn);
                o.put("moveCount", room.game.history.size());
                o.put("freeControl", room.freeControl);
                o.put("winnerTeam", room.game.winnerTeam == null ? JSONObject.NULL : room.game.winnerTeam);
                o.put("drawReason", room.game.drawReason == null ? JSONObject.NULL : room.game.drawReason);
                o.put("updatedAt", room.updatedAt);
                arr.put(o);
            }
        }
        return arr;
    }

    private void broadcastRoomLocked(Room room, boolean shouldPersist) throws JSONException {
        room.version++;
        room.updatedAt = System.currentTimeMillis();
        if (shouldPersist) {
            persistRoomsToDisk();
        }
        byte[] frame = ("event: state\ndata: " + serializeRoom(room).toString() + "\n\n").getBytes(StandardCharsets.UTF_8);
        for (ClientPresence cp : room.clients.values()) {
            for (SseClient s : cp.streams) {
                if (!s.sendRaw(frame)) {
                    cp.streams.remove(s);
                }
            }
        }
    }

    private void broadcastShutdown(String reason, String message) {
        try {
            JSONObject o = new JSONObject();
            o.put("reason", reason);
            o.put("saved", true);
            o.put("message", message);
            byte[] frame = ("event: server_shutdown\ndata: " + o.toString() + "\n\n").getBytes(StandardCharsets.UTF_8);
            for (Room room : rooms.values()) {
                for (ClientPresence cp : room.clients.values()) {
                    for (SseClient s : cp.streams) {
                        s.sendRaw(frame);
                        s.close();
                    }
                    cp.streams.clear();
                }
            }
        } catch (JSONException ignored) {}
    }

    public void persistRoomsToDisk() {
        if (dataFile == null) return;
        try {
            File parent = dataFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();

            long now = System.currentTimeMillis();
            JSONArray savedArr = new JSONArray();
            for (Room room : rooms.values()) {
                if ((now - room.updatedAt) > SAVED_ROOM_MAX_AGE_MS) continue;
                JSONObject ro = new JSONObject();
                ro.put("code", room.code);
                ro.put("createdAt", room.createdAt);
                ro.put("updatedAt", room.updatedAt);
                ro.put("version", room.version);
                ro.put("hostClientId", room.hostClientId == null ? JSONObject.NULL : room.hostClientId);
                ro.put("freeControl", room.freeControl);

                JSONArray seats = new JSONArray();
                for (int i = 0; i < 4; i++) {
                    SeatHolder s = room.seats[i];
                    if (s == null) {
                        seats.put(JSONObject.NULL);
                    } else {
                        JSONObject so = new JSONObject();
                        so.put("clientId", s.clientId);
                        so.put("name", s.name);
                        so.put("claimedAt", s.claimedAt);
                        seats.put(so);
                    }
                }
                ro.put("seats", seats);
                ro.put("game", room.game.toFullJson());
                savedArr.put(ro);
            }

            JSONObject root = new JSONObject();
            root.put("schemaVersion", 1);
            root.put("savedAt", now);
            root.put("rooms", savedArr);

            File tmp = new File(dataFile.getParentFile(), dataFile.getName() + ".tmp");
            FileOutputStream fos = new FileOutputStream(tmp);
            try {
                fos.write(root.toString().getBytes(StandardCharsets.UTF_8));
                fos.getFD().sync();
            } finally {
                fos.close();
            }
            if (!tmp.renameTo(dataFile)) {
                // Fallback overwrite on devices where renameTo fails if destination exists
                if (dataFile.exists()) dataFile.delete();
                tmp.renameTo(dataFile);
            }
        } catch (Exception ignored) {}
    }

    public int loadRoomsFromDisk() {
        if (dataFile == null || !dataFile.exists()) return 0;
        int loaded = 0;
        try {
            ByteArrayOutputStream baos = new ByteArrayOutputStream();
            FileInputStream fis = new FileInputStream(dataFile);
            try {
                byte[] buf = new byte[4096];
                int n;
                while ((n = fis.read(buf)) != -1) baos.write(buf, 0, n);
            } finally {
                fis.close();
            }

            JSONObject root = new JSONObject(new String(baos.toByteArray(), StandardCharsets.UTF_8));
            JSONArray arr = root.optJSONArray("rooms");
            if (arr == null) return 0;

            long now = System.currentTimeMillis();
            synchronized (stateLock) {
                rooms.clear();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject ro = arr.getJSONObject(i);
                    long updatedAt = ro.optLong("updatedAt", now);
                    if ((now - updatedAt) > SAVED_ROOM_MAX_AGE_MS) continue;
                    String code = normalizeRoomCode(ro.optString("code", ""));
                    if (code.isEmpty()) continue;

                    CornerChessEngine.GameState game = CornerChessEngine.GameState.fromFullJson(ro.getJSONObject("game"));
                    Room room = new Room(code, ro.optLong("createdAt", now), game);
                    room.updatedAt = updatedAt;
                    room.version = ro.optInt("version", 1) + 1;
                    room.hostClientId = ro.isNull("hostClientId") ? null : ro.optString("hostClientId", null);
                    room.freeControl = ro.optBoolean("freeControl", false);

                    JSONArray seats = ro.optJSONArray("seats");
                    if (seats != null && seats.length() == 4) {
                        for (int s = 0; s < 4; s++) {
                            if (!seats.isNull(s)) {
                                JSONObject so = seats.getJSONObject(s);
                                room.seats[s] = new SeatHolder(
                                    so.optString("clientId", ""),
                                    so.optString("name", "Player"),
                                    so.optLong("claimedAt", now)
                                );
                            }
                        }
                    }
                    rooms.put(code, room);
                    loaded++;
                }
            }
        } catch (Exception ignored) {}
        return loaded;
    }

    private void serveAsset(OutputStream out, String reqPath, boolean headOnly) throws IOException {
        String clean = "/".equals(reqPath) ? "index.html" : reqPath.replaceFirst("^/+", "");
        if (clean.contains("..") || clean.contains("\\")) {
            sendJson(out, 403, "{\"error\":\"Forbidden.\"}");
            return;
        }
        String assetPath = "web/" + clean;
        byte[] data;
        try {
            InputStream is = assetManager.open(assetPath);
            try {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
                data = baos.toByteArray();
            } finally {
                is.close();
            }
        } catch (IOException e) {
            sendJson(out, 404, "{\"error\":\"Not found.\"}");
            return;
        }

        String mime = guessMime(clean);
        String hdr = "HTTP/1.1 200 OK\r\n"
            + "Content-Type: " + mime + "\r\n"
            + "Cache-Control: no-cache\r\n"
            + "Content-Length: " + data.length + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.UTF_8));
        if (!headOnly) out.write(data);
        out.flush();
    }

    private static String guessMime(String path) {
        String lower = path.toLowerCase(Locale.US);
        if (lower.endsWith(".html")) return "text/html; charset=utf-8";
        if (lower.endsWith(".css")) return "text/css; charset=utf-8";
        if (lower.endsWith(".js")) return "application/javascript; charset=utf-8";
        if (lower.endsWith(".json")) return "application/json; charset=utf-8";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    private static void sendJson(OutputStream out, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        String reason = status == 200 ? "OK" : status == 201 ? "Created" : status == 400 ? "Bad Request"
            : status == 403 ? "Forbidden" : status == 404 ? "Not Found" : status == 409 ? "Conflict" : "Error";
        String hdr = "HTTP/1.1 " + status + " " + reason + "\r\n"
            + "Content-Type: application/json; charset=utf-8\r\n"
            + "Cache-Control: no-store\r\n"
            + "Content-Length: " + bytes.length + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.UTF_8));
        out.write(bytes);
        out.flush();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int prev = -1;
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') {
                byte[] arr = baos.toByteArray();
                int len = (arr.length > 0 && prev == '\r') ? arr.length - 1 : arr.length;
                return new String(arr, 0, len, StandardCharsets.UTF_8);
            }
            baos.write(b);
            prev = b;
            if (baos.size() > 8192) throw new IOException("Header line too long");
        }
        return baos.size() == 0 ? null : new String(baos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static byte[] readExactly(InputStream in, int length) throws IOException {
        byte[] buf = new byte[length];
        int offset = 0;
        while (offset < length) {
            int n = in.read(buf, offset, length - offset);
            if (n == -1) break;
            offset += n;
        }
        if (offset == length) return buf;
        byte[] trimmed = new byte[offset];
        System.arraycopy(buf, 0, trimmed, 0, offset);
        return trimmed;
    }

    private static JSONObject parseJsonBody(byte[] bytes) {
        String raw = new String(bytes, StandardCharsets.UTF_8).trim();
        if (raw.isEmpty()) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (JSONException e) {
            return null;
        }
    }

    private static Map<String, String> parseQuery(String query) {
        Map<String, String> map = new LinkedHashMap<>();
        if (query == null || query.isEmpty()) return map;
        String[] pairs = query.split("&");
        for (String pair : pairs) {
            int eq = pair.indexOf('=');
            try {
                if (eq > 0) {
                    String k = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    String v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    map.put(k, v);
                }
            } catch (Exception ignored) {}
        }
        return map;
    }

    private String generateUniqueRoomCode() {
        for (int attempt = 0; attempt < 50; attempt++) {
            String code = randomCode(4);
            if (!rooms.containsKey(code)) return code;
        }
        return randomCode(6);
    }

    private String randomCode(int len) {
        StringBuilder sb = new StringBuilder(len);
        for (int i = 0; i < len; i++) {
            sb.append(ROOM_ALPHABET.charAt(random.nextInt(ROOM_ALPHABET.length())));
        }
        return sb.toString();
    }

    private static String sanitizeName(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("[\\r\\n\\t]+", " ").trim();
        return cleaned.length() > 24 ? cleaned.substring(0, 24) : cleaned;
    }

    private static String sanitizeClientId(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replaceAll("[^a-zA-Z0-9_-]", "");
        return cleaned.length() > 48 ? cleaned.substring(0, 48) : cleaned;
    }

    private static String normalizeRoomCode(String raw) {
        if (raw == null) return "";
        String cleaned = raw.toUpperCase(Locale.US).replaceAll("[^A-Z0-9]", "");
        return cleaned.length() > 8 ? cleaned.substring(0, 8) : cleaned;
    }
}
