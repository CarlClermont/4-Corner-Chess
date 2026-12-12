# Project Agent Rules

Follow these rules for every change in this repository.

## 1. Zero Third-Party Dependencies
- Do **not** add third-party libraries, frameworks, CDN scripts, external fonts, or npm/Gradle packages to the app or package configuration.
- Keep `"dependencies": {}` empty in `package.json` and keep `dependencies {}` empty in `android/app/build.gradle`.
- Implement all server, client, UI, SVG, and Android functionality using only built-in Node.js modules, standard browser APIs, vanilla HTML/CSS/JS, and standard Android SDK APIs so the app works completely offline on local Wi-Fi and mobile hotspots.

## 2. Timeless Documentation & Copy
- Write all documentation (`README.md`, rules text, UI labels, code comments, and specifications) in **timeless present tense** describing how the system works as a permanent fact.
- Do **not** include relative time markers, changelog language, or references to previous states (avoid words and phrases like "new", "now", "currently", "recently", "updated", "changed from", "previously", "used to", "legacy", or "for now").
- Document behavior concisely and accurately based on the current source of truth in the codebase.

## 3. Android Asset Sync & Verification
- After modifying any file in `public/` or `shared/engine.js`, sync the embedded Android web assets with `node scripts/sync-android-assets.js`.
- Run `node test/verify.js` after changes and confirm all checks pass before finishing.
