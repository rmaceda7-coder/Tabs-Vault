# TabsVault

Store, write, play back and practice your own guitar and bass tabs, built for metal riffs. The practice view works like Guitar Pro's viewer: auto-scrolling cursor, loop sections, speed control, metronome and per-track solo/mute.

Runs on **Windows desktop** and **Android** (via Tauri v2), from one React + TypeScript codebase. Rendering and playback are powered by [alphaTab](https://alphatab.net).

Repository: https://github.com/rmaceda7-coder/Tabs-Vault

## Documentation

| Document | What's in it |
|---|---|
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | **For players:** install, library, practice, Audio → tab, photo and text tab import, backups, troubleshooting |
| [docs/WRITING_TABS.md](docs/WRITING_TABS.md) | **For players:** writing riffs step by step: gallops, triplets, stops, techniques, tempo and time changes, several tracks |
| [docs/HANDOFF.md](docs/HANDOFF.md) | **Start here (developers).** Current status, decisions, gotchas, what's waiting for testing, next steps |
| [ROADMAP.md](ROADMAP.md) | Step-by-step plan (ordered by technical impact) with per-step status and feedback |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Modules, data formats, storage, player and the audio → tab pipeline |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Environment, commands, native builds, testing (unit, browser, emulator, audio accuracy) |
| [CLAUDE.md](CLAUDE.md), [.claude/](.claude/) | Instructions, agents and skills for AI-assisted development sessions |

## Status

| Step | Scope | State |
|---|---|---|
| 0 | Library (bands, tags, search), song viewer/player, practice controls, Guitar Pro / MusicXML import, `.gp` export | **Done** |
| 1 | Tauri app for Windows (MSI / setup.exe) and Android (APK) | **Done** |
| 2 | File storage with crash safety and version history, `.tabsvault` backup / restore | **Done** |
| 3 | **Audio → tab**: record or upload one guitar/bass part, with input check, tuner, custom tunings and reference pitch (e.g. A = 432 Hz) | **Done**: the creator's real bass takes come out note-exact |
| 3b | Automatic tempo, with tempo changes written into the tab | **Done** |
| 4 | Tab editor engine: **✎ Edit** with keyboard and tap, undo/redo, bar validation, autosave | **Done** |
| 5 | Editor input: fret pad, tap a string, hear notes, 11 techniques, track settings, add a transcription as a track | **Done** (awaiting checkpoint) |
| 6 | Photo → tab (Claude vision) and text tab import | **Done**: text tab; photos read on the device (free, offline), or by Claude with your own API key |
| 7–9 | Sharing with bandmates, chord boxes and polish, signed release | Planned |

## Run it

```bash
npm install
npm run dev        # http://localhost:5317
npm test           # unit tests (Vitest)
npm run build      # production build in dist/
```

## Practice controls

- **Space** plays or pauses.
- **Drag across bars** to select a section, then turn on **Loop** to repeat it.
- **Click a note** to start playback from that point.
- The **Speed** slider goes from 25% to 150% (applied when you release it). **Volume** is remembered. **Metronome** and **Count-in** are on/off toggles.
- **History** restores one of the last 10 saved versions of a song.
- **S** solos a track and **M** mutes it. Click a track's name to show it.
- **Notation** shows standard notation above the tab. **Page/Horizontal** switches the layout.

## Editing

Open a song and press **✎ Edit**. Type fret numbers, move with the arrow keys (→ at the end of a bar adds beats and bars, so a riff can be typed straight through), change lengths with **+** / **−**, and undo with **Ctrl+Z**. On a phone, tap a note or a string line and use the **fret pad**. Techniques (h/p, slide, bend, vibrato, palm mute, dead, let ring, tie, accent, slap, pop) and **Track…** (name, tuning, capo, add tracks) are in the toolbar. Bars that don't add up to the time signature are marked, and edits save automatically. See the [user guide](docs/USER_GUIDE.md#5-editing-a-tab).

## Audio → tab

Library → **🎙 Audio → tab**. Pick the instrument and tuning (presets include D standard; **+ Custom tuning…** for anything else), the **reference pitch** your instrument is tuned to (e.g. A = 432 Hz), the key, whether it is single notes or chords, the time signature and the shortest note. Before recording, **Check input level and tuning** shows a level meter (aim for the green zone) and a tuner that confirms the app hears your open strings in tune. Then:

- **Record**: set the tempo, get a count-in and a click (use headphones so the click is not recorded), or turn the click off and play freely after the count-in. The tempo then comes from your playing.
- **Upload**: WAV, MP3, M4A, OGG or FLAC of the part on its own. Tempo and the first beat are detected; use **½× / 2×** if the tempo came out at half or double speed.

Then adjust **Sensitivity** (fewer or more notes), nudge the **Beat grid ◀ ▶** if every note is one step early or late, compare **Original audio** with the **Tab**, and **Save to library**. Saving asks for a name, prefilled with a free one ("Recording 1", "Recording 2"…). The full walkthrough is in the [user guide](docs/USER_GUIDE.md).

How it works:
- **Bass, single notes:** a waveform detector finds attacks and reads each note's period. It also catches notes plucked while another string still rings, from their rising harmonics.
- **Everything else:** Spotify's Basic Pitch model (offline, in a background thread).
- **Then for both:** beat tracking follows the tempo through the take (tempo changes become tempo markings). Notes are snapped to the grid and given strings and frets by a best-path search that keeps the hand in position. The pure parts live in `src/audio/` (`notes.ts`, `fretting.ts`, `toTex.ts`, `loudness.ts`) and are unit-tested.

## Storage and backups

In the desktop and Android apps, songs are plain files in the app data folder (Windows: `%APPDATA%\com.rmaceda.tabsvault\vault`):

```
vault/library.json          bands + song details (previous copy: library.json.bak)
vault/songs/<id>.gp         each song as a Guitar Pro 7 file
vault/history/<id>/<ms>.gp  the last 10 versions of each song
```

Writes are atomic (temp file + rename). **Backup** in the library saves everything, or one band, to a `.tabsvault` file (a zip of the `.gp` files plus a manifest), and restores it later. Any song can be exported as `.gp` and opened in Guitar Pro, TuxGuitar or MuseScore. The plain web version uses the browser's IndexedDB instead.

## Project layout

```
src/
  app/          screens: Library, SongView, AudioImport, backup actions, app state
  components/   TabViewer (alphaTab), dialogs, input check (meter + tuner), tuning editor
  core/io/      Guitar Pro import/export, library helpers
  core/model/   new-song builder, tunings, demo song
  audio/        audio → tab: recorder, model worker, note cleanup, rhythm, frets
  editor/       tab editor: engine (cursor, commands, undo/redo, validation) and the edit-mode UI
  import/       tab import: text tab parser, the shared TabSong format, TabSong → Score
  db/           library storage: file vault (native) / IndexedDB (web), migration
  platform/     native file dialogs and file access
scripts/        make-test-audio.mjs (synthetic recordings for accuracy tests)
src-tauri/      Tauri v2 (Rust) shell, icons, capabilities, Android project (gen/android)
docs/           handoff, architecture, development guide
```

## Creator

Created by **Ramiro Maceda**, Senior Software Quality Assurance Engineer. See [AUTHORS.md](AUTHORS.md) for contact details.

## Native builds

Requires Rust, MSVC C++ Build Tools, and for Android the Android SDK + NDK (`ANDROID_HOME`, `NDK_HOME`).

```bash
npm run tauri dev                                  # desktop app with hot reload
npm run tauri build                                # Windows installers (.msi + setup .exe)
npm run tauri android build -- --debug --apk --target aarch64   # APK for phones
npm run tauri android dev                          # run on a connected phone/emulator
```
