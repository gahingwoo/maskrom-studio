// What an assistant is told about a board's tasks before anything is chosen,
// from the same tables as the pages: whether a task is open on this computer
// (maskrom-host.ts), what the person has to choose, and where it writes.
import { armbianKeepOffered, armbianTargets } from '../woa/armbian-alone';
import { woaBoard, type WoaBoard, type BoardId } from '../woa/boards';
import { simpleTasks, simpleWindowsTarget, type SimpleTask } from '../woa/simple-mode';
import { maskromFunction, maskromOff, type MaskromFunction, type TestMode, type WindowsGate } from '../shared/maskrom-host';
import type { Target } from '../shared/targets';

export interface TaskFacts {
  /** What it uses the board for over MaskROM; null: only a card or drive of this computer is written. */
  fn: MaskromFunction | null;
  storage: 'emmc' | 'spinor' | 'drive';
  needs: Array<'windows_file' | 'factory_file' | 'drive'>;
}

/** The task as Simple mode does it, Windows alone; null when Simple mode does not have it for the board. `keeps`: the board's firmware can start Armbian, so it stays. */
export function taskFacts(b: WoaBoard, task: SimpleTask, keeps = true): TaskFacts | null {
  if (!simpleTasks(b).includes(task)) return null;
  const target = simpleWindowsTarget(b);
  const to = armbianTargets(b)[0] ?? 'emmc';
  const toDrive = (task === 'armbian' && to === 'drive') || task === 'factory-card';
  const windowsToDrive = task === 'windows' && target !== 'emmc';
  const keep = task === 'armbian' && keeps && armbianKeepOffered(b, to);
  return {
    fn: maskromFunction({ task, onBoard: false, toDrive, windowsToDrive, boardFirst: toDrive && keep, keep }),
    storage: toDrive || windowsToDrive ? 'drive' : b.firmwareStorage === 'spinor' ? 'spinor' : 'emmc',
    needs: [...(task === 'windows' ? ['windows_file' as const] : []), ...(task === 'factory' || task === 'factory-card' ? ['factory_file' as const] : []), ...(toDrive || windowsToDrive ? ['drive' as const] : [])],
  };
}

/** Open on this computer, by the same list as the pages and the main process. `rockusb`: null on Windows on Arm, where there is no way to a board. */
export function openHere(b: WoaBoard, f: TaskFacts, platform: string, rockusb: { test: TestMode } | null, gate: WindowsGate): boolean {
  if (!f.fn) return true;
  return !(platform === 'win32' && !rockusb) && !maskromOff(platform, f.fn, b.id, rockusb?.test, gate.open);
}

/** The drives an assistant hears of: removable cards and USB drives the page could choose. A fixed disk the page lists with a warning is left out. */
export function namedDrives(targets: Target[]): Target[] {
  return targets.filter((x) => !x.disabled && !x.internal && x.kind !== 'disk');
}

/** Short, the same for the same text; no secret. For drive ids and for noticing that a plan is not the same any more. */
export function digestOf(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0');
}

/** New at every start: an id of an earlier run names nothing. */
const RUN = Math.random().toString(36);
/** Another drive in the same place is another id, and so is the same one taken out and put back (shared/drive-id.ts). */
export const driveId = (x: Target): string => `d${digestOf(JSON.stringify([RUN, x.device, x.description, x.size, x.id ?? null]))}`;

/** A Rockchip device in flashing mode by its USB product ID: the chip, and the boards that have it. */
export function chipBoards(boards: BoardId[], pid: number): { chip: string; boards: WoaBoard[] } | null {
  const all = boards.map((x) => woaBoard(x)!).filter((b) => b.maskromPid === pid);
  return all.length ? { chip: all[0].soc, boards: all } : null;
}
