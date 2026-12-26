# TabsVault Development Guide

## Prerequisites
| Tool | Version used | Notes |
|---|---|---|
| Node.js / npm | 24 / 11 | |
| Rust (rustup) | stable 1.100 | `%USERPROFILE%\.cargo\bin` may not be on PATH in a new shell |
| MSVC Build Tools 2022 | C++ workload + Windows SDK 10.0.26100 | needed by Rust on Windows |
| Android SDK | platform 37, build-tools 36 | `%LOCALAPPDATA%\Android\Sdk` |
| Android NDK | 30.0.16248370 | Android Studio → SDK Manager → SDK Tools → NDK (Side by side) |
| JDK | 21 | |
| Rust Android targets | aarch64, armv7, i686, x86_64 `-linux-android(eabi)` | `rustup target add …` |

First time on a new machine:
```bash
npm install
rustup default stable
rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
```

## Everyday commands
```bash
npm run dev          # web build at http://localhost:5317 (IndexedDB storage)
npm test             # unit tests (Vitest)
npm run build        # type-check + production web bundle (dist/)
npm run tauri dev    # desktop app with hot reload
```

PowerShell environment for native builds:
```powershell
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:NDK_HOME = "$env:ANDROID_HOME\ndk\30.0.16248370"
npx tauri build                                            # Windows: MSI + NSIS setup in src-tauri/target/release/bundle
npx tauri android build --debug --apk --target aarch64     # phones
npx tauri android build --debug --apk --target x86_64      # emulator
npx tauri android dev                                      # live on a connected device / emulator
```
The APK lands in `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`. Copies for the user go into `builds/` (git-ignored). The debug APK is about 145 MB; a signed release build will be much smaller (Step 9).

## Testing

### Unit tests
`npm test`: all in `src/**/*.test.ts`, node environment. Add tests next to the module. Pure logic (storage, backups, the audio pipeline) is designed to be testable without a browser.

### On-device OCR accuracy (browser)
```bash
mkdir -p public/__test-ocr && cp .test-audio/screenshot2.png .test-audio/basstabs*.txt public/__test-ocr/
npx vite   # then Playwright MCP: browser_run_code_unsafe with filename scripts/ocr-bench.js
rm -rf public/__test-ocr   # before any build: everything in public/ ships in the app
```
The bench scores OCR → parser against the parsed `.txt` (notes right / missed / extra) for the creator's screenshot and for renders in several fonts and as simulated photos. Dev builds expose `window.__tvOcr = { read, parse, layout }`; `read(blob, undefined, { keepImage: true })` returns the cleaned image the OCR saw (`debug.image`), and `{ psm }` tries another page-segmentation mode.

### Handwriting model (on-device photo reader)
The model in `public/models/hand-digits/` (digits, x, parentheses; 28×28) is trained outside the app:
```bash
# once, in a scratch folder (not the repo): TensorFlow.js for Node + MNIST
npm init -y && npm install @tensorflow/tfjs-node@4.22.0
npm install-scripts approve @tensorflow/tfjs-node && npm rebuild @tensorflow/tfjs-node
cp node_modules/@tensorflow/tfjs-node/deps/lib/tensorflow.dll node_modules/@tensorflow/tfjs-node/lib/napi-v8/   # Windows
# MNIST: train/t10k images and labels (idx) from storage.googleapis.com/cvdf-datasets/mnist/, gunzipped into data/
# then, from the repo:
TFJS_DIR=<scratch> MNIST_DIR=<scratch>/data EXTRA=.test-audio/handwriting-samples.json EPOCHS=6 node scripts/train-hand-digits.cjs
```
About 5 minutes on this PC. `EXTRA` adds the creator's labelled characters: `train` joins the training data, `test` is only measured. To label more, run the photo reader with `{ keepGlyphs: true }` (dev hook) and align each line's readings with the reference tab; the session-4 snippet is in HANDOFF. The app prepares characters with `normalizeGlyph`, which must match `normalize()` in the script.

### Rust tests (photo → tab, secure store)
```powershell
cd src-tauri
cargo test -p tauri-plugin-secure-store           # round trip through Windows Credential Manager
cargo test --lib -- --include-ignored             # error mapping + a real HTTPS call with a FAKE key (expects 401, free)
```
Never put a real API key in a test. To try a real photo, enter your key in the installed app (🔑 API key); the browser dev build has no native side and uses `window.__tvPhotoMock` instead (see ARCHITECTURE "Photo → tab").

### Browser end-to-end (Playwright MCP)
1. `npx vite` in the background (port 5317, strict).
2. `browser_navigate http://localhost:5317`.
3. File uploads: click the button, then `browser_file_upload` with an absolute path.
4. Dev-only hooks:
   - `window.__tvApi`: alphaTab API of the visible tab (read `score`, wrap `playbackSpeed`, …)
   - `window.__tvAudio`: `{ raw, timing, sampleRate, duration }` of the Audio → tab screen
   - `window.__tvBarStart`: `performance.now()` time of bar 1 of the current recording
5. Fake microphone: override `navigator.mediaDevices.getUserMedia` to return a `MediaStreamDestination` playing a WAV served from `public/` (remove the file afterwards). Schedule it against `__tvBarStart` for exact alignment.
6. Clean up afterwards: stop Vite (free port 5317) and delete `D:\Dev\Projects\.playwright-mcp`.

### Audio accuracy
`node scripts/make-test-audio.mjs .test-audio` creates:
- `bass-line-100bpm.wav/.json` (E standard, 440)
- `guitar-powerchords-120bpm.wav/.json`
- `dstd-bass-C-432-132bpm.wav/.json` (the creator's setup)
- `open-D1-432.wav` (tuner)

Score the transcription against the JSON notes using a longest-common-subsequence match (recipe in `.claude/skills/audio-accuracy-check`). Baselines: E-std bass 18/18 (+1 extra) · chords 9/10 · D-std@432 19/19 (+0), tempo exact.

### Android emulator
- AVD `Medium_Phone_API_37.0` (x86_64): `emulator -avd Medium_Phone_API_37.0 -no-snapshot-save -no-boot-anim`.
- `adb install -r <apk>`, launch with `adb shell monkey -p com.rmaceda.tabsvault.debug -c android.intent.category.LAUNCHER 1`.
- Screenshots with Bash (`adb exec-out screencap -p > file.png`), never PowerShell redirection.
- App files: `adb shell run-as com.rmaceda.tabsvault.debug ls vault/songs`.
- Push test files: `adb push file.wav /sdcard/Download/`.
- Its microphone carries a ~200 Hz tone, so it is not a silent input.

## Conventions
- TypeScript strict with `erasableSyntaxOnly` (no constructor parameter properties, no enums).
- Write files containing backslashes with an editor tool, not shell heredocs.
- Keep platform specifics in `src/platform/` and `src/db/tauriFs.ts`.
- Strings shown to the user live in the components (English only for now).
- Third-party credits and licenses: AUTHORS.md (alphaTab MPL-2.0, Sonivox, Bravura OFL, Basic Pitch Apache-2.0, TF.js Apache-2.0).
