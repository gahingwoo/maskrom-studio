# AI assistant

[简体中文](zh-CN/ai-assistant.md)

An AI assistant on your computer can guide you: which cable, which button, what
an error means. It prepares the job in Maskrom Studio. You start it.

## Turn it on

1. Click **Help**, **AI assistant**. Turn on **Let an AI assistant help**.
2. Click **Add to Claude Desktop**, **Add to ChatGPT** or **Add to Cursor**.
   Quit that program completely and open it again. For Claude Code or VS Code,
   copy the command shown there and run it in a terminal.
3. Ask it: "Help me set up my board with Maskrom Studio."
4. At the top of Maskrom Studio click **Allow**, if you just started the
   assistant. This holds until you close Maskrom Studio.

Keep Maskrom Studio open, in Simple mode. It takes one assistant at a time.
Up to four commands of the command line can run beside it.

ChatGPT means the desktop app and Codex, in a chat that runs on this computer.
ChatGPT in the browser cannot reach programs on your computer.

## Work together

The bar at the top always says who waits for whom: "Now choose the Windows
file", with a button for it, or "Nothing to do here".

What you chose stays. If the assistant wants something else, a window asks you:
**Change to this** or **Keep mine**.

## Command line

The page **AI assistant** shows the command under **Another assistant, or by
hand**. Add one of these words to it:

| Word | Does |
|---|---|
| `doctor` | Says whether the app runs, is connected and has allowed the command line |
| `withdraw` | Takes back a request you have not confirmed |
| `help` | Lists all commands |

## Start a write

1. A window shows the board, what will be erased, what is installed and how
   long it takes.
2. Read it. Trust this window, not the chat.
3. Tick the box and click **Start**, or click **Do not start**.

**Stop the assistant**, at the top, disconnects it. A write that is running goes
on.

## Limits

The assistant can never:

- start, confirm or stop a write,
- choose a file for you, or see your folders,
- change a setting of the app.

If your assistant can run commands (Claude Code, for example), do not approve
`rkdeveloptool`, `dd` or other commands that write to a drive. Start a write
only by clicking **Start** in Maskrom Studio.

Do not let the assistant control your screen or mouse: it could then click for
you.

## What it reads

What the assistant reads goes to the company that provides it: board, versions,
names of files and drives, log lines. The app takes out user names, folders and
serial numbers it knows.

The [boot log](boot-log.md) of the board has a question of its own: the
assistant reads it only after you click **Let it read**.

## Add it by hand

On the page **AI assistant** open **Another assistant, or by hand** and copy the
text into the settings of your assistant. The file is here:

### Windows

| Assistant | File |
|---|---|
| Claude Desktop | `%APPDATA%\Claude\claude_desktop_config.json` |
| ChatGPT, Codex | `%USERPROFILE%\.codex\config.toml` |
| Cursor | `%USERPROFILE%\.cursor\mcp.json` |

### macOS

| Assistant | File |
|---|---|
| Claude Desktop | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| ChatGPT, Codex | `~/.codex/config.toml` |
| Cursor | `~/.cursor/mcp.json` |

### Linux

| Assistant | File |
|---|---|
| Claude Desktop | `~/.config/Claude/claude_desktop_config.json` |
| ChatGPT, Codex | `~/.codex/config.toml` |
| Cursor | `~/.cursor/mcp.json` |
