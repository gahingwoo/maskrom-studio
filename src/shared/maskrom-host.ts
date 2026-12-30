// Where this app can write a board over MaskROM, by system, function and
// board.
//
// On Linux and macOS everything works (WebUSB). On Windows WebUSB does not:
// on the PCs tried, the board was found and opened, but every control
// transfer to it failed, and why is not known. There the board is reached
// through Rockchip's own Rockusb driver (src/rockusb). A function is opened
// for a board in WINDOWS_OPEN, one board at a time, not for others with the
// same chip; until then it is refused, in the
// page before anything is downloaded and in the main process, which then
// gives out no loader and starts no helper. The release catalog can open more
// and close again what is open (windowsGate). A test build opens
// TEST_BUILD_OPEN; MASKROM_STUDIO_ROCKUSB_TEST=1, for developers, all of it.
// The question itself is shared/features.ts feature(), which takes this in.
// What does not use MaskROM (cards, drives, downloads, Windows built onto a
// drive) is not touched.

import { WOA_BOARDS, type BoardId } from '../woa/boards';
import { compareVersions } from './update';

export const MASKROM_FUNCTIONS = [
  /** Windows staged onto the eMMC; the board installs it. */
  'windows-emmc',
  /** Windows built on this PC with DISM into a virtual disk, and that onto the eMMC. */
  'windows-built',
  /** Windows on the eMMC with Armbian beside it, or the board's firmware read first for Armbian on a card. */
  'windows-armbian',
  'firmware', 'firmware-keep', 'upgrade', 'settings',
  /** Armbian's own image over the whole eMMC. */
  'armbian',
  /** Armbian with the UEFI firmware kept. */
  'armbian-keep',
  /** An update.img over the whole eMMC. */
  'factory',
  /**
   * Not a job but a state: a board in Rockchip's Loader mode is sent to MaskROM mode for a job that is open
   * (maskrom/loader-mode.ts). Where it is closed the board has to be put into MaskROM mode by hand.
   */
  'loader-mode',
  /** The Partitions page: reading as well as writing. */
  'partitions',
  /** The request that opens the eMMC as a USB drive, and the firmware before it where the board's does not take it. */
  'usb-drive',
  /** Armbian beside an installed Windows, over the board's own USB disk mode: not MaskROM, but opened on Windows in the same way. */
  'add-armbian',
] as const;
export type MaskromFunction = typeof MASKROM_FUNCTIONS[number];

type Open = Record<MaskromFunction, readonly BoardId[]>;

/** What is open on Windows, for this very board. A board with the same chip is another board. */
export const WINDOWS_OPEN: Open = {
  'windows-emmc': ['tspi3m'],
  'windows-built': [], 'windows-armbian': [], firmware: [], 'firmware-keep': [], upgrade: [], settings: [], armbian: [], factory: [], partitions: [], 'usb-drive': [],
  // TaishanPi 3M, 2026-12-23: Armbian vendor 6.1.172 behind edk2-rk3576 0.6.2.
  'armbian-keep': ['tspi3m'],
  'loader-mode': [], 'add-armbian': [],
};

const RK3576_BOARDS: readonly BoardId[] = ['tspi3m', 'cm5io', 'rock4d'];
const LCKFB_BOARDS: readonly BoardId[] = ['tspi3m', 'tspi4m', 'tspi1m'];
/** What a test build opens. Writing an update.img and the Partitions page are for the TaishanPi boards, whose maker tries them; Loader mode is opened by the catalog alone. */
export const TEST_BUILD_OPEN: Open = {
  'windows-emmc': [...RK3576_BOARDS, 'tspi1m', 'tspi4m', 'opi5pro'], 'windows-built': [...RK3576_BOARDS, 'tspi1m', 'tspi4m'], 'windows-armbian': [...RK3576_BOARDS, 'tspi4m'],
  firmware: [...RK3576_BOARDS, 'tspi1m', 'tspi4m', 'opi5pro'], 'firmware-keep': [...RK3576_BOARDS, 'tspi1m', 'tspi4m', 'opi5pro'],
  upgrade: RK3576_BOARDS, settings: RK3576_BOARDS, armbian: [...RK3576_BOARDS, 'tspi4m', 'opi5pro'], 'armbian-keep': RK3576_BOARDS, factory: LCKFB_BOARDS, partitions: LCKFB_BOARDS, 'loader-mode': [], 'usb-drive': RK3576_BOARDS, 'add-armbian': ['tspi3m'],
};

/** `build`: a test build for the people with the boards; `dev`: everything on every board; null: neither. */
export type TestMode = 'build' | 'dev' | null;

/** Whether a function is refused on this computer. */
export function maskromOff(platform: string, fn: MaskromFunction, board: BoardId, test: TestMode = null, open: Open = WINDOWS_OPEN): boolean {
  if (platform !== 'win32' || test === 'dev') return false;
  return !open[fn].includes(board) && !(test === 'build' && TEST_BUILD_OPEN[fn].includes(board));
}

export interface Closed { fn: MaskromFunction; board: BoardId; /** For the page, as plain text. */ reason: { en: string; 'zh-CN': string } | null; /** The first version that has it. */ fixedIn?: string }
/** `open`: what is open now, all in all; `closed`: what the catalog closed, and why. */
export interface WindowsGate { open: Open; closed: Closed[] }

export const BUILT_IN_GATE: WindowsGate = { open: WINDOWS_OPEN, closed: [] };
const MAX_REASON = 160;

const isFunction = (x: unknown): x is MaskromFunction => (MASKROM_FUNCTIONS as readonly unknown[]).includes(x);
const isBoard = (x: unknown): x is BoardId => WOA_BOARDS.some((b) => b.id === x);
const record = (x: unknown): Record<string, unknown> => (x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {});
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

/** One line without control or direction characters, not longer than MAX_REASON. */
export const oneLine = (x: unknown): string => (typeof x === 'string' ? [...x.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()].slice(0, MAX_REASON).join('') : '');

/**
 * What the catalog says (catalog/windows-maskrom.json) on top of WINDOWS_OPEN, which is the minimum:
 *   open:   { function: [boards] }
 *   closed: [{ function, board, reason: { en, "zh-CN" }, fixedIn? }], which wins over both; with fixedIn only
 *           for versions of the app before that one.
 * Functions and boards this version does not know are ignored. A closed entry counts with a bad reason too.
 */
export function windowsGate(raw: unknown, version: string): WindowsGate {
  const r = record(raw);
  const closed = list(r.closed).map(record).flatMap((c): Closed[] => {
    if (!isFunction(c.function) || !isBoard(c.board)) return [];
    if (typeof c.fixedIn === 'string' && VERSION.test(c.fixedIn) && compareVersions(version, c.fixedIn) >= 0) return [];
    const en = oneLine(record(c.reason).en), zh = oneLine(record(c.reason)['zh-CN']);
    return [{ fn: c.function, board: c.board, reason: en || zh ? { en: en || zh, 'zh-CN': zh || en } : null, ...(typeof c.fixedIn === 'string' && VERSION.test(c.fixedIn) ? { fixedIn: c.fixedIn } : {}) }];
  });
  const more = record(r.open);
  const open = Object.fromEntries(MASKROM_FUNCTIONS.map((fn) => {
    const boards = new Set<BoardId>([...WINDOWS_OPEN[fn], ...(Object.hasOwn(more, fn) ? list(more[fn]).filter(isBoard) : [])]);
    for (const c of closed) if (c.fn === fn) boards.delete(c.board);
    return [fn, [...boards]];
  })) as unknown as Open;
  return { open, closed };
}

/** What is wrong with catalog/windows-maskrom.json. The app ignores what it does not know; the one file it comes from must not have it. */
export function gateProblems(raw: unknown): string[] {
  const r = record(raw);
  const out: string[] = [];
  if (Object.keys(r).sort().join() !== 'closed,open' || !Array.isArray(r.closed)) out.push('it must have "open" (an object) and "closed" (a list), and nothing else');
  for (const [fn, boards] of Object.entries(record(r.open))) {
    if (!isFunction(fn)) out.push(`open: no function "${fn}"`);
    if (!Array.isArray(boards)) out.push(`open: ${fn} is not a list of boards`);
    for (const b of list(boards)) if (!isBoard(b)) out.push(`open: no board "${String(b)}"`);
  }
  list(r.closed).map(record).forEach((c, i) => {
    const at = `closed ${i + 1}`;
    for (const k of Object.keys(c)) if (!['function', 'board', 'reason', 'fixedIn'].includes(k)) out.push(`${at}: "${k}" is not known`);
    if (!isFunction(c.function)) out.push(`${at}: no function "${String(c.function)}"`);
    if (!isBoard(c.board)) out.push(`${at}: no board "${String(c.board)}"`);
    if (c.fixedIn !== undefined && !(typeof c.fixedIn === 'string' && VERSION.test(c.fixedIn))) out.push(`${at}: fixedIn is not a version`);
    for (const l of ['en', 'zh-CN']) {
      const text = record(c.reason)[l];
      if (typeof text !== 'string' || !text || oneLine(text) !== text) out.push(`${at}: the reason in ${l} must be one line of 1 to ${MAX_REASON} characters`);
    }
  });
  return out;
}

export interface HostJob {
  task: string;
  /** The app runs on the board itself. */
  onBoard: boolean;
  /** Written to a card or drive of this computer: Armbian or the SD card firmware ... */
  toDrive: boolean;
  /** ... or Windows. */
  windowsToDrive: boolean;
  /** Written to a card or drive, but the board's firmware is read or set over MaskROM first (Armbian next to Windows). */
  boardFirst: boolean;
  /** Armbian next to Windows. */
  hybrid?: boolean;
  /** Windows built on this PC instead of installed by the board. */
  built?: boolean;
  /** Armbian with the UEFI firmware kept. */
  keep?: boolean;
}

/** The MaskROM function a job needs, in part or whole; null when it needs none. */
export function maskromFunction(j: HostJob): MaskromFunction | null {
  if (j.onBoard || j.task === 'stick') return null;
  if (!j.boardFirst && (j.toDrive || j.windowsToDrive)) return null;
  switch (j.task) {
    case 'windows': return j.hybrid ? 'windows-armbian' : j.built ? 'windows-built' : 'windows-emmc';
    case 'armbian': return j.boardFirst || j.keep ? 'armbian-keep' : 'armbian';
    case 'uefi-keep': return 'firmware-keep';
    case 'upgrade': case 'settings': case 'factory': case 'partitions': case 'usb-drive': case 'add-armbian': return j.task;
    default: return 'firmware';
  }
}

/** For the main process and the log; the page names the board (maskrom.off). */
export const MASKROM_OFF = 'This is not available over MaskROM on Windows for this board yet. Use Linux or macOS.';

/** The firmware writes that edk2-webflash (flash.gahingwoo.com) has too, in Chrome or Edge on Linux and macOS. */
export const onWebflash = (fn: MaskromFunction, webflash: boolean): boolean => webflash && (fn === 'firmware' || fn === 'firmware-keep');
