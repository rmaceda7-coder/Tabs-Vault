# TabsVault user guide

TabsVault keeps your guitar and bass tabs in one place, plays them back so you can practise along, and turns a recording of your playing, or a tab written as text, into a tab you can edit. It runs on Windows and Android.

This guide covers what the app does today. Photo import and sharing are still to come (see [What's coming](#whats-coming)).

**Contents**
1. [Install](#1-install)
2. [The library](#2-the-library)
3. [Practising a song](#3-practising-a-song)
4. [Audio → tab: turn your playing into a tab](#4-audio--tab-turn-your-playing-into-a-tab)
4b. [Text tab: import a written tab](#4b-text-tab-import-a-written-tab)
5. [Editing a tab](#5-editing-a-tab)
6. [Backups and where your songs live](#6-backups-and-where-your-songs-live)
7. [Troubleshooting](#7-troubleshooting)
8. [What's coming](#whats-coming)

---

## 1. Install

**Windows**
1. Close TabsVault if it is open.
2. Run `TabsVault_<version>_x64-setup.exe` (or the `.msi`).
3. Windows SmartScreen may warn that the app is unrecognised (it is not signed yet). Choose **More info → Run anyway**.

Updating keeps your songs: install the new version over the old one.

**Android**
1. Copy `TabsVault_<version>_android-arm64-debug.apk` to the phone and open it.
2. Allow **Install unknown apps** for the app you opened it with (Files, Chrome…) when Android asks.
3. The first time you record, allow microphone access (**While using the app**).

Installing a new APK over the old one keeps your songs. Uninstalling the app deletes them, so make a [backup](#6-backups-and-where-your-songs-live) first.

---

## 2. The library

The library is the first screen. It lists every song as a card with its band, tempo, tags and tracks (for example *Bass · 4str*).

- **Bands** (left, or at the top on a phone): pick a band to see only its songs. **+ Add band** creates one. Deleting a band keeps its songs, under **No band**.
- **Search** finds songs by title, band or tag.
- **All instruments / Guitar / Bass** shows only songs with that kind of track.
- **+ New song** creates an empty song. Give it a title, band, tempo, number of bars and one or more tracks with their tunings (standard, drop, D standard, or your own custom tuning).
- **Import file** adds Guitar Pro 3–8 (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`), MusicXML (`.musicxml`, `.xml`, `.mxl`) or Capella (`.capx`) files, or restores a TabsVault backup (`.tabsvault`). You can pick several files at once.
- **🎙 Audio → tab** turns a recording into a tab ([section 4](#4-audio--tab-turn-your-playing-into-a-tab)).
- **📝 Text tab** turns a tab written as text into a song ([section 4b](#4b-text-tab-import-a-written-tab)).
- **Backup** saves or restores your songs ([section 6](#6-backups-and-where-your-songs-live)).
- An empty library offers **Add a demo song** so you can try playback straight away.

---

## 3. Practising a song

Open a song from the library. The tab is shown with a cursor that follows the music.

| Control | What it does |
|---|---|
| **▶ / Space** | Play or pause |
| **■** | Stop and go back to the start |
| Click a note | Start playing from there |
| **Speed** | 25 % to 150 %. It applies when you let go of the slider |
| **Volume** | Remembered for next time |
| **Loop** | Drag across bars to select them, then turn on Loop to repeat them. **Clear selection** removes it |
| **Metronome** / **Count-in** | Click along with the song, and a bar of clicks before it starts |
| **Notation** | Shows standard notation above the tab |
| **Page / Horizontal** | Page layout, or one long line that scrolls |
| Tracks | Click a track name to show it. **S** solos it, **M** mutes it |
| **✎ Edit** | Edit notes and rhythm ([section 5](#5-editing-a-tab)) |
| **Details** | Title, band, tags and notes |
| **History** | Restores one of the last 10 saved versions of the song |
| **Export .gp** | Saves the song as a Guitar Pro file (opens in Guitar Pro, TuxGuitar, MuseScore) |
| **Delete** | Removes the song (its last version stays in history) |

---

## 4. Audio → tab: turn your playing into a tab

Library → **🎙 Audio → tab**. Record or upload **one instrument playing on its own** (a bass line, a riff, a solo). The app finds the notes, the rhythm and the tempo, and writes a tab with strings and frets.

### 4.1 Set up once

These settings are remembered.

- **Instrument and tuning**: for example *Bass 4 D Standard (D G C F)*. The open strings are shown underneath (low → high). **+ Custom tuning…** adds any tuning you use.
- **Reference pitch (A4)**: the pitch your instrument is tuned to. Most instruments use **440 Hz**. If you tune to **432 Hz** (or another value), choose it here, or every note will be read wrong.
- **Key**: sets the key signature shown in the notation.
- **What is played**: *Single notes* for riffs, bass lines and solos (most accurate), or *Chords*.
- **Time signature** and **Shortest note**: 16th notes for most music, or 8th-note triplets for shuffles.

### 4.2 Check your input and tuning

**🎚 Check input level and tuning** opens a level meter and a tuner.

- **Input**: choose your interface or microphone. **Gain** raises a quiet signal.
- Play your loudest notes and aim for the **green zone**. Red means too loud (distortion), grey means too quiet.
- The tuner shows the note, how many cents it is off from your reference pitch, and which open string it matches. Tune your open strings until they read close to 0.

### 4.3 Record

1. Set **Tempo (bpm)** and the **Count-in** (0, 1 or 2 bars).
2. **Metronome click while recording**:
   - **On**: you hear a click (use headphones so the click is not recorded). The tab's bar lines follow the click, and if you drift a little from it the app follows your actual playing.
   - **Off**: play freely after the count-in. The app works out the tempo from your playing, including speed-ups and slow sections.
3. Press **● Record**, wait for the count-in, play, then stop.

The first bar after the count-in is bar 1 of the tab, so start playing on the first beat after the count-in.

### 4.4 Upload

**Choose audio file** accepts WAV, MP3, M4A, AAC, OGG, Opus, FLAC or WebM, up to 10 minutes. The best results come from a clean or direct-input (DI) recording of the part alone. The tempo and the first beat are detected automatically.

### 4.5 Read and adjust the result

- **Original audio** and **▶❚❚ Tab** play the recording and the tab, so you can compare them.
- **Sensitivity** (1–5, default 2): lower gives fewer notes (drops ghost notes), higher finds more (quiet or very fast notes). It updates instantly.
- **Tempo**: the detected tempo. **½× / 2×** fixes a tempo detected at half or double speed. If the speed changes during the take, you see for example *Tempo 129 (detected) then bar 9: 147*. The tab then carries a tempo marking at that bar, and playback follows it. Typing a tempo yourself sets one fixed tempo for the whole tab.
- **Beat grid ◀ ▶** moves every note one grid step earlier or later, if the whole tab looks shifted (for example with Bluetooth audio delay).
- **⤓ WAV** saves the recording.
- **Start over** discards this transcription (it asks first).

### 4.6 Save

**Add to a song…** puts the transcription into a song already in your library as a **new track**, for example your bass line under a guitar part you already have. Pick the song and name the track. The new track lines up from bar 1 and keeps its notes. The song keeps its own tempo and time signatures, and grows if the take is longer. The song's previous version stays in its History.

**Save to library** saves it as a new song, and asks for a name. It suggests a free one: the title you typed, or the file's name, or **Recording 1**, **Recording 2**… for recordings without a title.

- Type a name and press **Save**, or just press **Save** to keep the suggestion.
- A name already in your library gets the next number added (*My riff 2*).
- **Cancel** goes back without saving.

Saved transcriptions are tagged *from audio* (and *A=432* when you use another reference pitch), and their notes record the tuning used.

### 4.7 Tips for the most accurate tab

- **Tune first**, with the tuner in **Check input level and tuning**, and set the **reference pitch** you tuned to.
- **One part only.** A full band mix confuses the note finder.
- **A clean sound works best**: direct input, no heavy distortion or effects.
- **Play steadily on the beat** after the count-in. Notes played very close to half-way between two grid positions are written as the simpler rhythm.
- Letting strings ring, holding your hand in position, fast galops and held notes with vibrato are all handled. If a note still comes out wrong, fix it in the [editor](#5-editing-a-tab).

### 4.8 What the frets are based on

The app picks strings and frets the way a player would. It keeps the hand in one position and avoids jumps, uses the low frets for low riffs, and stays in 5th–10th position when the riff sits there. Open strings are used when the hand is low on the neck.

---

## 4b. Text tab: import a written tab

Turn a tab written as text (from a website, a notes app, or a `.txt` file like `basstabs1.txt`) into a song you can play and edit.

1. In the library, press **📝 Text tab**. Or use **Import file** and pick a `.txt` file: it opens here for review.
2. **Paste** the tab into the box, or press **📁 Open text file…**. The tab appears on the right (below on a phone) as you type.
3. Check the settings:
   - **Instrument and tuning** is taken from the string names at the start of each line (`F C G D` → *Bass 4 D Standard*). Without names, the tuning you last used for Audio → tab is chosen. Pick another one if it's wrong.
   - **Note length**: text tabs have no rhythm, so every note gets this length (8th notes by default). A tab with bar lines (`|`) fits each bar's notes into the bar instead.
   - **Time signature** and **Tempo**.
4. Compare the result with the text, press **▶❚❚ Play** to hear it, then **Save to library** (or **Add to a song…** to add it as a new track of a song you have).
5. Open the song and press **✎ Edit** to fix the rhythm ([Writing tabs](WRITING_TABS.md) shows how).

Nothing is saved until you press Save. The yellow box lists what the import changed or guessed.

**What it understands**

| Written | Meaning |
|---|---|
| `e\|--3--5--\|` or `D --3--5--` | A string line: name, then the frets. Names are optional. Blank lines between strings are fine. |
| `\|` | Bar line |
| Numbers in the same column | A chord |
| `1(x6)` or `1(6)` | That note six times |
| `X4` at the end of a line | The line played four times |
| `RIFF 1 x2` above a part | A section named "RIFF 1", played twice (the name shows above the bar) |
| `5h7`, `7p5` | Hammer-on, pull-off |
| `5/7`, `7\5`, `5s7`, `6~~~~10` | Slide (tildes running straight into the next fret) |
| `7~~~` at the end, `7v` | Vibrato |
| `7b9` | Bend |
| `x` | Dead (muted) note |
| `(5)` | Ghost note |
| `<12>` | Harmonic |
| `PM----` above a line | Palm mute over those notes |

Repeats are written out in full, and each repeated part starts on a new bar. Other text (such as "first attempt ~130bpm") is kept in the song's notes.

---

## 5. Editing a tab

> **Writing riffs with gallops, triplets, stops, tempo changes or several tracks?** The step-by-step guide is [Writing tabs: the complete guide](WRITING_TABS.md).

Open a song and press **✎ Edit**. A green bar of editing tools appears above the tab, and a green box marks the **cursor**: one beat, on one string. Edits are saved automatically about a second after you stop (*saved* / *unsaved* at the end of the status line). Press **✓ Done** (or **Esc**) to finish.

The status line tells you where you are: *Bar 2 · beat 3 · string C2 · fret 9 · quarter*.

### Moving the cursor
- **Click or tap a note** to put the cursor on it. **Tap a string line** where there is no note yet to put the cursor on that string.
- **← →** move to the previous / next beat. At the end of a bar that is not full yet, **→** adds a beat; at the end of the last bar it adds a bar. So you can type a riff straight through.
- **↑ ↓** move to the next higher / lower string.
- **Ctrl+← / Ctrl+→** jump to the previous / next bar.

### Notes and rests
- **Type a fret number** to put a note on the cursor's string. Two digits typed quickly make one fret (**1** then **2** = 12). Typing on a string that already has a note replaces it; typing on another string of the same beat makes a chord.
- **Fret pad** (**Pad** in the toolbar; on by default on phones and tablets):
  1. note lengths, dot, triplet, rest
  2. **Select**, the arrows, and **⌫** to clear the note
  3. frets 0–24

  On a phone, the toolbar and the frets scroll sideways.
- You **hear each note** as you enter it.
- **Delete** (or **✕**) removes the note on the cursor's string. **R** (or **Rest**) turns the whole beat into a rest.

### Rhythm
- **Choose the length first, then type the fret.** The editor remembers the length you chose last. On the rests at the end of a bar, the status line shows *next: 8th*, and the next fret you type gets that length. The rests after it resize on their own, so the bar stays exactly full.
- **+** makes the note longer, **−** shorter (whole, half, quarter, 8th, 16th, 32nd, 64th), or tap the note-length buttons. On a phone, the lengths are the first row of the fret pad.
- **.** (or **•**) adds or removes a dot. **T** (or **3**) makes it a triplet.
- Each bar must add up to its time signature. A bar that is **too long** gets a red box, and one that is **not full yet** gets a dashed yellow box. The status line says how many bars need fixing.

### Techniques
Put the cursor on a note, then tap the technique (or press its key). Tap again to remove it.

| Button | Key | Technique |
|---|---|---|
| **h/p** | H | Hammer-on / pull-off to the next note on this string |
| **sl** | S | Slide to the next note on this string |
| **bend** | B | Bend a full step |
| **~** | V | Vibrato |
| **P.M.** | P | Palm mute |
| **✕** | X | Dead (muted) note |
| **ring** | L | Let ring |
| **tie** | Shift+T | Tie to the previous note on this string (takes its fret) |
| **>** | A | Accent |
| **slap** / **pop** | Shift+S / Shift+P | Slap or pop (bass) |

A hammer-on, pull-off or slide joins two notes, so type the second note first, then come back and set it on the first one. If a technique can't be set yet, the status line says why.

### Tracks
**Track…** opens the track settings:
- **Name**, **Tuning** (every preset and your custom tunings) and **Capo**, then **Apply**. Changing the tuning keeps the frets; notes on strings the new tuning doesn't have are removed.
- **Add a track**: give it a name and a tuning. It starts empty, with the same bars as the song, and the cursor moves to it.
- **Delete this track** (a song keeps at least one).

To work on another track, pick it in the track bar above the tab.

### Selecting several beats
- **Shift+→ / Shift+←** select beats (across bar lines). On a phone: **Select**, then tap the last beat.
- With a selection, a length, dot, triplet, rest, delete, and palm mute / let ring / dead / accent / vibrato / bend / slap / pop apply to **every selected beat**. That's how you fix a riff's rhythm or palm-mute a whole gallop at once.
- **Esc** or **✕** ends the selection.

### Beats and bars
| Button | Key | What it does |
|---|---|---|
| **+Beat** | Insert | Adds a beat (a rest of the same length) at the cursor |
| **−Beat** | Ctrl+Delete | Removes the beat at the cursor |
| **+Bar** | | Adds an empty bar after this one (in every track) |
| **−Bar** | | Removes this bar (in every track) |
| **Copy** / **Paste** | Ctrl+C / Ctrl+V | Copies this bar (notes, rhythm and techniques) and pastes it over another |
| **4/4** | | Changes the time signature from this bar on |
| **Tempo…** | | Puts a tempo marking at this bar |

### Undo
**↶** / **Ctrl+Z** undoes the last edit; **↷** / **Ctrl+Y** redoes it. You can go back up to 200 steps.

The first automatic save of an editing session keeps the song as it was before you started in its **History**, so you can always go back to the version before your edits.

---

## 6. Backups and where your songs live

**Backup** in the library offers:

- **Back up everything**: saves all songs and bands to one `.tabsvault` file.
- **Export "*band*"**: saves only that band's songs.
- **Restore / import a backup**: reads a `.tabsvault` file. When a song already exists, you choose to keep yours, replace yours (your old version goes to the song's history) or keep both (the imported one is marked *(imported)*).

A `.tabsvault` file is a zip of Guitar Pro files plus a list of bands and song details, so your songs are never locked in.

Your songs are stored as files:

| App | Location |
|---|---|
| Windows | `%APPDATA%\com.rmaceda.tabsvault\vault` |
| Android | the app's private storage (back up before uninstalling) |

Each song is a Guitar Pro 7 file, and the last 10 versions of every song are kept in its history.

---

## 7. Troubleshooting

| Problem | What to do |
|---|---|
| Windows says the app is unrecognised | **More info → Run anyway** (the app is not code-signed yet) |
| No sound in the recording / "silent take" message | Check **Input** and **Gain** in *Check input level and tuning*, and that the meter moves when you play |
| Every note is a few semitones off | Set the **reference pitch** you tuned to (for example 432 Hz) and check the **tuning** |
| Tempo is half or double | Use **½×** or **2×** next to the tempo |
| The whole tab is one step early or late | **Beat grid ◀ ▶** |
| Too many small extra notes | Lower the **Sensitivity** |
| Missing quiet or very fast notes | Raise the **Sensitivity** |
| The click is heard in the recording | Use headphones, or turn the click off and rely on the count-in |
| Install over an old version fails | Close TabsVault first, then run the installer again |
| Typing in the editor does nothing | Click on the tab once (the keyboard goes to the page, not a text box) |
| A bar has a red or yellow box | Its notes do not add up to the time signature: change a length, or add / remove a beat |

---

## What's coming

- **Photo → tab**: turn a photo of a written tab (handwritten or printed) or chord chart into an editable song. It will use the same review screen as Text tab.
- **Sharing** with bandmates, chord boxes, and signed installers.

TabsVault is created by Ramiro Maceda. See [AUTHORS.md](../AUTHORS.md).
