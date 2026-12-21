# cc-telegram

通过 Telegram 远程使用运行在 Linux 服务器上的 Claude Code，同时保留完整的终端交互能力。Telegram 和终端共享同一个 Claude Code 会话，可以随时切换。

使用本项目的前提：
- **你必须有一个能访问 Anthropic （意味着不在中国国内）的 Linux 服务器**
- 你的本地电脑能访问 Telegram
- 你有一个 Anthropic 账号

## 适合谁？

适合两种人：
- 有一个能访问 Anthropic 的 Linux 服务器，但是本地电脑连接到那台服务器的延迟很高，因此 SSH 到服务器上用 Claude Code 的体验很差。
- 有一个能访问 Anthropic 的 Linux 服务器，但是想要用 Claude Code 的 remote control 功能，在本地电脑/手机上远程指挥 Claude Code。用 remote control 需要本地电脑/手机直接访问 Anthropic。但是自己的设备又无法直接访问 Anthropic （通常意味着在中国国内）

## Features

- 通过 Telegram 向 Claude Code 发送文本、图片并接收回复。
- 通过 SSH + tmux 接入原生 Claude Code TUI。
- Telegram 与 TUI 共享会话及上下文。
- 支持后台运行、异常重启和会话恢复。
- Telegram 用户白名单，无需开放服务器入站端口。

## Why?

- 当 SSH 延迟较高时，通过 Telegram 发送完整消息，避免远程终端逐字符输入的延迟。
- 在手机上使用服务器端的 Claude Code，无需保持 SSH 连接。
- 本地设备只需能够访问 Telegram，无需直接访问 Anthropic。

## Quick Start

### Requirements

- Linux
- Node.js 22+、npm、Bun
- tmux、systemd
- 已登录且支持 Channels 的 Claude Code
- 服务器能够访问 Telegram、Anthropic 及插件市场

### Installation

通过 Telegram 的 [@BotFather](https://t.me/BotFather) 创建 Bot，然后在服务器上执行：

```bash
cd cc-telegram
npm install
npm run setup
npm run tui:prepare
npm run tui
```

完成 Claude Code 的首次授权后，即可通过 Telegram Bot 与 Claude Code 交互。

### Background Service

退出 Claude Code（`/exit`），然后执行：

```bash
npm run service:install && sudo loginctl enable-linger "$USER"
```

确认安装成功后再接入：

```bash
npm run tui:attach
```

通过 `Ctrl+B`、`D` 脱离 tmux 终端，不影响 Claude Code 的运行。

遇到启动问题，先运行 `npm run doctor`。它会检查锁、后台服务和 TUI，并提示常见的授权等待；不会输出 Token 或聊天内容。服务显示 running 不代表 CC 已完成授权。工作目录若为 HOME，重启后可能再次需要在 TUI 确认信任；新部署建议选择专用项目目录。

## 一个 Bot，多个会话

在服务器的 `.env` 中加入 `CC_MULTI_SESSION=1`，运行 `npm install`。等当前任务结束后重启服务，用 `npm run tui:attach` 接入终端。此模式运行本项目的本地开发 Channel，启动时需核对并确认 `server:cc_sessions`，包括重启后。

**一个话题，一个会话。** 服务启动后，在服务器运行一次 `npm run topics:enable`，为这个 Bot 开启[私聊话题和侧边栏](https://core.telegram.org/bots/api#setmysettings)。重新打开私聊，点「新建话题」或发送 `/topic 论文`。在话题里直接发消息，回复和授权按钮都留在原话题。改名不影响历史，同名话题也各自独立。

**普通聊天** 保留原有会话。以下命令在普通聊天中使用，已有记录不会自动迁入新话题。

| 在 Telegram 里发 | 效果 |
|---|---|
| `/new 论文` | 新建并进入「论文」，省略名字会自动命名 |
| `/new 代码` | 另开一个上下文，论文任务可以继续运行 |
| `/sessions` | 点按钮切换会话 |
| `/use 论文` | 回到之前的讨论 |
| `/main` | 回到与原生 TUI 共享的主会话 |

普通聊天中，回复开头标有会话名。各会话独立记忆，共用工作目录和服务器账号，避免同时改同一个文件。副会话通过 Claude Agent SDK 调用已安装的 CC，支持文字和附件，`/stop` 可中断当前副会话。切换和重启后会保留会话选择及历史，重启会中断正在运行的任务。

## Commands

| Command | Description |
|---|---|
| `npm run setup` | 配置 Telegram Bot |
| `npm run doctor` | 检查服务、锁和授权等待 |
| `npm run tui:attach` | 接入 Claude Code 终端 |
| `npm run tui:permit -- on` | 启用免确认模式 |
| `npm run tui:permit -- off` | 关闭免确认模式 |
| `systemctl --user status cc-telegram` | 查看服务状态 |
| `systemctl --user restart cc-telegram` | 重启服务 |
| `systemctl --user stop cc-telegram` | 停止服务 |
| `journalctl --user -u cc-telegram -f` | 查看日志 |

修改免确认模式后需要重启服务。免确认模式允许 Claude Code 无需逐次确认即可执行命令和修改文件，请谨慎启用。

## Architecture

```mermaid
flowchart LR
    A["Telegram Client"] <--> B["Telegram Bot"]
    B <--> C["Official Telegram Channel"]
    C <--> D["Claude Code"]
    E["SSH / tmux"] <--> D
    F["systemd"] -.-> D
```

默认模式使用 Anthropic 的[官方 Telegram Channel](https://code.claude.com/docs/en/channels)。可选多会话模式改用本项目的[自定义 Channel](https://code.claude.com/docs/en/channels-reference)，由同一个进程收取 Telegram 消息并分发。删除 `CC_MULTI_SESSION` 并重启即可切回官方插件。

Telegram 是独立的消息交互通道，而非 TUI 的屏幕镜像。完整的终端功能仍通过 SSH + tmux 使用。

## Documentation

- [部署与排错](docs/workflows.md)
- [配置与命令](docs/cli.md)
- [实现设计](docs/design.md)
- [Legacy SDK Mode](docs/legacy.md)
- [Contributing](CONTRIBUTING.md)

## Credits

Inspired by [yushijinhun/pi-telegram-notification](https://github.com/yushijinhun/pi-telegram-notification).

Built on the [official Claude Code Telegram plugin](https://github.com/anthropics/claude-plugins-official/tree/main/external_plugins/telegram).

## License

[MITNC-1.0](LICENSE)
