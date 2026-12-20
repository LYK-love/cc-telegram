# Commands and configuration

All commands run from the repository root. Existing environment variables override `.env` according to Node's env-file behavior. Relative configured paths resolve against the repository for TUI commands.

| Command | Purpose |
| --- | --- |
| `npm run setup` | Initial hidden-token entry and owner pairing |
| `npm run tui:prepare` | Install the official plugin and migrate owner-only access |
| `npm run tui` | Direct foreground full TUI; use once for initial consent |
| `npm run service:install` | Validate/install the TUI supervisor user service |
| `npm run tui:attach` | Attach to the existing managed TUI |
| `npm run tui:permit -- on` | Save bypass-permissions for next TUI startup |
| `npm run tui:permit -- off` | Save default mode for next TUI startup |
| `npm start` | Legacy SDK bridge only; never alongside TUI mode |
| `npm run service:install -- --legacy` | Install the repaired legacy service instead |

Use `node src/tui.js --help` or `node scripts/install-service.js --help` without credentials.

Set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_USER_ID`, `CC_CWD`, and optionally `CC_STATE_DIR`, `CC_EXECUTABLE`, `CC_MODEL`, or `CC_MULTI_SESSION=1`. New setups default to ~/claude-workspace. Claude runs as that OS user and shares the filesystem across conversations.

Multi-session mode uses a local MCP development channel. Review the channel source before confirming the startup dialog. Only main is attached to the TUI. Secondary conversations use the saved permission mode, including bypass if enabled, and have independent SDK histories. The channel accepts incoming files up to 20 MB and sends text replies. The official plugin's outbound file, edit and reaction tools are unavailable in this mode.

New state files under `CC_STATE_DIR`:

- `official-telegram/access.json`: official plugin owner-only allowlist.
- `tui-ready.json`: successful preparation marker.
- `tui-session.json`: last session ID observed by the SessionStart hook, with owner/workspace binding.
- `tui-settings.json`: next-start permission mode.
- `sessions.json` and `sessions/<name>/state.json`: conversation selection, polling offset and per-conversation state.
- `inbox/`: downloaded attachments. Delete files when you no longer need them.
- `unit-check/cc-telegram.service`: generated unit staged for validation.

The existing `state.json` is kept for legacy rollback. It is not continuously rewritten by TUI mode. The shared `bridge.lock` prevents simultaneous instances. Stop the service before changing state or permission defaults; a live terminal mode change does not update `tui-settings.json`.
