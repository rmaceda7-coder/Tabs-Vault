---
name: browser-e2e
description: End-to-end test TabsVault in the browser with the Playwright MCP tools. Covers starting the dev server, navigating flows, uploading files, faking a microphone, reading dev-only hooks (__tvApi, __tvAudio, __tvBarStart) and cleaning up. Use to verify UI changes before building installers.
---

# Browser end-to-end testing

1. Start Vite in the background: `cd D:/Dev/Projects/TabsVault && npx vite` (port **5317**, strict). Wait until `curl -s http://localhost:5317` answers. If the page reloads right after the first visit, that's Vite re-optimising dependencies; navigate again.
2. Load the tools in one ToolSearch call: `select:mcp__plugin_playwright_playwright__browser_navigate,mcp__plugin_playwright_playwright__browser_click,mcp__plugin_playwright_playwright__browser_file_upload,mcp__plugin_playwright_playwright__browser_run_code_unsafe,mcp__plugin_playwright_playwright__browser_take_screenshot,mcp__plugin_playwright_playwright__browser_wait_for`.
3. Storage in the browser is IndexedDB `tabsvault`. To reset:
   `indexedDB.deleteDatabase('tabsvault')`. Settings: `localStorage` `tv.audioSetup`, `tv.customTunings`, `tv.volume`.

## File uploads
Playwright MCP intercepts choosers. Click the button (`browser_click` on `text=Choose audio file` / `text=Import file`), **then** call `browser_file_upload` with absolute Windows paths. `browser_run_code_unsafe` refuses to run while a chooser is open.

## Dev-only hooks (absent in production builds)
- `window.__tvApi`: alphaTab API of the visible TabViewer. Read the notes:
  ```js
  window.__tvApi.score.tracks[0].staves[0].bars.map(b => b.voices[0].beats.map(x =>
    x.isRest ? 'r' + x.duration : (x.notes[0].isTieDestination ? '~' : x.notes.map(n => n.realValue).join('+')) + '/' + x.duration).join(' '))
  ```
  alphaTab string numbers: 1 = lowest string; `realValue` = MIDI pitch.
- `window.__tvAudio`: `{ raw, timing, sampleRate, duration }` on the Audio → tab screen.
- `window.__tvBarStart`: `performance.now()` when bar 1 of the current recording starts.

## Fake microphone (for record / input-check flows)
Copy a WAV to `public/__test-x.wav` (**delete it afterwards**). Before clicking Record:
```js
navigator.mediaDevices.getUserMedia = async () => {
  const ctx = new AudioContext();
  const buf = await ctx.decodeAudioData(await (await fetch('/__test-x.wav')).arrayBuffer());
  const vol = ctx.createGain(); vol.gain.value = 0.6; window.__fakeVol = vol;   // adjust to test the meter
  const dest = ctx.createMediaStreamDestination();
  const iv = setInterval(() => {            // align the take's first note (0.5 s into the file) with bar 1
    if (!window.__tvBarStart) return; clearInterval(iv);
    const s = ctx.createBufferSource(); s.buffer = buf; s.connect(vol).connect(dest);
    s.start(ctx.currentTime + Math.max(0, (window.__tvBarStart - performance.now()) / 1000 - 0.5));
  }, 5);
  return dest.stream;
};
```
For the input check, loop the buffer and start it immediately instead. The fake has no output latency, so recordings may need one **Beat grid ▶**; that's a harness artefact, not a bug.

## Clean up
Stop Vite (`Get-NetTCPConnection -LocalPort 5317` → `Stop-Process`), remove `public/__test-*.wav`, delete `D:\Dev\Projects\.playwright-mcp`.
