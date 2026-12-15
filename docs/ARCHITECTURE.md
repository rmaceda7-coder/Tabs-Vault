# TabsVault Architecture

## Overview

```
┌──────────────── React UI (src/app, src/components) ────────────────┐
│ Library ─ SongView (practice, ✎ edit) ─ AudioImport (audio → tab)   │
│ Dialogs (in-app confirm/alert/prompt/choose) · TabViewer · InputCheck│
└───────────────┬───────────────────────────┬────────────────────────┘
                │                           │
   core/io, core/model                 src/audio
   (alphaTab Score ⇄ GP7,              (recorder, worker, pipeline)
    tunings, backups)                        │
                │                     Basic Pitch (TF.js) in a Web Worker
   src/db (repository facade)
     ├─ FileBackend  ── Tauri fs plugin ── <AppData>/vault  (Windows / Android)
     └─ IndexedDbBackend ── browser IndexedDB               (plain web build)
   src/platform/files (native save/open dialogs, browser fallbacks)

Tauri v2 shell (src-tauri): Windows (WebView2) · Android (System WebView)
```

Navigation is a tiny Zustand store (`src/app/store.ts`): `view = library | song(id) | audio | textTab(text?, fileName?)`.

## Source map

| Path | Responsibility |
|---|---|
| `src/App.tsx` | Top bar, view switch, `DialogHost` |
| `src/app/Library.tsx` | Bands sidebar, search/filter, song cards, New song dialog, Import, Backup menu, Audio → tab entry |
| `src/app/SongView.tsx` | Practice view: player controls, tracks (solo/mute), details, history, export, delete; **✎ Edit** mounts `EditorSession` and reloads from storage when done |
| `src/editor/engine.ts` | **Tab editor engine** (Step 4): `TabEditor` with cursor (track → bar → beat → string, string 1 = lowest), commands (fret, clear, rest, duration, dot, triplet, insert/delete beat and bar, copy/paste bar, time signature, tempo), undo/redo (JSON snapshots, 200 steps, two-digit frets folded into one step), bar validation (`barStatus`, `invalidBars`, ticks with dots/tuplets) |
| `src/editor/TrackDialog.tsx` | Track settings: name, tuning preset, capo, add/delete track |
| `src/editor/EditorSession.tsx` | Edit mode UI (Step 5: techniques row, fret pad, tap-a-string-line, note audition, phone layout): toolbar, status line, keyboard map, click-to-cursor (`beatMouseDown` / `noteMouseDown`, needs `includeNoteBounds`), cursor + bad-bar overlay from `api.boundsLookup`, autosave 1.2 s after the last edit |
| `src/core/io/titles.ts` | `uniqueTitle`: free library names ("Riff 2", "Recording 1"…) |
| `src/app/AudioImport.tsx` | Audio → tab screen: setup, input check, record/upload, analysis, result controls, save |
| `src/app/TabImport.tsx` | Text tab → song screen (view `textTab`): paste / open .txt, tuning from string names, note length, live preview next to the text, Save / Add to a song |
| `src/import/tabSong.ts` | `TabSong`: the format every tab import produces (text now, photo next): tracks, tuning, bars (measured or not), beats, notes {string 1 = highest, fret, techniques}, sections, warnings |
| `src/import/asciiTab.ts` | Text tab parser (pure): systems, labels → tuning (`guessTuning`), columns → beats/chords, bar lines, techniques, `(x6)` / `X4` / `RIFF 1 x2` repeats written out; `looksLikeTextTab` (content check, Android may hide the .txt name) |
| `src/import/photoPrompt.ts` | Photo → tab: system prompt, JSON schema, `parsePhotoReading`, `readingNotes` (chords + sheet text → song notes) |
| `src/platform/photo.ts` | Photo → tab app side: `prepareImage`, key status/save/remove, `readTabPhoto` (invoke + progress), error messages, dev mock |
| `src-tauri/src/photo.rs` | Native: key commands, the Messages API call (streaming, error mapping); tests: status mapping, real 401 with a fake key (`--ignored`) |
| `src-tauri/plugins/tauri-plugin-secure-store` | Local Tauri plugin: OS secure store (Windows Credential Manager / Android Keystore via `SecureStorePlugin.kt`) |
| `src/import/toScore.ts` | `TabSong` → alphaTex → Score: lengths (given, fitted into marked bars, or a default for unmarked runs, padded with rests), sections, techniques as alphaTex note effects |
| `src/app/backupActions.ts` | Export everything / one band; restore with duplicate strategy |
| `src/app/store.ts` | View + cached bands/songs |
| `src/components/TabViewer.tsx` | alphaTab API wrapper (render + synth player, auto-scroll container) |
| `src/components/Dialogs.tsx` | Promise-based in-app dialogs (`ask.*`) |
| `src/components/InputCheck.tsx` | Level meter (dBFS zones, peak hold) + tuner |
| `src/components/TuningEditor.tsx` | Custom tuning dialog (4–8 strings) |
| `src/core/io/gp.ts` | `loadScore` (any supported format), `exportGp7`, `summarize` (title, tempo, tracks, instrument guess) |
| `src/core/io/library.ts` | `addScoreToLibrary`, `importFileToLibrary` |
| `src/core/io/backup.ts` | `.tabsvault` create/read/detect/merge |
| `src/core/model/newSong.ts` | Built-in `TUNINGS`, empty-song alphaTex builder |
| `src/core/model/tunings.ts` | Built-in + custom tunings, note name ⇄ MIDI |
| `src/core/model/demo.ts` | Demo song |
| `src/db/*` | `types.ts` (Band, SongMeta, VaultBackend), `fileBackend.ts`, `idbBackend.ts`, `tauriFs.ts`, `repo.ts` (facade, migration) |
| `src/platform/files.ts` | `isTauri`, `saveBytes`, `pickFiles`, `fileNameFromPath`, `safeFileName` |
| `src/audio/*` | See "Audio → tab" below |
| `scripts/make-test-audio.mjs` | Synthetic test recordings + expected notes |

## Data model and storage

- **Band** `{ id, name }`
- **SongMeta** `{ id, bandId, title, artist, tempo, tags[], notes, tracks[{name, instrument, strings, tuning[]}], createdAt, updatedAt }`
- Song content: **Guitar Pro 7 bytes** (alphaTab `Gp7Exporter`), loaded with `ScoreLoader.loadScoreFromBytes`.

Native vault (`%APPDATA%\com.rmaceda.tabsvault\vault` on Windows; app files dir on Android):
```
library.json              { format: "tabsvault-library", version: 1, bands, songs }
library.json.bak          previous library.json
songs/<id>.gp
history/<id>/<ms>.gp      ≤ 10 previous versions, newest = highest stamp
migrated-from-browser.txt one-time migration marker
```
Write path: queue → keep old version (if bytes changed) → write `*.tmp` → rename → update `library.json` (copy to `.bak`, write tmp, rename). Startup: read `library.json`, fall back to `.bak`, recover `songs/*.gp` missing from the list (tag `recovered`).

Backup `.tabsvault`: zip with `manifest.json { format: "tabsvault-backup", version: 1, createdAt, bands, songs }` + `songs/<id>.gp`.

Local settings (`localStorage`): `tv.volume`, `tv.audioSetup`, `tv.customTunings`. These are **not** in backups yet.

## Tab editor (Step 4)

```
SongView ✎ Edit ─▶ EditorSession ─▶ TabEditor(loadScore(gp))
   keyboard / toolbar / clicks ──▶ command ──▶ snapshot (undo) ─ mutate model ─ rebuild via JSON
   onChange(version↑) ──▶ api.renderScore(editor.score, [track]) ──▶ renderFinished ──▶ overlay
                      └─▶ autosave: exportGp7 ─ saveSong(meta, gp, { keepVersion: first save only })
```

- Commands edit **alphaTab's own model**, so everything an imported Guitar Pro file carries survives editing. Arrays are spliced directly, then the score is rebuilt through `JsonConverter` (scoreToJsObject → jsObjectToScore), which recomputes indexes, links and tuplet groups. The same JSON form is the undo snapshot.
- An empty bar is stored as one whole rest. The first edit there splits it into one rest per beat (`editableVoice`), so a typed fret is a quarter note in 4/4.
- **Ids:** every edit renumbers bar/voice/beat/note ids uniquely (`renumberIds`) before the rebuild. Guitar Pro files link these elements by id, and a .gp-loaded song plus new objects or a merged track could otherwise share ids and cross-link tracks in the exported file.
- Techniques are alphaTab note/beat properties (hammer-on and slide need a following note on the same string, or alphaTab drops them at `finish`). `addTrackFrom` copies a transcription's track via JSON, aligns its bars from bar 1 and assigns free MIDI channels.
- History: the first autosave of a session keeps the pre-edit song as a version; later autosaves overwrite (`saveSong(..., { keepVersion: false })`).
- Re-render: the whole score is re-rendered after each edit (alphaTab 1.9 has no public per-bar render). Fine for riffs and songs tested so far; measure on long songs on a phone before optimising.

## Tab import (Step 6)

```
text ──────────────────────────────────────▶ parseAsciiTab ─▶ TabSong ─▶ tabSongToTex ─▶ AlphaTexImporter ─▶ Score ─▶ preview / save
photo ─▶ prepareImage (EXIF, ≤ 2576 px, JPEG ≤ 3 MB) ─▶ invoke photo_read_tab ─▶ Claude: { tabText, title, tempo, chords, notes, uncertain }
                                                         (Rust: key from secure store, HTTPS, SSE)      └─ tabText into the text box ─┘
```

### On-device OCR (Step 6c, the default photo reader)
`src/ocr/engine.ts` (browser: image, canvas, Tesseract.js) + `src/ocr/layout.ts` (pure, unit-tested):

```
photo ─▶ scale (long text ≈ 3200 px wide, ≤ 4×) ─▶ grey ─▶ adaptive threshold (local mean) ─▶ despeckle (light)
      ─▶ estimateSkew (row-sharpness search ±5°) ─▶ rotate + redo ─▶ removeEdgeBorders
      ─▶ findBands: string lines = rows whose longest ink run (gaps bridged: max(width/120, 0.6 × glyph height, 3 × dash gap)) spans ≥ 25 % of the width
      ─▶ removeBands (staff-line removal; columns with ink within ½ a text line above/below are kept) ─▶ despeckle (strong, ∝ scale)
      ─▶ Tesseract (LSTM, eng best_int, PSM 6) ─▶ symbols with boxes
      ─▶ rebuildTabText: systems by band spacing; per line: name = note letter before/at the line start, "X4" after it;
         frets by position (letter look-alikes T→7, S→5…; two digits join only with no line ink between them;
         "(x6)"/"(8)" against a fret = count); chord columns across strings; headings between systems ─▶ tab text
```

- The OCR never reads dashes: the lines come from the ink. The engine and model (≈ 15 MB) are bundled under `public/ocr` by `scripts/copy-ocr-assets.mjs` (npm `predev`/`prebuild`, git-ignored), so it works offline.
- Accuracy (`scripts/ocr-bench.js`, notes right, LCS-aligned): the creator's screenshot 94 %; renders of the `basstabs*.txt` in Courier 93 %, Consolas 88 %, Arial 69 %; simulated photos (2° tilt, grey paper, noise) 85 % (Courier) / 74 % (Arial). Handwriting is not measured yet (no samples).
- Speed: about 1 s in desktop Chromium, 6–7 s on the Android emulator.

### Photo → tab with an AI model (Step 6b, optional)
- **Claude writes text, not notes.** The structured-output schema (`src/import/photoPrompt.ts`) asks for the tab as text in the dialect the parser reads, plus metadata. The review is then the same screen: the photo above editable text, the preview beside it. `photoPrompt.test.ts` checks that a reply in the prompt's format parses correctly and that the schema suits structured outputs.
- **Request** (`src-tauri/src/photo.rs`): `POST https://api.anthropic.com/v1/messages`, `anthropic-version: 2026-10-21`, model `claude-opus-5-5`, `output_config: { effort: "high", format: json_schema }`, `stream: true`, `max_tokens` 32000, `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`: a safety decline is retried on another model). The SSE text deltas are collected; `photo-progress` events report characters received. HTTP errors map to kinds (`bad_key`, `billing`, `rate_limit`, `overloaded`, `too_large`, `refusal`, `truncated`…) that `platform/photo.ts` turns into plain-language messages.
- **TLS:** `reqwest` with `rustls` + `ring` and the `webpki-roots` certificates, given as a preconfigured TLS config. This avoids OpenSSL, aws-lc and the platform verifier's Android setup, so the same code works on Windows and Android.
- **Key storage:** the local plugin `src-tauri/plugins/tauri-plugin-secure-store`.
  - Windows: Credential Manager (`keyring`, service "TabsVault", entry `anthropic_api_key`).
  - Android: `SecureStorePlugin.kt` encrypts with an AES-256-GCM key in the Android Keystore and keeps `iv:ciphertext` in private preferences (`tabsvault_secure_store`). An undecryptable value (data restored elsewhere) is forgotten.
  - The plugin exposes **no JavaScript commands**. The app's commands `photo_key_status / set / clear` never return the key. The web view sends the image, the prompt and the schema; the key is added only on the Rust side.
- **Browser dev build:** no native side. `window.__tvPhotoMock(img) → JSON string` (dev only) stands in for Claude, for the e2e test of the review flow.
- **Import file** routes photos by content (`src/import/imageType.ts`: JPEG, PNG, WebP, GIF, BMP, AVIF readable; HEIC recognised and refused with help, since neither WebView decodes it) to the review screen, which reads them on arrival. Text tabs are routed the same way; one review file per import, while Guitar Pro files and backups import directly.
- **Camera:** not in the app yet. Tauri's Android WebView ignores `<input capture>` and opens the photo picker, so the button was removed. A native camera intent would be a small Kotlin addition.

- **Systems:** tab lines are grouped into systems. A system ends at 2+ blank lines, a line of text, or when the string names start again in order. One blank line between strings is allowed (the creator's files have it). A repeated top name does not split `E B G D A E` or `D A G D A D`.
- **Beats:** notes are placed by their column in the original line, so lines whose names have different widths still line up (`F  --` vs `G --`). Notes whose columns overlap form a chord.
- **Rhythm:** text has none. A run without bar lines (`measured: false`) gets the chosen default length and is padded with rests at its end. A bar between `|` lines fits its notes (the longest value that fits all of them). Lengths in the `TabSong` (from the photo path) are kept.
- **Repeats** are written out (the editor has no repeat signs yet). A section heading names the first bar.
- **Tuning:** `guessTuning` matches the string names against built-in and custom tunings by pitch class. Unknown names are built upwards from B0 (≤ 5 strings) or B1.
- alphaTex 1.9 note effects go **before** the duration (`3.3{h}.8`). Beat effects go after it (`.8{d tu 3}`).

## Player (alphaTab)
- `TabViewer` creates `AlphaTabApi` with `PlayerMode.EnabledSynthesizer`, soundfont `/soundfont/sonivox.sf2`, fonts `/font/` (copied by `@coderline/alphatab-vite`), scroll element = the viewer's own container (`ScrollMode.Continuous`).
- SongView applies settings to the API: `playbackSpeed` (on slider release), `masterVolume`, `isLooping`, `metronomeVolume`, `countInVolume`, `changeTrackSolo/Mute`, `renderTracks`, staff `showStandardNotation`, `LayoutMode`.

## Audio → tab

```
AudioBuffer (recording or decoded file)
  └─ toModelInput(buffer, a4)      mono 22.05 kHz; resampled by 440/a4 (reference pitch); timeScale
       ├─ loudnessEnvelope()        10 ms RMS envelope (for gate + silence check)
       └─ Transcriber.analyze()     worker: Basic Pitch → frames/onsets/contours (cached)
Transcriber.extract(sensitivity, range)   outputToNotesPoly(copies of the cache) → noteFramesToTime (cheap, repeatable)
  bass + single notes → detectMonoNotes (monoDetect.ts): attacks on the band-limited loudness
    envelope (30 ms window), pitch = median of yinLowest readings, legato splits, splitReplucks
    (one-period envelope: galops) → findCrossStringPlucks (a note plucked on another string while the
    previous one rings: harmonic-rise spectra, 93 ms FFT every 10 ms; a reading at an open string's period that
    the attack did not add is the harmonic it did add) → fixOctaveLeaps (2nd-harmonic reads) → dropStringNoise (open-string rings, touches, brushes)
    → fillFromModel for unpitched attacks
  otherwise:
  → correctFundamentals (single notes only; fundamental.ts): YIN on the model input after each
    attack; a note that is harmonic 2–6 of the measured pitch moves down to it (weak-fundamental mics)
  (+ bass: second pass for the lowest 7 semitones at sensitivity+2, mergeExtra)
  → gateNotes(env)                  drop notes far below the playing level
  → rescaleNoteTimes(timeScale)     back to the original timeline
timing:  recording → expected = findClickSync(take) (recorded click; clickSync.ts)
                     ?? lead + tv.latency (last measured) ?? lead + reported latency
                     → fitPlayedTempo (tempo ±10 % around the click; alignToBeat: median offset on the
                       8th grid, then ±30 ms) ± gridShift
         upload (auto tempo) → estimateTempo → fitPlayedTempo (same fine fit)
         then (all but a typed tempo) mapTempo (tempoMap.ts): trackBeats (DP, tempo may move) → warp
         (time → beats; buildTab quantizes in beats) + tempoSections (\tempo markings per bar)
         upload    → estimateTempo (onset autocorrelation) + estimateGridOffset (first note = downbeat)
buildTab()
  cleanupNotes   range, min amplitude/duration, merge re-detections, monophonic
  quantize       grid slots (half-way between a 16th and an 8th reads as the 8th), chord grouping, mono: loudest per slot, chords: overtone filter
  assignFrets    Viterbi over (candidate, hand position h): 4-fret box (5 when h ≤ 3), position shifts
                 0.6 + 0.05/fret, crossings 0.1/string, small open-string and height costs (tuned on 2 of the creator's riffs)
  songToTex      bars, ties (single notes), dotted values, triplet groups, \ks, \ts, \clef F4 for bass
  AlphaTexImporter → Score
```

Key files: `notes.ts` (pure), `fretting.ts` (pure), `toTex.ts` (pure), `loudness.ts` (pure), `pitch.ts` (pure, YIN tuner), `buildTab.ts`, `transcriber.ts` (worker client, decoding, WAV encode), `transcribe.worker.ts` (+ `workerShim.ts`), `recorder.ts` (+ `recorder.worklet.ts`).

Recorder graph: `MediaStreamSource → Gain → { AudioWorklet (PCM chunks tagged with currentFrame), Analyser (fftSize 4096: meter + tuner) }`. Metronome clicks are scheduled on the same `AudioContext` clock with a look-ahead timer. getUserMedia disables echo cancellation, noise suppression and AGC.

## Platform notes
- **Windows:** WebView2. File save/open via the dialog plugin. Mic permission is handled by WebView2 (not yet verified by the user).
- **Android:** System WebView. Tauri's `RustWebChromeClient` turns WebView permission requests into runtime permissions (`RECORD_AUDIO` declared in the manifest). Content URIs are read through `fs.readFile`.
- **Browser (dev):** IndexedDB backend; downloads instead of save dialogs; `<input type=file>` picker.

## Testing
- Unit (Vitest, node env, `fake-indexeddb`): `src/**/*.test.ts`. Covers GP round trip, storage (crash, corruption, recovery, versions, migration), backups, audio pipeline (tempo, grid, cleanup, fretting, durations, triplets, overtones, loudness gate, D-standard / 432 setup), tuner pitch detection.
- Browser e2e and emulator recipes: see [DEVELOPMENT.md](DEVELOPMENT.md) and the skills in `.claude/skills/`.
