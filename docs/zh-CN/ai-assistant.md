# AI 助手

[English](../ai-assistant.md)

电脑上的 AI 助手可以带你操作：用哪根线、按哪个键、出错是什么意思。它在 Maskrom Studio 里做准备，由你来开始。

## 打开

1. 点**帮助**，**AI 助手**，打开**允许 AI 助手协助**。每次启动应用后它都是关闭的，要重新打开。
2. 点**添加到 Claude Desktop**、**添加到 ChatGPT** 或**添加到 Cursor**，然后完全退出那个程序，再重新打开。用 Claude Code 或 VS Code 时，复制那里显示的命令，在终端里运行。
3. 对它说：“请用 Maskrom Studio 帮我安装开发板。”（[对话示例](ai-dialogue.md)）
4. 如果是你刚刚启动的助手，在 Maskrom Studio 顶部点**允许**。在关闭助手或 Maskrom Studio 之前都有效。如果没有启动助手却出现这个问题，请拒绝。

使用时不要关闭 Maskrom Studio，并保持在简单模式。一次只能连接一个助手，另外最多可以同时运行四个命令行命令。

ChatGPT 指桌面版和 Codex，请使用在这台电脑上运行的对话。浏览器里的 ChatGPT 不能使用你电脑上的程序。

## 一起操作

顶部的提示总会说明在等谁：“现在请选择 Windows 文件”，旁边就是对应的按钮；或者“这里不用操作”。

助手也可以在这里给你留一句话，例如“把线插到标着 OTG 的接口”。它显示在**助手的留言**下面，带引号。这是助手写的，不是应用写的。留言上的按钮只是把你的回答告诉助手，不会允许或开始任何操作。在“确认”页面和写入前的窗口里不会显示留言。

你选好的内容会保留。助手想改成别的时，会有一个窗口问你：**改成这个**，还是**保留我的**。

## 命令行

在终端或脚本里做同样的事：[命令行](command-line.md)。

## 开始写入

1. 窗口会显示：开发板、会清除的内容、要安装的内容和需要多久。
2. 看清楚。以这个窗口为准，不要只信聊天里的话。
3. 勾选方框，点**开始**；不想写就点**不开始**。

顶部的**停止助手**可以断开它。正在进行的写入会继续。

## 限制

助手永远做不到：

- 开始、确认或停止写入；
- 看到你的文件夹。它只能用路径指定两种文件：Windows ISO 和 Armbian 映像，窗口会显示完整路径和是谁选的；
- 修改应用的设置。

如果助手能运行命令（如 Claude Code），不要批准它运行 rkdeveloptool、dd 等写盘命令。写入只在 Maskrom Studio 里点“开始”。

不要让助手控制你的屏幕或鼠标，否则它可以替你点击。

## 助手会读到什么

助手读到的内容会发给提供该助手的公司：开发板、版本、文件和硬盘的名称、日志。应用会先去掉它认得出的内容：密码、Wi-Fi 名称和密钥、用户名、文件夹、邮箱、IP 和 MAC 地址、序列号。

### 开发板的启动日志

只有你另外允许之后，助手才能读[启动日志](boot-log.md)。它得到开发板输出的文字，上面列出的内容已经去掉，占满整个屏幕的设置程序不会给它。向开发板发送命令还需要另外允许，每一行都会先给你看：[允许它发送](boot-log.md#允许它发送)。

有些内容应用认不出来：开发板的名字、文件和程序的名称，或者在没有要求输入密码的地方输入的密码。允许之前请先看一遍日志；助手读日志时，不要在开发板上登录。

## 给助手的规则

如果你的助手支持“技能”（skill），在 **AI 助手**页面打开**给助手的规则**，复制内容，保存为 `SKILL.md`，放到助手存放技能的位置。这不是必需的，助手连接时就会得到主要规则。

## 手动添加

在 **AI 助手**页面打开**其他助手，或手动设置**，把那里的内容复制到助手的设置文件里。文件在这里：

### Windows

| 助手 | 文件 |
|---|---|
| Claude Desktop | `%APPDATA%\Claude\claude_desktop_config.json` |
| ChatGPT、Codex | `%USERPROFILE%\.codex\config.toml` |
| Cursor | `%USERPROFILE%\.cursor\mcp.json` |

### macOS

| 助手 | 文件 |
|---|---|
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| ChatGPT、Codex | `~/.codex/config.toml` |
| Cursor | `~/.cursor/mcp.json` |

### Linux

| 助手 | 文件 |
|---|---|
| Claude Desktop | `~/.config/Claude/claude_desktop_config.json` |
| ChatGPT、Codex | `~/.codex/config.toml` |
| Cursor | `~/.cursor/mcp.json` |
