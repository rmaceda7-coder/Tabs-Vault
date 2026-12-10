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

## 4. Baselines (session 2, 2026-12-09; must not regress)
| Take | Matched | Extra | Tempo |
|---|---|---|---|
| E-std bass, 440 | 18/18 | 1 | 99 |
| Power chords (chords mode) | 9/10 chords | 1 (the 2.75 s chord comes out as a lone `47`: one miss + one extra; identical with session-1 code) | 120 |
| D-std bass @ 432 | 19/19 | 0 | 132 |
| **User take `BassRecording1.wav`** (2nd take, D std, 432, single; tab in `basstabs1.txt` / `BassRecording1.json`), whole take, sensitivity 2 | 49/52 in the app (50/52 in Node) | 4 | 125 (true ≈ 128) |

| **User take `BassRecording2.wav`** (recorded in the app at 128, click via speakers), recording path | 52/52 | 6 | 128 (fixed); bar 1 from click at 0.41 s |

In-app recording replay: copy the take to `public/__test-x.wav` and use the fake-mic recipe from `browser-e2e`, but start the buffer **0.1 s** before `__tvBarStart` (the take's own lead-in), so the click inside it reproduces the real latency.

Real takes, session 2 end (Node, whole take, sensitivity 2): BR1–BR4 every riff unit; extras 0/0/1/0; galop notes 20/22/22/19. BR5 (second riff, 7th position): 36/36, 0 extra, frets exact. BR6 (same riff, played ~124 against a 128 click, sympathetic open D): 36/36, 0 extra; recording replay at the fitted 124.5. G♯1 runs are `flexible` (the creator plays a galop: 6+ notes is right).
Round 9 (2026-12-10):
- BR7 (riff 2 twice, ~130 then ~140, click off): 72/72, 0 extra, 7th position throughout. `tempoTakes.test.ts` asserts markings at bars [1, 9] (129, 147) and at least 70/72 on the beat (two A2s were played a 16th late).
- BR8 (riff 1 ×4, steady 132): 32/32, 0 extra.
- BR9 (riff 2, steady 135, notes plucked over a still-ringing string): 36/36, 0 extra, 36/36 on the beat (round 10, `findCrossStringPlucks`).
- BR10 (riff 2, 134, held last F2): 36/36, 0 extra, 36/36 on the beat (round 11: common-period D1 reading, 8th-grid bias).
- Recording11 (riff 2, 139): 36/36, 0 extra, 36/36 on the beat (round 12: open-string reading with only even harmonics → octave up).
- Recording12 (riff 2 + held open G): 37/37, 0 extra. Recording13 (riff 1 ×4): 32/32, 0 extra (round 13; Step 3 checkpoint passed).
Also run the take on the **Android emulator** (upload from /sdcard/Download): the creator asked for this on every change.

Fast check without the browser: `npx vitest run src/audio/realTakes.test.ts --reporter=verbose` scores the waveform detector on every `.test-audio/<name>.wav` that has a `<name>.json` (`{ a4, notes, from?, to? }`). Env `RISE=<dB>` tries another attack threshold, and `SPLIT=0` turns legato splitting off.
In the app, score `window.__tvApi.score` (the tab) with the LCS in §3.

Always step the Sensitivity slider and come back to 2 within one run: results must be identical (this catches cache corruption in the worker).

Playwright note: `waitForEvent('filechooser')` inside `browser_run_code_unsafe` hangs (MCP grabs the chooser). Do one file per run: script the setup, `browser_click` "Choose audio file", `browser_file_upload`, then score in a second script.

Report a before/after table. If something regresses, inspect `window.__tvAudio.raw` (model notes after gate and rescale) to locate the stage that failed.
