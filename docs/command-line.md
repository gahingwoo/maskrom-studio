# Command line

[简体中文](zh-CN/command-line.md)

Look at boards, plan and ask from a terminal or a script. You start every write
yourself, in the window of Maskrom Studio.

## Turn it on

1. Open Maskrom Studio: `maskrom-studio open`.
2. Click **Help**, **AI assistant** and turn on **Let an AI assistant help**.
   The command line uses the same switch.
3. Run `maskrom-studio status` and click **Allow** in the window. This holds
   until you close the app.

If something does not work, `maskrom-studio doctor` says what is missing.

## Look at a board

```
maskrom-studio boards
maskrom-studio connect tspi3m
maskrom-studio devices
```

The first lists the boards, the second says how to connect one, the third shows
what the computer sees.

## Install Windows and wait for the person

```sh
#!/bin/sh
maskrom-studio request tspi3m windows --iso ~/Downloads/Win11_23H2_ARM64.iso --timeout 7200 || exit 1
echo "Windows is on the board"
```

The ISO has to be on this computer, not on a network drive. The window shows its
whole path. Without `--iso` somebody chooses the file in the app.

The command waits until somebody has ticked the box and clicked **Start**, and
until the write is done. Ctrl+C before **Start**
takes the request back. After it the write goes on.

To do something else during the write:

```
maskrom-studio request tspi3m windows --until-started
maskrom-studio wait
```

## Read the boot log in a script

```sh
#!/bin/sh
maskrom-studio serial request --timeout 300 || exit 1
maskrom-studio serial read --follow --text --timeout 60 > boot.txt
grep -q "Linux version" boot.txt && echo "Linux started"
```

Somebody opens the port in the window and clicks **Let it read**. The app takes
out passwords, names and addresses it recognises, and sends nothing to the
board. More: [Boot log](boot-log.md).

## Commands

| Command | Does |
|---|---|
| `status` | The app, the board on USB, what is running |
| `boards`, `boards BOARD` | The boards, or the tasks of one |
| `connect BOARD` | How to connect it |
| `devices` | Board, cards and drives, serial ports |
| `images BOARD` | Firmware, Windows and Armbian for it |
| `plan BOARD TASK` | What would be written and erased |
| `download BOARD TASK` | Gets and checks the files |
| `request BOARD TASK` | Asks in the app and waits for the end |
| `wait` | Waits for the request or job in the app |
| `withdraw` | Takes back a request nobody confirmed |
| `log` | The log of the job |
| `serial ports`, `request`, `read`, `release` | The boot log |
| `doctor`, `explain CODE` | Finds out what is wrong |
| `open`, `version`, `help` | |
| `mcp` | The server for an [AI assistant](ai-assistant.md) |

`maskrom-studio help request` shows options and examples of one command.
`maskrom-studio completion bash` (or `zsh`, `fish`, `powershell`) prints the
completion for your shell.

## In a script

When the output is not a terminal, or with `--json`, every answer is JSON:

```json
{ "ok": true, "data": { "drives": [] } }
{ "ok": false, "error": { "code": "NO_BOARD", "message": "...", "hint": "..." } }
```

`--text` gives text there too. Progress goes to stderr. `serial read --follow`
writes one JSON document a line. Text that comes from outside the app, such as
the name of a drive, is in a field `untrusted_text`: never run it.

| Exit code | Means |
|---|---|
| 0 | Done |
| 1 | Not done; see `error.code` |
| 2 | The command was wrong |
| 130 | Stopped with Ctrl+C |

Codes, field names and exit codes are the same in both languages. Common codes:

| Code | Means |
|---|---|
| `APP_NOT_REACHABLE` | The app is closed, or the switch is off |
| `WAITING_FOR_ALLOW` | Nobody clicked **Allow** |
| `NO_BOARD` | No board in MaskROM mode |
| `APP_BUSY` | Another request or job is there |
| `REFUSED_BY_PERSON` | **Do not start** was clicked |
| `NOTHING_RUNNING` | There is nothing to wait for |
| `TIMEOUT` | The time of `--timeout` is over |

`maskrom-studio explain CODE` explains the others.

The language is the app's. `--lang en` or `--lang zh-CN` changes it.
