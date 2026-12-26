# Writing tabs in TabsVault: the complete guide

This guide shows how to write real riffs with the editor, from a simple line to gallops, triplets, chugs with stops, tempo changes, odd time signatures and several tracks. Every example lists the exact keys (desktop) and buttons (phone).

If you only need the list of controls, see [the user guide, section 5](USER_GUIDE.md#5-editing-a-tab).

Already have the riff on paper, in a photo or as a text tab? Bring it in with **📷 Photo / text tab** ([user guide, section 4b](USER_GUIDE.md#4b-photo-or-text-tab-import-a-written-tab)): the notes arrive with an even rhythm, and this guide shows how to fix the rhythm afterwards (sections 2–4). Writing a tab by hand to photograph later? [Section 13](#13-writing-on-paper-for-the-photo-reader) shows how to write it so the app reads it well.

**Contents**
1. [How the editor thinks](#1-how-the-editor-thinks)
2. [The basic workflow: length → fret → next](#2-the-basic-workflow-length--fret--next)
3. [Rhythm cookbook](#3-rhythm-cookbook)
4. [Fixing rhythm afterwards: selection](#4-fixing-rhythm-afterwards-selection)
5. [Techniques for metal](#5-techniques-for-metal)
6. [Chords and power chords](#6-chords-and-power-chords)
7. [Song structure: bars, repeats, tempo and time signature](#7-song-structure-bars-repeats-tempo-and-time-signature)
8. [Several tracks: guitar, bass, transcriptions](#8-several-tracks-guitar-bass-transcriptions)
9. [Checking your tab](#9-checking-your-tab)
10. [Writing on the phone](#10-writing-on-the-phone)
11. [Cheat sheet](#11-cheat-sheet)
12. [Not possible yet](#12-not-possible-yet)
13. [Writing on paper for the photo reader](#13-writing-on-paper-for-the-photo-reader)

---

## 1. How the editor thinks

- A **bar** is a row of **beats**. Each beat has a **length** (whole, half, quarter, 8th, 16th, 32nd) and holds notes, one per string at most, or nothing (a **rest**).
- The **cursor** (green box) is on one beat and one string. Frets go on that string, and length changes go on that beat.
- Every bar has to add up to its **time signature**: in 4/4, four quarters, eight 8ths, sixteen 16ths, or any mix that adds up the same.
- **The next note's length.** The editor remembers the length you chose last. When the cursor is on the rests at the end of a bar, the status line says *next: 8th* (for example), and the next fret you type gets that length.
- **The end of the bar fills itself.** As long as everything after the cursor is still rests, those rests resize so the bar is always exactly full. They're lined up with the beat (an 8th note is followed by an 8th rest, a quarter rest, a half rest). You never have to count.
- A note **in the middle** of a bar (with notes after it) keeps its own length. If you change it, the bar becomes too long (red box) or not full (dashed yellow box) until you fix it. See [section 4](#4-fixing-rhythm-afterwards-selection).

## 2. The basic workflow: length → fret → next

1. Put the cursor on the string: **↑ / ↓** (or tap the string line).
2. Choose the length: **+** (longer) or **−** (shorter), or a length button (𝅝 𝅗𝅥 ♩ ♪ 𝅘𝅥𝅯 𝅘𝅥𝅰).
3. Type the fret: **0–24** (two digits quickly: **1**, **2** = 12).
4. **→** to the next beat. The new beat keeps the same length until you change it.

At the end of a full bar, **→** goes to the next bar, and at the end of the song it adds a bar. So you can write a whole riff without touching the mouse.

> Change the length **before** typing the fret. Pressing **+ / −** after typing changes the note you just typed, which is also fine.

## 3. Rhythm cookbook

Every example below is one bar of 4/4 on the open D string of a D-standard bass: cursor on the lowest string, at the start of an empty bar. Read "**−**, 0, →" as: press −, type 0, press →.

### Straight 8ths (eight notes)
**−** (quarter → 8th), then 0 → 0 → 0 → 0 → 0 → 0 → 0 → 0

### 16th chug (sixteen notes)
**−**, **−** (→ 16th), then 0 → sixteen times.

### Gallop: 8th + two 16ths, four times
| Step | Keys |
|---|---|
| 8th | **−**, 0, → |
| 16th, 16th | **−**, 0, →, 0, → |
| next gallop | **+**, 0, →, **−**, 0, →, 0, → |

Repeat the last row twice more. The bar ends up exactly full: ♪ 𝅘𝅥𝅯 𝅘𝅥𝅯 four times.

### Reverse gallop: two 16ths + 8th
**−**, **−**, 0, →, 0, →, **+**, 0, →, then repeat **−**, 0, →, 0, →, **+**, 0, →.

### Dotted 8th + 16th (shuffle push)
**−** (8th), **.** (dot), 0, →, **−** (16th; the dot goes away on its own), 0, →, and repeat.

### Triplets (three in the time of two)
**−** (8th), **t** (triplet), then 0 → 0 → 0. Three triplet 8ths take one beat. Keep typing for more triplets; press **t** again to go back to straight notes.

**Triplet gallop:** triplet 8ths with the middle note as a rest. Type 0, → (on the middle one) **r**, →, 0.

### Chug with stops (rests)
- A rest: move onto the beat and press **r** (or **Rest**).
- Example "chug-chug, stop": **−** 0 → 0 → **r** → 0 →…
- A longer stop: choose the length, then **r**.

### Held notes and ties
- A note that rings for two bars: type it as a whole note, **→** to the next bar, type the same fret, then **Shift+T** (**tie**). The tie links it to the note before on that string and takes its fret.
- A tie also works inside a bar, for example to hold a note over the middle of the bar.

### Mixed lengths in one bar
Just change the length whenever you need to before typing. For example: quarter 0, 8th 3, 8th 5, half 7 is **0**, →, **−**, **3**, →, **5**, →, **+**, **+**, **7**.

## 4. Fixing rhythm afterwards: selection

When a riff is already written with the wrong lengths, select the beats and change them together.

- **Select:** **Shift+→** / **Shift+←** from the first beat. Selected beats get an orange box, and the status line says *6 beats selected*. On a phone, tap **Select** and then tap the last beat.
- With a selection, these apply to every selected beat:
  - a length button or **+ / −** (the lengths after the selection adapt if they're rests)
  - **.** dot, **t** triplet, **r** rest, **Ctrl+Delete** (or **−Beat**) delete
  - palm mute, let ring, dead note, accent, vibrato, bend, slap, pop
- **Esc** (or the **✕** next to *beats selected*) ends the selection. Moving with the plain arrows ends it too.

**Example: notes typed as quarters that should be a gallop.** Select the 2nd and 3rd notes, choose 16th, then select the 1st and choose 8th.

**Example: palm-mute a whole riff.** Select from the first note to the last, then press **p**. The *P.M.* line appears over the bars.

**When a bar has a red or yellow box:**
- **Too long** (red): make a note shorter, or delete a beat (**Ctrl+Delete**).
- **Not full** (dashed yellow): make a note longer, add a beat (**Insert** adds a rest before the cursor), or type more notes.

## 5. Techniques for metal

Put the cursor on the note, then press the key or tap the button. Press again to remove it.

| Technique | Key | When to use it |
|---|---|---|
| Palm mute | **p** | Chugs and gallops. Select the whole riff, then **p** |
| Dead (muted) note | **x** | Percussive ghost hits between chugs |
| Accent | **a** | The hit on the downbeat, the stab before a stop |
| Hammer-on / pull-off | **h** | Legato runs. Type the **next** note first, then come back |
| Slide | **s** | Slide to the next note on the same string. Type the target first |
| Bend (full step) | **b** | Guitar leads; on bass, a big bend at the end of a phrase |
| Vibrato | **v** | Held notes at the end of a riff |
| Let ring | **l** | Open notes that should keep sounding under the next ones |
| Tie | **Shift+T** | Holding a note across a bar line |
| Slap / pop | **Shift+S / Shift+P** | Bass slap lines |

If a technique can't be set yet, the status line says why. For example: *Hammer-on: type the next note on this string first*.

## 6. Chords and power chords

A chord is several notes on the **same beat**, on different strings.
1. Type the root: for example, on a guitar's low string, fret 0.
2. Press **↑** (next higher string) and type 2, then **↑** again and type 2. That's a power chord on the same beat.
3. **→** to the next beat.

Notes in a chord share the beat's length. Typing on a string that already has a note replaces that note.

## 7. Song structure: bars, repeats, tempo and time signature

- **Add / delete bars:** **+Bar** adds an empty bar after the current one, and **−Bar** removes the current bar. Both apply to every track at once, so the tracks stay lined up.
- **Repeat a riff:** put the cursor in the bar, **Ctrl+C** (**Copy**), move to the target bar (**Ctrl+→**), then **Ctrl+V** (**Paste**). Notes, rhythm and techniques are copied. To repeat it four times, add bars with **+Bar** and paste into each one.
- **Tempo change** (a breakdown, a faster chorus): go to the bar where it changes, tap **Tempo…** and type the BPM. The tempo applies from that bar on, and playback follows it.
- **Time signature** (7/8, 6/8, 3/4…): go to the first bar, tap the **4/4** button and type for example `7/8`. It applies from that bar on, until the next bar that already had a different one. A 7/8 bar of 8ths has seven notes.
- **Half-time feel:** keep the time signature and set a **Tempo…** of half the BPM at the breakdown, or write it in longer notes.

## 8. Several tracks: guitar, bass, transcriptions

- **Add a track:** **Track…** → *Add a track*, name it and choose the tuning (for example *Guitar Drop D*). The editor moves to the new track. Every track has the same bars.
- **Switch tracks:** tap the track's name in the bar above the tab.
- **Tuning and capo:** **Track…** → *Tuning*, *Capo*, then **Apply**. Changing the tuning keeps the fret numbers.
- **Use your playing:** record or upload your bass in **Audio → tab**, then **Add to a song…** puts it into an existing song as a new track. Fix any wrong notes in the editor afterwards.
- **Solo / mute** a track with **S** / **M** to practise against the others.

## 9. Checking your tab

- **▶ Play** plays the tab (works in edit mode too). Use **Speed** to slow down a fast riff, and **Loop** (drag across bars) to repeat a hard part.
- You hear each note as you type it.
- No red or yellow boxes means every bar adds up.
- **Undo** (**Ctrl+Z**, **↶**) goes back up to 200 steps. **History** brings back the song as it was before you started editing.

## 10. Writing on the phone

The **fret pad** opens automatically on a phone. From top to bottom:
1. **Lengths:** 𝅝 𝅗𝅥 ♩ ♪ 𝅘𝅥𝅯 𝅘𝅥𝅰, dot •, triplet 3, rest 𝄽. These set the next note's length.
2. **Select**, then **← ↑ ↓ →** to move the cursor, and **⌫** to clear the note.
3. **Frets 0–24:** swipe sideways for the high frets.

To place the cursor, tap the **string line** at a beat (also where there's no note yet). The tools row at the top (undo, techniques, **Track…**, **Tempo…**, time signature) scrolls sideways.

Gallop on the phone: tap ♪, 0, →, 𝅘𝅥𝅯, 0, →, 0, →, ♪, 0, …

## 11. Cheat sheet

| Keys | Action |
|---|---|
| 0–24 | Fret on the cursor's string (two digits quickly = one fret) |
| ← → | Previous / next beat (→ adds beats and bars at the end) |
| ↑ ↓ | Higher / lower string |
| Ctrl+← / Ctrl+→ | Previous / next bar |
| Shift+← / Shift+→ | Select beats |
| + / − | Longer / shorter |
| . | Dot |
| t | Triplet |
| r | Rest |
| Delete | Clear the note on this string |
| Ctrl+Delete | Delete the beat (or the selected beats) |
| Insert | Insert a rest before the cursor |
| h s b v p x l a | Hammer, slide, bend, vibrato, palm mute, dead, let ring, accent |
| Shift+T / Shift+S / Shift+P | Tie, slap, pop |
| Ctrl+Z / Ctrl+Y | Undo / redo |
| Ctrl+C / Ctrl+V | Copy / paste a bar |
| Esc | End the selection; again: leave edit mode |
| Space | Play / pause |

## 12. Not possible yet

These aren't available yet. Their notation is kept if it comes from an imported Guitar Pro file, but you can't add or change it in the editor:
- repeat signs and endings (copy the bar instead)
- pinch, natural and artificial harmonics
- two independent voices in one bar
- slides into a note from nowhere, and other bend shapes (pre-bend, release)
- grace notes, tremolo picking marks, whammy bar
- chord names and chord boxes (planned in Step 8)

## 13. Writing on paper for the photo reader

The app reads a photo of a handwritten tab on the device ([user guide, section 4b](USER_GUIDE.md#4b-photo-or-text-tab-import-a-written-tab)). It reads one character at a time, so a few writing habits make a big difference. You don't need to change how you write tabs, only how clearly.

### The page
- Use tab paper or draw the string lines with a ruler. Notes can go **on** the lines or **in the spaces between** them; keep the same style on the whole page.
- Write the string names (`F C G D`, `e B G D A E`) before each staff and draw a short bar line after them, so the names are not read as notes.
- Leave a free line between staves for the heading (`RIFF 1 x2`).
- Fold lines and curled paper are fine, but a flat sheet reads best. Take the photo straight on, in good light, with the tab upright (lines running left to right).

### The numbers
- Write each fret clearly inside its string's space, without touching the lines above or below. Part of a number that crosses into the next space can end up on the wrong string.
- Leave a clear gap between notes. A two-digit fret (`12`) is written with its digits close together.
- Write a `7` the same way each time (with or without a crossbar is fine), and keep a `1` as a single straight stroke.

### Repeated notes: `2(x12)`
Write a note played several times the usual way, `2(x12)`: the fret, then the count in parentheses. Make it easy to read:
- **Curved, tall parentheses**, a bit taller than the digits. The `(` tells the reader that a count follows; a thin straight `(` looks like a `1`, and `(x12)` would read as the notes 1 4 1 2.
- **A small, clear cross for the `x`**, smaller than the digits. A tall `x` with a hook is read as a `4`.
- **A small gap between the note and `(`, but `(x12)` itself written tightly together**, so the note and its count stay apart and the count stays one unit.
- **Keep the whole mark in the note's space**, not touching the lines.
- **Always write the `x`**: `1(x6)`, not `1(6)`. Without it, `(6)` looks like a separate note 6.
- **For 2–4 repeats, write the notes out** (`2 2 2 2`). Single digits read most reliably, and the spacing also shows the rhythm. Use `(xN)` for longer runs such as `(x9)` or `(x12)`.

Today the reader does not turn a handwritten `(x12)` into twelve notes yet, so check each count in the text box after reading. Writing them as above is what that improvement is built on.

### Repeated parts: `RIFF 1 x2`
Write the repeat count to the right of the heading, on the free line above the staff. The handwritten `x2` is not read yet: add it in the text box after reading.

### Teaching the app your handwriting
The handwriting model learns from samples of the writer's own characters. A practice sheet helps it most: on tab paper, write a row `1 2 3 4 5 6 7 8 9 0`, a row of repeat marks the way you usually write them, `(x2) (x4) (x6) (x9) (x12)`, and a row of single `x ( )` characters. Then photograph it and give the photo, with what it says, to whoever maintains the app (see [DEVELOPMENT.md](DEVELOPMENT.md#handwriting-model-on-device-photo-reader)).
