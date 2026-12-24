# 命令行

[English](../command-line.md)

在终端或脚本里查看开发板、做计划、提出请求。每一次写入都由你自己在 Maskrom
Studio 的窗口里开始。

## 打开

1. 打开 Maskrom Studio：`maskrom-studio open`。
2. 点**帮助**、**AI 助手**，打开**允许 AI 助手协助**。命令行用的是同一个开关。
3. 运行 `maskrom-studio status`，在窗口里点**允许**。在关闭应用之前一直有效。

如果不能用，`maskrom-studio doctor` 会说明缺少什么。

## 查看开发板

```
maskrom-studio boards
maskrom-studio connect tspi3m
maskrom-studio devices
```

第一条列出开发板，第二条说明怎样连接，第三条显示电脑看到了什么。

## 安装 Windows，并等人确认

```sh
#!/bin/sh
maskrom-studio request tspi3m windows --iso ~/Downloads/Win11_23H2_ARM64.iso --timeout 7200 || exit 1
echo "Windows 已写入开发板"
```

ISO 必须在这台电脑上，不能在网络驱动器上。窗口会显示它的完整路径。不加 `--iso` 时，由人在应用里选择文件。

命令会一直等：等人勾选方框、点**开始**，再等写入完成。
在点**开始**之前按 Ctrl+C，请求会撤回；之后按，写入会继续。

想在写入时做别的事：

```
maskrom-studio request tspi3m windows --until-started
maskrom-studio wait
```

## 在脚本里读取启动日志

```sh
#!/bin/sh
maskrom-studio serial request --timeout 300 || exit 1
maskrom-studio serial read --follow --text --timeout 60 > boot.txt
grep -q "Linux version" boot.txt && echo "Linux 已启动"
```

需要有人在窗口里打开串口，并点**允许读取**。应用会去掉它认出的密码、名称和
地址，不会向开发板发送任何内容。详见[启动日志](boot-log.md)。

## 命令

| 命令 | 作用 |
|---|---|
| `status` | 应用、USB 上的开发板、正在做什么 |
| `boards`、`boards 开发板` | 开发板列表，或一块开发板的任务 |
| `connect 开发板` | 怎样连接 |
| `devices` | 开发板、卡和硬盘、串口 |
| `images 开发板` | 可用的固件、Windows 和 Armbian |
| `plan 开发板 任务` | 会写入和清除什么 |
| `download 开发板 任务` | 下载并检查文件 |
| `request 开发板 任务` | 在应用里提出请求，并等到结束 |
| `wait` | 等待应用里的请求或任务 |
| `withdraw` | 撤回还没有人确认的请求 |
| `log` | 任务的日志 |
| `serial ports`、`request`、`read`、`release` | 启动日志 |
| `doctor`、`explain 代码` | 找出问题 |
| `open`、`version`、`help` | |
| `mcp` | 给 [AI 助手](ai-assistant.md)用的服务器 |

`maskrom-studio help request` 显示一个命令的选项和示例。
`maskrom-studio completion bash`（或 `zsh`、`fish`、`powershell`）输出命令补全。

## 在脚本里使用

输出不是终端，或加上 `--json` 时，回答都是 JSON：

```json
{ "ok": true, "data": { "drives": [] } }
{ "ok": false, "error": { "code": "NO_BOARD", "message": "...", "hint": "..." } }
```

加上 `--text` 则输出文字。进度写到 stderr。`serial read --follow` 每行输出一个
JSON。来自应用之外的文字（例如硬盘名称）放在 `untrusted_text` 里，不要执行它。

| 退出码 | 含义 |
|---|---|
| 0 | 完成 |
| 1 | 没有完成，见 `error.code` |
| 2 | 命令写错了 |
| 130 | 用 Ctrl+C 停止 |

代码、字段名和退出码在两种语言里相同。常见代码：

| 代码 | 含义 |
|---|---|
| `APP_NOT_REACHABLE` | 应用没有打开，或开关没有打开 |
| `WAITING_FOR_ALLOW` | 还没有人点**允许** |
| `NO_BOARD` | 没有处于 MaskROM 模式的开发板 |
| `APP_BUSY` | 已有别的请求或任务 |
| `REFUSED_BY_PERSON` | 有人点了**不开始** |
| `NOTHING_RUNNING` | 没有可以等待的内容 |
| `TIMEOUT` | `--timeout` 的时间已到 |

其他代码用 `maskrom-studio explain 代码` 查看。

语言与应用相同，可以用 `--lang en` 或 `--lang zh-CN` 更改。
