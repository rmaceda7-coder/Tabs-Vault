# TabsVault: Session Handoff (entry criteria for the next session)

> **Read this first.** It is the single source of truth for where the project stands, how to run it, what was decided, and what comes next. Then read [ARCHITECTURE.md](ARCHITECTURE.md) and [DEVELOPMENT.md](DEVELOPMENT.md). The roadmap with per-step status is in [../ROADMAP.md](../ROADMAP.md).

Last updated: 2026-12-08, end of session 1.
Repository: https://github.com/rmaceda7-coder/Tabs-Vault

---

## 1. What TabsVault is

A desktop (Windows) and mobile (Android) app for storing, writing, playing back and practising **guitar and bass tabs**, built for Ramiro (the creator), then shared with bandmates. The practice view is modelled on Guitar Pro: auto-scrolling cursor, loop sections, speed and volume, metronome and count-in, and solo/mute per track.

- One codebase: **React + TypeScript + Vite**, wrapped by **Tauri v2** for Windows and Android.
- Notation, rendering and playback: **alphaTab 1.9** (Guitar Pro 3–8 / MusicXML import, GP7 export).
- Storage: plain files (`.gp` per song + `library.json`) in the app data folder; IndexedDB in the plain web build.
- Audio → tab: **Spotify Basic Pitch** (TensorFlow.js) running on the device in a Web Worker.

### The creator's musical setup (important for the audio features)
- **Bass, 4 strings, D standard: D1 G1 C2 F2** (low → high). Ramiro described it as "highest to lowest F, C, G, D".
- **Guitar: assumed "same conversion"** = D standard D2 G2 C3 F3 A3 D4. **Not confirmed**; ask if in doubt.
- Instruments tuned to **A4 = 432 Hz** (≈ −32 cents from standard). Songs mostly in **C**.
- These are the defaults to test against. Presets exist: `Bass 4 D Standard (D G C F)`, `Guitar D Standard (D G C F A D)`.

---

## 2. Status at the end of session 1

| Step | Scope | State |
|---|---|---|
| 0 | Web core: library, viewer/player, practice controls, GP/MusicXML import, `.gp` export | ✅ done |
| 1 | Native shell: Tauri for Windows (MSI + NSIS) and Android (APK) | ✅ done, tested by user on PC + phone |
| 2 | File storage, crash safety, history, migration, `.tabsvault` backup/restore | ✅ done, tested by user |
| 3 | Audio → tab (record / upload) | ✅ built; **round-1 feedback addressed, awaiting the user's re-test** |
| 4 | Editor engine (cursor, commands, undo/redo, validation, autosave) | ⏳ next |
| 5 | Editor input (keyboard, touch fret pad), techniques, track settings | ⬜ |
| 6 | Photo → tab (Claude vision) + paste ASCII tab | ⬜ |
| 7 | Sharing with bandmates (`.tabsvault` per band, "Open with", file associations) | ⬜ (backup format already exists) |
| 8 | Chord boxes, speed trainer, saved loop sections, polish | ⬜ |
| 9 | Release: signed Windows installer + signed Android APK, beta round | ⬜ |

**Test suite:** 45 unit tests (Vitest), all passing (`npm test`).

### User feedback log (chronological)
1. Step 1: speed slider moved the whole toolbar (label width changed), so the slider labels are now fixed width. A **volume** slider was added.
2. Step 2: dragging the speed slider muted the music, because each step re-seeked the synth. Speed is now applied **on release**.
3. Step 3 round 1: "not accurate" (wrong notes, frets, rhythm, missing and extra notes) on a D-standard bass at A = 432. The user asked for an **input level meter**, and for **different setups** (tuning, reference pitch, key). All of these were implemented (see §3.4). **The user has not re-tested yet.** Items 2–3 of that checkpoint (guitar upload, practise a saved transcription) are also untested.

### Waiting for the user (do these first next session)
- Re-test Audio → tab with **D standard bass, 432 Hz, key C**: tuner on open strings, level in the green, record a short line with headphones.
- If still inaccurate, ask for the **⤓ WAV** export of the take and analyse it (see the `audio-accuracy-check` skill).
- Confirm the guitar tuning (assumed D G C F A D).
- Confirm microphone recording **inside the Windows app** works (WebView2 permission prompt; never tested by me).
- Real-phone recording (only tested on the emulator, whose mic carries a ~200 Hz tone).

---

## 3. What was implemented (by area)

### 3.1 Library and practice (Step 0–1)
- Library: bands (add/delete; deleting keeps songs under "No band"), search (title/band/tag), instrument filter, song cards with track chips.
- New song: title, band, tempo, bars, tracks with tuning presets (built-in + custom). Empty songs are built from **alphaTex**.
- Demo song ("Demo Groove", guitar + bass) for an empty vault.
- Song view: play/pause (Space), stop, time display, **Speed 25–150 %** (applied on release), **Volume** (remembered), Loop (drag across bars to select), Metronome, Count-in, Notation toggle, Page/Horizontal layout, track selector with Solo/Mute, Details (title, band, tags, notes), **History** (restore one of the last 10 versions), Export `.gp`, Delete.
- In-app dialogs (`ask.confirm/alert/prompt/choose`) replace `window.confirm/prompt`, which are unreliable in Android WebView.
- Phone layout: compact single-row scrollable toolbars, smaller notation scale, safe-area insets.

### 3.2 Native shell (Step 1)
- Tauri v2, identifier `com.rmaceda.tabsvault` (Android debug build: `com.rmaceda.tabsvault.debug`).
- Plugins: `dialog`, `fs`. Capabilities in `src-tauri/capabilities/default.json` (app-data read/write recursive, read/write of user-picked files).
- App icon generated from `src-tauri/app-icon.svg` (`npx tauri icon`).
- Android: `src-tauri/gen/android` is committed. Manifest adds `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`. `gradle.properties` has `kotlin.incremental=false` (the cargo registry on C: and the project on D: break Kotlin incremental caches).

### 3.3 Storage and backups (Step 2)
- `FileBackend` (native): `vault/library.json` (+ `.bak`), `vault/songs/<id>.gp`, `vault/history/<id>/<ms>.gp` (last 10, strictly increasing stamps). Atomic writes (tmp + rename), serialized write queue, recovery of orphaned song files, fallback to `.bak` if JSON is damaged. Delete keeps the last content in history.
- `IndexedDbBackend` (web build) and **one-time migration** IndexedDB → files (marker file `migrated-from-browser.txt`; browser copy kept).
- `.tabsvault` = zip (fflate, stored) of `manifest.json` + `songs/<id>.gp`. Full backup or per band. Import detects backups **by content** (`looksLikeBackup`), not extension. Duplicate handling: keep mine / replace mine (old version goes to history) / keep both ("(imported)"). Bands are matched by id or by name.
- File picking uses the **native picker + `fs.readFile`** (the Android WebView `<input type=file>` returned 0-byte files for freshly written content URIs).

### 3.4 Audio → tab (Step 3 + round-1 feedback)
Pipeline: audio → (reference-pitch correction) → Basic Pitch in a worker → note extraction at a sensitivity → loudness gate → time rescale → cleanup (range, min length, mono, merges) → tempo / grid origin → quantize (16ths or triplets) → overtone filter (chords) → fret assignment (Viterbi) → alphaTex → alphaTab Score → preview / save.

- **Sources:** record (AudioWorklet on the same AudioContext as the metronome; count-in 0–2 bars; click at 2.6/3.2 kHz, above any instrument note) or upload (wav/mp3/m4a/aac/ogg/opus/flac/webm, ≤ 10 min).
- **Input check** (`InputCheck.tsx`): peak meter in dBFS with zones (quiet < −40, hot > −3), peak hold, messages; **input device** select; **gain** 0.5–8×; **tuner** (YIN, `pitch.ts`) showing note, cents vs the chosen A4, and which open string.
- **Setup** (remembered in `localStorage` key `tv.audioSetup`): tuning (built-in + **custom tunings**, `tv.customTunings`), **reference pitch** 440/432/442/444/other, **key** (key signature), single notes / chords, time signature (4/4, 3/4, 2/4, 6/8, 5/4), shortest note (16ths / 8th triplets).
- **Reference pitch:** `toModelInput(buffer, a4)` resamples by 440/a4 so notes land on standard pitches; note times are multiplied back by `timeScale`. Changing A4 after analysis shows "Re-analyse at A4 = …".
- **Result controls:** Sensitivity 1–5 (default 2; re-extraction is instant, the model output is cached in the worker), tempo field with ½× / 2× (uploads), **Beat grid ◀ ▶** (shift by one grid slot, e.g. for Bluetooth latency), Original audio / Tab A/B playback, **⤓ WAV** export, Save to library (tags `from audio`, `A=432`; notes record the tuning and reference).
- **Accuracy work:** first note defines the downbeat (uploads); `refineGridOrigin` ±80 ms around the measured latency (recordings); single-note mode keeps the loudest note per slot and merges re-detections; octave overtones quieter than 0.6× the root are dropped in chord mode; the **loudness gate** drops notes > 35 dB below the take's peak or below −58 dBFS, and a silent take gives a clear message; on **bass, the lowest 7 semitones get a second, more sensitive pass** (merged without duplicates or ghosts).
- **Measured on synthetic recordings** (generated by `scripts/make-test-audio.mjs`): E-standard bass line 18/18 notes, 1 extra; power-chord riff 9/10 chords; D-standard bass at 432 Hz, 132 BPM: **19/19, 0 extra, tempo exact** (was 15/19 with tempo 140 before reference-pitch support). Real instruments are untested.

---

## 4. Key decisions (and why)
- **alphaTab** as the notation engine: it gives GP import/export, rendering and a synth player for free. It has no editor, so Steps 4–5 build one over its model.
- **Storage as GP7 bytes** keeps songs openable in Guitar Pro, TuxGuitar and MuseScore. Metadata lives separately in `library.json`.
- **IndexedDB was replaced by files** in native builds, because the WebView storage can be wiped by the OS or by "Clear app data".
- **Tied chords are written as chord + rest**: alphaTab 1.9's alphaTex parser crashes on tied chords `(-.3 -.2)`. Single-note ties `-.3` work. When the editor builds Scores directly through the model API, this limit goes away.
- **Speed applied on release**: `api.playbackSpeed` re-seeks the synth (audio drop-out).
- **Default sensitivity 2**: the best precision/recall balance on the test recordings.
- **Photo → tab will use the Claude vision API** (user-approved, with a review screen; key in secure storage). Check current model IDs with the `claude-api` skill before implementing.

---

## 5. Gotchas learned the hard way
1. **Bash heredocs mangle backslashes** in this environment (`\\` → `\`, `\v` became a vertical tab in README). Write files containing backslashes (alphaTex `\title`, Windows paths, regexes) with the **Write/Edit tools**, not `cat <<EOF`. Code uses `String.fromCharCode(92)` for alphaTex tags.
2. **TensorFlow.js 3.x in a Web Worker** throws `window is not defined` from `setTimeoutCustom`, and the WebGL backend then hangs forever. `src/audio/workerShim.ts` (imported first in the worker) defines `window = undefined`.
3. **Android WebView `<input type=file>`** can return 0 bytes for files just written via a content URI. Always use `pickFiles()` (native dialog + `fs.readFile`).
4. **Vite processes survive `TaskStop`** on Windows. Free port 5317 with `Get-NetTCPConnection -LocalPort 5317` → `Stop-Process`.
5. **`npm run tauri`** must exist (the Android Gradle build calls it).
6. **Kotlin incremental cache errors** (C: vs D: drives): fixed by `kotlin.incremental=false`.
7. **Playwright MCP** intercepts file choosers: click the button, then use `browser_file_upload`. Its output folder `D:\Dev\Projects\.playwright-mcp` should be deleted after a session.
8. **Emulator microphone is not silent** (~200 Hz tone at −39 dB). Don't judge "silence" handling on it.
9. **Dev-only test hooks** (stripped from production builds): `window.__tvApi` (alphaTab API), `window.__tvBarStart` (recording bar-1 time), `window.__tvAudio` (raw notes, timing). Used by the browser test recipes.
10. PowerShell `>` redirection corrupts binary output (`adb exec-out screencap`): use Bash for that.

---

## 6. Environment (this PC)
- Windows 11, Node 24, npm 11, Rust stable 1.100 (rustup in `%USERPROFILE%\.cargo\bin`, may be missing from PATH in a fresh shell), Android targets installed.
- MSVC Build Tools 2022 + Windows SDK 10.0.26100.
- Android SDK `%LOCALAPPDATA%\Android\Sdk`, **NDK 30.0.16248370**, platform 37, emulator AVD `Medium_Phone_API_37.0` (x86_64).
- JDK 21 (Adoptium).
- Env for Android builds: `ANDROID_HOME`, `NDK_HOME` (set per command; see DEVELOPMENT.md).

---

## 7. Next steps (recommended order)
1. **Audio re-test with the user** (§2). Tune defaults from their WAVs. Add custom tunings to `.tabsvault` backups.
2. **Step 4: editor engine** (agent `tab-editor-engineer`):
   - cursor (track → bar → beat → string)
   - command objects with undo/redo
   - set/clear fret; duration, dots, tuplets, rests
   - insert/delete beats and bars, copy/paste, time signature and tempo changes
   - bar-length validation, autosave through `saveSong` (history already handled)
   - "add transcription as a track to an existing song"
   Build Scores through the **alphaTab model API** (no alphaTex), then `score.finish()` and re-render.
3. **Step 5: editor input**: desktop keyboard, Android touch fret pad, techniques, track settings (tuning, capo, strings).
4. **Step 6: photo → tab** (agent `photo-import-engineer`): ASCII-tab parser first (free, local), then Claude vision with a strict JSON schema and a review screen.
5. **Step 9 groundwork:** release signing (Android keystore, Windows code signing), a smaller APK (release build), versioning.

---

## 8. Agents and skills (in `.claude/`)
| Agent | Use for |
|---|---|
| `tab-editor-engineer` | Steps 4–5: editor engine and input over the alphaTab model |
| `audio-transcription-engineer` | Audio → tab accuracy, tuning, recording, the worker pipeline |
| `photo-import-engineer` | Step 6: ASCII tab parser + Claude vision import |
| `native-release-engineer` | Tauri builds, Android/Windows packaging, signing, permissions |
| `qa-verifier` | Independent verification: unit tests, browser e2e, emulator, accuracy scoring |
| `docs-keeper` | Keep HANDOFF / ROADMAP / README / ARCHITECTURE current at session end |

| Skill | Use for |
|---|---|
| `build-installers` | Build Windows MSI/NSIS + Android APK and collect them in `builds/` |
| `android-emulator-test` | Install, launch, tap, screenshot and read files on the emulator |
| `browser-e2e` | Drive the dev server with Playwright MCP (uploads, fake microphone, dev hooks) |
| `audio-accuracy-check` | Generate or score test recordings against known notes |
| `session-handoff` | End-of-session documentation update + commit/push checklist |

## 9. Conventions
- Creator signature preference: README shows the creator; AUTHORS.md holds the contact details. Never add them to unrelated projects.
- Don't commit or push unless the user asks. End commit messages with the attribution line given by the harness.
- Every step ends with a **user checkpoint**; summarise what to test, and record the feedback in §2 of this file and in the ROADMAP.
- Verify on the real target: run unit tests, exercise the UI in the browser, and test on the Android emulator for anything platform-specific.
