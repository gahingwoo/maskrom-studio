# One job model for every way to use the app

Simple mode, Advanced mode, the AI assistant and the command line choose and
start the same jobs. The rules for that are in `src/job/`, once.

## Where the copies differed

Found on 0.4.1 (35ce25e) and mended since, in the pages: a Windows file kept
for a board with another chip, a drive that had become too small, an SSH key,
drivers and UEFI settings that went from Advanced to Simple mode without a word,
Armbian's firmware in the assistant's list, what its download gets, and the
drives of the ROCK 4D that nobody listed (`test/choices.test.ts`,
`test/assistant-flow.test.ts`).

Mended by the job model:

1. **What is trimmed from Windows** was chosen twice, once in each mode.
2. **Another board.** Simple mode let go of the card for Armbian and of
   "Windows and Armbian", Advanced mode of neither.
3. **Why a button is off.** Each mode said it for the other's buttons only.
4. **The smallest card** was 600 MB on the page and 4 GB for the assistant.

Left: **how far one can go.** Without a default system, a release list or the
firmware's release, Simple mode stops at the choice, Advanced mode on its last
page (`test/one-core/differences.test.ts`).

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

`missing.ts` has one table, `STOPS`, for that. It goes when both
modes stop in the same places.

## The tests

`test/one-core/` runs the real `App()` in Node, without a screen. It clicks the
choices of about 750 cases (every board, task and mode, and what changes the
answer) and records the pages, reasons, the question before a write, drives,
downloads and the started job in `golden/*.json`. `job.test.ts` asks `src/job` the same; where the model
answers otherwise on purpose, `asPage()` says so.

    npx vitest run test/one-core
    UPDATE_GOLDEN=1 npx vitest run test/one-core/golden.test.ts

Record again only for a change that is wanted, and read the difference.

It runs our own components too, so a control may move into another file.

## The order

1. Done: the model and its tests.
2. Done: the page is made of the model. `use-job.ts` holds the one `Choices`,
   `use-run.ts` does the job, `steps/` has a file for each step, and both modes
   are a list of steps in `steps/pages.tsx`. It was one step, because the state
   cannot be half in the old page.
3. `STOPS` gets one column.
4. The assistant asks the model for "who has to do what now" and for its
   downloads.
