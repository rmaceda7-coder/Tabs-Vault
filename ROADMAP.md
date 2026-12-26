# TabsVault Roadmap

Steps are ordered by **technical impact**: work that every later feature depends on, or that is expensive to change later, comes first. Each step ends with a checkpoint where Ramiro tests the result before the next step starts.

Legend: ✅ done · 🔨 in progress · ⏳ next · ⬜ later

---

## ✅ Step 0: Web core (done)
Library, song viewer/player, practice controls, GP/MusicXML import, `.gp` export, tests.

## ✅ Step 1: Native shell for Windows and Android (highest impact)
**Why first:** this decides the runtime for everything else, including file access, audio in Android WebView, storage location, the camera and the app lifecycle. If Android audio or rendering has a problem, it has to be found before the editor is built on top.
- Add Tauri v2 to the project with a Windows dev build and installer (.msi / NSIS .exe).
- Android project (`tauri android init`), run it on an emulator or phone, and check that audio plays, the cursor stays in sync and auto-scroll works.
- App icon and name, and a window layout that adapts to a phone screen.
- **Checkpoint:** TabsVault opens as an app on your PC and on your Android phone, and the demo song plays.
- Checkpoint feedback, fixed: the bar no longer shifts while dragging Speed; added a Volume slider (remembered between songs); speed is applied when the slider is released (dragging no longer mutes playback).

## ✅ Step 2: Durable storage and backups (data safety)
**Why now:** once you start entering your music, losing it is the worst possible failure. Browser storage inside a WebView can be cleared by the OS or by "Clear app data".
- Move storage to **real files in the app data folder** (`songs/<id>.gp` + `library.json`) using the Tauri filesystem plugin. The repository interface stays the same, so the UI doesn't change.
- Write with atomic save (write to a temp file, then rename) and keep the last N versions of each song.
- **Backup/restore**: export the whole vault as one `.tabsvault` file, and import it again. This is also the base for sharing in Step 7.
- Move existing browser data over to the new storage automatically.
- **Checkpoint:** songs survive an app reinstall when restored from a backup file.
- Done: file vault with atomic writes and recovery (`library.json.bak`, orphaned song files), 10 versions per song with a **History** button to restore one, automatic migration from browser storage (Windows and Android verified), **Backup** menu to back up everything, export one band, or restore with keep mine / replace / keep both. Verified uninstall → reinstall → restore on Android.

## ✅ Step 3: Audio → tab (record or upload an isolated instrument). Checkpoint passed 2026-12-10
**Why here:** requested as the first improvement. It is also the riskiest unknown, since recognition accuracy can only be judged on your real playing, so it gets tested early.
- **Input:** record in the app (PC mic or audio interface, phone mic) with an optional metronome click and count-in, or upload a file (wav/mp3/m4a/ogg/flac).
- **Setup before analysis:** instrument and tuning (guitar or bass, any of the presets), tempo and time signature, and whether the part is single notes (riff or bass line) or has chords.
- **Note recognition:** Spotify's Basic Pitch model (Apache-2.0) runs on the device, offline, in a background thread so the app stays responsive. Notes outside the instrument's range, ghost notes and very short blips are filtered out. In single-note mode only the strongest note at each moment is kept.
- **Rhythm:** notes are snapped to the beat grid (16ths or triplets), converted to note lengths, grouped into bars, and gaps filled with rests.
- **Fret choice:** a best-path search picks a string and fret for every note, keeping hand movement small, preferring comfortable positions and keeping chords playable.
- **Review:** play the original recording and the generated tab back to back (A/B), then save as a new song or add it as a track to an existing one.
- **Checkpoint:** a clean recording of one of your bass lines and one guitar riff become playable tabs.
- *Honest limits:* clean or direct-input (DI) signals work best. Heavy distortion, reverb and fast legato reduce accuracy. Corrections become possible once the editor (Steps 4–5) exists.
- Done: recording with count-in and click on one audio clock, upload of WAV/MP3/M4A/OGG/FLAC, on-device recognition in a background worker (GPU when available), live **Sensitivity**, tempo with **½× / 2×**, **beat-grid ◀ ▶** nudge (for Bluetooth headphone delay), loudness gate against hum and hiss, overtone filter for chords, A/B playback, Save to library (tagged "from audio"). Measured on test recordings: bass line 18/18 notes, power-chord riff 9/10 chords, tempo within 1 bpm. Verified in the browser, on Windows' engine and on the Android emulator (permission prompt, recording, upload).
- Not yet: adding the transcription as a new track to an existing song (comes with the editor).
- Checkpoint feedback round 1 (not accurate on a D-standard bass tuned to A = 432 Hz), added:
  - **Input check**: level meter with too quiet / good / clipping zones and peak hold, input device choice, input gain, and a live **tuner** (note + cents against the chosen reference, which open string).
  - **Reference pitch** (440 / 432 / 442 / 444 / other): audio is shifted to standard pitch before recognition. On a 432 Hz test take: 15/19 notes and wrong tempo at 440 → 19/19 notes, exact tempo at 432.
  - **D Standard presets** (bass D G C F, guitar D G C F A D), a **custom tuning editor** (4–8 strings, saved on the device), and a **key** setting (key signature).
  - Lowest bass notes read with extra sensitivity (the model is least confident there) with ghost / duplicate filtering.
  - **⤓ WAV** export of a take, to share problem recordings. The audio setup is remembered between sessions.
  - Later: include custom tunings in `.tabsvault` backups.
- Checkpoint feedback round 2 (your real bass take at 432, `BassRecording1.wav`):
  - The microphone picked up the overtones more than the notes themselves, so the app wrote notes one or two octaves too high. Every note is now checked against the waveform and moved down to the note you played. On the riff: almost nothing right before → 31 of 50 notes right with no extras (42 of 50 at Sensitivity 3).
  - Fixed: moving the **Sensitivity** slider on bass was silently losing every note above the lowest 7 semitones.
  - Fixed: two plucks of the same note in a row could merge into one.
  - Tips for the next take: raise the input gain into the green (that take was very quiet), and record just the riff so the tempo is read from it.
- Checkpoint feedback round 3 (still missing many notes; take + `basstabs1.txt`):
  - Bass lines (single notes) now use a **new note detector** that listens to the string itself: each pluck is a jump in loudness, and the note is read from the vibration. Your riff: **19 of 52 notes right → 49 of 52**, with the frets you wrote.
  - It ignores mains hum and the metronome click leaking into the mic, which used to add fake notes before and after you played.
  - Tip: the tempo may read slightly slow (125 for your 128). Type the real tempo in the Tempo box.
- Checkpoint feedback round 4 (recorded in the app, "still failing all notes"):
  - The notes were right, but each one landed in the wrong place in the bar. Your PC delays sound by about 0.3 s from speaker to microphone, and the app trusted a much smaller number from Windows, so the tab started an eighth note too early.
  - The app now hears its own metronome click in the recording and starts bar 1 exactly there, and it remembers this delay for takes recorded with headphones. Your take: all 52 riff notes, with the riff starting on beat 1 of bar 2.
- Checkpoint feedback round 5 (rhythm better, notes still wrong):
  - The app heard the right notes but wrote them on different strings: open C instead of G-string 5, open F instead of C-string 5. It now chooses frets the way you play: it stays in first position, keeps stepwise lines on one string, and avoids open strings once your hand is placed. Your riff now comes out as G4 G5 C5 G5 G0 G1… on every pass.
- Checkpoint feedback round 6 (some notes added):
  - The added notes were string sounds, not played notes: the open G ringing when you lift a finger, a ringing string touched again, a string brushed by the plucking finger. The app now recognises and removes them, and keeps your fast galop notes.
  - The tab no longer slips by a 16th when you play slightly ahead of the click.
  - Checked on the Android emulator too. Your 4 takes: every riff note, 0–1 extra notes per take.
- Checkpoint feedback round 7 (new riff, `basstabs4.txt`):
  - All 36 notes are right. One F2 that the string played mostly as its octave is now recognised as F2.
  - The app now chooses frets like a player: it keeps the hand in one position and plays everything it can from there, so this riff comes out in 7th position (G7 C9 F9…) and your first riff stays in first position.
- Checkpoint feedback round 8 (same riff, new take):
  - You played a little slower than the click (about 124 against 128). The app now follows the tempo you actually play, so the notes stay on the beat to the end.
  - Your open D string ringing along under other notes no longer turns them into D1.
  - A softly played note that follows without a fresh pluck is now caught.
  - All 6 of your takes now come out complete.
  - On Android, an uploaded file no longer becomes a song called "39".

## ✅ Step 3b: Automatic tempo and tempo changes (done 2026-12-10)
**Why:** "sometimes the tempo can be different due to song dynamics". One tempo per take is not enough for real songs or free playing.
- Beat tracking through the whole take; the tab rhythm follows the beat even when the tempo moves.
- Real tempo changes (sections, speed-ups) are written into the tab as tempo markings at the bar where they happen. Small human drift stays as one tempo.
- "Tempo: Auto" for recordings (no click, play freely). With the click, bar 1 still comes from the click.
- Tested on synthetic takes with known tempo jumps and accelerando, plus the creator's takes `BassRecording7/8` (tempo change / speed-up).
- **Checkpoint:** a take with a slow and a fast section becomes a tab with a tempo change at the right bar, notes on the beat in both sections.
- Round 9 (creator's takes, 2026-12-10):
  - `BassRecording7`: riff 2, ~130 then ~140, click off → 72/72 notes, ♩=129 then ♩=147 at bar 9, frets in 7th position throughout.
  - `BassRecording8`: riff 1 ×4 → 32/32, steady 132.
  - Fixed:
    - the hand drifting to 2nd position at the end of a song
    - doubled A1s (legato split on a harmonic)
    - one F2 read as F1
    - the title kept from the previous file
  - Awaiting the creator's re-test with the 13:21 build.
- Round 10 (`BassRecording9`, riff 2, 135):
  - Notes plucked on another string while the previous one still rings (hand held in position) are now found from the spectrum (new harmonics rising), not only from loudness.
  - Result: 36/36, every note on the beat.
- Re-test (16:42 build): "way more accurate than before", and another riff was nailed.
- Round 13 (`Recording12`, `Recording13`): both note-exact. Creator: "now we have a great advance". **Checkpoint passed.**
- Saving a transcription asks for a name, prefilled with a free one ("Recording 1", "Recording 2"…). User guide written (`docs/USER_GUIDE.md`).
- Round 12 (`Recording11`): the one missing note was a C3 read as the open C2 (a sympathetic G3 made them repeat together). Notes read on an open string that sound only even harmonics now move up an octave. Result: 36/36. Awaiting re-test with the 16:22 build.
- Round 11 (`BassRecording10`, riff 2 with a held last note):
  - An A2 plucked over a held D2 was read as D1 (both strings repeat at D1's period), and the D3 after it was lost.
  - Fixed, and notes half-way between a 16th and an 8th now read as the simpler rhythm.
  - Result: 36/36, every note on the beat.
- Re-test (16:42 build): "way more accurate than before", and another riff was nailed.
- Round 13 (`Recording12`, `Recording13`): both note-exact. Creator: "now we have a great advance". **Checkpoint passed.**
- Saving a transcription asks for a name, prefilled with a free one ("Recording 1", "Recording 2"…). User guide written (`docs/USER_GUIDE.md`).
- Round 12 (`Recording11`): the one missing note was a C3 read as the open C2 (a sympathetic G3 made them repeat together). Notes read on an open string that sound only even harmonics now move up an octave. Result: 36/36.
- Round 14 (2026-12-11, `Recording14`, a 3-minute take played almost non-stop; no reference tab yet): **1 note** came out (phone screenshot: "1 notes · 27 bars").
  - Fixes in `monoDetect.ts`: a background estimate that works on long takes, and attack times without the 0.23 % drift. Details in HANDOFF §2, item 11.
  - Result: 764 notes · 95 bars in the browser and on the emulator. Takes 1–13 are still note-exact.
  - Awaiting the creator's tab for take 14 to score it.
- Round 15 (2026-12-11, `Recording15`, 3.7 min, 4 riffs from `basstabs14.txt`):
  - The 23:41 desktop build found 5 notes (no long-take fix).
  - Open G1 notes (silent fundamental, read as G2/D3 over a ringing G2) are now recognised.
  - Score: 387/442 riff units, 151 extra. Takes 1–13 unchanged. Installers rebuilt 16:43.
  - The creator confirmed the order. The reference was rebuilt from tab + audio: the written counts and one fret were off.
  - Octave fixes:
    - F2 runs read as F3 are now corrected.
    - A2 is no longer read as D1.
  - Score: 406/450, 108 extra. Installers rebuilt 17:03.
  - Next: riff 2's phrase B start (G#2 read low), open-G splits, slides.
- Round 16 (2026-12-11, `Recording16`, 97 s, riffs ×2):
  - Octave fixes:
    - open G1 no longer reads as G3
    - G2 no longer reads as G1
    - notes that only sound their octave move up (the creator's F2 on G10 is protected)
  - Score: take 16 200/211, take 15 411/450. Takes 1–13 unchanged. Installers rebuilt 17:23.
  - Awaiting:
    - whether riff 3's 4th pass hit the open C string by mistake
    - whether the open G before phrase B is a pickup

## ✅ Step 4: Editor engine (the core of the app). Checkpoint passed 2026-12-10
**Why here:** this is the largest and most complex part. Touch input, photo, audio and ASCII import corrections all produce their results through the same edit commands.
- Editing model over alphaTab's Score: a cursor (track → bar → beat → string), commands and an undo/redo stack.
- Commands: set or clear a fret, change duration (whole → 64th), dotted notes, triplets, rests, insert or delete beats and bars, copy/paste bars, change time signature and tempo.
- Bar validation: each bar must add up to the time signature, and overfull bars are highlighted.
- Re-render only the bar that changed, so editing stays fast on phones.
- Autosave, plus tests for every command.
- **Checkpoint:** you can type a full riff with the keyboard, then save, reopen and play it.
- Built:
  - **✎ Edit** in the song view: keyboard and click/tap editing, undo/redo, bar validation (red = too long, dashed yellow = not full), autosave
  - every command has a test
  - verified in the browser and on the Android emulator
- Still open: re-render only the changed bar (the whole tab re-renders today; fast enough so far), and adding a transcription as a track of an existing song.

## ✅ Step 5: Editor input and techniques (built 2026-12-10, awaiting your checkpoint)
- Desktop keyboard: number keys enter frets, arrows move the cursor, `+`/`-` change the duration, and shortcuts toggle techniques.
- Android touch: tap a position on the tab, then use an on-screen fret number pad and duration buttons, or a fretboard view.
- Hear each note while entering it.
- Techniques: hammer-on/pull-off, slide, bend, vibrato, palm mute, dead note, let ring, tie, accent, plus slap/pop for bass.
- Track settings: name, instrument, number of strings, tuning, capo. Add or remove tracks.
- **Checkpoint:** you can write a bass line on your phone with techniques and play it back.
- Built:
  - fret pad (on by default on phones), tap a string line, hear each note
  - 11 techniques with keys, Track… (name, tuning, capo, add/delete tracks)
  - **Add to a song…** in Audio → tab
  - compact phone layout
  - fixed a Guitar Pro id clash that could mix notes between tracks after editing
- Not built: a fretboard view (the fret pad covers note entry), per-bar re-render.

## ✅ UI/UX round (2026-12-11): fluid rhythm entry, selection, metal brand
- **Why:** the creator found it hard to write fluid rhythms: every note kept the same length, and other notes couldn't be changed together.
- Built:
  - the next note takes the length you chose, and the end of the bar fills itself
  - multi-beat selection (length, dot, triplet, rest, delete, techniques)
  - a rhythm row on the phone pad
  - copy/paste keeps techniques
  - new aggressive metal logo and app icons, metal theme
  - `docs/WRITING_TABS.md`, a complete guide to writing riffs
- **Checkpoint:** write a palm-muted gallop riff with a triplet fill and a tempo change, on the desktop and on the phone, using the guide. **Passed 2026-12-15** (creator: "Done", no issues reported).

## 🟧 Step 6: Photo → tab and ASCII import
- ✅ **6a Text tab (2026-12-15):** paste a text tab or open a `.txt` (**📝 Text tab** in the library, or Import file). It is parsed locally and for free, with a default rhythm you then adjust.
  - Reads standard tabs and the creator's own format: no `|`, blank lines between strings, `(x6)` counts, `X4` and `RIFF 1 x2` repeats, `~~~~` slides into a fret.
  - Techniques: h p / \ s b ~ x, ghost notes, harmonics, `PM` lines.
  - The tuning comes from the string names.
  - Review screen: the text next to the preview, warnings, Save or Add to a song.
  - 18 parser tests built on the creator's `basstabs*.txt`. Verified in the browser and on the Android emulator.
  - **Checkpoint passed 2026-12-15** (creator: "working correctly as far as I reviewed, with basic tabs"; complex tabs to be tested later).
- 🟧 **6b Photo (built 2026-12-15, awaiting the creator's API key and checkpoint):**
  - **📷 Photo…** on the same screen. Claude (`claude-opus-5-5`, structured output) reads the photo and writes the tab as text into the box. Its unsure spots, chord boxes and other writing are listed for review.
  - The photo is shown above the editable text, next to the preview. Nothing is saved until you confirm.
  - The API key is set with **🔑 API key** and kept in the OS secure store: Windows Credential Manager, or the Android Keystore through a local Kotlin plugin. Only the native side reads it.
  - Verified:
    - the browser review flow with a mocked reply
    - on Windows: the secure-store round trip, and a real HTTPS call with a fake key → 401
    - on the Android emulator: the key encrypted in the Keystore and kept across restarts, the photo picked, the real HTTPS call → "key was not accepted"
  - Improvement requested by the creator (2026-12-15): **Import file takes photos** (JPEG, PNG, WebP, GIF, BMP, AVIF; HEIC gets a "save as JPEG" message) and reads them straight away, so no in-app camera is needed for now.
  - Not yet: a real photo read, which needs the creator's key.
  - **Checkpoint:** a photo of one of your handwritten sheets becomes an editable song.

- 🟧 **6c On-device OCR (built 2026-12-15, the default photo reader):** free, offline recognition (Tesseract.js). The string lines are found in the ink, then erased; only the symbols on them are read, by position. Then the same parser and review screen.
  - **Read with: This device (free) / Claude (API key)** and **Read again**.
  - Measured note accuracy: the creator's screenshot 94 %; printed renders 69–93 %; simulated photos 74–85 %. About 1 s on desktop, 6–7 s on the emulator, also in airplane mode.
  - **Checkpoint:** photos of your handwritten and printed sheets; report what comes out wrong (handwriting is untested).
  - **Handwriting (2026-12-18 to 12-26, in progress):** the creator's photos `phototabs1–5` arrived. Built: paper mask, line tracking across folds and curled paper, notes on or between lines, staff starts, and an on-device handwriting model (digits, x, parentheses) trained partly on the creator's own characters. Measured (each riff once): `phototabs2` 64/151, `phototabs4` 55/151, `phototabs5` 24/36; 67 of the 151 notes come from `(xN)` repeat marks, which are not read yet. Next: read `(xN)`, then automatic orientation and the heading `x2`. How to write a sheet that reads well: `WRITING_TABS.md` §13. A practice sheet from the creator comes later (not the priority).
- ⬜ **6d Provider menu:** under 🔑 API key, choose Claude or Google Gemini (free tier), with more models later. One key per provider in the OS secure store.

## ⬜ Step 7: Sharing with bandmates
- Export selected songs or a whole band as `.tabsvault`. On import, handle duplicates (skip, replace or keep both).
- Android "Open with TabsVault" and the share sheet. On Windows, double-clicking a file opens it in the app.
- **Checkpoint:** you send a band's tabs to a teammate and they import them.

## ⬜ Step 8: Chord boxes and polish
- Chord diagram editor (draw, name, attach to beats), and a song-level chord list.
- Practice extras: auto speed-up trainer (loop and increase the speed after each pass), and saved loop sections like "chorus".
- Dark and light theme for the tab, zoom, and a fullscreen practice mode.

## ⬜ Step 9: Release
- Signed Windows installer and signed Android APK, versioning and a changelog.
- Install guide for teammates, then a beta round with your feedback.
