---
name: audio-accuracy-check
description: Measure TabsVault Audio → tab accuracy. Generate synthetic test recordings with known notes (or use a user-supplied WAV), run them through the real app in the browser, and score notes, extras, tempo and rhythm against the baselines. Use after any change in src/audio or AudioImport, and when the user reports inaccurate transcriptions.
---

# Audio accuracy check

## 1. Test recordings
```bash
cd D:/Dev/Projects/TabsVault && node scripts/make-test-audio.mjs .test-audio
```
| File | Setup | Expected notes (MIDI, in order) |
|---|---|---|
| `bass-line-100bpm.wav` | Bass 4 Standard (E), 440, single notes | in `bass-line-100bpm.json` |
| `guitar-powerchords-120bpm.wav` | Guitar Standard (E), 440, **chords allowed** | chords in `guitar-powerchords-120bpm.json` |
| `dstd-bass-C-432-132bpm.wav` | **Bass 4 D Standard (D G C F), A4 = 432**, key C | in `dstd-bass-C-432-132bpm.json` |
| `open-D1-432.wav` | tuner test: open D1 at 432 | tuner should read "D1 · in tune · open string 4" at 432, and −32 cents at 440 |

User recordings: save their **⤓ WAV** exports in `.test-audio/` (git-ignored) with a JSON of the notes they played, if they can provide it.

## 2. Run through the app
Follow the `browser-e2e` skill: open Audio → tab, then set the selects (`.audio-settings select`: index 0 band, 1 tuning, 2 reference pitch, 3 key, 4 single/chords, 5 time signature, 6 shortest note). Click **Choose audio file**, upload, and wait for `.result-bar`.

## 3. Score (paste into `browser_run_code_unsafe`)
```js
async (page) => {
  const expected = [/* MIDI notes from the JSON */];
  await page.waitForSelector('.result-bar', { timeout: 90000 }); await page.waitForTimeout(1800);
  const b = await page.evaluate(() => window.__tvApi.score.tracks[0].staves[0].bars.flatMap(b => b.voices[0].beats)
    .filter(x => !x.isRest && !x.notes[0].isTieDestination).map(x => x.notes[0].realValue));
  const a = expected, dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i-1] === b[j-1] ? dp[i-1][j-1] + 1 : Math.max(dp[i-1][j], dp[i][j-1]);
  return { matched: `${dp[a.length][b.length]}/${a.length}`, extra: b.length - dp[a.length][b.length],
           tempo: await page.locator('.tempo-edit input').first().inputValue() };
}
```
For chords, compare sorted pitch lists joined with commas instead of single values. To try other sensitivities: `page.locator('.result-bar input[type=range]').fill('3')`, wait 1.5 s, then score again.

## 4. Baselines (end of session 1; must not regress)
| Take | Matched | Extra | Tempo |
|---|---|---|---|
| E-std bass, 440 | 18/18 | 1 | 99–100 |
| Power chords (chords mode) | 9/10 chords | 0 | 120 |
| D-std bass @ 432 | 19/19 | 0 | 132 |

Report a before/after table. If something regresses, inspect `window.__tvAudio.raw` (model notes after gate and rescale) to locate the stage that failed.
