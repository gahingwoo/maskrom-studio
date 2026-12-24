# The boot log

For the person: [Boot log](../boot-log.md). Two rules hold everywhere: nothing
is ever sent to the port, and only a person's click in the window opens or
closes one.

## The parts

| Part | Does | File |
| --- | --- | --- |
| Reader | Opens the port for reading only, copies it to stdout. Ends when its stdin closes, so also when the app crashes | `src/helper/serial/serial-read.c` |
| Log | The one open port, the kept lines, requests and permissions, opening again after an unplug | `src/main/serial.ts` |
| Ports | The list with names, who has a port open (Linux), starting the reader | `src/main/serial-ports.ts` |
| Page | "Boot log", the line on every page, the two questions | `src/renderer/serial-page.tsx` |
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
addon for Electron's Node. Because the port is opened with `O_RDONLY` or
`GENERIC_READ`, the system refuses a write even if there were code for one.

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

Windows refuses a second program by itself. Linux and macOS do not: both would
get half of the text. The reader sets `TIOCEXCL`, which keeps later ones out.
Earlier ones are looked for in `/proc/*/fd` before the reader is started; that
finds programs of the same user, not ModemManager or another user's. No
program is ever ended.

## What an assistant gets

| Function | Does |
| --- | --- |
| `list_ports` | Ids and names, no paths; whether the log is open |
| `request_port` | Asks the person. Ends with the connection, after 10 minutes, or by `release_port`. After two refusals it is not asked again |
| `read_serial` | Lines after `since`, the gaps, the stage. Needs its own permission, once in each run for each program |
| `release_port` | Ends its request and its reading. The port stays open |

The text is `untrusted_text`, without control characters, through `scrub()`,
at most 200 lines a call. What the app adds (gaps, stage) stands outside it.
"Stop the assistant" ends the permissions too.

## Tests

`test/serial.test.ts` (log, permissions, the reader on a pseudo terminal, no
way to send in the source), `test/serial-page.test.ts` (page),
`scripts/electron-serial-e2e.mjs` (the real app, reader, launcher and command
line; Linux and macOS). `WOA_IMAGER_FAKE_PORTS` names a JSON file with the
list of ports, so a test never touches one of the computer's.
