// The way over USB disk mode, from the restart of the board to its eject:
// wait for the disk, open the right one, write, compare, eject; and, when
// something goes wrong, once more or back to MaskROM (fallback.ts). What
// touches the computer comes in as `deps`, so the tests run every path.

import type { Region } from '../woa/stage-layout';
import { MASKROM_SPEED, type DiskContract, type DiskRequest } from './contract';
import { FALLBACK, nextStep, UsbFailure, type Cause } from './fallback';
import type { Disk } from './frames';
import { usbOrder } from './split';
import { CompareError, writeDisk, type WriteHooks, type WriteState } from './write';

export interface OpenedDisk { disk: Disk; superSpeed: boolean | null; close(): void }

export interface FlowDeps {
  /** Wait for the disk of this session, get the rights, open it and prove it. Throws UsbFailure. */
  open(o: { request: DiskRequest; bytes: number; protect: Array<{ start: number; end: number }>; again: boolean }): Promise<OpenedDisk>;
  log(line: string): void;
  /** For the page: what the user is told or asked while it goes on. */
  tell(key: string): void;
  hooks: WriteHooks;
}

export type FlowResult =
  | { ok: true; bytes: number; speed: number }
  /** `partly`: the storage holds a part of the system; `boot`: also of the boot region, so the board may not start. */
  | { ok: false; cause: Cause; detail: string; partly: boolean; boot: boolean };

export async function writeOverUsb(o: { contract: DiskContract; request: DiskRequest; diskBytes: number; regions: Region[] }, d: FlowDeps): Promise<FlowResult> {
  const ranges = o.contract.protectedRanges(o.request.boardId);
  const parts = usbOrder(o.regions, Math.floor(o.diskBytes / 512), ranges);
  if (parts.boot.length && !o.request.wholeDisk) throw new Error('the plan writes regions the firmware protects');
  const protect = o.request.wholeDisk ? [] : ranges.map((r) => ({ start: r.first * 512, end: (r.last + 1) * 512 }));
  let partly = false;
  for (let tried = 1; ; tried++) {
    const state: WriteState = { boot: false, written: 0 };
    let opened: OpenedDisk | null = null;
    let cause: Cause;
    let detail: string;
    try {
      opened = await d.open({ request: o.request, bytes: o.diskBytes, protect, again: tried > 1 });
      if (opened.superSpeed !== true) {
        // Not every system says how fast the link is, so it is measured.
        const speed = await readSpeed(opened.disk, d.hooks.now);
        const usb2 = opened.superSpeed === false || speed < USB2_AT_MOST;
        d.log(`USB disk: ${usb2 ? 'a USB 2 link, ' : ''}reads ${(speed / 1e6).toFixed(1)} MB/s.`);
        if (usb2) d.tell('usb.usb2');
        if (speed < MASKROM_SPEED) throw new UsbFailure('slow-link', `${(speed / 1e6).toFixed(1)} MB/s`);
      }
      // From here on what a try before this one wrote does not count: everything is written again.
      const r = await writeDisk(opened.disk, parts, d.hooks, state);
      try { await opened.disk.eject(); } catch (e) { d.log(`USB disk: eject: ${(e as Error).message}. Everything was compared before it.`); }
      return { ok: true, ...r };
    } catch (e) {
      detail = (e as Error).message;
      cause = e instanceof UsbFailure ? e.cause_ : e instanceof CompareError || state.written > 0 || opened ? 'bad-write' : 'no-disk';
    } finally {
      opened?.close();
    }
    partly ||= state.written > 0;
    d.log(`USB disk, try ${tried}: ${cause}: ${detail}${state.written ? ` (after ${state.written} bytes)` : ''}`);
    if (nextStep(cause, tried, state.boot) === 'maskrom') return { ok: false, cause, detail, partly, boot: state.boot };
    d.tell(`${FALLBACK[cause].say}.again`);
  }
}

/** No USB 2 link carries more payload than this. */
const USB2_AT_MOST = 45e6;

/** Reading 32 MiB: the write is not faster, and nothing is changed. */
async function readSpeed(disk: Disk, now: (() => number) = () => performance.now()): Promise<number> {
  const from = now();
  const bytes = 32 << 20;
  for (let at = 0; at < bytes; at += 1 << 20) await disk.read(at, 1 << 20);
  return (bytes * 1000) / Math.max(1, now() - from);
}
