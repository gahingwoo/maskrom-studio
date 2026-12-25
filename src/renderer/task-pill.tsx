// The work that goes on while another page is in front: one label in the bar, between the mark and the menus, that says
// what runs and how far it is, turns into a warning when the person is needed, and leads back. App.tsx says what there is;
// nothing here starts, stops or answers anything.
import { useRef, useState } from 'react';
import { Dropdown, DropdownItem, DropdownList, Label, Spinner } from '@patternfly/react-core';
import type { T } from '../shared/i18n';
import { useI18n } from './i18n';
import type { Updates } from './updates';
import { waitsForHand } from './usb-say';
import type { Run } from './use-run';

/** `needs`: nothing goes on until the person does something. */
export type TaskState = 'runs' | 'needs' | 'done' | 'failed';
export interface TaskNow {
  id: 'run' | 'tool' | 'update';
  state: TaskState;
  /** "Writing", or the name of the work when it has no measure. */
  words: string;
  percent: number | null;
  open: () => void;
}
/** What the pages "Partitions" and "Repair Windows" tell of themselves. */
export interface ToolNow {
  busy: boolean;
  /** The board is open and waits: the page has to be finished there. */
  open?: boolean;
  needs?: boolean; writing?: boolean; percent?: number | null;
  /** The last thing done there, a new object each time. */
  ended?: { ok: boolean } | null;
}
export const NO_TOOL: ToolNow = { busy: false };

const percentOf = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.max(0, Math.min(100, Math.floor(n))));

/** The bars of a run by what is done while they move. */
const WORK: Record<string, string> = { write: 'write', sd: 'write', check: 'check', fw: 'get', winpe: 'get', img: 'get', armbian: 'get', sdget: 'get', image: 'prepare', extras: 'prepare', build: 'prepare' };
/** The same by what the app reports of a bar that does several things, one after the other. */
const DOING: Partial<Record<NonNullable<Run['stages'][number]['doing']>, string>> = { download: 'get', decompress: 'prepare', verify: 'check', write: 'write' };
/** `local`: Armbian comes from a file of this computer and is not downloaded. */
export function runNow(run: Run, task: string | null, t: T, open: () => void, local = false): TaskNow {
  if (run.result) return { id: 'run', state: run.result.ok ? 'done' : 'failed', words: '', percent: null, open };
  const at = run.stages.find((s) => s.percent !== 100), kind = !at ? undefined : local && (at.id === 'img' || at.id === 'armbian' || at.id === 'sdget') ? 'prepare' : (at.doing && DOING[at.doing]) ?? WORK[at.id], percent = percentOf(at?.percent);
  const needs = !!(run.confirm || run.settings || run.usb?.code || run.usb?.retry !== undefined || run.usb?.back || waitsForHand(run.usb) || (run.drive && run.drive.state !== 'wait'));
  const name = t(task === 'windows' || task === 'armbian' ? `pill.${task}` : 'pill.job');
  return { id: 'run', state: needs ? 'needs' : 'runs', words: kind && percent !== null ? t(`pill.${kind}`) : name, percent: kind ? percent : null, open };
}
export const toolNow = (x: ToolNow, name: string, t: T, open: () => void): TaskNow => ({
  id: 'tool', open, percent: x.busy ? percentOf(x.percent) : null, words: x.busy && x.writing ? t('pill.write') : name,
  state: x.needs ? 'needs' : x.busy ? 'runs' : x.ended ? (x.ended.ok ? 'done' : 'failed') : x.open ? 'needs' : 'runs' });
export const updateNow = (u: Updates, t: T, open: () => void): TaskNow => ({
  id: 'update', open, state: u.busy ? 'runs' : u.result?.ok ? 'done' : 'failed', words: t(u.stage === 'download' ? 'pill.get' : 'pill.update'),
  percent: u.busy && u.stage === 'download' && u.progress?.total ? percentOf((u.progress.bytes * 100) / u.progress.total) : null });

/** What is said of one: the same in the label and in the list. */
const textOf = (x: TaskNow, t: T): string => (x.state === 'runs' ? x.words : t(`pill.${x.state}`));

/** How far, as a ring; without a measure PatternFly's spinner. */
function Ring({ percent }: { percent: number | null }) {
  if (percent === null) return <Spinner isInline aria-hidden />;
  const round = 2 * Math.PI * 6;
  return (
    <svg className="task-ring" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="6" /><circle className="task-ring-done" cx="8" cy="8" r="6" strokeDasharray={round} strokeDashoffset={round * (1 - percent / 100)} transform="rotate(-90 8 8)" />
    </svg>
  );
}

export function TaskPill({ tasks }: { tasks: TaskNow[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement | null>(null);
  const one = tasks.length === 1 ? tasks[0] : null;
  // Of several the one that needs the person counts most, then one that failed.
  const state: TaskState = (['needs', 'failed', 'runs', 'done'] as const).find((s) => tasks.some((x) => x.state === s)) ?? 'runs';
  // Said once for each turn: that it goes on, that the person is needed, how it ended. Never the numbers.
  const said = tasks.map((x) => (x.state === 'runs' ? x.id === 'update' ? t('pill.update') : t('pill.goes') : t(`pill.${x.state}`))).join(' ');
  const text = !tasks.length ? '' : one ? textOf(one, t) : state === 'runs' || state === 'done' ? t('pill.several', { n: tasks.length }) : t(`pill.${state}`);
  const percent = one?.state === 'runs' ? one.percent : null;
  const label = (
    <Label className={`task-pill${percent === null ? '' : ' task-pill-percent'}`} isClickable {...(state === 'runs' ? { variant: 'outline' as const, icon: <Ring percent={percent} /> } : { status: state === 'needs' ? 'warning' as const : state === 'done' ? 'success' as const : 'danger' as const })}
      render={({ className, content, componentRef }) => (
        <button type="button" id="task-pill" className={className} title={t('pill.open')} aria-label={`${text}${percent === null ? '' : ` ${percent}%`}. ${t('pill.open')}`} {...(one ? {} : { 'aria-expanded': open, 'aria-haspopup': 'menu' as const })}
          ref={(el) => { toggle.current = el; if (typeof componentRef === 'function') componentRef(el); else if (componentRef) componentRef.current = el; }}
          onClick={() => { if (one) one.open(); else setOpen(!open); }}>{content}</button>
      )}>
      <span className="task-words">{text}</span>{percent === null ? null : <span className="task-number">{`${percent}%`}</span>}
    </Label>
  );
  return (
    <>
      <span className="pf-v6-screen-reader" role="status" id="task-said">{said}</span>
      {!tasks.length ? null : one ? label : (
        <Dropdown isOpen={open} onOpenChange={setOpen} onSelect={() => setOpen(false)} toggle={{ toggleNode: label, toggleRef: toggle }}>
          <DropdownList>
            {tasks.map((x) => <DropdownItem key={x.id} id={`task-${x.id}`} onClick={x.open}>{`${x.state === 'runs' ? x.words : `${t(`pill.name.${x.id}`)}: ${t(`pill.${x.state}`)}`}${x.state === 'runs' && x.percent !== null ? ` ${x.percent}%` : ''}`}</DropdownItem>)}
          </DropdownList>
        </Dropdown>
      )}
    </>
  );
}
