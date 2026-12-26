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
  /** Its Next button is on; else what is missing, in words for the button, or null where the page itself says it. */
  next: boolean;
  why: Msg | null;
}

const WHY: Partial<Record<Missing['id'], string>> = { 'firmware-file': 's.why.firmwareFile', board: 's.why.board', task: 's.why.task', lists: 'list.why', 'windows-file': 's.why.windows', 'factory-file': 's.why.factory', disk: 's.why.drive', 'sd-drive': 's.why.drive', drive: 's.why.drive',
  armbian: 'why.hybrid.pick', 'armbian-other-board': 'why.local.board', 'armbian-parts': 'why.local.parts' };
function nextWhy(all: Missing[]): Msg | null {
  const first = all.find((x) => WHY[x.id]);
  return first ? m(WHY[first.id]!) : null;
}

export function pages(f: Facts, missing: Missing[]): Page[] {
  const { task } = f;
  const list: Array<[string, StepId[]]> = f.advanced ? [
    ['board', ['board']], ['task', ['task']],
    ...(task === 'windows' ? [['windows', ['file']], ['setup', ['options']]] as Array<[string, StepId[]]> : []),
    ...(task === 'upgrade' ? [['upgrade', ['file', 'options']]] as Array<[string, StepId[]]> : []),
    ...(f.restoreTask ? [['restore', ['file', 'options']]] as Array<[string, StepId[]]> : []),
    ['review', ['storage', 'connect', 'confirm']],
  ] : [['s-board', ['board']], ['s-what', ['task', 'file', 'options']], ['s-ready', ['storage', 'connect']], ['s-confirm', ['confirm']]];
  let open = true;
  return list.map(([id, steps]) => {
    const next = !missing.some((x) => steps.includes(x.step) && stopsNext(x, f.advanced ? 'advanced' : 'simple'));
    const page = { id, steps, open, next, why: next ? null : nextWhy(missing.filter((x) => steps.includes(x.step) && stopsNext(x, f.advanced ? 'advanced' : 'simple'))) };
    open &&= next;
    return page;
  });
}

/** What the last button says. */
export function startLabel(f: Facts): Msg {
  if (!f.advanced) return m('s.start');
  if (f.task === 'partitions') return m('go.read');
  if (f.task === 'usb-drive') return m('s.start');
  const direct = f.task === 'windows' ? !f.hybridSd && (f.onBoard || f.windowsToDrive || f.method === 'host')
    : f.driveTask ? !f.keepSd
      : f.task === 'stick' || (f.onBoard && (f.task === 'uefi' || f.task === 'uefi-keep') && !f.board?.otherUefi);
  return m(direct ? 'go.erase' : 'go.connect');
}
