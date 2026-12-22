// What happens when the way over USB disk mode does not work: one table, so
// that the page, the flow and the tests agree. The way back is always the
// whole MaskROM job from its beginning.

export type Cause =
  /** The firmware to write, or the one kept on the board, does not have the mode. */
  | 'no-mode'
  /** The disk did not appear. */
  | 'no-disk'
  /** Disks appeared, none of them is the one of this session. */
  | 'wrong-disk'
  /** The user, or the system, gave no administrator rights. */
  | 'no-rights'
  /** The disk went away. */
  | 'link-lost'
  /** A write or read failed, or the comparison did. */
  | 'bad-write'
  /** USB 2, and slower than MaskROM. */
  | 'slow-link';

export interface Fallback {
  /** Tries over USB in all, before MaskROM. */
  tries: number;
  /** The board has to be put into MaskROM mode by hand (it is running the firmware by now). */
  byHand: boolean;
  /** The message key of the one sentence for the user (renderer/messages.ts). */
  say: string;
}

export const FALLBACK: Record<Cause, Fallback> = {
  'no-mode': { tries: 1, byHand: false, say: 'usb.back.noMode' },
  'no-disk': { tries: 2, byHand: true, say: 'usb.back.noDisk' },
  'wrong-disk': { tries: 1, byHand: true, say: 'usb.back.wrongDisk' },
  'no-rights': { tries: 2, byHand: true, say: 'usb.back.noRights' },
  'link-lost': { tries: 2, byHand: true, say: 'usb.back.linkLost' },
  'bad-write': { tries: 2, byHand: true, say: 'usb.back.badWrite' },
  'slow-link': { tries: 1, byHand: true, say: 'usb.back.slow' },
};

export class UsbFailure extends Error {
  constructor(public cause_: Cause, detail: string) { super(detail); }
}

/** After the boot region was touched a board that lost its power has nothing to start: only MaskROM is left. */
export function nextStep(cause: Cause, tried: number, bootTouched: boolean): 'usb' | 'maskrom' {
  if (bootTouched) return 'maskrom';
  return tried < FALLBACK[cause].tries ? 'usb' : 'maskrom';
}
