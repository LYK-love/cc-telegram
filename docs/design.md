# Design

## Goal

Keep one genuine interactive Claude Code session usable from both its terminal and Telegram. The previous implementation created separate headless turns via the Agent SDK; shared history alone was not equivalent to attaching to a live TUI.

## Components

- `tui.js`: prepare, direct interactive launch, tmux attach and background supervision.
- `tui-config.js`: isolated official-plugin access, session selection, permission-mode migration, CLI argument construction.
- `tui-session-hook.js`: saves the exact main session ID through a per-launch SessionStart hook.
- `service-unit.js`: directive-specific systemd formatting. Path directives are not shell argument lists.
- `install-service.js`: preflight, staging, real systemd validation, backup, install and start.
- Official Telegram plugin: Bot API transport, owner gating, replies, attachments and supported remote permission handling.

## Data and lifecycle

With `CC_MULTI_SESSION=1`, the launcher disables the official Telegram plugin for this process and loads `multi-channel.js` as a local development channel. It reads the token from the repository's .env, accepts only the configured private owner, and owns the single update loop. Session commands are handled locally. Main messages become MCP channel notifications. Each secondary conversation has an SDK bridge and a separate saved Claude session ID. Callback IDs follow the originating request even after switching. This isolates conversation history, not files, shell commands, or Claude's shared memory.

The session index advances its offset before dispatch to avoid replaying actions on a crash. A crash can therefore lose a message. If the channel is offline, reconnect it from the TUI and resend missing messages after checking the active session. Incoming attachments remain in the private inbox.

The launcher loads the existing `.env` and passes the token to the official plugin via the Claude process environment. `TELEGRAM_STATE_DIR` selects a private subdirectory of this project's state. `access.json` permits only the configured numeric user ID in DMs and no groups. Static access prevents pairing changes while running. Existing conflicting access is rejected, not silently broadened.

A private tmux socket derived from the repository path isolates this session from unrelated tmux servers. A foreground Node supervisor creates the terminal and monitors pane liveness. systemd restarts failures with rate limiting. Normal stop forwards termination to the Node wrapper, which terminates Claude, waits for exit and releases the shared bridge lock before tmux is removed.

Both legacy and TUI modes use the same lock so they cannot poll one bot simultaneously. Hard kills or machine crashes can still leave stale locks: verify the recorded PID before removing one. No automatic deletion of a live or ambiguous lock occurs.

The hook records a new session ID on terminal session transitions. Restart selects the saved TUI ID, falling back to the legacy ID only during initial migration. It never uses global `--continue`. Resume errors remain visible; new sessions are not silently created to hide them.

## Deliberate boundaries

The official channel owns Telegram behavior, while Claude owns its TUI. This project does not scrape terminal screens, synthesize terminal keystrokes from arbitrary messages, mirror all local output to Telegram, or reimplement every slash command. Official-channel reply text may appear only in Telegram, while the terminal shows the tool invocation. The computer and Telegram share context, not identical screen layouts.

The service is designed to start after one successful interactive first run, because project trust and plugin consent require a terminal. Dependency updates or expired login can require attaching again. Permission defaults are persisted separately from interactive in-session changes. Legacy code remains available as an explicit rollback route.
