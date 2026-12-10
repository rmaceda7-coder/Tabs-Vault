---
name: session-handoff
description: End-of-session (or end-of-step) checklist for TabsVault. Update HANDOFF, ROADMAP, README, ARCHITECTURE and DEVELOPMENT with verified facts, clean up temporary files, and commit and push when the user asks. Use when the user says to stop, wrap up, hand off, or commit/push the work.
---

# Session handoff checklist

1. **Collect facts** (don't estimate):
   - `npm test` → test count
   - `npm run build` → passes?
   - `git status` → what changed
   - accuracy baselines, if the audio code changed (skill `audio-accuracy-check`)
2. **docs/HANDOFF.md** (entry criteria for the next session):
   - date and session number
   - the status table per step
   - the user feedback log: add this session's feedback and what was done about it
   - "Waiting for the user": exact test steps
   - new decisions with reasons, and new gotchas
   - recommended next steps
3. **ROADMAP.md:** step markers and "Done:" / checkpoint bullets.
4. **README.md:** feature status table, usage of new features, project layout.
   **docs/USER_GUIDE.md:** every user-facing change (new controls, changed behaviour, new troubleshooting).
5. **docs/ARCHITECTURE.md:** check every path with Glob; update the source map, data formats and pipelines.
6. **docs/DEVELOPMENT.md:** new tools, versions, commands, test recipes.
7. **AUTHORS.md:** third-party credits for any new dependency or model; repository URL https://github.com/rmaceda7-coder/Tabs-Vault.
8. **Agents and skills** (`.claude/`): adjust them if responsibilities or recipes changed.
9. **Clean up:**
   - stop Vite and dev apps
   - remove `public/__test-*`
   - delete `D:\Dev\Projects\.playwright-mcp`
   - check `git status` for stray files (`builds/` and `.test-audio/` are ignored)
10. **Commit and push only when the user asks:**
    - `git add -A`, then check `git diff --cached --stat` for secrets or binaries
    - commit with a descriptive message, ending with the attribution line provided by the harness
    - `git push -u origin <branch>`
    - report the commit hash and the repository URL
