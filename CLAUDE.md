# TabsVault: instructions for Claude

**Before doing anything, read `docs/HANDOFF.md`** (status, the creator's setup, pending checkpoints, gotchas, next steps). Then `ROADMAP.md`, and `docs/ARCHITECTURE.md` / `docs/DEVELOPMENT.md` as needed.

## Project in one paragraph
Windows + Android app (React + TypeScript + Vite, wrapped by Tauri v2) to store, write, play and practise guitar and bass tabs. alphaTab 1.9 renders and plays notation. Songs are GP7 files in a file vault with history and `.tabsvault` backups. Audio → tab uses Spotify Basic Pitch in a Web Worker, with reference-pitch correction, custom tunings, an input level meter and a tuner. The creator plays **D-standard bass (D1 G1 C2 F2) tuned to A4 = 432 Hz**, mostly in C.

## Working rules
- Work step by step following `ROADMAP.md`, highest technical impact first. Each step ends with a user checkpoint; record the feedback in `docs/HANDOFF.md` §2 and in `ROADMAP.md`.
- Verify for real: `npm test`, exercise the UI in the browser (Playwright MCP), and test on the Android emulator for platform work. Report measured results, not assumptions.
- Write files that contain backslashes (alphaTex, Windows paths, regex) with Write/Edit, never with shell heredocs.
- Do not commit or push unless asked. Never commit `builds/`, `.test-audio/`, keystores or secrets.
- Keep docs current at the end of a session (skill `session-handoff`), including the player-facing `docs/USER_GUIDE.md` and `docs/WRITING_TABS.md`.
- Brand: metal, dark steel, orange → blood-red fire, hard edges; the logo source is `src-tauri/app-icon.svg` (see agent `ui-ux-designer`).
- Creator signature: README credits the creator; contact details live in `AUTHORS.md` only.

## Agents (`.claude/agents/`) and skills (`.claude/skills/`)
Agents: `tab-editor-engineer`, `audio-transcription-engineer`, `photo-import-engineer`, `native-release-engineer`, `qa-verifier`, `docs-keeper`, `ui-ux-designer`.
Skills: `build-installers`, `android-emulator-test`, `browser-e2e`, `audio-accuracy-check`, `session-handoff`, `ux-review`.
