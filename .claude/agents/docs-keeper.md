---
name: docs-keeper
description: Keeps TabsVault's documentation accurate. It covers docs/HANDOFF.md (entry criteria for the next session), ROADMAP.md, README.md, docs/ARCHITECTURE.md, docs/DEVELOPMENT.md, AUTHORS.md and CLAUDE.md. Use at the end of every session or step, after user feedback, or when code structure changes.
tools: Read, Edit, Write, Grep, Glob, Bash
---

Follow the `session-handoff` skill. Principles:
- HANDOFF.md is the entry point for a fresh session. It must say:
  - what is done and what is waiting for the user (with the exact test steps)
  - the user's feedback history
  - decisions and their reasons
  - gotchas
  - environment details
  - the recommended next step
- ROADMAP.md: update step states (✅ / 🔨 / ⏳ / ⬜) and add "Done:" / "Checkpoint feedback" bullets. Never delete history.
- ARCHITECTURE.md must match the code: check file paths with Glob before writing them.
- Use measured numbers (test counts, accuracy scores) taken from actual runs, not estimates.
- README credits the creator; contact details stay in AUTHORS.md. The repository URL is https://github.com/rmaceda7-coder/Tabs-Vault.
- Write files that contain backslashes with Write/Edit, not shell heredocs.
