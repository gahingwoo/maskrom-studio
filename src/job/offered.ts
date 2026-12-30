// Which tasks a board has, and which of them can be chosen now. Simple mode
// shows the ones a person without a serial cable needs; the rest are shown in
// Advanced mode.

import { feature, shown, type FeatureId } from '../shared/features';
import { firmwareTargets, type WoaBoard } from '../woa/boards';
import { simpleBoards, simpleTasks, type SimpleTask } from '../woa/simple-mode';
import { facts, here } from './facts';
import type { Choices, Task, World } from './types';

/** As Simple mode shows them. */
const ORDER: SimpleTask[] = ['windows', 'armbian', 'uefi', 'uefi-keep', 'uefi-sd', 'upgrade', 'factory', 'usb-drive', 'factory-card'];

/** The features a task stands for: it is there while one of them is. */
const FEATURE_OF: Record<Task, FeatureId[]> = {
  windows: ['windows-emmc', 'windows-built', 'windows-drive', 'windows-armbian'], stick: ['winpe-stick'], uefi: ['firmware'], 'uefi-keep': ['firmware-keep'], upgrade: ['upgrade'], 'uefi-sd': ['firmware-card'],
  settings: ['settings'], 'usb-drive': ['usb-drive'], partitions: ['partitions'], armbian: ['armbian', 'armbian-keep', 'armbian-card'], 'add-armbian': ['add-armbian'], factory: ['factory'], 'factory-card': ['factory-card'],
};
const TRIED: FeatureId[] = ['factory', 'partitions', 'add-armbian'];

export interface Offer { task: Task; on: boolean }

export function offered(c: Choices, w: World): Offer[] {
  const f = facts(c, w);
  const b = f.board;
  if (!b) return [];
  /** One of these is there for the person: open, or closed and saying why. A test build does not show what nobody may try yet. */
  const has = (...ids: FeatureId[]) => ids.some((id) => { const s = feature(id, b.id, here(w)); return shown(s) && !(w.rockusb?.test === 'build' && s.state === 'closed' && TRIED.includes(id)); });
  if (!f.advanced && !b.more && !simpleBoards(w.releases).includes(b.id)) return [];
  if (!f.advanced) return ORDER.filter((x) => simpleTasks(b).includes(x) && has(...FEATURE_OF[x])).map((task) => ({ task, on: task === 'windows' ? !f.otherMissing : task !== 'usb-drive' || f.driveOpen }));
  const cable = !f.onBoard;
  const list: Array<[Task, boolean]> = [
    ['windows', !(f.onBoard && !b.emmc) && !f.otherMissing],
    ['stick', cable],
    ...firmwareTargets(b).map((x): [Task, boolean] => [x.id as Task, true]),
    ['upgrade', cable],
    ...(f.cardFirmware ? [['uefi-sd', cable] as [Task, boolean]] : []),
    ['settings', cable],
    ['usb-drive', cable && f.driveOpen],
    ['partitions', cable],
    ['armbian', cable],
    ['add-armbian', cable],
    ['factory', cable],
    ['factory-card', cable],
  ];
  return list.filter(([task]) => has(...FEATURE_OF[task])).map(([task, on]) => ({ task, on }));
}

/** The task is one of the board's in this mode; `now`: and can be chosen now. */
export const hasTask = (c: Choices, w: World, b: WoaBoard, task: Task, now = false): boolean => offered({ ...c, board: b.id }, w).some((x) => x.task === task && (x.on || !now));
