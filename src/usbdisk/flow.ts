// The way over USB disk mode, from the restart of the board to the end of
// the session: wait for the disk, open the right one, write, compare, end;
// and, when something goes wrong, once more or back to MaskROM (fallback.ts).
// What touches the computer comes in as `deps`, so the tests run every path.

import type { Region } from '../woa/stage-layout';
import { MASKROM_SPEED, type DiskRequest, type Info, type Span } from './contract';
import { FALLBACK, nextStep, UsbFailure, type Cause } from './fallback';
import type { Disk } from './frames';
import { rangesOf, splitRegions, usbOrder } from './split';
import { CompareError, writeDisk, type WriteHooks, type WriteState } from './write';

export interface OpenedDisk { disk: Disk; info: Info; close(): void }

export interface FlowDeps {
  /** Wait for the disk of this session, get the rights, open it and prove it. Throws UsbFailure. */
  open(o: { request: DiskRequest; bytes: number; again: boolean }): Promise<OpenedDisk>;
  log(line: string): void;
  /** For the page: what the user is told or asked while it goes on. */
  tell(key: string): void;
  /** The app's own helper did not start, and nothing was touched: once more over USB (true), or over MaskROM. */
  tryAgain?(why: string): Promise<boolean>;
  hooks: WriteHooks;
}

export type FlowResult =
  /** `restarts`: the board took the command to restart. */
  | { ok: true; bytes: number; speed: number; /** The person did not wait for the whole check. */ skipped: boolean; restarts: boolean }
  /**
   * `partly`: the storage holds a part of the system; `boot`: the board cannot start: its loader is zeroed, or
   * the boot region is only partly written; `ended`: the board took the command to restart into MaskROM, so nobody has to do it.
   */
  | { ok: false; cause: Cause; detail: string; partly: boolean; boot: boolean; ended: boolean };

/** `boot`: the regions the firmware lives in (of its card), written last when the image brings its own. */
export async function writeOverUsb(o: { request: DiskRequest; diskBytes: number; regions: Region[]; boot: Span[] }, d: FlowDeps): Promise<FlowResult> {
  const parts = usbOrder(o.regions, Math.floor(o.diskBytes / 512), rangesOf(o.boot), o.request.wholeDisk);
  if (parts.boot.length + parts.loader.length && !o.request.wholeDisk) throw new Error('the plan writes regions the firmware protects');
  let partly = false;
  let stopped = false;
  /** Why the try before this one failed. */
  let before: { cause: Cause; detail: string } | null = null;
  for (let tried = 1; ; tried++) {
    const state: WriteState = { boot: false, stopped: false, touched: false, written: 0 };
    let opened: OpenedDisk | null = null;
    let cause: Cause;
    let detail: string;
    let ended = false;
    try {
      opened = await d.open({ request: o.request, bytes: o.diskBytes, again: tried > 1 });
      const { info, disk } = opened;
      d.log(`USB disk: ${info.board}, firmware "${info.firmware}", link ${info.link} Mb/s, number on the screen ${info.code || 'none'}.`);
      if (splitRegions(o.regions, rangesOf(info.protect)).inside.length) throw new UsbFailure('no-mode', 'the firmware protects more than its card says');
      if (info.link < 5000) {
        d.tell('usb.usb2');
        const speed = await readSpeed(disk, d.hooks.now);
        d.log(`USB disk: reads ${(speed / 1e6).toFixed(1)} MB/s.`);
        if (speed < MASKROM_SPEED) throw new UsbFailure('slow-link', `${(speed / 1e6).toFixed(1)} MB/s`);
      }
      // Everything, whatever a try before this one wrote.
      const r = await writeDisk(disk, parts, d.hooks, state);
      let restarts = true;
      try { await disk.end('restart'); } catch (e) {
        // Everything is on the disk and compared. The board restarts by itself, or when the power is switched.
        d.log(`USB disk: end: ${(e as Error).message}`);
        restarts = false;
      }
      return { ok: true, ...r, restarts };
    } catch (e) {
      detail = (e as Error).message;
      cause = e instanceof UsbFailure ? e.cause_ : opened ? 'bad-write' : 'no-disk';
      if (e instanceof CompareError) d.log('USB disk: the comparison failed.');
      // A disk that is still there takes the board to MaskROM without a hand on it.
      if (opened && nextStep(cause, tried, state.boot) === 'maskrom') {
        try { await opened.disk.end('maskrom'); ended = true; } catch (x) { d.log(`USB disk: end into MaskROM: ${(x as Error).message}`); }
      }
    } finally {
      opened?.close();
    }
    // The rights are not asked for again, so a second try without the helper ends at once: the reason is the first one's.
    if (cause === 'no-helper' && before) ({ cause, detail } = before);
    before = { cause, detail };
    partly ||= state.touched;
    stopped ||= state.stopped;
    d.log(`USB disk, try ${tried}: ${cause}: ${detail}${state.touched ? ` (after ${state.written} bytes)` : ''}`);
    if (cause === 'no-helper' && !opened && !state.touched && !state.boot && await d.tryAgain?.(detail)) { tried--; before = null; continue; }
    if (nextStep(cause, tried, state.boot) === 'maskrom') return { ok: false, cause, detail, partly, boot: stopped || state.boot, ended };
    d.tell(`${FALLBACK[cause].say}.again`);
  }
}

/** Reading 32 MiB: the write is not faster, and nothing is changed. */
async function readSpeed(disk: Disk, now: (() => number) = () => performance.now()): Promise<number> {
  const from = now();
  const bytes = 32 << 20;
  for (let at = 0; at < bytes; at += 1 << 20) await disk.read(at, 1 << 20);
  return (bytes * 1000) / Math.max(1, now() - from);
}
