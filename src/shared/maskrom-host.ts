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
// gives out no loader and starts no helper. A test build opens
// TEST_BUILD_OPEN; MASKROM_STUDIO_ROCKUSB_TEST=1, for developers, all of it.
// What does not use MaskROM (cards, drives, downloads, Windows built onto a
// drive) is not touched.

import type { BoardId } from '../woa/boards';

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
  'factory',
] as const;
export type MaskromFunction = typeof MASKROM_FUNCTIONS[number];

type Open = Record<MaskromFunction, readonly BoardId[]>;

/** What is open on Windows, for this very board. A board with the same chip is another board. */
export const WINDOWS_OPEN: Open = {
  'windows-emmc': ['tspi3m'],
  'windows-built': [], 'windows-armbian': [], firmware: [], 'firmware-keep': [], upgrade: [], settings: [], armbian: [], factory: [],
  // TaishanPi 3M, 2026-12-23: Armbian vendor 6.1.172 behind edk2-rk3576 0.6.2.
  'armbian-keep': ['tspi3m'],
};

const RK3576_BOARDS: readonly BoardId[] = ['tspi3m', 'cm5io', 'rock4d'];
/** What a test build opens. The factory image is not in it before its own run with a real update.img. */
export const TEST_BUILD_OPEN: Open = {
  'windows-emmc': [...RK3576_BOARDS, 'tspi1m', 'tspi4m'], 'windows-built': [...RK3576_BOARDS, 'tspi1m', 'tspi4m'], 'windows-armbian': RK3576_BOARDS,
  firmware: [...RK3576_BOARDS, 'tspi1m', 'tspi4m'], 'firmware-keep': [...RK3576_BOARDS, 'tspi1m', 'tspi4m'],
  upgrade: RK3576_BOARDS, settings: RK3576_BOARDS, armbian: RK3576_BOARDS, 'armbian-keep': RK3576_BOARDS, factory: [],
};

/** `build`: a test build for the people with the boards; `dev`: everything on every board; null: neither. */
export type TestMode = 'build' | 'dev' | null;

/** Whether a function is refused on this computer. */
export function maskromOff(platform: string, fn: MaskromFunction, board: BoardId, test: TestMode = null, open: Open = WINDOWS_OPEN): boolean {
  if (platform !== 'win32' || test === 'dev') return false;
  return !open[fn].includes(board) && !(test === 'build' && TEST_BUILD_OPEN[fn].includes(board));
}

/** Whether nothing at all is open for a board, for the main process, which does not know the function. */
export const maskromAllOff = (platform: string, board: BoardId, test: TestMode = null, open: Open = WINDOWS_OPEN): boolean =>
  MASKROM_FUNCTIONS.every((f) => maskromOff(platform, f, board, test, open));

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
    case 'upgrade': case 'settings': case 'factory': return j.task;
    default: return 'firmware';
  }
}

/** For the main process and the log; the page names the board (maskrom.off). */
export const MASKROM_OFF = 'This is not available over MaskROM on Windows for this board yet. Use Linux or macOS.';

/** The firmware writes that edk2-webflash (flash.gahingwoo.com) has too, in Chrome or Edge on Linux and macOS. */
export const onWebflash = (fn: MaskromFunction, webflash: boolean): boolean => webflash && (fn === 'firmware' || fn === 'firmware-keep');
