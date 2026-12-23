// A job of the MaskROM worker written through the firmware's USB disk mode
// (src/usbdisk): the plan is the one MaskROM would write. Over MaskROM go
// only the part the firmware lives in and the one-shot request; the board
// restarts, shows its storage as a USB disk, and the rest goes there. When
// the firmware does not have the mode, the whole plan goes over MaskROM in
// the same session, as before. With a session started from the board's own
// menu nothing goes over MaskROM at all.
//
// writeRegions (maskrom-regions.ts) stays as it is: only its job differs.

import type { Runner } from '../maskrom/sequence';
import { PLACE_LBA, readCard, requestBlock, SECTOR, type Info, type Span, type DiskRequest } from '../usbdisk/contract';
import { UsbFailure, type Cause } from '../usbdisk/fallback';
import { writeOverUsb, type FlowResult, type OpenedDisk } from '../usbdisk/flow';
import { DISK_BLOCK } from '../usbdisk/frames';
import { rangesOf, splitRegions } from '../usbdisk/split';
import type { WoaBoard } from './boards';
import { TRUSTED_READ_BYTES, writeRegions, type Probe, type RegionHooks, type RegionJob, type RegionResult } from './maskrom-regions';
import { bytesSource, type ByteSource } from './pieces';
import type { Region } from './stage-layout';

export interface UsbHooks {
  open(o: { request: DiskRequest; bytes: number; again: boolean }): Promise<OpenedDisk>;
  look(boardId: string): Promise<Info>;
  tell(key: string): void;
  /** The six digits on the board's screen, for the user to compare. */
  sameCode(code: string): Promise<boolean>;
  stage(s: 'firmware' | 'write' | 'check'): void;
  progress(of: 'write' | 'check', done: number, total: number): void;
}

/** What the page needs to go on over MaskROM by itself, or to show the speed. */
export type UsbOutcome = { bytes: number; speed: number; restarts: boolean } | { cause: Cause; boot: boolean; ended: boolean; partly: boolean; capacity: number };
export type UsbJobResult = RegionResult & { usb?: UsbOutcome };

export interface UsbJob {
  board: WoaBoard;
  /** The firmware the job writes; null: the one on the board is kept. */
  firmware: ByteSource | null;
  /** The image brings its own boot loader and replaces the firmware. */
  wholeDisk: boolean;
  token: Uint8Array;
  usb: UsbHooks;
}

/** Starts every reason of a failure over USB; the page has the words for `usb.cause`. */
export const OVER_USB = 'Writing over the USB disk mode did not work';

const flowHooks = (o: UsbJob, hooks: RegionHooks) => {
  let of: 'write' | 'check' = 'write';
  return {
    open: o.usb.open, log: hooks.log, tell: o.usb.tell,
    hooks: { stage: (s: 'write' | 'check') => { of = s; o.usb.stage(s); }, progress: (done: number, total: number) => o.usb.progress(of, done, total), log: hooks.log },
  };
};

function merged(f: FlowResult, r: { capacity: number; written: number; summary: unknown }): UsbJobResult {
  if (f.ok) {
    return { ok: true, capacity: r.capacity, written: r.written + f.bytes, summary: r.summary, checks: { headBytes: r.written + f.bytes, matched: 0, filler: 0, unsure: 0, samples: 0 }, usb: { bytes: f.bytes, speed: f.speed, restarts: f.restarts } };
  }
  return { ok: false, reason: `${OVER_USB} (${f.cause}).`, detail: f.detail, written: r.written, usb: { cause: f.cause, boot: f.boot, ended: f.ended, partly: f.partly, capacity: r.capacity } };
}

export async function writeThroughUsb(runner: Runner, job: RegionJob, hooks: RegionHooks, o: UsbJob): Promise<UsbJobResult> {
  type Rest = { capacity: number; regions: Region[]; firmware: Info };
  let found: Rest | null = null;
  const request: DiskRequest = { token: o.token, boardId: o.board.id, storage: 'emmc', wholeDisk: o.wholeDisk };
  const j: RegionJob = { ...job };
  j.plan = async (p) => {
    const planned = await job.plan(p);
    if ('stop' in planned) return planned;
    const card = await firmwareCard(o, p);
    const info = card?.info ?? null;
    if (!card || !info || p.capacity === null) {
      hooks.log(`USB disk mode: ${info ? 'the size of the eMMC is not known' : 'this firmware does not have it'}; everything goes over MaskROM.`);
      o.usb.tell('usb.back.noMode');
      return planned;
    }
    const { inside, outside } = splitRegions(planned.regions, rangesOf(info.protect));
    if (outside.length === 0) return planned;
    found = { capacity: p.capacity, regions: o.wholeDisk ? planned.regions : outside, firmware: info };
    // All of it lies where the loader's reads are trusted, so all of it is compared.
    j.checkHeadBytes = TRUSTED_READ_BYTES;
    j.spotCheck = false;
    j.resetAfter = true;
    const first = o.wholeDisk ? [] : inside;
    hooks.log(`USB disk mode: ${first.reduce((n, r) => n + r.source.size, 0)} bytes of firmware and the request go over MaskROM, the rest over USB.`);
    return {
      regions: [...first, { lba: PLACE_LBA, source: bytesSource(requestBlock(request, card.sectors)), label: 'The request for USB disk mode' }],
      summary: { ...(planned.summary as object), usb: true },
    };
  };
  const viaUsb = () => found !== null;
  const r = await writeRegions(runner, j, {
    ...hooks,
    // The page's bars belong to the big write that follows.
    stage: (s, detail) => { if (viaUsb() && (s === 'write' || s === 'check' || s === 'reset')) o.usb.stage('firmware'); else hooks.stage(s, detail); },
    progress: (done, total) => { if (!viaUsb()) hooks.progress(done, total); },
  });
  const rest = found as Rest | null;
  if (!r.ok || !rest) return r;
  const f = await writeOverUsb({ request, diskBytes: rest.capacity, regions: rest.regions, boot: rest.firmware.protect }, flowHooks(o, hooks));
  return merged(f, { capacity: rest.capacity, written: r.written, summary: r.summary });
}

/** The card of the firmware that will read the request: of the image written with the job, or of the board. */
async function firmwareCard(o: UsbJob, p: Probe): ReturnType<typeof readCard> {
  const image = o.firmware;
  if (image) return readCard(async (lba, n) => (image.size >= (lba + n) * SECTOR ? image.read(lba * SECTOR, n * SECTOR) : null), o.board.id);
  return p.read ? readCard(p.read, o.board.id) : null;
}

/** The board shows its storage already, started from its own menu: the firmware and its settings are kept. */
export async function writeToShownDisk(job: RegionJob, hooks: RegionHooks, o: UsbJob): Promise<UsbJobResult> {
  const stop = (reason: string, cause: Cause | null = null, detail?: string): UsbJobResult => ({
    ok: false, written: 0, reason: `${reason} Nothing was written.`, ...(detail ? { detail } : {}), ...(cause ? { usb: { cause, boot: false, ended: false, partly: false, capacity: 0 } } : {}),
  });
  hooks.stage('detect');
  let opened: OpenedDisk | null = null;
  try {
    const info = await o.usb.look(o.board.id);
    if (!info.canWrite) return stop('The board shows its storage read only. Start the USB disk mode again and let the computer write.');
    if (!/^\d{6}$/.test(info.code) || !(await o.usb.sameCode(info.code))) return stop('The number on the board\'s screen is another one: this is not the board you mean.');
    const request: DiskRequest = { token: info.token, boardId: o.board.id, storage: 'emmc', wholeDisk: false };
    opened = await o.usb.open({ request, bytes: info.bytes, again: false });
    const { disk } = opened;
    hooks.stage('probe');
    const read = async (lba: number, sectors: number) => {
      const out = new Uint8Array(sectors * 512);
      for (let at = 0; at < out.length; at += DISK_BLOCK) out.set(await disk.read(lba * 512 + at, Math.min(DISK_BLOCK, out.length - at)), at);
      return out;
    };
    const planned = await job.plan({ capacity: info.bytes, head: await read(0, 34), manufacturer: null, read });
    if ('stop' in planned) return { ok: false, written: 0, reason: planned.stop };
    if (splitRegions(planned.regions, rangesOf(info.protect)).inside.length) return stop('This job also writes the firmware or its settings, which needs MaskROM.', 'no-mode');
    if (planned.regions.some((r) => r.lba * 512 + r.source.size > info.bytes)) return stop('The plan does not fit the storage.');
    hooks.stage('confirm');
    if (!(await job.confirm({ ...(planned.summary as object), usb: true }))) return { ok: false, written: 0, reason: 'Stopped before writing. Nothing was written.' };
    opened.close();
    opened = null;
    const protect: Span[] = info.protect;
    const f = await writeOverUsb({ request, diskBytes: info.bytes, regions: planned.regions, boot: protect }, flowHooks(o, hooks));
    return merged(f, { capacity: info.bytes, written: 0, summary: planned.summary });
  } catch (e) {
    return stop(`${OVER_USB}.`, e instanceof UsbFailure ? e.cause_ : 'bad-write', (e as Error).message);
  } finally {
    opened?.close();
  }
}
