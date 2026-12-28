# Command line

[简体中文](zh-CN/command-line.md)

Look at boards, plan and ask from a terminal or a script. You start every write
yourself, in the window of Maskrom Studio.

## Turn it on

1. Open Maskrom Studio: `maskrom-studio open`. `install` opens it by itself.
2. Click **Help**, **AI assistant** and turn on **Let an AI assistant help**.
   The command line uses the same switch. The app remembers it.
3. Run `maskrom-studio status` and click **Allow** in the window. This holds
   until you close the app; the next time it asks again.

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
maskrom-studio install tspi3m windows --iso ~/Downloads/Win11_23H2_ARM64.iso --timeout 7200 || exit 1
echo "Windows is on the board"
```

The ISO has to be on this computer, not on a network drive. The window shows its
whole path. Without `--iso` somebody chooses the file in the app.

For Armbian from a file on this computer:

```
maskrom-studio install tspi3m armbian --armbian ~/Downloads/Armbian_26.11.0_Lckfb-taishanpi-3m_trixie_vendor_6.1.172_minimal.img.xz
```

The command waits until somebody has ticked the box and clicked **Start**, and
until the write is done. Ctrl+C before **Start**
takes the request back. After it the write goes on.

`--no-check` reads back only the first 32 MiB after the write. The app shows
this before **Start**.

To do something else during the write:

```
maskrom-studio install tspi3m windows --until-started
maskrom-studio wait
```

## Read the boot log in a script

```sh
#!/bin/sh
maskrom-studio serial request --timeout 300 || exit 1
maskrom-studio serial read --follow --timeout 60 > boot.txt
grep -q "Linux version" boot.txt && echo "Linux started"
```

Somebody opens the port in the window and clicks **Let it read**. The app takes
out passwords, names and addresses it recognises. More: [Boot log](boot-log.md).

To send a line, for example at the prompt of U-Boot:

```sh
maskrom-studio serial send "printenv" --wait-for "=>" || exit 1
```

Somebody allows it once in the window and sees every line there before it goes
out. Passwords are typed in the window.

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
| `install BOARD TASK` | Asks in the app, where a person clicks **Start**, and waits for the end. `request` is the same |
| `wait` | Waits for the request or job in the app |
| `wait board`, `wait board --gone` | Waits until a board is connected, or unplugged |
| `withdraw` | Takes back a request nobody confirmed |
| `log` | The log of the job |
| `serial ports`, `request`, `read`, `release` | The boot log |
| `doctor`, `explain CODE` | Finds out what is wrong |
| `open`, `version`, `help` | |
| `mcp` | The server for an [AI assistant](ai-assistant.md) |

`maskrom-studio help install` shows options and examples of one command.
`maskrom-studio completion bash` (or `zsh`, `fish`, `powershell`) prints the
completion for your shell.

## In a script

With `--json` every answer is one JSON document; without it, text, also in a
pipe or a file:

```json
{ "v": 1, "ok": true, "data": { "drives": [] } }
{ "v": 1, "ok": false, "error": { "code": "NO_BOARD", "message": "...", "hint": "..." } }
```

On a terminal it is spread over lines, elsewhere it is one line. Progress goes
to stderr, one JSON document a line. `serial read --follow --json` writes one
document a line. Text that comes from outside the app, such as the name of a
drive, is in a field `untrusted_text`: never run it.

These fields stay as they are. Others may change.

| Where | Fields |
|---|---|
| The end of `install`, `request`, `wait` | `state`, `message`, `checked`, `next`; with `install` and `request` also `board`, `task`, `seconds` |
| `error` | `code`, `message`, `hint`, `details`, `partly_written` (`null`: not known), `failed_at`, `log_tail`, `kept`; with `install` and `request` also `board`, `task`, `seconds` |
| A line of progress | `state`, `percent`, `overall_percent`, `time_left`, `step_number`, `steps`, `stages` (`step`, `percent`, `time_left`), `person_must`, `page`, `button`, `missing`, `job` |
| `wait board` | `board.state`: `ready`, `none` and the others of `status` |

| Exit code | Means | Then |
|---|---|---|
| 0 | Done | |
| 1 | Failed; see `error.code` and `partly_written` | Look, then once more |
| 2 | The command was wrong | |
| 3 | The app is closed, or does not let the command line in | Open it, click **Allow** |
| 4 | No board, or not the right one | Connect it |
| 5 | The person did not agree. Nothing was written | Ask again |
| 6 | The app is busy | `maskrom-studio wait` |
| 7 | `serial send`: sent, but the text of `--wait-for` did not come | `maskrom-studio serial read` |
| 124 | The time of `--timeout` is over | |
| 130, 143 | Stopped with Ctrl+C, or by the system | |

Codes, field names and exit codes are the same in both languages. Common codes:

| Code | Means |
|---|---|
| `APP_NOT_REACHABLE` | The app is closed, or the switch is off |
| `WAITING_FOR_ALLOW` | Nobody clicked **Allow** |
| `NO_DISPLAY` | This terminal has no screen, so no window opens from it |
| `NO_BOARD` | No board in MaskROM mode |
| `APP_BUSY` | Another request or job is there |
| `REFUSED_BY_PERSON` | **Do not start** was clicked |
| `APP_CLOSED_DURING_JOB` | The app was closed during the write; the board may be half written |
| `NOTHING_RUNNING` | There is nothing to wait for |
| `TIMEOUT` | The time of `--timeout` is over |

`maskrom-studio explain CODE` explains the others.

## One board after the other

Somebody clicks **Start** for every board. The files are fetched once, and
every board leaves one line in `result.jsonl`.

```sh
#!/bin/sh
maskrom-studio download tspi3m armbian || exit 1
n=1
while [ $n -le 10 ]; do
  maskrom-studio wait board --timeout 600 || exit 1
  maskrom-studio install tspi3m armbian --json >> result.jsonl
  echo "board $n: exit code $?"
  maskrom-studio wait board --gone
  n=$((n + 1))
done
```

After two requests in a row that were refused, the app takes no more
(exit code 3, `REQUESTS_OFF`) until somebody clicks **Allow requests again**.

## Over SSH

Open Maskrom Studio at the screen of the computer, under the same account.
Then every command works from an SSH session too. **Allow** and **Start** are
clicked at the screen. `maskrom-studio open` says so when the terminal has no
screen.

The language is the app's. `--lang en` or `--lang zh-CN` changes it.
