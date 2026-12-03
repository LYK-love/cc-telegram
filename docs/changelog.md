# Changelog

## 0.2.0

- Add interactive TUI mode using Anthropic's official Telegram Channel.
- Reuse the configured Telegram owner and bot without changing global plugin access.
- Track the specific Claude session across restarts and terminal session changes.
- Add a dedicated tmux supervisor, attachment command, and startup permission settings.
- Fix the quoted `WorkingDirectory` systemd failure and validate units before installation.
- Add migration and regression tests, Chinese project overview, and upstream credits.

The TUI integration requires a target-server smoke test; offline tests alone do not verify the live Claude/Telegram connection.

## 0.1.0

- Add the single-user Telegram bridge through the Claude Agent SDK.
- Support continued conversations, previews, cancellation, questions, and permission prompts.
- Add owner pairing, state persistence, and optional global permission mode.
