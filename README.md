# 4-Player 2v2 Corner Chess (Local Wi-Fi & Portable Android Host)

A mobile-friendly 4-Player 2v2 Corner Chess multiplayer game (works on both **iPhone Safari** and **Android Chrome**, and can be added to Home Screen as a PWA) with **zero third-party dependencies**:
- **PC / Laptop Host** (`server.js` — pure built-in Node.js modules)
- **Portable Native Android Host App** (`android/` — pure Android SDK + Java, `dependencies {}` is completely empty!)

Both hosts automatically **save active games to disk** and **auto-stop after 15 minutes of inactivity** (configurable), so the server never runs forever or drains battery — and when you start the host again, your games are right there ready to **Resume**!

---

## 1. Hosting on Your Computer (Node.js)

1. Double-click **`start.bat`** (or run `node server.js`).
2. Open `http://localhost:3000` (or the printed Wi-Fi URL) and tap **Create Local Multiplayer Room**.
3. Tap **Share / QR** — nearby friends on the same Wi-Fi (Android or iPhone) scan the QR code or open the link.

### Persistence & Auto-Stop Options
- Games automatically save atomically to `data/rooms.json` after every move, seat change, or shutdown, and reload when the server restarts.
- Default idle timeout is **15 minutes** of no game/room activity (background keepalive pings do not reset the timer). When it triggers, the server saves all rooms, notifies open phones with a **"Host Server Paused — Game Saved"** banner, and shuts down cleanly.
- Customize via CLI flags:
  ```powershell
  node server.js --timeout 30        # Change idle auto-stop to 30 minutes
  node server.js --no-timeout        # Disable auto-stop
  node server.js --port 8080         # Use a different port
  ```

---

## 2. Hosting From Your Android Phone (Take It Anywhere!)

The **`android/`** folder is a complete standalone native Android app (**0 third-party libraries** — pure Java + standard Android SDK) that runs the exact same HTTP/SSE server + 4-Player Corner Chess engine directly on your phone!

### What the Android App Includes
- **Built-in Start / Stop Host Bar**: Start or stop the phone server anytime, right above the embedded game board.
- **Works on Shared Wi-Fi OR Mobile Hotspot**: Even without Wi-Fi (e.g., on a trip, at a park, or in a cafe), turn on your Android **Personal Hotspot**, have nearby iPhones & Android phones connect to your hotspot, tap **Share / QR**, and play!
- **Battery-Safe Auto-Stop & Save**:
  - Defaults to **15 minutes** of inactivity (tap the `Idle: 15m` button in the top bar to switch between `5m`, `15m`, `30m`, `60m`, or `Off`).
  - Runs as an Android Foreground Service while active with a persistent notification showing your join URL, auto-stop countdown, and a **1-tap Stop Host** button.
  - Saves every game automatically to private app storage (`rooms.json`) before stopping so you can pick up any paused game later.

### How to Build & Install the APK
- **Option A — Android Studio (Local Build)**:
  1. Open the **`android/`** folder in [Android Studio](https://developer.android.com/studio).
  2. Click **Build → Build Bundle(s) / APK(s) → Build APK(s)** (or click **Run ▶** with your Android phone connected via USB).
  3. Install `android/app/build/outputs/apk/debug/app-debug.apk` on your phone.
- **Option B — Zero Local Install via GitHub Actions**:
  1. Push this repo to GitHub.
  2. Open the **Actions** tab → **Build Android Host APK** → download the **`CornerChessHost-debug-apk`** artifact onto your phone and install it!

---

## Troubleshooting Local Wi-Fi Access on Windows
If phones on the same Wi-Fi cannot load the link when hosting from Windows:
1. Confirm the phone and PC are on the **same Wi-Fi network** (not Guest Wi-Fi or cellular data).
2. If your PC has multiple network adapters (like WSL/Docker/VPN), open **Share / QR** and pick your Wi-Fi IP from the **Network Interface** dropdown.
3. Allow port `3000` through Windows Firewall (Private network):
   ```powershell
   netsh advfirewall firewall add rule name="Corner Chess LAN" dir=in action=allow protocol=TCP localport=3000 profile=private
   ```

## Project Layout
- `shared/engine.js` — Isomorphic 4-Player 2v2 Corner Chess rules engine (shared by Node server & browser).
- `server.js` — Zero-dependency Node.js HTTP + SSE room server with atomic persistence & idle auto-shutdown.
- `public/` — Mobile-first web UI, PWA manifest, and in-house QR generator (`public/qr.js`).
- `android/` — Standalone zero-dependency native Android Host app (`CornerChessEngine.java`, `CornerChessHttpServer.java`, `HostServerService.java`, `MainActivity.java`).
- `scripts/sync-android-assets.js` — Copies `public/` and `shared/engine.js` into `android/app/src/main/assets/web/`.
- `test/verify.js` — Automated rules, QR code, SSE sync, persistence, and idle auto-shutdown verification suite.
