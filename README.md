# cc-telegram

**把 Claude Code 留在服务器，把对话带在身边。**

在电脑或手机上打开 Telegram，就能给远程服务器上的 Claude Code 发任务、传图片、收回复。回到电脑前，再接入完整终端，继续**同一个会话**。

```mermaid
flowchart LR
    A["电脑 / 手机<br/>Telegram"] <-->|消息、图片、回复| B["Telegram"]
    subgraph S["你的远程服务器"]
        C["官方 Telegram Channel"] <--> D["Claude Code<br/>完整 TUI · 同一个会话"]
    end
    B <--> C
    E["电脑终端"] <-->|SSH + tmux| D
```

## 适合谁？

你已经有一台**能正常使用 Claude Code 的服务器**，但遇到了下面一种情况：

- **连服务器太卡。** SSH 里打几个字都要等回显。现在在本地 Telegram 写好整段话再发送，任务交给服务器执行。
- **想随时遥控 CC。** 本地电脑或手机无法直接连接 Anthropic，但能使用 Telegram。出门后打开聊天，也能接着给服务器上的 CC 发任务。

日常聊天时，本地设备只需连接 Telegram，Claude 请求由服务器发出。首次部署和使用完整 TUI 仍需要连接服务器。**它改善交互方式，不降低网络本身的延迟。**

## 用起来是什么样？

- **人在电脑前：** 使用完整 CC TUI，保留菜单、快捷键和终端命令。
- **离开电脑后：** 在 TG 接着聊，发文字或图片，让 CC 继续处理。
- **再回来：** 接回原来的终端，上下文还在。
- **关闭 SSH：** tmux 保留终端，systemd 负责后台运行与异常重启。

底层接入采用 [Anthropic 官方 Telegram Channel](https://code.claude.com/docs/en/channels)。本项目负责把配置、账号白名单、会话恢复和后台运行串起来。

## 开始使用

在**服务器**上准备好：Linux、Node.js **22+**、npm、[Bun](https://bun.sh/docs/installation)、tmux，以及已登录且支持 Channels 的 Claude Code。后台运行还需要 systemd 用户服务。服务器须能连接 Telegram、Anthropic 和插件市场，无需开放入站端口。

先在 Telegram 的 [@BotFather](https://t.me/BotFather) 发送 `/newbot` 创建机器人，再把本仓库克隆或下载到服务器：

```bash
cd cc-telegram
npm install
claude auth status
npm run setup
npm run tui:prepare
npm run tui
```

配置向导会隐藏输入 Token，并通过一次配对消息取得你的 Telegram 用户 ID。默认只允许你自己的账号私聊操作；Token 保存在服务器 `.env` 中。

第一次启动时，在终端完成 CC 的信任与授权提示。然后给机器人发一句话，验证回复；也可以在终端告诉 CC 一句话，再到 TG 问它，检查是否共享上下文。

确认正常后，在 CC 里输入 `/exit`，安装后台服务：

```bash
npm run service:install
sudo loginctl enable-linger "$USER"
npm run tui:attach
```

离开时按 **Ctrl+B，再按 D**。这会脱离终端，CC 继续运行；回来执行 `npm run tui:attach` 即可。

## 常用操作

| 想做什么 | 在服务器执行 |
| --- | --- |
| 回到同一个 CC 终端 | `npm run tui:attach` |
| 查看后台服务 | `systemctl --user status cc-telegram` |
| 查看服务日志 | `journalctl --user -u cc-telegram -f` |
| 更新代码后重启 | `systemctl --user restart cc-telegram` |
| 停止服务 | `systemctl --user stop cc-telegram` |

需要全局免确认时，执行 `npm run tui:permit -- on`，再重启服务；用 `off` 恢复。开启后包括命令执行和文件修改，CC 自身的特殊限制仍适用。

## 几个边界

- **共享会话，不镜像屏幕。** TG 不会显示全部终端菜单，也不会自动转发每一条终端输出；需要菜单时接回 TUI。
- **一个 Bot 对应一个受管会话。** 不要同时启动旧桥接器或另一份机器人进程。
- **重启恢复对话，不撤回已执行的操作。** 中途任务的恢复情况需要检查。
- 旧版 TG `/permit`、`/new` 等自定义命令仅属于 [旧版 SDK 模式](docs/legacy.md)，不是官方 Channel 命令。

详细说明：[部署与排错](docs/workflows.md) · [配置与命令](docs/cli.md) · [实现设计](docs/design.md) · [参与开发](CONTRIBUTING.md)

## 致谢

这个项目的起点是 [**yushijinhun/pi-telegram-notification**](https://github.com/yushijinhun/pi-telegram-notification)。感谢 [yushijinhun](https://github.com/yushijinhun) 展示了“终端里的 agent，口袋里的 Telegram”这套交互方式。原项目面向 Pi，本项目是面向 Claude Code 的独立实现，并非原仓库的代码 fork。

感谢 [**Anthropic 官方 Telegram 插件**](https://github.com/anthropics/claude-plugins-official/tree/main/external_plugins/telegram) 提供新版的消息、图片和回复通道，以及 tmux、systemd 等基础工具。完整归属见 [Credits](docs/credits.md)。

[MIT License](LICENSE) · 社区项目，非 Anthropic 或 Telegram 官方产品。

本项目由人类与 AI 协作编写。你也可以使用 AI 将文档翻译为其他语言，或解释其中的内容。
