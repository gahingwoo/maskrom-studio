# AI assistant

[简体中文](zh-CN/ai-assistant.md)

An AI assistant on your computer can guide you: which cable, which button, what
an error means. It prepares the job in Maskrom Studio. You start it.

## Turn it on

1. Click **Help**, **AI assistant**. Turn on **Let an AI assistant help**. The
   app remembers this until you turn it off.
2. Click **Add to Claude Desktop**, **Add to ChatGPT** or **Add to Cursor**.
   Quit that program completely and open it again. For Claude Code or VS Code,
   copy the command shown there and run it in a terminal.
3. Ask it: "Help me set up my board with Maskrom Studio."
4. At the top of Maskrom Studio click **Allow**, if you just started the
   assistant. This holds until you close the assistant or Maskrom Studio. If
   the question comes and you did not start an assistant, refuse.

Keep Maskrom Studio open, in Simple mode. It takes one assistant at a time.
Up to four commands of the command line can run beside it.

ChatGPT means the desktop app and Codex, in a chat that runs on this computer.
ChatGPT in the browser cannot reach programs on your computer.

## Work together

The bar at the top always says who waits for whom: "Now choose the Windows
file", with a button for it, or "Nothing to do here".

The assistant can also write you a short message there: "Plug the cable into
the port marked OTG". It stands under **Message from the assistant**, in
quotation marks. It is the assistant's text, not the app's. Its buttons only
send your answer to the assistant; they allow and start nothing. On the
Confirm page and in the window before a write no such message is shown.

What you chose stays. If the assistant wants something else, a window asks you:
**Change to this** or **Keep mine**.

## Command line

The same from a terminal or a script: [Command line](command-line.md).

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
- see your folders. It can name two files by their path, the Windows ISO
  and an Armbian image. The window then shows the whole path and who chose it,
- change a setting of the app.

If your assistant can run commands (Claude Code, for example), do not approve
`rkdeveloptool`, `dd` or other commands that write to a drive. Start a write
only by clicking **Start** in Maskrom Studio.

Do not let the assistant control your screen or mouse: it could then click for
you.

## What it reads

What the assistant reads goes to the company that provides it: board, versions,
names of files and drives, log lines. The app first takes out what it
recognises: passwords, Wi-Fi names and keys, user names, folders, e-mail, IP
and MAC addresses, serial numbers.

### The boot log of a board

The assistant can read the [boot log](boot-log.md) only after you allow that too. It then gets
the lines the board printed, without what is listed above. Setup programs that
fill the whole screen are left out. To send a command to the board it needs one
more permission, and you see each line first: [Let it send](boot-log.md#let-it-send).

Not everything can be recognised: the board's name, names of files and
programs, or a password typed where no password was asked for. Read the log
before you allow it, and do not log in on the board while the assistant reads.

## Rules for your assistant

Open **Rules for your assistant** on the page **AI assistant** and click
**Copy**. Paste the text into the chat, or save it as `SKILL.md` where the
assistant keeps its skills: then it knows the rules in every chat. A connected
assistant gets the main rules by itself.

The text asks for answers in the language of the app, and has its buttons in
that language. After you change the language, copy it again.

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
