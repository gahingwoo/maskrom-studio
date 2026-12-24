# The boot log

For the person: [Boot log](../boot-log.md). Two rules hold everywhere: nothing
goes to the port that a person did not type or allow, and only a person's click
in the window opens or closes one. The rules for sending are rule 18 of
[ai-control-security.md](ai-control-security.md).

## The parts

| Part | Does | File |
| --- | --- | --- |
| Reader | Opens the port, copies it to stdout, passes on what its stdin tells it to. Ends when its stdin closes, so also when the app crashes | `src/helper/serial/serial-read.c` |
| Log | The one open port, the kept lines, requests and permissions, opening again after an unplug | `src/main/serial.ts` |
| Sending | Which place the board waits at, what a line could do | `src/shared/serial-send.ts` |
| Ports | The list with names, who has a port open (Linux), starting the reader | `src/main/serial-ports.ts` |
| Page | "Boot log", the line on every page, the questions, the input line | `src/renderer/serial-page.tsx`, `serial-send.tsx` |
| Stage | "The board is at ..." | `src/job/bootlog.ts` |

The port is held in the table of `src/main/resources.ts` (kind `serial`).
`npm run serial` builds the reader; `npm run writer` does it too.

## Why not Web Serial

Electron has it, and 1500000 baud works on all systems. But Chromium's Windows
code (`serial_io_handler_win.cc`, version 156) opens every port with
`DTR_CONTROL_ENABLE` and `RTS_CONTROL_ENABLE`, and the page can only take them
back afterwards. An adapter that has them on the reset line restarts the
board. It also opens for writing, and it does not see a pseudo terminal, so
the tests would need hardware.

Only its list is used: it has the names of the ports on every system and opens
none. The page may ask for the list while the main process does; it is never
given a port (`src/main/usb.ts`).

The reader is the smallest thing that is left: one C file, no library, no
addon for Electron's Node. On Linux and macOS the port is open with
`O_RDONLY`, so the system refuses a write. Only when a line is to go out it is
opened a second time with `O_WRONLY`, and that is closed when nobody may send
any more. This is neither the first opening nor the last closing, so the driver
leaves DTR and RTS alone. `TIOCEXCL` is lifted for the moment of that `open()`.
Windows has one opening for a port and no way to add a right; closing it and
opening it again could move DTR. There it is open for both from the start, and
the reader's one `WriteFile` to it is behind the `s` order.

## DTR and RTS

| System | On opening |
| --- | --- |
| Windows | Both off, set before the first byte is read. What the driver does in the moment of opening is its own. A tick on the page turns DTR on, for adapters that pass nothing on without it |
| Linux | The kernel turns both on in `open()`, before a program has a say. They stay on: turning them off would be another edge. `HUPCL` is cleared, so closing leaves them on, and opening again changes nothing until the adapter is unplugged |
| macOS | The kernel turns both on in `open()`. They stay as they are |

Linux echoes what a port receives until a program turns that off, and that
echo is the kernel's, not stopped by `O_RDONLY`. The reader turns it off as
the first thing after `open()`. Text that arrives in the microseconds between
them, the first time after the adapter was plugged in, could go back to the
board.

## A port that is in use

Windows refuses a second program by itself, before anything changes. Linux and
macOS do not: both would get half of the text, and the speed the app sets would
be the other program's too. The reader sets `TIOCEXCL`, which keeps later ones
out. Earlier ones are looked for before a port is offered, and again before the
reader is started, without touching the port (`portUse()`):

| System | How | Tells |
| --- | --- | --- |
| Linux | open files in `/proc/*/fd` | programs of the same user |
| | command lines in `/proc/*/cmdline` that name the port; `LCK..` lock files | programs of other users |
| | `runtime_active_kids` of the USB device: usb-serial keeps its interface awake while the port is open | that somebody has an adapter with one port (FTDI, CP210x, CH34x), not who |
| macOS | `lsof` | programs of the same user |

A program that is named is never disturbed: Open is off. When only the driver
tells, the page warns, and the person decides. cdc-acm adapters and built-in
ports tell nothing; there the page says that it cannot see other users'
programs. `flock()` and `TIOCGICOUNT` need the port open, and the first `open()`
moves DTR and RTS, so they are not used. No program is ever ended.

## What an assistant gets

| Function | Does |
| --- | --- |
| `list_ports` | Ids and names, no paths; whether the log is open |
| `request_port` | Asks the person. Ends with the connection, after 10 minutes, or by `release_port`. After two refusals it is not asked again |
| `read_serial` | Lines after `since`, the gaps, the stage. Needs its own permission, once in each run for each program |
| `send_serial` | One line or key, after two more questions (rule 18). Answers with the lines since then; with `wait_for` when that text came. `send_id` goes on waiting and sends nothing |
| `release_port` | Ends its request, its sending and its reading. The port stays open |

There are two logs. The person's window shows the text as the board sent it.
Everybody else reads a second one that is made of what `ConsoleScrub`
(`src/shared/console-scrub.ts`) gives out; it has its own line numbers. A
lost connection does not reset the filter, for the rest of a password may
follow. An unfinished line is not given out; `board_waits_at` tells of a
prompt. Each line is one `untrusted_text`, at most 200 lines and 40000
characters a call. What the app adds (gaps, stage) stands outside them.

A permission belongs to the program the person allowed (`Client.program`), not
to its name. It ends with "Stop it", when a port is opened anew, a minute
after an assistant is gone, and with "Stop the assistant".

## Tests

`test/serial.test.ts` (log, permissions, the reader on a pseudo terminal, one
way to send in the source), `test/serial-send.test.ts` (sending and the ways
around it), `test/serial-page.test.ts` (page),
`scripts/electron-serial-e2e.mjs` (the real app, reader, launcher and command
line; Linux and macOS). `WOA_IMAGER_FAKE_PORTS` names a JSON file with the
list of ports, so a test never touches one of the computer's.
