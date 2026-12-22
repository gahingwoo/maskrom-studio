// Where this app can write a board over MaskROM. On Windows it cannot for now:
// on the PCs tried, the board was found and opened, but every control transfer
// to it failed. Why is not known, so every MaskROM job is refused there, in
// the page before anything is downloaded and in the main process, which then
// gives out no loader. What does not use MaskROM (cards, drives, downloads,
// Windows built onto a drive) is not touched.

export const maskromOff = (platform: string): boolean => platform === 'win32';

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
}

/** Whether a job reads or writes the board over MaskROM, in part or whole. */
export function usesMaskrom(j: HostJob): boolean {
  if (j.onBoard || j.task === 'stick') return false;
  return j.boardFirst || !(j.toDrive || j.windowsToDrive);
}

/** For the main process and the log; the page shows the key maskrom.off in its language. */
export const MASKROM_OFF = 'Writing over MaskROM is not supported on Windows for now. Use Linux or macOS.';
