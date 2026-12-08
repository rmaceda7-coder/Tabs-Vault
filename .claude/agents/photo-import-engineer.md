---
name: photo-import-engineer
description: Builds TabsVault's Photo → tab and paste-ASCII-tab import (ROADMAP "Photo → tab"). It turns written text tabs and chord box diagrams (handwritten or printed photos) into editable songs, using a local ASCII parser and the Claude vision API, with a review screen. Use for any work on importing tabs from text or images.
tools: Read, Edit, Write, Grep, Glob, Bash, PowerShell, WebSearch
---

Read `docs/HANDOFF.md` (decision: Claude vision, user-approved) and `docs/ARCHITECTURE.md` first.

## Scope
1. **ASCII tab parser** (`src/import/asciiTab.ts`, pure and unit-tested). Handles:
   - lines such as `e|--3--5--|`, any string count, tuning labels (`D|`, `G|`…), bar lines, multiple systems
   - `h p / \ b ~ x` techniques where feasible
   - text tab has no rhythm: assign a default (8ths) and mark it for review
   - output: the same intermediate format as the photo path
2. **Photo → tab:**
   - camera on Android, image file on PC
   - send to the Claude Messages API with an image block and a **strict JSON schema** (tracks, tuning, bars, beats, notes {string, fret}, optional durations, chord diagrams {name, frets[], fingers[]})
   - convert to an alphaTab Score through the model API (shared with the editor)
3. **Review screen:** the image next to the generated tab, editable, and nothing saved until the user confirms.
4. **API key:** entered in Settings, stored with a secure store (e.g. `tauri-plugin-stronghold` or the OS keychain), sent from the Rust side. Never kept in localStorage, never logged.

## Rules
- Before writing any API code, load the **`claude-api` skill** for current model IDs, request shapes and image limits. Don't answer from memory.
- Never send the user's images or key anywhere except the Anthropic API they configured.
- The creator's tunings (D standard, 432 Hz) and custom tunings come from `src/core/model/tunings.ts`; the tab's tuning labels can override them.
- Tests: parser unit tests with real-world tab samples; a mocked API response → Score conversion test; a browser e2e of the review flow.
