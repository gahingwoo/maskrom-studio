// Which tasks a board has, and which of them can be chosen now. Simple mode
// shows the ones a person without a serial cable needs; the rest are shown in
// Advanced mode.

import { maskromOff } from '../shared/maskrom-host';
import { driveBoard } from '../usbdisk/drive';
import { armbianKeepsFirmware, armbianTargets } from '../woa/armbian-alone';
import { firmwareTargets, hasUefi, hasWindows, type WoaBoard } from '../woa/boards';
import { simpleBoards, simpleTasks, type SimpleTask } from '../woa/simple-mode';
import { facts } from './facts';
import type { Choices, Task, World } from './types';

/** As Simple mode shows them. */
const ORDER: SimpleTask[] = ['windows', 'armbian', 'uefi', 'uefi-keep', 'upgrade', 'factory', 'usb-drive', 'factory-card'];

export interface Offer { task: Task; on: boolean }

export function offered(c: Choices, w: World): Offer[] {
  const f = facts(c, w);
  const b = f.board;
  if (!b) return [];
  // A test build does not show what nobody may try yet.
  const shown = (fn: 'factory' | 'partitions' | 'add-armbian') => !(w.rockusb?.test === 'build' && maskromOff(w.platform, fn, b.id, 'build', f.gate.open));
  const factory = !!b.emmc && !!b.factoryPage && shown('factory');
  if (!f.advanced && !simpleBoards(w.releases).includes(b.id)) return [];
  if (!f.advanced) return ORDER.filter((x) => simpleTasks(b).includes(x) && (x !== 'factory' || factory)).map((task) => ({ task, on: task === 'windows' ? !f.otherMissing : task !== 'usb-drive' || f.driveOpen }));
  const cable = !f.onBoard;
  const list: Array<[Task, boolean, boolean]> = [
    ['windows', hasWindows(b), !(f.onBoard && !b.emmc) && !f.otherMissing],
    ['stick', hasUefi(b) && !!b.emmc, cable],
    ...firmwareTargets(b).map((x): [Task, boolean, boolean] => [x.id as Task, true, true]),
    ['upgrade', b.firmwareStorage === 'emmc', cable],
    ['uefi-sd', hasUefi(b) && !!f.cardFirmware, cable],
    ['settings', hasUefi(b), cable],
    ['usb-drive', driveBoard(b.id), cable && f.driveOpen],
    ['partitions', shown('partitions'), cable],
    ['armbian', armbianTargets(b).length > 0, cable],
    // Both on one eMMC, and the firmware starts Armbian from its slot: the TaishanPi 3M.
    ['add-armbian', b.hybrid === 'one-emmc' && armbianKeepsFirmware(b) && shown('add-armbian'), cable],
    ['factory', factory, cable],
    ['factory-card', armbianTargets(b).length > 0 && !!b.factoryCard, cable],
  ];
  return list.filter(([, there]) => there).map(([task, , on]) => ({ task, on }));
}

/** The task is one of the board's in this mode; `now`: and can be chosen now. */
export const hasTask = (c: Choices, w: World, b: WoaBoard, task: Task, now = false): boolean => offered({ ...c, board: b.id }, w).some((x) => x.task === task && (x.on || !now));
