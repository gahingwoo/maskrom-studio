# AI assistant

An AI assistant on your computer can guide you through setting up a board:
which cable, which key, what the screen shows, what an error means. It
prepares the work in Maskrom Studio. You start it, in Maskrom Studio's window.

中文：[AI 助手](zh-CN/ai-assistant.md)

## Turn it on

1. In Maskrom Studio, use Simple mode. Open Settings, "AI assistant", and turn
   on "Let an AI assistant help".
2. Copy the text shown there. It looks like this, with the paths of your
   computer:

   ```json
   {
     "mcpServers": {
       "maskrom-studio": {
         "command": "/path/to/maskrom-studio",
         "args": ["/path/to/Maskrom Studio/ai/launcher.js", "mcp"],
         "env": { "ELECTRON_RUN_AS_NODE": "1", "NODE_OPTIONS": "" }
       }
     }
   }
   ```

3. Put it into your assistant, below, and restart the assistant.
4. Ask: "Help me set up my board with Maskrom Studio."
5. Maskrom Studio asks once whether to allow this assistant. Click Allow, if
   you just started it.

Maskrom Studio has to be running, and takes one assistant at a time. The text
holds no password.

### Claude Desktop

Settings, Developer, Edit Config opens `claude_desktop_config.json`. Paste the
text. If the file already has `mcpServers`, add only the `maskrom-studio` part
to it.

### Cursor

Paste it into `mcp.json` in the folder `.cursor` of your home folder.

### Visual Studio Code

Run "MCP: Open User Configuration" from the command palette. Paste the text
and change `mcpServers` to `servers`.

Other assistants that can start a local MCP server take the same command,
arguments and variables.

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
