# One job model for every way to use the app

Simple mode, Advanced mode, the AI assistant and the command line choose and
start the same jobs. Today each has rules of its own for it, most of them in
`App()`. This page says where they differ, what replaces them (`src/job/`,
written and tested, not yet used by the pages) and in which order.

Line numbers are those of commit 35ce25e (0.5.0). `App` is
`src/renderer/App.tsx`, `assistant` is `src/renderer/assistant.tsx`.

## Where the copies differ

**Shown** means `test/one-core/differences.test.ts` shows it on the real
page; the others were found by reading.

What gets written:

1. **Another board after the Windows file was chosen** (shown). Advanced mode
   drops a file that was checked for another chip (App 1367). Simple mode keeps
   it (App 2491), and the assistant has a third rule (App 2926). So 24H2 chosen
   for a TaishanPi 4M can be started for a TaishanPi 3M. Card and drive writes
   refuse it in `main.ts`; the way over MaskROM does not, and the script on
   the board stops only after the eMMC was written.
2. **A drive that is too small** (shown). The page turns the drive off when a
   larger Armbian image is chosen afterwards (App 2380, 2362), but the choice
   stays and Start is on (App 2260, 2213). The write then ends with an error
   from `main.ts`. The assistant checks the size itself (assistant 223).
3. **From Advanced to Simple mode.** The list of what goes back (App 2425) and
   what does go back (App 2440) leave out:
   - a wrong SSH key: Start stays off with "Finish the Windows setup page",
     which Simple mode does not have (App 664, 698, 2205) (shown);
   - SSH off and a folder of drivers: used, and not named (App 658, 1037) (shown);
   - UEFI settings to write with an update: written, and not named on the
     Confirm page (App 454, 2763) (shown);
   - what is trimmed: two separate choices, so it changes in silence in both
     directions (App 293, 625) (shown).
4. **The rest of a change of board.** Simple mode lets go of the card for
   Armbian, the drive and "Windows and Armbian" (App 2496 to 2499), Advanced
   mode of none of them (App 1359 to 1375).

What the person is told:

5. **Firmware that cannot start Armbian** (shown). The assistant's list of
   tasks says that the firmware stays (App 2910); its plan and the page say that
   everything is erased (App 2709). On Windows the list also calls the task open
   by the wrong function (`src/ai/board-tasks.ts`: `armbian-keep`, the page: `armbian`).
6. **The firmware in a Windows install.** Simple mode says "except the boot
   firmware" (App 2704), Advanced mode "the firmware is rewritten" (App 2184).
   The second is right for both: a fresh install writes it.
7. **What a download gets.** The assistant's `download` gets the firmware,
   WinPE and Armbian (assistant 323) and then says it is done; Start also gets
   drivers, OpenSSH, Chrome, tools and Charsiu Desktop (App 1037). The room it
   asks for counts tools and Charsiu Desktop on boards without them, and
   firmware for Windows on the ROCK 4D (assistant 232).

Where the pages stop:

8. **The drives of the ROCK 4D in Advanced mode** (shown). Choosing the board
   sets the place for Windows (App 1362) without listing the drives; only a
   click on another place does (App 1530). The page says it is looking until
   Refresh is pressed.
9. **Why Start is off.** Advanced mode names the box that is not ticked
   (App 3096), Simple mode says nothing (App 2797) (shown).
10. **How far one can go.** Without a default system, a release list or the
    firmware's release, Simple mode stops at the choice (App 2470, 2471) (shown
    for the first), Advanced mode on its last page (App 3090 to 3095). The
    comment at App 1592 says that Next waits for the list.
11. **The smallest card.** 600 MB on the page (App 712), 4 GB for the assistant
    (App 2924).

The same rule written several times without a difference found: whether the
board is needed over MaskROM (App 747 and 2718), the number of steps (App 2804
and both wizards), what is erased (App 2184, 2328, 2332, 2703, 2904;
assistant 139), which files a job needs (App 1032, 1046 to 1185; assistant 323).

## The structure

- **`src/job/`: the job.** Plain TypeScript, no React. `Choices` is what was
  chosen, `World` is what the app knows (lists, drives, the computer).
  `job(choices, world)` answers:

  | Question | Answer |
  |---|---|
  | Which steps are there, and can one go on? | `pages` |
  | What is missing, on which step, with which control? | `missing` |
  | Is Start on, what does it say, why is it off? | `start` |
  | What is erased, in short and exactly? | `erased` |
  | What is downloaded? | `downloads` |
  | What does the last page say, a few rows or all? | `summary` |

  `offered` gives a board's tasks; `choose.ts` says what a choice changes
  besides itself. Texts are message keys with values (`say.ts`), so an
  assistant, a page and a test read the same answer.
- **One module for each step** (board, task, file, storage, options, connect,
  confirm, progress) with a property for how much it shows. Simple and Advanced
  mode are two lists of these steps with other starting choices.
- **The assistant is not a mode.** It fills in the same `Choices` and opens
  the same step.
- **The switch keeps every choice.** What Simple mode has no control for is
  named there (`hiddenChoices`), with a way to Advanced mode; nothing is applied
  or put back in silence.

`missing.ts` has one table, `STOPS`, for difference 10. It goes when both
modes stop in the same places.

## The tests

`test/one-core/` runs the real `App()` in Node, without a screen. It clicks the
choices of about 700 cases (every board, task and mode, and what changes the
answer) and records the pages, reasons, rows, drives, downloads and the started
job in `golden/*.json`. `job.test.ts` asks `src/job` the same; where the model
answers otherwise on purpose, `asPage()` says so.

    npx vitest run test/one-core
    UPDATE_GOLDEN=1 npx vitest run test/one-core/golden.test.ts

Record again only for a change that is wanted, and read the difference.

## The order

Each step leaves the app working and can be released.

1. After `help-and-ai-page` is merged: adapt `app.ts` to its Confirm page,
   record again, read the difference, bring `src/job` in line.
2. `App()` makes `Choices` and `World` from its state and reads `facts`
   instead of its own values. Nothing visible changes.
3. Both wizards take the pages, the reasons, the rows and the question from
   `job()`. This mends 9. The old values go.
4. The state becomes one `Choices` object, changed by `choose.ts` in both
   modes, and Simple mode names the hidden choices. This mends 1, 3, 4 and 8.
   A drive is missing when it is smaller than `driveMin`: this mends 2 and 11.
   The conditions on the mode in `facts.ts` go.
5. What a job writes is planned in a new `run.ts` of the model; `startJob` only carries it
   out. The assistant's downloads and room come from `downloads`: this mends 7.
6. The assistant asks `job()`: "who has to do what now" is `missing`, and
   `taskFacts` gets the release lists. This mends 5.
7. The steps move into a file each, one at a time, first in both
   wizards side by side, then as one wizard with two presets.
8. `STOPS` gets one column (10), and the short text for 6 is written.

1 can put a board out of use until it is installed again, so its small fix
(App 2491: drop a file of another `soc`) need not wait for step 4.
