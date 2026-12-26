# TabsVault: Session Handoff (entry criteria for the next session)

> **Read this first.** It is the single source of truth for where the project stands, how to run it, what was decided, and what comes next. Then read [ARCHITECTURE.md](ARCHITECTURE.md) and [DEVELOPMENT.md](DEVELOPMENT.md). The roadmap with per-step status is in [../ROADMAP.md](../ROADMAP.md).

Last updated: 2026-12-26, session 5 (handwritten photos: sessions 4–5 in §2, committed and pushed). Done: audio rounds 2–16 (Step 3 passed), Step 3b tempo map, library naming, user guide, Step 4 editor (passed), Step 5 editor input and techniques ("editor behaves correctly"), UI/UX round (passed), **Step 6a text tab import** (passed), **Step 6b photo → tab** (built, awaiting the creator's API key). **Resume at §2, "Session 5", Next item 1 (handwritten `(xN)` repeat marks).**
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
| 3 | Audio → tab (record / upload) | ✅ **checkpoint passed** (2026-12-10): "great advance"; takes 1–13 note-exact |
| 3b | Automatic tempo + tempo changes (tempo map) | ✅ done (take 7: 129 → 147 at bar 9) |
| 4 | Editor engine (cursor, commands, undo/redo, validation, autosave) | ✅ **checkpoint passed** (2026-12-10): "editor does the work as expected" |
| 5 | Editor input (keyboard, touch fret pad), techniques, track settings | ✅ creator: "editor behaves correctly" |
| 5b | UI/UX round: fluid rhythm entry, selection, metal logo/theme, writing guide | ✅ **checkpoint passed** (2026-12-15, creator: "Done") |
| 6 | Photo → tab (Claude vision) + paste ASCII tab | 🟧 6a text tab ✅ **checkpoint passed** 2026-12-15 (basic tabs; complex tabs to be tested later); 6b photo 🟧 built 2026-12-15, **awaiting the creator's API key + checkpoint** |
| 7 | Sharing with bandmates (`.tabsvault` per band, "Open with", file associations) | ⬜ (backup format already exists) |
| 8 | Chord boxes, speed trainer, saved loop sections, polish | ⬜ |
| 9 | Release: signed Windows installer + signed Android APK, beta round | ⬜ |

**Test suite:** all unit tests (Vitest) pass (`npm test`). `src/audio/realTakes.test.ts` scores the recordings in `.test-audio` and skips when they are absent.

### User feedback log (chronological)
1. Step 1: speed slider moved the whole toolbar (label width changed), so the slider labels are now fixed width. A **volume** slider was added.
2. Step 2: dragging the speed slider muted the music, because each step re-seeked the synth. Speed is now applied **on release**.
3. Step 3 round 1: "not accurate" (wrong notes, frets, rhythm, missing and extra notes) on a D-standard bass at A = 432. The user asked for an **input level meter**, and for **different setups** (tuning, reference pitch, key). All of these were implemented (see §3.4). **The user has not re-tested yet.** Items 2–3 of that checkpoint (guitar upload, practise a saved transcription) are also untested.
4. Step 3 round 2 (2026-12-09): the user dropped a real take, `.test-audio/BassRecording1.wav` (31 s, D-standard bass, A = 432; open strings D G C F, then a riff around 130 BPM in eighths using B1 C2 F2 G♯1 G1). There was no note list, so the reference came from offline YIN analysis. Findings and fixes:
   - **Overtones instead of notes:** the take has almost no energy at the fundamental (laptop/phone mic, peak only −28 dBFS), so Basic Pitch reported harmonics (D1→D3, B1→F♯3, C2→G3, G♯1→G♯3/D♯3). New `src/audio/fundamental.ts` checks each note with YIN on the waveform and moves harmonics 2–6 down to the played note (single-note mode only).
   - **Bug: the Sensitivity slider was broken on bass since session 1.** Basic Pitch's `outputToNotesPoly` zeroes the cached frames outside the requested range *in place*, so the bass low-range pass wiped the cache and any re-extraction only saw the lowest 7 semitones. The worker now passes copies.
   - Cleanup merged a repeated same-pitch pluck into the previous note when the model's note ran a few ms into it. Re-detections now count only within 80 ms of the attack or well inside the note.
   - Tried: normalising the level fed to the model. No gain (30 vs 32/50), so it was reverted.
   - Result, riff section: ~0/50 correct before → **31/50, 0 extra at sensitivity 2; 42/50, 6 extra at sensitivity 3**. Synthetic baselines unchanged (18/18; 19/19 at 132; power chords 9/10).
   - Still open: the take starts with ~11 s of open strings, which pulls the tempo (126 instead of ~130) and the downbeat. Recall at the default sensitivity is limited on quiet takes.
5. Step 3 round 3 (2026-12-09, build of 17:10): the user reported "still missing and failing lots of notes". They provided a new take (it overwrote `BassRecording1.wav`: 25.7 s, peak −5.5 dBFS, riff ×4 at ~128 BPM, then a long open G) and **`basstabs1.txt`**, the tab they played: G-string 4, 5, C-string 5, G-string 5, 0, 1 ×6, 4, 0 = B1 C2 F2 C2 G1 G♯1×6 B1 G1. The expected notes are in `.test-audio/BassRecording1.json`.
   - The model scored only **19/52 riff notes, 13 extra** at sensitivity 2. It never found F2 or the riff's G1, reported F♯3 for B1, and invented notes from the background. That background is 50 Hz mains hum (reads as G♯1 at A = 432) plus the metronome click leaking into the mic every 0.5 s.
   - New **`src/audio/monoDetect.ts`**, used for **bass in single-note mode**:
     - attacks are rises of a 10 ms loudness envelope on the instrument's band (low-pass at 4× its top note, so clicks don't count), above `max(peak − 35, noise10% + 10)` dB
     - pitch is the median of `yinLowest` readings: YIN that prefers a much deeper dip at a longer lag, to avoid harmonic errors. Readings never cross the next attack, and short notes fall back to the longest window that fits
     - notes split where the pitch changes stably (legato)
     - attacks with no clear pitch borrow the model's note (`fillFromModel`) or are dropped
     - Sensitivity sets the attack size: 1 = 7.5 dB, 2 = 6, 3 = 5, 4 = 4, 5 = 3.5
   - Result on the whole take: **50/52, 4 extra** (Node). In the app: **49/52, 4 extra**, bar 1 on the first riff note, frets as the user wrote them, tempo 125 (true ≈ 128). Synthetic bass takes: 19/19 and 18/18, 0 extra.
   - Guitar and chords mode still use the model (+ `correctFundamentals` for guitar single notes), because there is no real guitar take to validate a change.
6. Step 3 round 4 (2026-12-09, build of 17:34): "still failing all notes". The evidence was `BassRecording2.wav` + `basstabs2.txt` (same riff ×4). The installed app was the right build, with the right settings (read from its WebView local storage): D std, 432, single, **recorded in the app** at 128 BPM, click on, 1-bar count-in.
   - The pitches were fine: the detector reads the take 52/52 in Node.
   - **Root cause: rhythm.** Recordings place bar 1 at lead (0.1 s) + the latency the browser reports (~0.05 s). The click audible in the take shows the real speaker → mic round trip on this PC is **0.31 s**, and `refineGridOrigin` only searches ±80 ms. So every note sat about an eighth off in the tab (`r1 | r8 B1/8 C2/16 F2/8…`).
   - Fix: new `src/audio/clickSync.ts` finds bar 1 from the recorded click (Goertzel envelopes at 3.2 kHz accent / 2.6 kHz beats; accent vs beat tones resolve the beat ambiguity). It stores the measured latency in `localStorage` `tv.latency`, used for later takes without an audible click (headphones). Then `refineGridOrigin` ±80 ms absorbs the player's own push: this player is ~70 ms ahead of the click.
   - Verified: Node replay of the recording path, and the browser with a fake mic replaying the take into a real recording → **52/52, 6 extra; bar 2 opens with the riff on beat 1**.
   - Open question for the user: the detector hears **7–8 G♯1** where the tab says ×6, and sometimes a double open G. Ask whether that's what they play.
7. Step 3 round 5 (2026-12-09, build of 17:52): "tempo and rhythm more accurate, but still failing at note level". Take `BassRecording3.wav` (no new tab file; same riff; 52/52 pitches). The click sync found a 0.24 s latency this time.
   - Root cause: **fret choice**, not pitch. The chooser gave open strings a bonus and charged every fret above 0, so it wrote C2 as open C and F2 as open F. The user plays them at **G-string 5** and **C-string 5**. The sound is the same, but the tab doesn't match.
   - `fretting.ts` scoring is now tuned to the user's fingering:
     - frets 0–5 are free (first position)
     - the hand covers a 4-fret box
     - every string crossing costs 0.3 per string
     - an open string costs +0.05 once the hand is placed, +0.4 above fret 5, and −0.05 before anything is fretted
     - the chord open-string bonus is kept
   - New test: the riff fingered G4 G5 C5 G5 G0 G1×6 G4 G0 (`pipeline.test.ts`). The session-1 synthetic expectation (C2/F2 open) was updated to C2 = G5, F2 = C5.
   - Take 3 through the recording path now shows the user's frets on every pass. The remaining differences are extra G♯1 / double open-G attacks and some 16th/tie noise in the rhythm.
8. Step 3 round 6 (2026-12-10, build of 2026-12-09 18:08): "correct notes at some points, but some others were added". Take `BassRecording4.wav` + `basstabs3.txt` (same riff ×4).
   - **User fact:** the G♯1 run is a galop (three quick notes at some points), so 6+ G♯1 notes are correct, and more detected is a good sign. Each take JSON has `flexible: [32]`: runs count as one unit, and galop notes are reported separately.
   - **User request: from now on, also test on the Android emulator** (saved in memory).
   - Added notes, found and fixed in `monoDetect.ts`:
     - The 10 ms loudness window was shorter than one period of low notes, so the level flickered 5–7 dB and faked attacks and endings. It is now a 30 ms window (1.1 periods of the lowest string).
     - Fast re-plucks inside a note (the galop) are found with a one-period loudness window every 5 ms: a dip ≥ 4 dB, then ≥ 2.5 dB of recovery (`splitReplucks`).
     - `dropStringNoise` removes three kinds of sound that aren't played notes: an open string ringing when a finger lifts before the next pluck; a ringing open string touched again within 0.2 s with a weaker attack; and an open string brushed on the way to another string.
     - Recordings: `alignToBeat` measures the player's offset from the click on the 8th grid. The user plays ~60 ms early, half a 16th, which made the ±80 ms 16th fit slip the whole tab one 16th early.
   - Results, whole takes: every riff unit in all 4 real takes; extras 0/0/1/0; galop notes 19–22 per take (the old flickering envelope found 25–30, so the fastest double-hits can still merge). Synthetic takes unchanged.
   - Verified: browser in-app recording (fake mic) of take 4, which matches the Node replay; **Android emulator** (x86_64 APK, upload of take 4 at D std / 432): the tab shows the user's frets on every pass.
   - Found on Android: the title of an uploaded file shows the picker's document id ("37") instead of the file name. Not fixed yet.
   - Committed and pushed as `5668779` (user request).
9. Step 3 round 7 (2026-12-10): **a new riff**, `BassRecording5.wav` + `basstabs4.txt`, recorded in the app at 128 with the click; the measured latency was 0.21 s. The riff is G7 C9 F9 F7 C10 C9 C7 C9 C10 ×2, then D7 G9 C9 C7 G10 G9 G7 G9 G10 ×2 (36 notes, in 7th position).
   - Pitches: 35/36 at first. One F2 was read as F3 because the string vibrated almost purely at its 2nd harmonic. Fix: `fixOctaveLeaps` lowers a note an octave only when it leaps ≥ 12 from both neighbours, would sit within a fourth of them one octave down, **and** the lower note's 3rd harmonic is present at 1.5 × f (Goertzel, peak within ±40 cents). Either clue alone lowered many correct notes. Now 36/36, 0 extra.
   - Frets: round 5's rules (frets 0–5 free, crossing 0.3) put this riff low on the neck. `fretting.ts` is now a hand-position Viterbi:
     - state = (candidate, index-finger fret h); the box is 4 frets, 5 when h ≤ 3
     - shift cost 0.6 + 0.05/fret; the first placement costs 0.05 × (h − 1)
     - crossing 0.1 per string; open strings +0.05 (+0.4 above fret 5); height 0.015 per fret above 5
     - Tests: riff 1 (first position) and riff 2 (7th position) both come out exactly as the user fingers them.
   - Verified: Node replay of the recording path (bar 1 from the click, every note and fret as in the tab); browser in-app recording via fake mic (same result); Android emulator upload (36 notes, 9 bars, tempo detected 128, 7th-position frets).
10. Step 3 round 8 (2026-12-10): `BassRecording6.wav` + `basstabs5.txt` (same riff as round 7), recorded at 128 with the click. First result 31/36, drifting rhythm. Findings:
   - **The player drifted to ~124 BPM against the 128 click** (+0.32 s late by bar 8). Recordings now use `fitPlayedTempo`: it searches ±10 % around the click tempo, keeps bar 1 from the click, and keeps the click tempo unless another fits with half the squared error. Takes 2–5 stay at 128; take 6 gets 124.5. Uploads use the same fit after `estimateTempo`, so the E-std baseline now detects exactly 100 (was 99).
   - **Sympathetic open string:** the open D1 rang under D2/A2, so the lowest-period YIN read D1. A lower reading is now replaced by the plain reading only when it is an open-string pitch (`openPitches`), the attack added ≥ 6 dB at the plain pitch and not at the low one (`attackAddedAt`). Without the open-string condition, takes 1–3 regressed.
   - Legato splits now track the plain reading (`m1`): the lowest reading locked on D1 hid a soft D3 (2 dB attack).
   - Octave-leap rule: 9+ semitones from both neighbours (was 12); F3 sat 10 above G2.
   - Android upload title: an opaque document id ("39") is no longer used as the song title (the field stays "Untitled"). The real fix needs a native ContentResolver query (open).
   - Result: **every real take complete**: BR1–4 riff units 32/32 (extras 0/0/1/0), BR5 36/36, BR6 36/36, 0 extra; synthetic takes unchanged. Verified in Node (recording replay), in the browser (fake-mic recording and uploads, including both synthetic baselines) and on the Android emulator (upload of take 6: tempo 124, on the beat, correct frets, title "Untitled").
11. Audio round 14 (2026-12-11): `.test-audio/Recording14.wav` (228 s, 48 kHz, played almost non-stop) + `Screenshot1.jpg` (phone: "1 notes · 27 bars"). There is no reference tab yet, so there is no `.json` and the take is not scored.
   - **Cause 1: the background estimate.** `detectMonoNotes` took the quietest 10 % of the take as the background level. Here less than 3 % of the take is silence, so that 10 % was playing (−25.7 dB, real background −61 dB). The attack threshold landed above the peak, and 1 attack was found.
     - Fix: if the take's quietest second is more than 10 dB under the 10 % level, use that second instead. Takes 1–13 differ by < 4 dB between the two, so they keep the old value.
   - **Cause 2: drift.** Envelope frames are 221 samples at 22.05 kHz (10.023 ms) but were counted as 10 ms. Attack times drifted 0.23 % early: 45 ms at 20 s, 80 ms at 36 s, 0.5 s by the end of a 3-minute take. On long takes, the pitch was read on the previous note.
     - Fix: frames are now counted at their real length (`hopSec`).
     - The read windows had been tuned under that drift, so they were re-tuned: pitch readings stop 40 ms before the next attack (was 5 ms); the re-pluck scan stops 40 ms before the note end (was 10 ms); the cross-string scan stops 0.15 s before (was 0.12).
   - Result on takes 1–13: still note-exact.
     - Better: BR7's tempo map and no-click path went from 70/72 to 72/72 on the beat.
     - Worse: BR1 has 1 extra note in a G#1 gallop run (the run length was already unconfirmed). BR9's simulated no-click path has 1 note a 16th off (135 BPM fitted instead of 134); its test now allows 1.
   - Take 14: 764 notes · 95 bars, 99 BPM, with 17 tempo markings (82–124). Same result in the browser and on the emulator.
   - New unit test: a synthetic 60 s non-stop take must give 240 ± 5 % notes, with the last one on time.
   - Take 15 (`Recording15.wav`, 224 s, good input level) + `basstabs14.txt` (the 4 riffs played, not their order or repeats).
     - The 23:41 desktop build found nothing, and that code gives 5 notes. The current code gives 861. Installers rebuilt 16:25 (Windows + phone APK).
     - First look against the riffs: riff 1 and riff 2 come out recognisable. Problems seen:
       - fast repeats undercounted (C#2 ×6 for ×8; G1 ×3 for ×6)
       - riff 3's open G1 often read as G2
       - riff 4's repeated C2 pairs lose their second note
       - the G11 (F#2) ×9 run in riff 2 reads as D#3/F2/F3
     - Order from the creator: R1 ×2, R2 ×2, R3, R4, R3, R4, then repeat.
       - The audio shows R3 and R4 each played twice in a row (about 10 s and 33–38 notes per block, one written pass is 18–19). It ends with R1 ×2.
       - `.test-audio/Recording15.json` encodes [R1 R1 R2 R2 (R3 R3 R4 R4)×2] ×2 + R1 R1 (908 notes). Runs are "flexible" (one unit each). **Unconfirmed: ask the creator.**
       - R2 as heard: A, C#2×9, F#2×9, B, C#2×9, then F#2×9 in the first R2 and G1×9 (open) in the second.
     - **Open-G1 fix.** New `isOpenStringUnder` in `fixOctaveLeaps`.
       - Problem: a note read 2× or 3× an open string (G2 or D3 over open G1) was really that open string. Its fundamental is silent, and it is plucked while the G2 (C7) before it still rings.
       - Rule: the open string's partials the reading can't produce must be within 18 dB of its strongest 2nd–4th harmonic. That is the 5th, plus the 3rd for a 2× reading, or the 2nd/4th for a 3× reading. Measured on take 15: G1 plucks 9–16 dB under, real G2 notes 24–44 dB under.
       - Why it also checks the 2nd/4th: take 7's A2 (3× D1) passed on the 5th alone; its D1 2nd/4th are 23+ dB under.
     - Score (`realTakes.test.ts`, runs as one unit), with floors 0.85 / 0.36 locked:

       | Code | Matched | Extra |
       |---|---|---|
       | Committed | 2/442 | 0 |
       | Long-take fix | 382/442 | 154 |
       | Plus open-G1 | **387/442** | 151 |

     - Takes 1–13 are unchanged by the open-G1 rule.
     - Verified: emulator upload 825 notes · 95 bars. Installers rebuilt 16:43 (Windows + phone).
     - **Creator's answers (2026-12-11 ~17:00):**
       1. R3 and R4 are played twice each round.
       2. The run counts: check `screenshot2.png`. It reads the same as the txt. The audio's re-pluck dips (10 ms loudness) show exactly C#2 ×6 and G2 ×3, so the written ×8 is approximate.
       3. The riff 2 run is on fret 10 (F2), not 11.
       4. Riff 4 had one open C per pair. The creator's rule: "sometimes the written tabs are not accurate, we need to review both, audio and txt".
     - Reference rebuilt from the tab + audio (820 notes):
       - riff 1 runs C#2 ×6, G2 ×3, G1 ×3
       - riff 2 run F2
       - riff 4 = C2 C3 B2 | C2 C3 B2 G#2 B2 | C2 C3 B2 | C2 C3 G2 G#2 B2 (the audio has C3 where the tab says "0-7")
       - flexible runs: D2, C#2, G2, G1, F2
     - Two more fixes in `fixOctaveLeaps`:
       - **Neighbours skip same-pitch notes.** A block of F2s read as F3 is now compared with the notes around the block, and the octave-too-high rule lowers it. That removed 16 F3 extras.
       - **3× open-string rule uses the 2nd harmonic** (within 32 dB), not the 4th. A ringing open G1's 3rd (D3) sits at D1's 4th, which had made A2s read as D1. A real G1 read as D3 has its 2nd 24–26 dB under; an A2 over D1 40+ dB under.
     - Score: **406/450, 108 extra**; floors 0.88 / 0.26. Takes 1–13 unchanged.
     - Emulator: 826 notes · 95 bars. Installers rebuilt 17:03.
     - Still wrong in take 15:
       - riff 2's phrase B starts with G#2 read as G1/G#1 after the slide (about 8 misses)
       - slides come out as chromatic passing notes (28.4 s, 95.5 s)
       - soft open-G pairs split into 3–5 short notes (most extras)
       - G1→G2 re-pluck at 62.72 missed (4 dB attack, octave change ignored by splits)
12. Audio round 16 (2026-12-11 ~17:20): `.test-audio/Recording16.wav` (97 s) + `basstabs15.txt` (same riffs, each ×2). The creator reported errors in riffs 2 and 3.
   - Order heard: R1 ×2, R2 ×2, (R3 ×2, R4 ×2) ×2. Both R2s end on the open-G run. `Recording16.json` reuses take 15's corrected riffs (360 notes, runs flexible).
   - First score 197/211, 46 extra. Causes found:
     - riff 3 open G1 read as **G3** (4×)
     - G2 (C7) read as the open **G1**
     - phrase B's G#2 read as **G#1** (octave low)
     - A#2 read as A#1 / D#1
     - riff 3's 4th pass (76.9–80.4 s): open G read as **C2**. Its spectrum equals the real open C2s of riff 4, and G1's 3rd and 5th are absent. **Most likely the creator plucked the open C string by mistake: ask.**
     - a real open-G pluck (strong attack, full G1 harmonics) after each F2 run, before phrase B (33.1, 45.1 s): ask whether it's a pickup.
   - Fixes in `fixOctaveLeaps`:
     1. `isOpenStringUnder` also tests 4× (3rd within 18 dB, 5th within 24) and tries every open string the reading could be a harmonic of. Before, G3 found C2 first (3× C2) and stopped.
     2. New `isOctaveUp`: a note whose own 3rd is 15+ dB and 5th 30+ dB under its strongest 2nd–4th, **and** whose 4th is 6+ dB over its 2nd, is the note an octave up. Applies to any pitch.
        - The 4th-over-2nd condition keeps the creator's F2 on G10: its 2nd dominates. Without it, takes 5 and 7 each lost an F2 to F3.
   - The real-take tests now have a 60 s timeout (the 3–4 minute takes need ~5 s).
   - Score: take 16 **200/211, 41 extra**; take 15 **411/450, 103 extra**. Floors: 0.92 / 0.21 and 0.9 / 0.24. Takes 1–13 unchanged.
   - Emulator: take 16, 359 notes · 42 bars. Installers rebuilt 17:23.
   - Left in take 16:
     - A#2 → A#1 (4.8 s) and A#2 → D#1 (42.0 s)
     - one G#2 → G#1 at 45.4 s (short note between open-G plucks)
     - slide passing notes
     - the C2 "mistake" notes (they count as misses until the reference says C2)
   - Earlier list for take 15 (before the creator's answers):
       - fast repeats undercounted, the same on every repeat (C#2 ×6 for ×8, G2 ×3 for ×8, G1 ×3 for ×6): the creator should confirm the real counts
       - soft open-G pairs split into 3–5 short notes
       - R2's "11" run read as F2 (fret 10) with F3 strays
       - R4's C2 pairs come out as one C2 (even spacing, so it may be the playing)
       - 151 extras
   - **Open:**
     1. Score take 14 once the creator sends its tab; score take 15 riff by riff.
     2. Check whether the 17 tempo changes are real or the tempo map wandering.
     3. `detectMonoNotes` runs on the UI thread: about 46 s from upload to tab in the desktop browser for 228 s of audio, longer on a phone, and it runs again on every Sensitivity change. Candidate: move it into the worker.

### Waiting for the user (do these first next session)
- Re-test Audio → tab with **D standard bass, 432 Hz, key C** with the round-8 build (2026-12-10, ~10:35). Keep the click on the speakers for the first take: that is how the app measures this PC's latency. Then ask the user to:
  - raise the **input gain** until the meter sits in the green (their take peaked at −28 dBFS)
  - record **only the riff**, without the open-string check at the start, so the tempo and downbeat come from the riff
  - try **Sensitivity 3** if notes are missing
- With each new take, ask for the tab they played (like `basstabs1.txt`) and save it as `<take>.json`, so `realTakes.test.ts` scores it. Don't overwrite earlier takes: name them `BassRecording2.wav` and so on.
- Tempo is estimated about 2 % slow on the real take (125 vs 128). Next audio improvement: refine the tempo with the waveform detector's onsets.
- Possible next: apply the waveform detector to guitar single notes once a real guitar take with its tab exists.
- Confirm the guitar tuning (assumed D G C F A D).
- Confirm microphone recording **inside the Windows app** works (WebView2 permission prompt; never tested by me).
- Real-phone recording (only tested on the emulator, whose mic carries a ~200 Hz tone).

---

### Step 3b (2026-12-10): automatic tempo and tempo changes. Built, tested on the creator's takes 7–8
Requested: "Auto detect tempo, sometimes tempo can be different due to song dynamics".
- `src/audio/tempoMap.ts`:
  - `trackBeats`: DP over beat times at 5 ms. Beat lengths are 0.7–1.45 × the overall tempo in 1 % steps; a beat gains from an attack on it plus 0.5 × an attack half-way (8ths); a change costs 0.04 per 1 % (L1, so sudden jumps are cheap); drifting from the overall tempo costs 0.004 per 1 % per beat. An optional anchor (bar 1) fixes the start.
  - `makeWarp`: time → beats.
  - `tempoSections`: a marking when a bar differs from the section average by > 6 % and the next bar agrees (> 4.5 %); bars with < 2 attacks are ignored; the section tempo is the average.
  - `mapTempo` ties these together.
- `buildTab`: `warp` places notes in musical time (beats) before quantizing; `tempoChanges` writes `\tempo N` at the start of a bar (`toTex.tempoChanges`).
- `AudioImport` timing:
  - upload with auto tempo: `estimateTempo` → `fitPlayedTempo` → `mapTempo`
  - recording with the click: click tempo → `fitPlayedTempo` → `mapTempo`
  - recording with the click unchecked: tempo from the playing (`estimateTempo`), bar 1 from the count-in
  - a tempo typed by the user: one fixed tempo, no map
  - The result bar shows "then bar N: BPM" for markings.
- `monoDetect.fixOctaveLeaps` also corrects octave-too-low reads: 9+ below both neighbours, fits an octave up, and no energy at 3 × f.
- Synthetic takes from `scripts/make-tempo-audio.mjs` (riff 2, D std 432): jump 100→130 at bar 5, ramp 100→130, steady 124. Results (`tempoTakes.test.ts`):

  | Take | Single tempo: on the right beat | Tempo map: on the right beat | Markings |
  |---|---|---|---|
  | Jump | 18/36 | 36/36 | 100 @1, 129 @5 |
  | Ramp | 3/36 | 36/36 | 103 @1, 113 @3, 125 @6 |
  | Steady | 32/36 | 36/36 | 124 only |

  The no-click recording path gives the same results.
- Real takes BR2–BR6 through the recording path: **no markings** (asserted). Real players wobble ±5 % bar to bar (122–132 at 128), hence the 6 % threshold.
- Verified: Node; browser upload (jump take: ♩=100 bar 1, ♩=130 bar 5, every note and fret right, hint "then bar 5: 130"); Android emulator upload (same).
- Harness quirk: the synthetic Karplus-Strong takes come out as high-frequency noise through the browser fake microphone (the real takes do not). The no-click recording path is therefore verified in Node (`noClickRecording` in `tempoTakes.test.ts`).
- Creator's takes received 2026-12-10 13:00 (round 9):
  - `BassRecording7.wav` + `basstabs6.txt`: riff 2 twice, "first attempt ~130, second ~140", click off, 31.8 s, 72 notes.
  - `BassRecording8.wav` + `basstabs7.txt`: riff 1 ×4, tempo not stated (measured 132), 52 notes.
  - First result:
    - BR7: 72/72 notes, tempo 129 → **147 at bar 9** (exactly where attempt 2 starts), 70/72 on the beat. But 3 A1s were doubled, and bars 12–16 were fretted in 2nd position (F5/G2) instead of 7th.
    - BR8: 31/32 (one F2 read as F1).
  - Fixes:
    1. `fretting.ts`: HEIGHT (cost above fret 5) is paid when the hand moves there, not on every note. Per note, it added up over the last bars of a long song until a shift down became cheaper. A player stays in position.
    2. `monoDetect` legato split: when the plain reading moves (a harmonic settling onto the fundamental) but the resulting pitch is the same as the previous segment of the same attack, the segment is merged, not split.
    3. `fixOctaveLeaps`:
       - octave-too-low uses a 7-semitone leap (was 9)
       - neighbours skip the short open-string ring that `dropStringNoise` removes later
       - `isOctaveTooLow` compares 3 × f against the stronger of 2 × f and 4 × f (on this bass the fundamental of F2 is ~25 dB under F3)
    4. `AudioImport`: a new file replaces a title that was taken from the previous file name. A typed title is kept.
  - Results:
    - BR7: 72/72, 0 extra, every fret in 7th position, ♩=129 then ♩=147 at bar 9, 70/72 on the beat. The two A2s in bars 13 and 15 were played ~120 ms late (a 16th at 147) and are written where played.
    - BR8: 32/32, 0 extra, steady 132, no markings, frets G4 G5 C5 G5 G0 G1….
    - Takes 1–6 and the synthetic takes are unchanged. 82 tests pass.
  - Verified in Node, in a browser upload (BR7, BR8, and the title change) and in an Android emulator upload (BR7: "Tempo 129 (detected) then bar 9: 147", 72 notes · 16 bars, frets right to bar 16).
  - Installers rebuilt 13:21.
- Round 10 (2026-12-10 16:04): `BassRecording9.wav` + `basstabs9.txt`: riff 2 once, tempo not stated (measured 135).
  - First result: 34/36 with 2 extras.
    - The A2 after the opening D2 came 0.35 s late.
    - D3 at 6.9 s was read as D2.
    - E2 at 13.45 s was read as E3.
  - Cause: the creator holds the hand in position, so D2 (G7) keeps ringing while A2 (C9) and D3 (F9) are plucked on other strings. The overall loudness does not rise at all (no attack), and the waveform's period is a mix of both strings. A2's own band rose 26 dB.
  - Fixes in `monoDetect`:
    1. **`findCrossStringPlucks`** (new). It computes log spectra (2048-point FFT, Hann, every 10 ms, on demand), and for each pitch the mean level of harmonics 1–3. Inside each note, and at each pitch-change split, it looks for a pitch whose harmonics rose ≥ 10 dB (window 50 ms after vs 50 ms before). Guards against false notes, each tuned on takes 1–9:
       - the new pitch's own fundamental rose ≥ 10 dB, and ≥ 8 dB more than at 1.5 × f (a tone, not noise)
       - a lower note (−12, −19, −24) whose fundamental rose as clearly is the note (an F2 pluck lifts C4, its 3rd harmonic)
       - open strings are left to `dropStringNoise` (rings after a lifted finger)
       - no semitone moves (spectral resolution); new notes within an octave of the current and next notes (touched harmonics in the galop)
       - the new fundamental no more than 12 dB under the ringing note's
       - a pitch-change split is re-pitched only when the waveform pitch's own fundamental is essentially absent (D3 over D2: D2 is 60 dB down)
       - the onset is the rise peak + 20 ms (the peak leads the pluck); pitch-change splits are moved back to their own rise peak
    2. The octave-too-high rule triggers on 7+ semitone leaps (was 9). E2 read as E3: leap 7 from A2.
  - Result:
    - BR9: 36/36, 0 extra, every note on the beat, steady 135, 7th-position frets (asserted in `tempoTakes.test.ts`).
    - Takes 1–8 and the synthetic takes are unchanged. 84 tests pass.
  - Verified in Node, a browser upload (the tab equals `basstabs9.txt` bar for bar) and an Android emulator upload ("Tempo 135 (detected)", 36 notes · 8 bars).
  - Installers rebuilt 16:22.
- Round 11 (2026-12-10 16:29): `BassRecording10.wav` + `basstabs10.txt`: riff 2, last F2 held with vibrato. The creator reported it "not totally accurate on the desktop app".
  - First result: 34/36.
    - The A2 after the second D2 was read as D1, and the following D3 was missing.
    - 33/36 on the beat.
  - Causes:
    1. The held D2's overtone D3 (147 Hz) plus the new A2 (110 Hz) repeat together at D1's period (36.7 Hz). Both YIN readings said D1, and a steady −57 dB D1 hum sat under the whole take. The attack added nothing at D1 or D2 (its octave), and +17 dB at A2.
    2. The cross-string check then rejected the D3 as more than an octave from the wrong "D1".
  - Fixes:
    1. `monoDetect` flush, a common-period reading: both readings on an open string the attack did not add to, its octave not added either (< 6 dB), and the previous note a harmonic of that string (+12 / +19 / +24). Then the note is the harmonic of the open string (+12 … +31) that the attack added most (> 12 dB). Riff 1's real open G after C2 is untouched: the previous note is not a harmonic of G1, and G2 rises.
    2. `findCrossStringPlucks` times split onsets from the new note's own short-window level (25 ms, f and 2f): the first point within 6 dB of its peak.
    3. `notes.quantize`: a note within 0.12 of a 16th of half-way between an off-8th 16th and an 8th position takes the 8th, unless another note sits there. Takes 9 and 10 each had a note 15 ms from half-way, where 20 ms of onset error flipped it. Real 16ths (galops) sit on their position.
  - Two broader attempts were tried and reverted because takes 1–8 regressed:
    - re-pitching any attack whose fundamental did not rise
    - the harmonic rule without the previous-note and octave conditions
  - Results:
    - BR10: 36/36, 0 extra, 36/36 on the beat, steady 134. The held F2 rings to the end.
    - BR9: 36/36 on the beat.
    - Takes 1–8 and the synthetic takes are unchanged (the synthetic takes 36/36 on the beat).
    - 86 tests pass.
  - Creator's re-test with the 16:42 build: "way more accurate than before". Another riff was "totally nailed" (no file).
- Round 12 (2026-12-10 16:50): `Recording11.wav` + `basstabs11.txt`: riff 2 again. Only the 13th note was wrong in the app.
  - Cause: the 13th note, C3 on F7, was read as C2 (the open C string). The open G string rang in sympathy (its 4th harmonic, G3), so C3 + G3 repeat at C2's period. The C2 string itself was silent: fundamental −88 dB, 44 dB under C3.
  - Fix: `fixOctaveLeaps` gets `onlyEvenHarmonics`. A note read on an open string moves up an octave when its fundamental is ≥ 30 dB under 2f, 3f ≥ 8 dB under 4f, and 5f ≥ 15 dB under 4f. Measured on every open-string reading in takes 1–11:
    - real ones (riff 1's G1, C2, F2): 3f − 4f between −5 and +21 dB
    - the misread: −13 dB, with 5f 26 dB under
  - Result:
    - Recording11: 36/36, 0 extra, 36/36 on the beat, 139 in Node and 140 on the emulator (asserted).
    - All other takes are unchanged. 88 tests pass.
  - Verified in Node, a browser upload (the tab equals `basstabs11.txt`) and an Android emulator upload ("Recording11", 36 notes · 9 bars, bar 3: 7 9 9 7).
  - Installers rebuilt 16:59.
- Round 13 (2026-12-10 17:03): the creator's verdict: "now we have a great advance". Two takes:
  - `Recording12` + `basstabs12.txt`: riff 2, then an open G held with vibrato. Result 37/37, 0 extra.
  - `Recording13` + `basstabs13.txt`: riff 1 ×4. Result 32/32, 0 extra, galop 21 notes.
  - No code change was needed. The bass transmitter's battery died, so further riffs come later.
  - **Step 3 checkpoint passed.**
- Library naming (requested 2026-12-10): "all recordings have same name".
  - **Save to library** now asks "Name this tab for your library", prefilled with a free name (`core/io/titles.ts` `uniqueTitle`):
    - the title, or the file name, if free
    - a taken name gets the next number ("Riff 2")
    - no title (or "Untitled") becomes "Recording 1", "Recording 2"…
  - Pressing Save on the suggestion, or clearing it, keeps the default. Cancel does not save.
  - Verified in the browser: two untitled saves became "Recording 1" and "Recording 2"; a typed "Riff two in D" was kept.
- **User guide** written: `docs/USER_GUIDE.md` (install, library, practice, Audio → tab, saving, tips, editing, backups, troubleshooting). Keep it current with every user-facing change.

### Step 4 (2026-12-10): editor engine. Checkpoint passed (creator: "so far so good, editor does the work as expected")
- `src/editor/engine.ts` (`TabEditor`):
  - cursor: track → bar → beat → string (alphaTab string 1 = lowest)
  - commands: set/clear fret, rest, duration and step, dot, triplet, insert/delete beat, insert/delete bar (all tracks), copy/paste bar, time signature (from this bar on), tempo marking
  - undo/redo of every step (200), with the cursor
  - bar validation in ticks
  - `moveRight` adds a beat in an unfull bar and a bar after the last one, so a riff can be typed straight through
  - edits go on the alphaTab model and are rebuilt via JSON; see ARCHITECTURE "Tab editor"
- `src/editor/EditorSession.tsx`:
  - **✎ Edit** in the song view: toolbar, status line, keyboard (digits with two-digit frets as one undo step, arrows, ±, `.`, T, R, Del, Insert, Ctrl+Z/Y/C/V, Esc)
  - click or tap a note to place the cursor (TabViewer now sets `core.includeNoteBounds`)
  - cursor and bad-bar overlay (red = too long, dashed yellow = not full)
  - autosave 1.2 s after the last edit; the first save keeps the pre-edit version in History (`saveSong` option `keepVersion`)
  - Fret and Tempo prompts open the number keyboard on phones (`ask.prompt(..., { numeric })`)
- Tests:
  - `engine.test.ts`: 15 tests, every command checked through a GP7 export and reload
  - `fileBackend.test.ts`: one version per editing session
- Verified in the browser:
  - typed riff 2 (2 bars, quarters and 8ths, a two-digit fret) by keyboard → autosaved → Done → reopened → played (0:02 of 0:04)
  - over-long bar marked, then undone; empty-bar cursor row; click-to-cursor picks the string
  - a transcription ("Riff 12", 39 notes, from Audio → tab) edited and reopened with name and notes intact
- Verified on the Android emulator:
  - save prompt "Recording 1"; Edit; tap a note → cursor on string C2; Fret… with the number keypad → 5
  - autosaved; one history version on disk
- Not done yet (carried into Step 5 or later):
  - per-bar re-render
  - "add a transcription as a track to an existing song"
  - a touch fret pad (phones use **Fret…**). Done in Step 5.

### Step 5 (2026-12-10): editor input and techniques, built, awaiting the creator's checkpoint
- Engine (`engine.ts`):
  - techniques: `toggleTechnique` / `hasTechnique` / `techniqueBlocker`
    - note techniques: hammer-on/pull-off, slide (legato), full-step bend, vibrato, palm mute, dead, let ring, tie (takes the previous note's fret), accent
    - slap / pop on the beat, exclusive
    - hammer-on and slide need the next note on that string (alphaTab drops them otherwise), so the editor says "type the next note on this string first"
  - tracks: `setTrackName`, `setTuning` (notes on missing strings removed), `setCapo`, `addTrack` (own MIDI channels), `removeTrack`, `addTrackFrom` (a transcription as a track, bars aligned, the song grows)
  - **bug found and fixed:** Guitar Pro files link bars, voices, beats and notes by id. A song loaded from .gp numbers them from 0, and new objects or a merged track could carry the same ids, so the exported file cross-linked notes between tracks. `renumberIds` now runs on every edit (regression test included).
  - Songs edited with the 17:33 Step 4 build that had beats or bars added may have been affected; their pre-edit version is in History.
- UI (`EditorSession.tsx`, `TrackDialog.tsx`):
  - techniques row (buttons + keys h s b v p x l a, Shift+T/S/P); the status line shows why one cannot be set
  - fret pad 0–24 with ← ↑ ↓ → ⌫ (default on touch screens)
  - tap a string line to place the cursor there (pointer position + `stringY`)
  - each entered note is played (`api.playNote` after render)
  - **Track…** dialog: name, tuning, capo, add track, delete track
  - the song view's track bar follows the editor's track
  - phone layout: one scrolling row of tools, one scrolling strip of frets, help hidden, so the tab stays in view
  - the cursor overlay is drawn on `postRenderFinished` (on `renderFinished` the bounds lookup was sometimes incomplete)
- Audio → tab: **Add to a song…** puts a transcription into an existing song as a new track (the song's tempo and time signatures stay).
- Tests: 23 editor tests (7 new for Step 5 plus the id regression); 118 in total.
- Verified in the browser:
  - techniques set and drawn (H, ~, S, tie arc); the hammer-on refusal hint
  - fret pad; tapping an empty string line picks it
  - track dialog: rename, capo 2, a 6-string guitar track added with its own channels
  - Recording13 added as a 51-note track to a 2-track song, after save and reopen
- Verified on the Android emulator:
  - compact editor layout; tapping the D line put a chord note 3 under a 5; vibrato from the tools row
  - no errors in logcat
- Not verified: the note sound when entering (no audio check possible on the emulator).
- Creator's checkpoint: "editor behaves correctly". But it was hard to write fluid rhythms ("they are following same tempo and duration, and not able to modify another ones").

### UI/UX round (2026-12-11): fluid rhythm entry, selection, metal brand, writing guide
- **Rhythm entry, the root cause:**
  - The length of a new note came from the rest already in its place, not from the length the user chose. An empty bar is quarter rests, so everything stayed quarters, and shortening a note left a bar "not full".
  - On the phone, the length buttons were scrolled out of view in the tools row.
- **Engine** (`engine.ts`):
  - `inputRhythm`: the length picked last. A fret typed on the rests at the end of a bar takes it, and `refillTrailingRests` makes the bar exactly full again with beat-aligned rests (plain and triplet units).
  - `shownRhythm` / `onTrailingRest`: the UI shows "next: 8th" there; +/− step from the shown length.
  - Length, dot and triplet changes adapt the trailing rests too. A note in the middle keeps its length, and the bar is flagged instead.
  - **Selection** (`selection`, `extendSelection`, `selectTo`, `selectionRanges`): length, dot, triplet, rest, delete and the range techniques (palm mute, let ring, dead, accent, vibrato, bend, slap, pop) apply to every selected beat. Hammer, slide and tie stay one note at a time.
  - Copy/paste of a bar now keeps techniques.
- **UI:**
  - Shift+←/→ to select, **Select** toggle (tap the first and last beats), orange selection boxes, "N beats selected ✕", Esc clears.
  - The fret pad got a rhythm row (lengths, dot, triplet, rest); on the phone it's always visible.
  - Renders are serialised (one at a time, the latest pending): fast edits made alphaTab's worker return a layout for an older score ("reading 'id'" errors).
- **Brand** (new agent `ui-ux-designer`, skill `ux-review`):
  - new logo `src-tauri/app-icon.svg`: a spiked steel shield, four bass strings, a fire bolt, no text
  - icons regenerated (`npx tauri icon`) for Windows and Android (adaptive icon background #0B0C10); `public/favicon.svg`
  - theme: darker steel, 3–4 px corners, fire-gradient primary buttons, a blood-red → orange line under the top bar, an uppercase italic fire-gradient "TABSVAULT" beside the shield mark
- **Docs:** new `docs/WRITING_TABS.md` (how the editor thinks, the length → fret → next workflow, a rhythm cookbook with gallops, triplets, stops and ties, selection, metal techniques, chords, structure/tempo/time signature, tracks, phone, cheat sheet, not-yet list); USER_GUIDE section 5 updated.
- Tests: 36 editor tests, 130 in total.
- Verified in the browser:
  - a gallop typed with "− 0 → − 0 → 0 → + 0 …" fills 4/4 exactly (♪𝅘𝅥𝅯𝅘𝅥𝅯 ×4); selecting all 12 notes and pressing p palm-muted them; no console errors
  - phone width 412: rhythm row, Select + arrows row, frets row, with the tab in view

### Session 3 (2026-12-15)
- The creator's answers to the session-start questions: commit the audio rounds 14–16 work (done, `3350a32`, not pushed); the UI/UX round test is "Done" (checkpoint passed, no issues reported); continue with Step 6.
- **Step 6a: Text tab → song.**
  - Code: `src/import/` (`tabSong.ts` format, `asciiTab.ts` parser, `toScore.ts`) and the `src/app/TabImport.tsx` screen. Details are in ARCHITECTURE "Tab import".
  - Entry points: **📝 Text tab** in the library; **Import file** on a `.txt`. A text tab is detected by its content, because Android's picker can give "49" as the name.
  - The parser reads the creator's dialect:
    - string names with different widths (`F  ` / `G `), so columns line up from the line start
    - one blank line between strings; two blank lines between systems
    - `1(x6)` and the typo `1(8)` = repeat counts
    - `6~~~~10` = slide, `10~~~~` at the end = vibrato
    - `X4` after a system; `RIFF 1 x2` headings = named sections, written out
    - other text (e.g. "first attenmpt ~130bpm") goes to the song notes
  - Rhythm: none in text. Unmarked runs get the chosen length (8ths by default) and are padded per repeated part. Bars marked with `|` get the longest value that fits.
  - Tests: `asciiTab.test.ts` (18 tests: the creator's riffs 1, 1 ×4, 2 and the 4-riff file; a standard guitar tab with chords, `h`, `/`, `x`; PM, ghost, harmonic, bend; DADGAD and two E-standard systems; GP/XML/zip vs text detection). 151 tests in total.
  - Verified in the browser: `basstabs15.txt` → D std from the names, 318 notes, 44 bars, sections RIFF 1–4 at bars 1/17/33/39; saved, reopened, edited (autosave), undone. `basstabs13.txt` through Import file → 52 notes, B1 C2 F2 C2 G1 G♯1… A guitar tab → Guitar Standard, 6 beats in 8ths plus a quarter rest. No console errors.
  - Verified on the Android emulator:
    - Open text file… and Import file both work; Save → "Riffs 14-15", tagged *from text*, plays 1:28
    - fixed on the way: the title "49" (picker document id: new shared `readableBaseName`, also used by Audio → tab); the panes grid overlapping on the phone; the Cutive Mono font that Android substitutes for "Courier New"
  - Phone layout: the header wraps so **Save to library** stays in view.
  - The creator should check the result against their tabs. The default 8ths do not match the real rhythm of riff 2 (4.5 notes per bar in the audio), so the rhythm needs fixing in the editor.
- Creator, 2026-12-15: text → tab "working correctly as far as I reviewed, with basic tabs" (complex tabs later). Decisions for photos: use Claude with their own API key; keep the key in the OS keychain. Question answered: devices without a key keep every other feature; bandmates receive finished songs.
- **Step 6b: Photo → tab** (built, awaiting the key):
  - Design: Claude writes the tab as **text in the parser's dialect** plus metadata (title, tempo, time signature, chords, sheet notes, unsure spots). Everything after that is the 6a screen and parser. The photo is shown above the editable text.
  - Native side (`src-tauri/src/photo.rs`):
    - streaming Messages API call, `claude-opus-5-5`, effort high, structured output, server-side fallback on refusals
    - errors mapped to plain messages
    - `reqwest` + `rustls`/`ring` + `webpki-roots` (works on Windows and Android without OpenSSL or the platform verifier)
  - Key: local plugin `tauri-plugin-secure-store`. Windows uses Credential Manager; Android uses a Keystore AES-GCM key with `iv:ciphertext` in private prefs. It exposes no JS commands, and the key is never returned to the web view.
  - UI:
    - **📷 Photo…** and **🔑 API key** (✓ when set; replace or remove)
    - progress with seconds and characters
    - "Check against the photo" items; tap the photo to zoom
    - tags *from photo*; chords and sheet text go to the song notes
    - the Library button is now **📷 Photo / text tab**
    - the dialog's `prompt` got a `secret` option
  - Tests: `photoPrompt.test.ts` (5: schema shape for structured outputs, every field in the prompt, a reply in the prompt's format parses correctly, sanitising odd replies, chords to notes). 156 TS tests in total. Rust: status mapping, Credential Manager round trip, real HTTPS 401 with a fake key (`--include-ignored`).
  - Verified:
    - browser (dev mock): photo prepared (1399×923, 142 KB JPEG), busy state, text filled, RIFF sections, unsure spot listed, saved with tag and notes; no console errors
    - Android emulator: fake key saved (the prefs hold only ciphertext; the plain key is not on disk), ✓ kept after a restart, photo picked from Downloads, real call to api.anthropic.com → "key was not accepted"; the test key was removed afterwards
  - Found: Tauri's Android WebView ignores `<input capture>` (it opens the photo picker), so the Camera button was removed. On a phone, take the picture with the camera app first.
  - Creator's improvement (same day): "we are importing [a photo] from gallery, so the import feature should support images in different formats", instead of an in-app camera. Done:
    - **Import file** takes JPEG, PNG, WebP, GIF, BMP and AVIF. Files are recognised by content (`imageType.ts`; Android can hide the name) and open in the review screen, which reads them at once.
    - HEIC is recognised and gets a "save as JPEG" message: neither WebView decodes HEIC.
    - One photo or text tab per import; Guitar Pro files and backups in the same pick still import directly.
    - The auto-read now shows any failure as an error (it could otherwise fail silently).
    - Verified in the browser (Import file → PNG read via the mock; a HEIC file → the message) and on the emulator (Import file → `tabphoto.png` → read → real 401 with the leftover test key). **Remove the key** empties the store. The first emulator attempt showed the screen without a reading (screenshot 5 s after picking; cause not confirmed); the retry worked.
  - **Step 6c, on-device OCR** (same day, after the creator decided against paid credits):
    - `src/ocr/layout.ts` (pure, 7 tests) + `src/ocr/engine.ts` (Tesseract.js 7, LSTM, eng `4.0.0_best_int`, bundled to `public/ocr` by `scripts/copy-ocr-assets.mjs`). The pipeline is in ARCHITECTURE.
    - Key idea: the OCR never reads dashes. The string lines are found in the ink and erased (staff-line removal); the symbols on each line are read by position.
    - Tuned with `scripts/ocr-bench.js`. What moved the numbers:

      | Change | Effect |
      |---|---|
      | Erase the lines before OCR | the clean image reads almost perfectly |
      | PSM 6 instead of 11 | 50 → 87 notes on the screenshot |
      | Despeckle | simulated photos 10 % → 71 % |
      | Gap bridging from glyph height and dash gap | short tabs, which are enlarged 4×, stopped losing their lines |
      | Join digits only with no line ink between them | proportional fonts |
      | Merge near-duplicate bands | proportional fonts |
      | A leading note letter is the string name | the name is not read as a fret |
      | Speck size ∝ enlargement, for the OCR image only | the small dashes needed to find the lines survive |

    - Final results: screenshot 150/159 (94 %), Courier 93 %, Consolas 88 %, Arial 69 %, simulated photos 85 % / 74 %.
    - Screen: **Read with: This device (free)** (default, remembered in `tv.photoReader`) / **Claude**, plus **Read again**; the device reader adds a "check every fret" note; tags *from photo*.
    - Verified: browser (real screen, `screenshot2.png` → 151 notes, D standard from the read string names, 4 sections, 1 s); Android emulator (Import file → photo → 151 notes in 7 s; **in airplane mode** the same in 6 s).
    - **Not measured: handwriting** (no samples yet). Ask the creator for 2–3 photos of handwritten sheets plus the tab they show, save them in `.test-audio`, and add them to the bench.
  - **Not verified:** a real photo read with Claude (needs a key with credits): accuracy, time and cost per photo. The Windows desktop UI was not driven by hand; its native paths were covered by the Rust tests above.

### Session 4 (2026-12-18): handwritten photos
- The creator added `.test-audio/phototabs1–4.jpg` (Galaxy S23, 3000×4000, EXIF orientation 6) and `basstabs16.txt`, the tab they show (302 notes with the x2 repeats).
- **What the photos look like:**
  - the page is sideways even after EXIF (the phone was upright over a sideways sheet)
  - 6-line tab paper with the 4-string part **written in the spaces between the lines**: the top 4 spaces are F C G D
  - folded and wavy paper (a crease shifts the right half by more than one line spacing)
  - a wooden table in the frame
  - handwriting: `7` with a crossbar, `2` like `Z`, small `(x6)`
- **Built this session** (uncommitted; typed-tab bench unchanged: screenshot 142/159, Courier 91 %, Consolas 88 %, Arial 69 %, simulated photos 90 % / 73 %):
  - `paperMask`: keeps the largest bright, low-saturation region, so the table is gone
  - `trackLines` + `cleanTracked`: follows curved and folded lines strip by strip, with a common per-strip shift; used when it finds ≥ 25 % more line length than `findBands`
  - line-aware `removeBands`, so handwritten digits lying along a line are not cut
  - `removeLongVerticals` (crease)
  - `components` / `glyphTokens`: notes read one by one (Tesseract PSM 7, whitelist `0-9x()`) when the page reading finds < 60 % as many notes as there are ink tokens on the lines
  - `photoStringLines`: staff grouping (gap > 2.6 spacings), missing-line fill, **on-line vs between-line detection** (virtual lines halfway between)
  - `dropUnusedLines`: trims the unused bottom spaces
  - dev: `read(blob, undefined, { rotate, keepImage })` returns an overlay (lines red, tokens green with what was read)
- **Measured on the handwritten photos** (rotation forced upright): **3–13 of 302 notes right (1–4 %)**. The layout is mostly right now; the failures are:
  1. **Tesseract cannot read this handwriting.** Many tokens come back empty or wrong (8→1, 7→3). It is a print engine.
  2. The right half of staves 2–3 in `phototabs2` is not tracked: the lines there are faint and break up after thresholding.
  3. Orientation is not automatic yet. The photos need 270°, but EXIF says 90°.
- **Creator's decision:** both, on-device first (a handwriting recognizer, then Gemini's free tier through the provider menu). Commit only when handwriting reads better.
- **Handwriting model (built the same day, uncommitted):**
  - `public/models/hand-digits/` (171 KB, 13 classes: 0–9, x, (, )), trained by `scripts/train-hand-digits.cjs`
  - training data: MNIST + synthetic x/parentheses + the creator's own characters (41 from `phototabs2`, labelled automatically by aligning each line's reading with `basstabs16.txt`; saved in `.test-audio/handwriting-samples.json`, which is git-ignored)
  - MNIST test accuracy 98.9 %; the creator's held-out characters (from `phototabs4`) 29/35
  - the engine splits each note token into characters (`tokenChars`), prepares them like the training data (`normalizeGlyph`), and classifies them in one batch (TensorFlow.js 3.21, already in the app). A token's characters stay one number.
  - Tracking also fits a per-strip stretch (curled paper), matches lines to rows in order (no crossing), and drops specks smaller than 0.55 of the string spacing.
  - **Handwritten photos, counting each riff once (151 notes): `phototabs2` 62 (41 %), `phototabs4` 48 (32 %); `phototabs1` and `phototabs3` 3 and 14.**
  - Typed bench unchanged.
  - Caveat: all four photos show the same sheet, so the held-out numbers flatter the model.
- **Round 2 (same day): `phototabs5` + `basstabs17`** (riff 2 in 7th position), 5-line staves with notes in the spaces, `F C G D` written before each staff, and a sample row `1 2 3 4 5 6 7 8 9 0`. Changes:
  - handwriting mode is chosen when the page reading and the model **disagree** (Tesseract is confidently wrong on handwriting: 91–94 % confidence)
  - "between lines" is decided per staff
  - a staff is a run of evenly spaced lines; a double gap counts only inside a staff, and a missing line is filled only there
  - string lines span the staff, with notes only after the staff's **left bar** (`staffStarts`), so the names before it are not notes
  - tracked lines must be seen in ≥ 55 % of the strips they span
  - retrained with 107 of the creator's characters (the sample row's `4` is in two strokes, so it was skipped)
  - results: the creator's held-out characters **38/40**; `phototabs5` **24/36**, with staff 2 almost exact; `phototabs2` 64/151, `phototabs4` 46/151 (each riff once). Typed bench unchanged.
  - Fixed on the way: the audio test "finds the notes when far less than 10 % of the take is silence" analyses 61 s of audio (~5 s) and timed out at the 5 s default on a busy machine. It now has a 60 s limit like the other heavy audio tests.
  - The creator's samples are skewed: many 7/0/1, only one or two each of 3, 4, x and parentheses. A practice sheet was requested.
### Session 5 (2026-12-26): lines past the crease
- New dev bench for the handwritten photos: `.playwright-mcp/hand-bench.js` (git-ignored; run with Playwright `browser_run_code_unsafe` after copying `phototabs*.jpg` and `basstabs16/17.txt` into `public/__test-ocr/`). It reads each photo at 270°, scores it against `basstabs16` (riff `x2` removed, so each riff counts once) or `basstabs17`, and saves the overlays. `.playwright-mcp/probe-lines.js` draws the tracked lines on the photo (a dot = a strip where the line was really seen).
- **Finding:** since the round-2 changes, the lines right of the crease were already tracked on `phototabs2`. On `phototabs4` they **zigzagged**: evenly spaced lines also match when shifted by a whole spacing, so the per-strip shift flipped up and down on faint strips.
- **Fix (`trackLines`):** a common shift bigger than the match tolerance costs `0.3 × tol` per live line, so a jump wins only when it clearly lines up better (a real fold). New unit test "tracks faint, broken lines past a fold without jumping between lines" (fails without the fix: a line jumps 32 px).
- **Measured:** `phototabs4` **46 → 55**/151. `phototabs2` 64, `phototabs5` 24/36, `phototabs1` 3, `phototabs3` 9: unchanged. Typed bench unchanged (142/159, 91 / 88 / 69 %, photos 90 / 73 %). `npm test` 167/167. Not run on the Android emulator: it changes a pure function only, no platform code; run it with the next installer build.
- **Biggest remaining loss: the `(xN)` repeat marks.** 67 of the 151 reference notes come from `2(x12)`, `1(x6)`, `2(x4)` and `6(x9)`/`10(x9)`/`0(x9)`. The handwriting model reads `(x9)` as `4 9` or `x` as `4`, so each mark gives one or two wrong notes instead of N repeats. Counting only the 84 written notes, `phototabs2` is at 64/84 and `phototabs4` at 55/84.
- **Next, in order of expected gain:**
  1. **Read `(xN)` after a note**: on a string line, a token whose first character is `(` (or a tall thin stroke) followed by an `x`-like glyph and digits is a repeat count for the previous note, not notes. Reading it right is worth up to 67 notes per sheet.
  2. Staff 1 of `phototabs2`: the left half (`3 2(x12) 3 3 1(x6)`) gives no tokens. A line under the notes is not erased and glues them into one blob.
  3. Automatic orientation (lines vertical: turn 90°; then 90° vs 270° by reading confidence).
  4. Read the handwritten repeat marks in headings (`x2`); without them each riff is written once.
  5. Why `phototabs1`/`3` don't switch to handwriting mode (the line test or the page-reading test).
  6. More labelled characters from new sheets (the creator's practice sheet, later), then retrain.
  7. The provider menu with Gemini.
- **Docs:** `WRITING_TABS.md` §13 "Writing on paper for the photo reader" (page layout, numbers, how to write `2(x12)` so it reads well, `RIFF 1 x2`, the practice sheet). `USER_GUIDE.md` §4b says what handwriting reading does today, its limits (`(xN)` and heading `x2` not read yet), and that a sideways photo must be turned upright in the gallery first (no rotate control in the app yet).
- **Creator's decision (2026-12-26):** commit and push the handwriting work now (this replaces the session-4 "commit only when handwriting reads better"). The practice sheet comes later; it is not the priority.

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
11. **Basic Pitch `outputToNotesPoly` mutates its `frames`/`onsets` arguments** (frequency constraint, in place). Always pass copies of cached model output.
12. Playwright MCP intercepts file choosers even inside `browser_run_code_unsafe` (`waitForEvent('filechooser')` hangs the script, which keeps running in the background). Upload one file per `browser_file_upload` call, and close the browser if a script gets stuck.
13. **Browsers under-report audio latency** (WebView2 on the creator's PC: ~0.05 s reported, 0.31 s real round trip). Never trust `outputLatency` / track `latency` for grid placement. Measure it from the recorded click (`clickSync.ts`).
14. **The emulator reverts app data on every boot** (`-no-snapshot-save` starts from the saved quick-boot snapshot and discards the session). Files removed with `adb` in one session come back in the next. To change app data for good, make the change in the app, then save a snapshot, or wipe the AVD.

---

## 6. Environment (this PC)
- Windows 11, Node 24, npm 11, Rust stable 1.100 (rustup in `%USERPROFILE%\.cargo\bin`, may be missing from PATH in a fresh shell), Android targets installed.
- MSVC Build Tools 2022 + Windows SDK 10.0.26100.
- Android SDK `%LOCALAPPDATA%\Android\Sdk`, **NDK 30.0.16248370**, platform 37, emulator AVD `Medium_Phone_API_37.0` (x86_64).
- JDK 21 (Adoptium).
- Env for Android builds: `ANDROID_HOME`, `NDK_HOME` (set per command; see DEVELOPMENT.md).

---

## 7. Next steps (recommended order)
**Update 2026-12-26:** the handwriting reader (sessions 4–5, §2) is committed and pushed; resume at §2, "Session 5", Next item 1. The installers in `builds/` are older than this work.

**Where we stopped (2026-12-15, evening):** everything is committed and pushed: Step 6a text tab, 6b photo with an AI model (optional), the photo import improvement (Import file takes images), and 6c on-device OCR (the default photo reader). The installers in `builds/` (2026-12-15 11:34) match it. Next: the creator's checkpoint with real photos (handwriting untested), then the provider menu (6d).

1. **Step 6a checkpoint passed (2026-12-15):** "working correctly as far as I reviewed, with basic tabs". The creator will test more complex tabs later; fix whatever comes back.
2. **Creator's decision (2026-12-15): no paid API credits for now.**
   - Claude photo reading stays as an optional feature (behind 🔑 API key).
   - **On-device OCR** (free, offline): **built** (Step 6c, details below). **Checkpoint next**: the creator's handwritten and printed photos.
   - **Then: a provider menu** under 🔑 API key, so one key setting can serve Claude, Google Gemini (which has a free tier) and other models later.
   - The Step 6b checkpoint below waits until a provider with a usable key exists.
3. **Step 6b checkpoint (deferred).** Built on 2026-12-15 (details in §2, "Session 3"). The creator is setting up their Anthropic API key. Ask them to:
   - set a monthly spending limit in the console, then enter the key with **🔑 API key** (Windows and phone separately)
   - read 2–3 photos of handwritten sheets (one clean, one messy) with **📷 Photo…**, compare the text with the photo, save one, and fix the rhythm in the editor
   - report wrong frets, misaligned chords, missed repeat marks, and how long each read took. Real cost and time per photo have **not been measured** yet; note them.
   - Likely follow-ups: in-app camera (Kotlin camera intent → file → same flow); prompt tuning from real sheets (keep `photoPrompt.test.ts` in step); per-bar rhythm if the sheets show it.
3. **Old item 1, done:** the UI/UX round checkpoint passed on 2026-12-15.
4. **Small editor follow-ups** if the creator wants them:
   - repeat signs/endings, harmonics, two voices, more bend shapes (listed as "not possible yet" in `WRITING_TABS.md` §12)
   - per-bar re-render if long songs get slow on the phone
   - tapping the tab in edit mode also moves the player position (harmless, but maybe surprising)
5. Audio: new riffs from the creator when the bass transmitter is charged (`audio-accuracy-check`; takes 1–13 are the baseline, all note-exact). Add custom tunings to `.tabsvault` backups.
6. **Step 9 groundwork:** release signing (Android keystore, Windows code signing), a smaller APK (release build), versioning.

Session routine that worked well:
- verify every change in the browser (Playwright) **and** on the Android emulator (creator's standing request)
- close the emulator afterwards (memory)
- rebuild the installers into `builds/`
- commit only when asked

---

## 8. Agents and skills (in `.claude/`)
| Agent | Use for |
|---|---|
| `tab-editor-engineer` | Steps 4–5: editor engine and input over the alphaTab model |
| `audio-transcription-engineer` | Audio → tab accuracy, tuning, recording, the worker pipeline |
| `photo-import-engineer` | Step 6: ASCII tab parser + Claude vision import |
| `native-release-engineer` | Tauri builds, Android/Windows packaging, signing, permissions |
| `qa-verifier` | Independent verification: unit tests, browser e2e, emulator, accuracy scoring |
| `ui-ux-designer` | Brand (metal logo, icons, theme), desktop/phone layouts, discoverability, wording (skill `ux-review`) |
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
