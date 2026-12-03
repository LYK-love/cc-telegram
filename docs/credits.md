# Credits

## Original inspiration

[yushijinhun/pi-telegram-notification](https://github.com/yushijinhun/pi-telegram-notification), by [yushijinhun](https://github.com/yushijinhun), inspired this project's workflow: keep an agent running in its terminal, receive updates in Telegram, and continue a conversation while away from the computer.

That project targets Pi. This repository targets Claude Code and is an independent implementation, not a source fork or a port of the upstream code. No upstream Pi source is bundled here. The upstream author is not responsible for this project's behavior or maintenance.

## Runtime integrations

- [Anthropic's official Telegram plugin](https://github.com/anthropics/claude-plugins-official/tree/main/external_plugins/telegram) provides the TUI mode's Telegram transport, reply tools, attachment handling, and supported permission relay. It is installed separately from the official marketplace; it is not vendored in this repository.
- [Claude Code Channels](https://code.claude.com/docs/en/channels) connects that plugin to a running interactive Claude Code session.
- [Claude Agent SDK](https://github.com/anthropics/claude-agent-sdk-typescript) powers the retained legacy headless mode.
- [tmux](https://github.com/tmux/tmux) preserves the terminal, and [systemd](https://github.com/systemd/systemd) supervises the background service.

This repository supplies setup and migration, owner-only channel configuration, exact-session tracking, tmux lifecycle management, systemd unit generation/installation, and the legacy bridge. It is a community project and is not an official Anthropic or Telegram product.

## License scope

The [MIT license](../LICENSE) applies to this repository's original code and documentation. Separately installed third-party components retain their own licenses and terms. Attribution here does not relicense upstream projects or imply their endorsement.
