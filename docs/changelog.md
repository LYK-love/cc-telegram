# Changelog

## 0.3.0

- Add optional named Telegram conversations with a paginated switcher, labelled responses and per-session resume.
- Preserve the main interactive terminal through a local development channel. Run independent secondary tasks through Claude Code's Agent SDK.
- Route approval buttons back to their original requests and restrict conversation controls to the paired private owner.

## 0.2.1

- Recover stale PID locks during startup, preparation and service installation; retain live, invalid and unverifiable locks.
- Serialize lock recovery and acquisition; make cleanup idempotent.
- Keep the TUI wrapper alive when terminal Ctrl+C is handled by Claude.
- Add read-only `npm run doctor` diagnostics for service, tmux, lingering and common authorization prompts, without printing conversations or credentials.
- Correct setup's outdated legacy startup instructions; default new setups to ~/claude-workspace and explain HOME trust prompts without moving existing sessions.
- Separate installation success from attachment in the quick start; distinguish process liveness from Telegram readiness.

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
