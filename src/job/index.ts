// The job: everything a page, the assistant or the command line asks about
// what was chosen, answered in one place (docs/dev/one-core.md).
//
//   const j = job(choices, world);
//   j.pages, j.missing     the steps, and what still has to be done on which of them
//   j.start                the last button: on or off, what it says, and why it is off
//   j.erased, j.downloads  what is erased and what is downloaded
//   j.question             the question before the write; j.summary its rows, a few or all

import { downloads } from './downloads';
import { question } from './confirm';
import { beforeStart, erasedExactly, erasedShort } from './erased';
import { facts } from './facts';
import { missing } from './missing';
import { pages, startLabel } from './steps';
import { fullSummary, shortSummary } from './summary';
import type { Choices, World } from './types';

export type Job = ReturnType<typeof job>;
export function job(c: Choices, w: World) {
  const f = facts(c, w);
  const todo = missing(c, w, f);
  return {
    facts: f, missing: todo, pages: pages(f, todo),
    start: { on: todo.length === 0, label: startLabel(f), why: todo[0]?.say ?? null },
    erased: { short: erasedShort(c, w, f), exactly: erasedExactly(c, w, f), note: beforeStart(c, w, f),
      /** Whether it is yes, no, or known only once the board was read. */
      sure: f.installsOrUpdates ? 'depends' as const : f.erases ? 'yes' as const : 'no' as const },
    /** The question before the write, as far as it can be told before the board was read; confirm.ts question() has it afterwards. */
    question: question(c, w, f),
    downloads: downloads(c, f),
    summary: { short: shortSummary(c, w, f), full: fullSummary(c, w, f) },
  };
}

export { facts, here, type Facts } from './facts';
export { featureName, offLine, offWords, type OffWords } from './off';
export { question, type Question } from './confirm';
export type { BoardRead } from './board-read';
export { say, m, type Msg, type Speaker, type Text } from './say';
export type { Missing, MissingId } from './missing';
export { moreBoards } from './more';
export { offered } from './offered';
export * from './choose';
export { NOTHING_KNOWN, type Choices, type Mode, type StepId, type Task, type World } from './types';
