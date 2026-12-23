// The steps of a job, as today's pages group them, and whether each lets the
// person go on. Simple mode puts the task, the file and the options on one
// page and has one for connecting the board; Advanced mode has a page for
// the file and one for the options, and connects on its last page.

import type { Facts } from './facts';
import { stopsNext, type Missing } from './missing';
import { m, type Msg } from './say';
import type { StepId } from './types';

export interface Page {
  /** The page's id in the wizard. */
  id: string;
  steps: StepId[];
  /** It can be opened: nothing before it is missing. */
  open: boolean;
  /** Its Next button is on. */
  next: boolean;
}

export function pages(f: Facts, missing: Missing[]): Page[] {
  const { task } = f;
  const list: Array<[string, StepId[]]> = f.advanced ? [
    ['board', ['board']], ['task', ['task']],
    ...(task === 'windows' ? [['windows', ['file']], ['setup', ['options']]] as Array<[string, StepId[]]> : []),
    ...(task === 'upgrade' ? [['upgrade', ['file', 'options']]] as Array<[string, StepId[]]> : []),
    ...(f.restoreTask ? [['restore', ['file', 'options']]] as Array<[string, StepId[]]> : []),
    ['review', ['storage', 'connect', 'confirm']],
  ] : [['s-board', ['board']], ['s-what', ['task', 'file', 'options']], ['s-ready', ['connect']], ['s-confirm', ['storage', 'confirm']]];
  let open = true;
  return list.map(([id, steps]) => {
    const next = !missing.some((x) => steps.includes(x.step) && stopsNext(x, f.advanced ? 'advanced' : 'simple'));
    const page = { id, steps, open, next };
    open &&= next;
    return page;
  });
}

/** What the last button says. */
export function startLabel(f: Facts): Msg {
  if (!f.advanced) return m('s.start');
  if (f.task === 'partitions') return m('go.read');
  const direct = f.task === 'windows' ? !f.hybridSd && (f.onBoard || f.windowsToDrive || f.method === 'host')
    : f.driveTask ? !f.keepSd
      : f.task === 'stick' || (f.onBoard && (f.task === 'uefi' || f.task === 'uefi-keep') && !f.board?.otherUefi);
  return m(direct ? 'go.erase' : 'go.connect');
}
