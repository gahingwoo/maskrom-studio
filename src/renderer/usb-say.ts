// What is said while a job writes through USB disk mode: on its page, in the top bar and to an assistant, the same.
import type { Run, Stage } from './use-run';

type Usb = NonNullable<Run['usb']>;

/** A try failed and the next one begins by itself (usbdisk/flow.ts). */
const again = (key: string | undefined): boolean => !!key?.endsWith('.again');

/** What went wrong stays the first line while the next try waits for the board; a virtual machine needs one step more, so that one goes under it. */
export function told(usb: Usb | undefined, key: string): Usb {
  const { more: _more, ...rest } = usb ?? {};
  return key === 'usb.wait.vm' && again(rest.tell) ? { ...rest, more: key } : { ...rest, tell: key };
}

/** The lines of it, the first one first. */
export const tellLines = (usb: Usb | undefined): string[] => [usb?.tell, usb?.more].filter((x) => x !== undefined);

/** Nothing goes on until somebody plugs the board in or hands it to the virtual machine. */
export const waitsForHand = (usb: Usb | undefined): boolean =>
  tellLines(usb).some((x) => ['usb.wait.vm', 'usb.back.linkLost.again', 'usb.back.noDisk.again'].includes(x));

/** Between two tries nothing is written, and the next one begins at the start: no amount and no time left of the last one. */
export const betweenTries = (key: string, stages: Stage[], waiting: string): Stage[] =>
  (again(key) ? stages.map((s) => (s.id === 'write' || s.id === 'check' ? { ...s, percent: null, exact: undefined, note: s.id === 'write' ? waiting : undefined, eta: undefined } : s)) : stages);
