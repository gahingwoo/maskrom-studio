// Where this app can write a board over MaskROM, by system, function and chip.
//
// On Linux and macOS everything works (WebUSB). On Windows WebUSB does not:
// on the PCs tried, the board was found and opened, but every control
// transfer to it failed, and why is not known. There the board is reached
// through Rockchip's own Rockusb driver (src/rockusb). A function is opened
// for a chip in WINDOWS_OPEN once it was run on that board from a Windows
// PC; until then it is refused, in the page before anything is downloaded
// and in the main process, which then gives out no loader and starts no
// helper. A test build opens the RK3576 only; MASKROM_STUDIO_ROCKUSB_TEST=1,
// for developers, opens all of it.
// What does not use MaskROM (cards, drives, downloads, Windows built onto a
// drive) is not touched.

export type Soc = 'RK3576' | 'RK3566' | 'RK3588';

export const MASKROM_FUNCTIONS = [
  /** Windows staged, or built on this PC, onto the eMMC. */
  'windows-emmc',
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

/** What was run on a real board from a Windows PC. Nothing yet. */
export const WINDOWS_OPEN: Record<MaskromFunction, readonly Soc[]> = {
  'windows-emmc': [], 'windows-armbian': [], firmware: [], 'firmware-keep': [], upgrade: [], settings: [], armbian: [], 'armbian-keep': [], factory: [],
};

type Open = typeof WINDOWS_OPEN;

/** Every chip, for the developers' test mode. */
export const ALL_SOCS: readonly Soc[] = ['RK3576', 'RK3566', 'RK3588'];
/** What a test build opens. */
export const TEST_BUILD_SOCS: readonly Soc[] = ['RK3576'];

/** Whether a function is refused on this computer; `test`: the chips the test mode opens. */
export function maskromOff(platform: string, fn: MaskromFunction, soc: string, test: readonly string[] = [], open: Open = WINDOWS_OPEN): boolean {
  if (platform !== 'win32') return false;
  return !test.includes(soc) && !(open[fn] as readonly string[]).includes(soc);
}

/** Whether nothing at all is open for a chip, for the main process, which does not know the function. */
export const maskromAllOff = (platform: string, soc: string, test: readonly string[] = [], open: Open = WINDOWS_OPEN): boolean =>
  MASKROM_FUNCTIONS.every((f) => maskromOff(platform, f, soc, test, open));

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
  /** Armbian with the UEFI firmware kept. */
  keep?: boolean;
}

/** The MaskROM function a job needs, in part or whole; null when it needs none. */
export function maskromFunction(j: HostJob): MaskromFunction | null {
  if (j.onBoard || j.task === 'stick') return null;
  if (!j.boardFirst && (j.toDrive || j.windowsToDrive)) return null;
  switch (j.task) {
    case 'windows': return j.hybrid ? 'windows-armbian' : 'windows-emmc';
    case 'armbian': return j.boardFirst || j.keep ? 'armbian-keep' : 'armbian';
    case 'uefi-keep': return 'firmware-keep';
    case 'upgrade': case 'settings': case 'factory': return j.task;
    default: return 'firmware';
  }
}

/** For the main process and the log; the page shows the key maskrom.off in its language. */
export const MASKROM_OFF = 'Writing over MaskROM is not supported on Windows for now. Use Linux or macOS.';
