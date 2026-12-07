# Migration, verification and troubleshooting

## Migration

1. Stop/disable the old service or stop the foreground bridge. Do not start two pollers with one token.
2. Upload code, preserving `.env`, state and the server lockfile.
3. Check Node 22+, Claude login, Bun, and tmux. Install missing dependencies using their official installation instructions or your distribution package manager.
4. Run `npm run tui:prepare`. If the marketplace is missing, run `claude plugin marketplace add anthropics/claude-plugins-official` and retry.
5. Run `npm run tui`. Complete startup dialogs in the terminal, then test both directions before `/exit`.
6. Run `npm run service:install`, enable user lingering if needed, then `npm run tui:attach`.
7. Detach with Ctrl+B then D and test Telegram after logging out of SSH.

The installer stages and validates the unit before stopping a running service or replacing its unit. The old unit is backed up. The previous bad-setting bug was caused by quoting the complete `WorkingDirectory` path. The corrected generator emits the path without those quotes, while preserving appropriate argument quoting for `ExecStart` and `Environment`.

## Same-session smoke test

In the attached TUI, tell Claude a distinctive temporary phrase. In Telegram, ask for that phrase. Then send a different phrase through Telegram and ask about it from the TUI. Verify both directions. Use `/model` in the terminal to check that the genuine model picker is available. Detach, send another Telegram message, reattach and verify the conversation continued.

Test service restart after the turn finishes: note the active session ID, restart the service, reattach and check context. The hook should have recorded the same session. Test terminal `/clear` separately if you need new sessions; ensure `tui-session.json` updates. These tests can consume your Claude plan usage.

## Permissions

An existing legacy global permit setting migrates once. To change the startup default later, use `npm run tui:permit -- on` or `off`, then restart the service after the current task completes. Claude's native TUI controls remain usable. The old Telegram `/permit` command does not control the official plugin. A switch made only inside the current TUI may not persist through the launcher's next restart.

## Troubleshooting

Start with `npm run doctor` on the server. It does not change settings, send Telegram messages, or print the captured conversation. Prompt detection is heuristic, not a readiness guarantee. If a lock guard persists after a crash, first confirm all bridge/Claude processes for this instance have stopped before removing `bridge.lock.guard`; never delete it during another startup.

Using HOME as `CC_CWD` can cause Claude to request trust again after restarting. Attach to the running service to confirm. Prefer a dedicated project folder for new deployments; do not change the workspace of an existing saved session casually. Trust prompts are separate from tool permission mode, so enabling permit does not guarantee unattended startup.

| Symptom | Check/action |
| --- | --- |
| `WorkingDirectory` bad-setting | Upload new `service-unit.js` and installer; rerun installer. Do not merely restart the unchanged old unit. |
| `systemd-analyze` rejects staged unit | Keep its full error output; the installed unit has not yet been replaced. |
| `Cannot run bun/tmux/claude` | Install the missing executable and ensure it is in the installer's PATH. |
| Plugin not found | Refresh/add the official marketplace; check official Channels docs and your Claude version. |
| First-launch consent dialog | Run `npm run tui` interactively first. Do not auto-accept unseen dialogs. |
| TG replies with pairing codes | Check that the launched plugin uses this project's `TELEGRAM_STATE_DIR`, not a separate old plugin process. |
| Telegram 409 or duplicate replies | Stop competing pollers; check both old npm processes and other Claude channel sessions. |
| TG replies but no verbatim answer in terminal | Expected official-channel behavior: the terminal shows the reply tool call; actual text goes to TG. |
| Service active but TG silent | Attach and inspect the TUI for login, consent, or plugin errors; process liveness alone does not prove readiness. |
| Service repeatedly fails | Stop service, run `npm run tui` in the foreground to see Claude's startup error. |
| Session resume fails | Inspect the saved ID and Claude history; do not silently discard history. |
| Lock survives a crash | v0.2.1 automatically recovers a lock whose PID no longer exists. Live, unverifiable and invalid PIDs are never removed automatically. Run `npm run doctor`; do not delete live locks. |
| Existing tmux session on supervisor start | Avoid starting a second supervisor. Stop the old service first. |

## Rollback

Stop the TUI service, wait for lock release, then run `npm run service:install -- --legacy` or `npm start`. The legacy `.env` and `state.json` remain intact, but the legacy session ID may predate a TUI `/clear`; select the intended session explicitly if needed. Never run both backends at once.

## Sources

- [Official Channels setup](https://code.claude.com/docs/en/channels)
- [Official Telegram plugin](https://github.com/anthropics/claude-plugins-official/tree/main/external_plugins/telegram)
- [Official Telegram access schema](https://github.com/anthropics/claude-plugins-official/blob/main/external_plugins/telegram/ACCESS.md)
- [Claude hooks reference](https://code.claude.com/docs/en/hooks)
- [systemd execution configuration](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)
