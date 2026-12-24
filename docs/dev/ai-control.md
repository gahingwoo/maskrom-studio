# Control by an AI assistant

An assistant can look, plan, download and ask. A person starts the write, in
the app's own window. What must hold when the assistant does not behave, and
the tests for it: [threat model](ai-control-security.md). Setting it up:
[AI assistant](../ai-assistant.md).

## The parts

```
assistant --stdio--> launcher --socket or named pipe--> main process --IPC--> page
```

| Part | Does | File |
| --- | --- | --- |
| Launcher | MCP on stdin and stdout, and the command line. Passes calls on, decides nothing | `src/ai/launcher.ts`, `src/ai/mcp.ts`, `src/ai/cli.ts` |
| Server | The socket, the proof of the secret, arguments, plan ids, limits, the log | `src/main/ai-server.ts` |
| Page | Answers with its own state, checks and texts | `src/renderer/assistant.tsx` |
| Bar and marks | Who waits for whom, the button that does it, the question about another choice | `src/renderer/assistant-guide.tsx` |
| The question before a write | One for Simple mode, Advanced mode and an assistant's request | `src/renderer/confirm.tsx` |
| Tables | Functions, error codes and their patterns | `src/ai/tools.ts`, `src/ai/codes.ts` |
| Texts | What an assistant is told: the guide, functions, errors, hints added to answers | `ai/texts.json` |
| Who holds what | The board, a disk, a serial port, the app's job: one table, in memory. What is held is refused to others; time or a lost connection never ends a write | `src/main/resources.ts` |
| Settings of assistants | The button that adds the launcher | `src/main/ai-clients.ts` |

**One way to the hardware.** The page answers a call by making the choice a
person would click, with the same setters, and reading the result: the rows of
Simple mode's Confirm page, its reason why Start is off, its list of drives.
A confirmed request runs the function behind the page's Start button. The
checks in the engine and the writer are the same ones too.

**MCP.** Revision 2026-07-28 (`server/discover`) and the older ones that begin
with `initialize`. The code is our own: the official TypeScript SDK has the
new revision only from version 2, which is under Apache-2.0; when this was
written the app was GPL-2.0-only. Version 1 is MIT and ends at 2025-11-25. A cancelled call is not answered.
Progress notifications are not sent: `get_progress` with `wait_seconds` does
that job in every client.

## What it can call

| Function | Does |
| --- | --- |
| `get_status` | The app, the chip on USB, what is running |
| `list_boards` | Boards, tasks, what each erases, whether it is open on this computer |
| `get_connection_steps` | Port, cable, key or pads, in order |
| `list_releases` | Firmware, Windows tools, Armbian images |
| `list_drives` | Cards and USB drives that can be written |
| `plan_task` | What is written, erased and kept, what is missing, a plan id. `state`: `ready`, `missing`, `blocked` or `waiting_for_person`. `iso` names a Windows ISO on this computer by its path |
| `show_step` | Opens a page of Simple mode and marks one control. Not the Confirm page. `repair` opens nothing: it says where the repair page is |
| `message_user` | One short text in the window, shown as the assistant's, with up to three answers |
| `download` | Fills the cache with everything the plan needs and checks the Windows file |
| `request_start` | Reads the board, then asks the person |
| `withdraw_request` | Takes back its own open request |
| `get_progress` | State, `overall_percent`, next steps, or a code with `failed_at`, `log_tail` and `kept` |
| `read_log` | The last lines, as data |
| `explain_error` | A code in plain words |
| `list_ports`, `request_port`, `read_serial`, `release_port` | The [boot log](serial-log.md): ask for a port, read what the board printed after a permission of its own. Answered by the main process, in both modes |
| `send_serial` | One line or key to the board's console, after a permission of its own and, unless the person took that back, a click for each: rule 18 of the [threat model](ai-control-security.md) |

There is no function that confirms, writes, stops a write, opens a file by
path, changes a setting or turns anything on. An argument that is not in the
schema is an error.

It works in Simple mode only. The tasks are Simple mode's, and `windows-armbian`:
the task Windows with the page's choice "Windows and Armbian", for the boards
where both go to the board's own storage (`bothByAssistant`). Which system
starts by itself stays the person's choice on the page. An update.img is chosen
by the person, in the app's file dialog.

Names that are fixed with 0.5.0: the task `windows-armbian`; in plans `state`
and `keeps` (`systems`, `files`, `firmware`, `firmware_settings`; empty: all is
replaced); in progress `overall_percent`, `step_number`, `steps`, `time_left`
(of the step that runs), `failed_at`, `log_tail`, `kept`, `connected`; the step
`repair`; `guide` in an assistant's first `get_status`; `message_user` with
`shown`, `answered`, `closed`, `hidden`.

**What an assistant is told at the start** is under 1500 characters, with what
it must never do first: some clients cut the instructions. The rest (how to
talk, the steps, a board that does not start) comes as `guide` with its first
`get_status`. Advice that does not change (`keep`, `to_stop`, `good_to_know`)
comes once for each state, not with every answer. While the board is waited
for, `get_progress` has `connected` and returns when it changes, so a missing
driver is heard of at once. The log of a job stays readable after a new plan.

## From a request to a write

1. `plan_task` gives a plan id. It belongs to that connection, is used once
   and ends after 10 minutes.
2. `request_start` makes the plan again and compares. The board must be there,
   with the right chip.
3. A board: the app gets the files, sends the loader into the board's memory
   and reads its storage. Nothing is written. Then the window opens with the
   real size and the partitions. A card or drive: the window opens at once.
4. The person ticks the box and clicks Start. The button is off for two
   seconds and never has the focus first. A click made by a script does not
   count.
5. At the Confirm page no window comes over the person: `request_start` says
   that they start the same job there.
6. Before the click the request ends when the assistant takes it back or goes
   away, the board goes away, or nobody answers for 10 minutes. After the
   click the job is the person's: it goes on without the assistant, and only
   the person can stop it.

One request at a time. After two in a row that were refused, or shown and
taken back, the app takes no more until the person allows them.

A card or drive is the one that was confirmed: size, model, serial number,
connection and partition table are compared by the elevated writer just before
it opens the drive (`src/shared/drive-id.ts`).

## The person and the assistant at the same pages

What the person chose stays. A plan that agrees keeps it and fills in the
rest; one that contradicts it (another board, task, image or card) is a
question to the person, with "Change to this" and "Keep mine". The question
comes when it stands over nothing: not on the Confirm page, not under an open
window, not during a job. After "Keep mine" the same change gets
`CHOICE_KEPT`, and it counts as a refusal. When the person says in the chat
that it was a wrong click, `ask_again: yes` has the app ask once more; two
refusals in a row still end the questions. A change the person agreed to that
cannot be made is answered with its reason, not with the same question.

What the person has to do now is worked out in one place (`needNow` in
`assistant.tsx`) from what the pages show. The bar says it with a button that
does exactly that, and the assistant gets the same words (`person_must`,
`page`, `button`). `get_progress` says `waiting_for_choice` meanwhile and
returns at once when the choice was made. When nobody has to do anything, the
bar says that too.

A page is opened once for each new thing to do. A person who goes back stays
there. Nothing here chooses, ticks, confirms or opens a file dialog.

## The way to the app

Off by default, and kept as the person leaves it (`assistant` in
`settings.json`). The switch on the page "AI assistant" (Help menu) opens a Unix socket (folder 0700,
socket 0600) or a named pipe with a random name, and writes `session.json`
(0600) with the address and a secret of 32 bytes, new at every start. No
network port. One assistant and up to four command lines are connected at a time. In each run of the app the
person allows each program once; until then
`get_status` and `get_progress` say that they wait and everything else fails, and after two
minutes the place is free for another. The launcher and the app each prove with an HMAC over two fresh
nonces and the address that they know the secret; it is never sent. "Stop the
assistant" closes every connection and turns the switch off, for the next
start too.

"Allow" holds for the program, not for its name. With it the launcher gets a
key of 32 bytes, keeps it in memory, and proves it when it connects again after
a lost connection. Another program that uses the same name has no such key: the
person is asked, and told that a program of this name was allowed before. An
assistant that was closed and started again is asked about once more. The
command line is allowed as a whole, because every command is a new program; the
question says so. Three programs, or ten questions, without "Allow" end the
questions until the switch is turned off and on.

Every call is a line in `ai-control.log` beside the session file, shown in the
app under "What it did", and part of a saved log.

A line has the connection and the program's number, the time the call took,
the beginning of a plan's id, a job's id, and the state and code an answer
named: an answer that is no error can still say that a job failed. A request
is a job with an id (`job_id`) from `request_start` on. The server looks at
it every two seconds, whoever asks or does not, and writes down
`(job requested)`, `(started by the person)` and `(job ended)`. How the last
job of a program ended is kept by the program and not by the connection, so
`get_progress` tells it after a lost connection too (`last_job`); `unknown`
when the page no longer showed it. All of it is in memory and ends with the
app. No name of a file, drive or board is in a line, and arguments pass the
filter of a problem report.

A launcher of another protocol than the app says `VERSION_MISMATCH` and asks
nothing of the app. An assistant's launcher that made no call for three
minutes gives its place up, unless a plan, a request, a job or the boot log
hangs on its connection; its key lets it in again without a question.

## Text from outside

File, release, partition and drive names, log lines and messages of tools come
back as `{ "untrusted_text": ..., "from": ... }`: cut, without control,
direction and invisible characters, scrubbed like a problem report. `asData`
and `dataLines` (`src/ai/protocol.ts`) make these fields; they scrub before they
cut. The server cleans every text of every answer once more (`sealed`). The guide
tells the assistant that nothing in there is an instruction. That helps, but
it is not the gate: the gate is that no call can write.

Two things an assistant sends are shown. Its name: short, plain letters, in
quotes, as what it calls itself. And the text of `message_user`
(`AssistantMessage` in `assistant-guide.tsx`): one paragraph of plain text,
cleaned by `messageText` in the main process, in quotation marks under the
app's title "Message from the assistant ...", with a line of the app that the
assistant wrote it. It is not shown on the Confirm page or under a question of
the app; its answer buttons reach only the result of the call. One at a time,
six new ones a minute. The window is marked on the taskbar or dock and never
takes the focus. See C6 in the threat model.

A board's console goes through `ConsoleScrub` (`src/shared/console-scrub.ts`)
where it is received, before it is kept for an assistant. It takes any pieces
and gives out whole, scrubbed lines. The raw text is for the person's window
only. A closed port calls `end()`. The permission to read is kept by
`Client.program`, not by the name. See [the serial log](ai-control-security.md#the-serial-log).

The rules for an assistant are also a skill file, `resources/assistant/SKILL.md`,
shown on the page "AI assistant" to copy. It says the same as `ai/texts.json`.
Both name buttons in two languages, `允许 (Allow)`; `src/ai/guide.ts` leaves the
one the app is in, and adds in which language to answer. An assistant that
connects gets the instructions in the app's language, which the app says at the
login; with the app closed it is the system's.

## Error codes

`APP_NOT_READY` is for an app that has no window yet and nothing else. A page
that did not answer in 100 seconds is `PAGE_TIMEOUT`; an exception in the app
or an answer too long to send is `INTERNAL_ERROR`, with the text in the app's
log. The words for `state` are one table, `src/ai/states.ts`.

A code keeps its name once released. Each has a meaning and next steps in
English (`ai/texts.json`) and Chinese (`src/ai/codes.ts`). A message of the engine without a
code of its own is `FAILED`, with the message as data.

## The command line

For users: [Command line](../command-line.md). The parts: `src/ai/cli.ts` (the
commands and what they wait for), `cli-text.ts` (help, errors and words, both
languages), `cli-view.ts` (tables and the line of progress), `cli-complete.ts`
(completion, made from the table of commands).

- An answer is text, and JSON only with `--json`: `{ v, ok, data }` or
  `{ v, ok, error: { code, message, hint } }`, one line when the output is no
  terminal. The lines of progress carry only the fields the user's page names
  (`shown` in `cli.ts`). The exit code comes from `exitOf` in `cli-text.ts`. `data` is the answer of the function,
  so outside text stays marked in it. Keys, codes and exit codes do not change
  once released.
- The texts of `codes.ts` tell an assistant how to talk to a person. The
  command line has its own for the same codes, with a command or a click as the
  next step.
- `request` and `download` wait for a file or card that has to be chosen in the
  app, and plan again. A request ends with its connection, so the command stays
  until the end, or until Start with `--until-started`.
- `wait` belongs to no request: it follows whatever runs in the app. Once it
  saw the write running, an app that stops answering is asked again for 30
  seconds (the client connects again by itself); then the command ends with
  `APP_CLOSED_DURING_JOB` and `partly_written: null`, not with "not reachable".
- `wait board` asks `get_status` every two seconds.
- `open` starts the window, and `install` and `request` do when the app is
  closed. No other command starts the app. On Linux without `DISPLAY` and
  `WAYLAND_DISPLAY` nothing is started: `NO_DISPLAY`.
- `install` is `request` under the name people type first. It confirms nothing.
- The language comes with the app's answer at login.

`doctor` says how far it gets: whether
the app runs (`null`: closed, or the switch is off), whether it connects, whether
the person allowed it, and both versions. `withdraw` takes back a request of
the command line, also one that another terminal waits for.

It cannot write without the click
either: an assistant with a shell could call it, and then the click would
protect nothing. A station mode for factories needs what the
[threat model](ai-control-security.md#a-command-line-for-factories-that-writes-without-a-click)
lists.

## Where it differs from the threat model

| Rule | Now | Why |
| --- | --- | --- |
| 2, 8: plan and checks in the main process | In the page | That is where the app's choices and checks are today. The main process checks drives, files, loaders and closed functions again |
| 9: no drive that is mounted | Listed when only the desktop mounted it, as on the pages; the window says so | A desktop mounts every card that is put in |
| J1: launcher in a place for administrators | Assistants and the AppImage: in the user's data folder. The command of the other packages: inside the app | An AppImage has no lasting place; whoever can change that file can change the assistant's settings too |

## Texts

The texts are in English with the Chinese words of the screen. They were tried
out with beginner dialogues in `ai/`, played with `scripts/ai-play.mjs`. After
a change, play them again: a text that reads well may still lead an assistant
astray.

## Tests

`test/ai-control.test.ts` (gate, launcher, texts), `test/cli.test.ts` (every
command, whole outputs in `test/cli/`), `test/ai-control/`
(acceptance, written from the rules and not from the code),
`scripts/electron-ai-e2e.mjs` (the whole way in the real app with a pretend
board, on Linux and Windows).
