# AI assistant

An AI assistant on your computer can guide you through setting up a board:
which cable, which key, what the screen shows, what an error means. It
prepares the work in Maskrom Studio. You start it, in Maskrom Studio's window.

中文：[AI 助手](zh-CN/ai-assistant.md)

## Turn it on

1. In Maskrom Studio, use Simple mode. Open Settings, "AI assistant", and turn
   on "Let an AI assistant help".
2. Click the button of your assistant (Claude Desktop, ChatGPT, Cursor), then
   quit that program completely and start it again. For Claude Code and Visual Studio Code, copy
   the command shown there and run it in a terminal.
3. Ask: "Help me set up my board with Maskrom Studio."
4. Maskrom Studio asks once whether to allow this assistant. Click Allow, if
   you just started it.

Maskrom Studio has to be running, and takes one assistant at a time.

ChatGPT means the desktop app, and Codex, which shares its settings. Use a
chat that runs on this computer. ChatGPT in the browser cannot be added: it
only takes servers on the internet, and Maskrom Studio does not open itself
to the network.

Adding it changes only the entry `maskrom-studio` in the settings of that
program and keeps a copy of them beside the file. Other assistants that can
start a local MCP server take the text under "Another assistant". There is no
password in it.

## What you will see

- A bar at the top while an assistant is connected, with the name it gives
  itself, "What it did" and "Stop the assistant".
- A window before anything is written: the board, the storage and its size,
  what is erased. Read it, tick the box, and click Start or Do not start.
- The progress, as always. A write goes on if you close the assistant. Only
  you can stop it.

## Keep in mind

- The window is right, whatever the chat says.
- Do not let the assistant control your screen or mouse while a board is
  connected: it could click for you.
- Files are chosen by you, in Maskrom Studio. The assistant gets their names,
  not your folders.
- What the assistant reads goes to the company that runs it: board, versions,
  names of files and drives, log lines. Your user name, folders and serial
  numbers are taken out where the app knows them.

## Command line

Settings shows the path of a small program with the same functions:

```
maskrom-studio status
maskrom-studio plan tspi3m upgrade
maskrom-studio request tspi3m upgrade
```

Answers are JSON. `request` waits for your click in the app.
