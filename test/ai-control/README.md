# Acceptance tests of AI control

Written from the rules below and from the MCP specification 2026-07-28, not from the app's code.

| Rule | Checks |
| --- | --- |
| Reading is free: boards and mode, supported boards and tasks, releases, a plan with what it erases, progress, log | F01 to F07, W02, W06 |
| Writing is only prepared; a person confirms in the app's own window | W00 to W05, A00 to A05, T06 |
| Errors have a stable code and next steps | E10 to E71, C02, R04, Q04 |
| Closed functions stay closed | E40, E41 |
| Off by default, turned on by a person, off again at once | R01 to R08, C03 |
| This computer only, a new token each start | L01 to L07 |
| One client at a time; the person allows each client once per run | T01 to T10, N01 to N08, L08 |
| A program can take back an open question; a running write is ended only by the person's Cancel in the window | S01 to S15 |
| A write goes on when its client dies; the client that connects again sees its progress | K01 to K04 |
| All calls are logged, the refused ones too | F07, E..l, W09, L03 |
| The protocol, also with old and broken clients | P01 to P31, T01 to T04, W07, W10, W11 |
| The app closed, the network or the board away | Q01 to Q04, E30, E50, E60 |

- `node test/ai-control/run.mjs mock [scenario ...]`: against the mock (no build, no Electron).
- `node test/ai-control/self-test.mjs`: the harness itself. Each fault built into the mock must be found by its check.
- `npm run build && node test/ai-control/app-oracle.mjs`: the simulated board and the app's window, without AI control.
- `node test/ai-control/run.mjs app [scenario ...]`: the app. `binding.json` says how its launcher is started, and what the harness does not find by itself.

What is written is read from the journal of the simulated board, not from the app's answers.
SKIP lines name what was not looked at; they are not passes.
The app part uses a simulated board, on Linux and on Windows. It says nothing about a real board or a real USB driver.
