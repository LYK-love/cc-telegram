# Legacy SDK bridge

This is the optional 0.1-style backend. For a full interactive terminal shared with Telegram, use [TUI mode](../README.md) instead. Do not run both backends with the same bot token.

The legacy bridge calls your installed Claude Code through the official Agent SDK. Each prompt resumes a saved conversation; it does not attach to a live TUI. It handles text messages only.

## Run

Stop the TUI service first and wait for lock cleanup. With the existing `.env`:

```sh
npm install
npm start
```

To run this backend under the repaired systemd installer:

```sh
npm run service:install -- --legacy
```

## Telegram commands

| Command | Behavior |
| --- | --- |
| Plain text | Send a prompt to the selected session |
| `/new` | Start a new conversation on the next prompt |
| `/resume <session-id>` | Select an existing conversation |
| `/status` | Show current session and state |
| `/stop` | Request cancellation |
| `/last` | Resend the most recent saved result |
| `/answer <id> <answer>` | Answer a pending question |
| `/permit on` / `/permit off` | Persist global permission mode; a change cancels the current turn |
| `/permissions` | Show bridge permissions |
| `/revoke <tool-name\|all>` | Remove per-tool grants, not global permission mode |
| `/help` | Show help |

Tool prompts have allow-once, deny, and eligible per-tool always-allow buttons. Per-tool grants last until revoked or the process restarts. Global mode persists in `state.json`; it allows commands and file changes without routine permission prompts. Claude's managed restrictions still apply.

## Behavior

Only the configured owner in a private chat can submit messages. The bridge handles one turn at a time and rejects additional prompts while busy. Permission requests and questions expire after five minutes. Messages older than ten minutes are rejected.

Text previews update periodically. Final answers are saved before delivery and split into Telegram-sized messages; use `/last` after a delivery failure. Update checkpoints favor at-most-once dispatch: a crash between checkpoint and execution can lose a prompt instead of replaying it automatically.

State is bound to the configured owner and working directory. Switching back from TUI mode does not automatically adopt its latest `/clear` or `/resume`; choose the intended session explicitly. Check the PID before removing a lock left by an unclean shutdown.
