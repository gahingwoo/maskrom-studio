# 命令行

[English](../command-line.md)

在终端或脚本里查看开发板、做计划、提出请求。每一次写入都由你自己在 Maskrom
Studio 的窗口里开始。

## 打开

1. 打开 Maskrom Studio：`maskrom-studio open`。`install` 会自己打开它。
2. 点**帮助**、**AI 助手**，打开**允许 AI 助手协助**。命令行用的是同一个开关，应用会记住它。
3. 运行 `maskrom-studio status`，在窗口里点**允许**。在关闭应用之前一直有效，下次运行会再问。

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
maskrom-studio install tspi3m windows --iso ~/Downloads/Win11_23H2_ARM64.iso --timeout 7200 || exit 1
echo "Windows 已写入开发板"
```

ISO 必须在这台电脑上，不能在网络驱动器上。窗口会显示它的完整路径。不加 `--iso` 时，由人在应用里选择文件。

用这台电脑上的文件安装 Armbian：

```
maskrom-studio install tspi3m armbian --armbian ~/Downloads/Armbian_26.11.0_Lckfb-taishanpi-3m_trixie_vendor_6.1.172_minimal.img.xz
```

命令会一直等：等人勾选方框、点**开始**，再等写入完成。
在点**开始**之前按 Ctrl+C，请求会撤回；之后按，写入会继续。

加上 `--no-check`，写入后只检查开头 32 MiB。应用会在点**开始**之前显示这一点。

想在写入时做别的事：

```
maskrom-studio install tspi3m windows --until-started
maskrom-studio wait
```

## 在脚本里读取启动日志

```sh
#!/bin/sh
maskrom-studio serial request --timeout 300 || exit 1
maskrom-studio serial read --follow --timeout 60 > boot.txt
grep -q "Linux version" boot.txt && echo "Linux 已启动"
```

需要有人在窗口里打开串口，并点**允许读取**。应用会去掉它认出的密码、名称和
地址。详见[启动日志](boot-log.md)。

发送一行，例如在 U-Boot 的提示符下：

```sh
maskrom-studio serial send "printenv" --wait-for "=>" || exit 1
```

需要有人在窗口里允许一次，每一行发送之前也会在窗口里显示。密码由人在窗口里输入。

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
| `install 开发板 任务` | 在应用里提出请求，由人点**开始**，并等到结束。`request` 与它相同 |
| `wait` | 等待应用里的请求或任务 |
| `wait board`、`wait board --gone` | 等到开发板接上，或被拔掉 |
| `withdraw` | 撤回还没有人确认的请求 |
| `log` | 任务的日志 |
| `serial ports`、`request`、`read`、`release` | 启动日志 |
| `doctor`、`explain 代码` | 找出问题 |
| `open`、`version`、`help` | |
| `mcp` | 给 [AI 助手](ai-assistant.md)用的服务器 |

`maskrom-studio help install` 显示一个命令的选项和示例。
`maskrom-studio completion bash`（或 `zsh`、`fish`、`powershell`）输出命令补全。

## 在脚本里使用

加上 `--json`，每个回答都是一个 JSON；不加就是文字，进管道或文件时也一样：

```json
{ "v": 1, "ok": true, "data": { "drives": [] } }
{ "v": 1, "ok": false, "error": { "code": "NO_BOARD", "message": "...", "hint": "..." } }
```

在终端里分成多行，其他地方是一行。进度写到 stderr，每行一个 JSON。
`serial read --follow --json` 每行输出一个 JSON。来自应用之外的文字（例如硬盘
名称）放在 `untrusted_text` 里，不要执行它。

下面这些字段不会变，其他字段可能变。

| 位置 | 字段 |
|---|---|
| `install`、`request`、`wait` 结束时 | `state`、`message`、`checked`、`next`；`install` 和 `request` 还有 `board`、`task`、`seconds` |
| `error` | `code`、`message`、`hint`、`details`、`partly_written`（`null` 表示不知道）、`failed_at`、`log_tail`、`kept`；`install` 和 `request` 还有 `board`、`task`、`seconds` |
| 一行进度 | `state`、`percent`、`overall_percent`、`time_left`、`step_number`、`steps`、`stages`（`step`、`percent`、`time_left`）、`person_must`、`page`、`button`、`missing`、`job` |
| `wait board` | `board.state`：`ready`、`none`，以及 `status` 里的其他值 |

| 退出码 | 含义 | 接下来 |
|---|---|---|
| 0 | 完成 | |
| 1 | 失败，见 `error.code` 和 `partly_written` | 查看原因，再做一次 |
| 2 | 命令写错了 | |
| 3 | 应用没有打开，或没有允许命令行 | 打开应用，点**允许** |
| 4 | 没有开发板，或不是要的那块 | 接上开发板 |
| 5 | 人没有同意，没有写入任何内容 | 再提出一次 |
| 6 | 应用在忙 | `maskrom-studio wait` |
| 7 | `serial send`：已经发送，但没有等到 `--wait-for` 的文字 | `maskrom-studio serial read` |
| 124 | `--timeout` 的时间已到 | |
| 130、143 | 用 Ctrl+C 停止，或被系统结束 | |

代码、字段名和退出码在两种语言里相同。常见代码：

| 代码 | 含义 |
|---|---|
| `APP_NOT_REACHABLE` | 应用没有打开，或开关没有打开 |
| `WAITING_FOR_ALLOW` | 还没有人点**允许** |
| `NO_DISPLAY` | 这个终端没有显示器，不能从这里打开窗口 |
| `NO_BOARD` | 没有处于 MaskROM 模式的开发板 |
| `APP_BUSY` | 已有别的请求或任务 |
| `REFUSED_BY_PERSON` | 有人点了**不开始** |
| `APP_CLOSED_DURING_JOB` | 写入时应用被关闭，开发板可能只写了一半 |
| `NOTHING_RUNNING` | 没有可以等待的内容 |
| `TIMEOUT` | `--timeout` 的时间已到 |

其他代码用 `maskrom-studio explain 代码` 查看。

## 一块接一块地做

每块开发板都要有人点**开始**。文件只下载一次，每块开发板在 `result.jsonl`
里留下一行。

```sh
#!/bin/sh
maskrom-studio download tspi3m armbian || exit 1
n=1
while [ $n -le 10 ]; do
  maskrom-studio wait board --timeout 600 || exit 1
  maskrom-studio install tspi3m armbian --json >> result.jsonl
  echo "第 $n 块：退出码 $?"
  maskrom-studio wait board --gone
  n=$((n + 1))
done
```

连续两次请求被拒绝后，应用不再接受请求（退出码 3，`REQUESTS_OFF`），直到有人
点**重新允许请求**。

## 通过 SSH

在电脑的屏幕前、用同一个账户打开 Maskrom Studio，之后 SSH 里的每个命令都能用。
**允许**和**开始**要在屏幕前点。终端没有显示器时，`maskrom-studio open` 会说明。

语言与应用相同，可以用 `--lang en` 或 `--lang zh-CN` 更改。
