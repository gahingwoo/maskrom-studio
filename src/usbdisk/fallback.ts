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
  /** The app's own privileged helper did not start or stopped, or it could not open the disk. */
  | 'no-helper'
  /** The disk went away. */
  | 'link-lost'
  /** A write or read failed, or the comparison did. */
  | 'bad-write'
  /** USB 2, and slower than MaskROM. */
  | 'slow-link';

export interface Fallback {
  /** Tries over USB in all, before MaskROM. */
  tries: number;
  /** The message key of the one sentence for the user (renderer/messages.ts). */
  say: string;
}

export const FALLBACK: Record<Cause, Fallback> = {
  'no-mode': { tries: 1, say: 'usb.back.noMode' },
  'no-disk': { tries: 2, say: 'usb.back.noDisk' },
  'wrong-disk': { tries: 1, say: 'usb.back.wrongDisk' },
  // One question for the rights in a job. Whoever said no, or gave them to a helper that failed, is not asked again.
  'no-rights': { tries: 1, say: 'usb.back.noRights' },
  'no-helper': { tries: 1, say: 'usb.back.noHelper' },
  'link-lost': { tries: 2, say: 'usb.back.linkLost' },
  'bad-write': { tries: 2, say: 'usb.back.badWrite' },
  'slow-link': { tries: 1, say: 'usb.back.slow' },
};

export class UsbFailure extends Error {
  constructor(public cause_: Cause, detail: string) { super(detail); }
}

/** After the boot region was touched a board that lost its power has nothing to start: only MaskROM is left. */
export function nextStep(cause: Cause, tried: number, bootTouched: boolean): 'usb' | 'maskrom' {
  if (bootTouched) return 'maskrom';
  return tried < FALLBACK[cause].tries ? 'usb' : 'maskrom';
}
