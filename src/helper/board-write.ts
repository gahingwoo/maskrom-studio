// The on-board writer: run on an RK3576 board under Linux, with
// administrator rights (pkexec, through main/elevate.ts like the SD writer),
// it writes that board's own eMMC or SPI NOR flash.
//
//   write-helper --socket PATH --token T --job FILE.json
//
// It trusts nothing in the job but what to write: the board, its eMMC and
// what is mounted are looked up again here (main/board-here.ts), the eMMC is
// refused while anything on it is mounted or in use, and the partition table
// is read from the disk itself. Everything written is read back from the
// disk (after the kernel's cache of it is dropped) and compared.

import { flushDevice } from '../shared/head-sum';
import { checkOrder, cutAtHead, inHead, type SkipCheck } from '../shared/verify';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fstatSync, fsyncSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boardHere } from '../main/board-here';
import { firmwareTargets, woaBoard } from '../woa/boards';
import { firmwareRegions } from '../woa/firmware-plan';
import { minDiskBytes, planStage, StageError, type Region } from '../woa/stage-layout';
import type { DriveTarget } from '../woa/boards';
import { factoryCardMinBytes, planFactoryCard } from '../woa/factory-card';
import { readUpdateImage } from '../woa/rkfw';
import { isOfferedTarget, type DriveInfo } from '../shared/targets';
import { withDiskFacts } from '../main/linux-disks';
import type { DriveId } from '../shared/drive-id';
import { otherDrive } from '../main/drive-ids';
import { extentSource, type Extent } from '../woa/udf';
import type { ByteSource } from '../woa/pieces';
import type { SetupOptions } from '../woa/setup-files';
import type { HelperMessage } from './write-helper';
import { differs, FileChanged, type FileMark } from './file-mark';
import { changedText } from '../shared/file-changed';

/** The files of the install besides the image, one after the other in one file (main/extras-store.ts packExtras). */
export interface JobExtras { file: string; sha256: string; list: Array<{ path: string; size: number }> }

/** Read once and compared: what is used is what was compared, whatever lies at the path by then. */
export function readExtras(x: JobExtras): Array<{ path: string; data: Uint8Array }> {
  if (!x.list.length) return [];
  const all = readFileSync(x.file);
  if (all.length !== x.list.reduce((n, f) => n + f.size, 0) || createHash('sha256').update(all).digest('hex') !== x.sha256) throw new FileChanged('The files for the install are not the ones the app prepared. Nothing was written.');
  let at = 0;
  return x.list.map((f) => ({ path: f.path, data: new Uint8Array(all.buffer, all.byteOffset + (at += f.size) - f.size, f.size) }));
}

/**
 * `mark`: the file the user chose, as it was checked (file-mark.ts).
 * `expect`: which drive was confirmed as `device` (shared/drive-id.ts), looked at again before it is opened.
 */
export type BoardJob =
  | { kind: 'stage'; device: string; expect: DriveId | null; boardId: string; winpe: string; appVersion: string;
      image: { path: string; extents: Extent[] | null; name: 'install.wim' | 'install.esd'; size: number;
        sha256: string | null; index: number; edition: string; build: number; mark?: FileMark };
      setup: SetupOptions; extras: JobExtras }
  | { kind: 'firmware'; device: string; expect: DriveId | null; boardId: string; targetId: string; image: string }
  /** The SPI NOR flash with flashcp; targetId "uefi-keep" writes only up to the saved UEFI settings (default "uefi"). */
  | { kind: 'spinor'; device: string; boardId: string; image: string; targetId?: string }
  /** The staged layout on an SD card or NVMe drive attached to this computer (not the board). */
  | { kind: 'stage-disk'; target: DriveTarget; device: string; expect: DriveId | null; boardId: string; winpe: string; appVersion: string;
      image: { path: string; extents: Extent[] | null; name: 'install.wim' | 'install.esd'; size: number;
        sha256: string | null; index: number; edition: string; build: number; mark?: FileMark };
      setup: SetupOptions; extras: JobExtras }
  /** A factory update.img as a card that starts the maker's system (factory-card.ts), attached to this computer. */
  | { kind: 'factory-card'; device: string; expect: DriveId | null; boardId: string; image: string; mark?: FileMark };

/** The jobs for a card or drive of this computer; the others write the board this runs on. */
export type DriveJob = Extract<BoardJob, { kind: 'stage-disk' | 'factory-card' }>;

const CHUNK = 4 << 20;
/** Lets the message "cancel", or the end of the app, be heard between two pieces (write-helper.ts). */
const breathe = () => new Promise<void>((r) => setImmediate(r));

async function runDiskJob(job: DriveJob, send: (m: HelperMessage) => void,
  fail: (reason: string, detail?: string) => void, skip: SkipCheck): Promise<void> {
  const board = woaBoard(job.boardId);
  if (!board) return fail('Unknown board.');
  // The same check the SD writer makes: never a system disk, a mounted
  // built-in disk or a read-only one, looked up again here.
  const drivelist = await import('drivelist');
  const drives = await withDiskFacts(await drivelist.list() as unknown as DriveInfo[]);
  if (!isOfferedTarget(job.device, drives, { minSize: driveJobMinBytes(job), platform: process.platform, internal: false })) {
    return fail(`${job.device} is not a drive the imager writes to (system disk, read-only, too small, or gone). Nothing was written.`);
  }
  const d = drives.find((x) => x.device === job.device)!;
  const planned = planDriveJob(job, d.size ?? 0);
  if ('stop' in planned) return fail(planned.stop);
  try {
    const regions = planned.regions;
    const end = await writeDriveRegions(job.device, job.expect, regions, send, planned.changed, skip);
    if (end !== null && end !== 'skipped') return fail('stop' in end ? end.stop : `${end.failed} Write it again.`);
    send({ type: 'done', ok: true, sha256: '', ...(end ? { skipped: true as const } : {}) });
  } finally {
    planned.close();
  }
}

/** The smallest drive a job for a card or drive is written to. */
export function driveJobMinBytes(job: DriveJob): number {
  if (job.kind === 'stage-disk') return minDiskBytes(job.target);
  const file = fileSource(job.image, job.mark);
  try { return factoryCardMinBytes(readUpdateImage(file)); } finally { file.close(); }
}

/** `changed`: a sentence when the chosen file is not the one checked any more; asked just before the first byte is written. */
interface Planned { regions: Region[]; changed(): string | null; close(): void }

export function planDriveJob(job: DriveJob, diskBytes: number): Planned | { stop: string } {
  if (job.kind === 'stage-disk') return planDiskStage(job, diskBytes);
  const board = woaBoard(job.boardId);
  if (!board) return { stop: 'Unknown board.' };
  const file = fileSource(job.image, job.mark);
  let planned: ReturnType<typeof planFactoryCard>;
  try {
    planned = planFactoryCard({ board, file, img: readUpdateImage(file), cardBytes: diskBytes, rand: (n) => new Uint8Array(randomBytes(n)) });
  } catch (e) {
    file.close();
    throw e;
  }
  if ('stop' in planned) { file.close(); return planned; }
  return { regions: planned.regions, changed: () => file.changed(), close: () => file.close() };
}

/**
 * The staged layout for an SD card or NVMe drive of diskBytes (a fresh GPT:
 * what is on the drive now does not matter). Also used by the main process
 * on macOS, which writes it through maskrom-studio-rawdisk. close() closes
 * the files the regions read from.
 */
export function planDiskStage(job: Extract<BoardJob, { kind: 'stage-disk' }>, diskBytes: number):
  Planned | { stop: string } {
  const board = woaBoard(job.boardId);
  if (!board) return { stop: 'Unknown board.' };
  const winpe = fileSource(job.winpe);
  const file = fileSource(job.image.path, job.image.mark);
  const close = () => { winpe.close(); file.close(); };
  try {
    const source = job.image.extents ? extentSource(file, { path: job.image.name, size: job.image.size, extents: job.image.extents }) : file;
    const regions = planStage({
      board, target: job.target, diskBytes, head: new Uint8Array(34 * 512), winpe,
      image: { source, name: job.image.name, sha256: job.image.sha256, index: job.image.index, edition: job.image.edition, build: job.image.build },
      rand: (n) => new Uint8Array(randomBytes(n)), appVersion: job.appVersion,
      setup: job.setup, extras: readExtras(job.extras),
    }).regions;
    return { regions, changed: () => file.changed(), close };
  } catch (e) {
    close();
    if (e instanceof StageError) return { stop: e.message };
    throw e;
  }
}

/** With `mark` only the file that was checked: opening another one, or reading on after a change, throws FileChanged. */
export function fileSource(path: string, mark?: FileMark): ByteSource & { fd: number; changed(): string | null; close(): void } {
  const fd = openSync(path, 'r');
  const text = changedText(path.split(/[\\/]/).pop()!);
  if (mark && differs(fd, mark)) { closeSync(fd); throw new FileChanged(`${text} Nothing was written.`); }
  const size = fstatSync(fd).size;
  return {
    size, fd,
    changed: () => (mark && differs(fd, mark) ? `${text} Nothing was written.` : null),
    read(position, length) {
      if (mark && differs(fd, mark, false)) throw new FileChanged(text);
      const b = Buffer.allocUnsafe(length);
      let got = 0;
      while (got < length) {
        const n = readSync(fd, b, got, length - got, position + got);
        if (n === 0) throw new Error(`${path} ended early`);
        got += n;
      }
      return new Uint8Array(b.buffer, b.byteOffset, length);
    },
    close: () => closeSync(fd),
  };
}

function deviceBytes(fd: number, device: string): number {
  const name = device.replace(/^\/dev\//, '');
  try {
    return Number(readFileSync(`/sys/block/${name}/size`, 'utf8').trim()) * 512;
  } catch {
    return fstatSync(fd).size;
  }
}

function flushCache(device: string): void {
  spawnSync('blockdev', ['--flushbufs', device]);
}

/**
 * Reads the regions back and compares them with the sums made while they were written, the first 32 MiB first; the
 * person may skip what lies behind them. What is wrong, "skipped", or null when all is equal.
 */
export async function readRegionsBack(regions: Region[], sums: Map<Region, string>, read: (at: number, n: number) => Promise<Uint8Array | null>,
  send: (m: HelperMessage) => void, skip: SkipCheck): Promise<{ wrong: string } | 'skipped' | null> {
  const total = regions.reduce((a, r) => a + r.source.size, 0);
  let checked = 0;
  for (const r of checkOrder(regions)) {
    const h = createHash('sha256'), may = !inHead(r);
    for (let off = 0; off < r.source.size; off += CHUNK) {
      if (may && skip.on) return 'skipped';
      const n = Math.min(CHUNK, r.source.size - off), b = await read(r.lba * 512 + off, n);
      if (!b) return { wrong: `${r.label}: the disk ended while reading it back` };
      h.update(b);
      checked += n;
      send({ type: 'progress', stage: 'verify', bytes: checked, percent: Math.floor((checked * 100) / total), speed: 0, ...(may ? { skippable: true as const } : {}) });
      await breathe();
    }
    if (h.digest('hex') !== sums.get(r)) return { wrong: `${r.label} does not read back as written (sector ${r.lba}).` };
  }
  return null;
}

async function writeAndVerify(device: string, planned: Region[], send: (m: HelperMessage) => void, skip: SkipCheck): Promise<{ wrong: string } | 'skipped' | null> {
  const regions = cutAtHead(planned);
  const total = regions.reduce((s, r) => s + r.source.size, 0);
  const sums = new Map<Region, string>();
  const fd = openSync(device, 'r+');
  const started = Date.now();
  let done = 0;
  try {
    for (const r of regions) {
      const h = createHash('sha256');
      for (let off = 0; off < r.source.size; off += CHUNK) {
        const n = Math.min(CHUNK, r.source.size - off);
        const b = r.source.read(off, n);
        h.update(b);
        let w = 0;
        while (w < n) w += writeSync(fd, b, w, n - w, r.lba * 512 + off + w);
        done += n;
        send({ type: 'progress', stage: 'write', bytes: done, percent: Math.floor((done * 100) / total),
          speed: done / Math.max(0.001, (Date.now() - started) / 1000) });
        // After the message, so that a Stop is not looked at between the first write and what says that it began (stopRule).
        await breathe();
      }
      sums.set(r, h.digest('hex'));
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  flushCache(device);
  const rd = openSync(device, 'r');
  let end: Awaited<ReturnType<typeof readRegionsBack>>;
  try {
    end = await readRegionsBack(regions, sums, async (at, n) => {
      const b = Buffer.allocUnsafe(n);
      for (let got = 0; got < n;) { const k = readSync(rd, b, got, n - got, at + got); if (k === 0) return null; got += k; }
      return b;
    }, send, skip);
  } finally {
    closeSync(rd);
  }
  if (end !== null && end !== 'skipped') return end;
  spawnSync('blockdev', ['--rereadpt', device]);
  return end;
}

/**
 * Write regions to a drive attached to this computer through etcher-sdk's
 * BlockDevice (which on Windows cleans the disk first and handles
 * alignment), then read every region back and compare.
 */
async function writeDriveRegions(device: string, expect: DriveId | null, planned: Region[], send: (m: HelperMessage) => void, changed: () => string | null, skip: SkipCheck): Promise<{ failed: string } | { stop: string } | 'skipped' | null> {
  const regions = cutAtHead(planned);
  const drivelist = await import('drivelist');
  const { BlockDevice } = await import('etcher-sdk/build/source-destination/block-device');
  const drive = (await drivelist.list()).find((d) => d.device === device);
  if (!drive) return { stop: `${device} is no longer connected. Nothing was written.` };
  const other = await otherDrive(device, drive.size ?? null, expect);
  if (other) return { stop: other };
  const now = changed();
  if (now) return { stop: now };
  const total = regions.reduce((a, r) => a + r.source.size, 0);
  // Buffered, not O_DIRECT: these buffers are not memory-aligned. The cache
  // is flushed before the read-back, so the read-back sees the drive.
  const dev = new BlockDevice({ drive, write: true, direct: false, unmountOnSuccess: false });
  await dev.open();
  const sums = new Map<Region, string>();
  const started = Date.now();
  let done = 0;
  try {
    for (const r of regions) {
      const h = createHash('sha256');
      for (let off = 0; off < r.source.size; off += CHUNK) {
        const n = Math.min(CHUNK, r.source.size - off);
        const b = Buffer.from(r.source.read(off, n));
        h.update(b);
        await dev.write(b, 0, n, r.lba * 512 + off);
        done += n;
        send({ type: 'progress', stage: 'write', bytes: done, percent: Math.floor((done * 100) / total),
          speed: done / Math.max(0.001, (Date.now() - started) / 1000) });
      }
      sums.set(r, h.digest('hex'));
    }
  } finally {
    await dev.close();
  }
  flushDevice(device);
  if (process.platform === 'linux') flushCache(device);
  const rd = new BlockDevice({ drive, write: false, direct: false });
  await rd.open();
  try {
    const end = await readRegionsBack(regions, sums, async (at, n) => { const b = Buffer.alloc(n); await rd.read(b, 0, n, at); return b; }, send, skip);
    return end !== null && end !== 'skipped' ? { failed: end.wrong } : end;
  } finally {
    await rd.close();
  }
}

export async function runBoardJob(job: BoardJob, send: (m: HelperMessage) => void, skip: SkipCheck = { on: false }): Promise<void> {
  try { await boardJob(job, send, skip); } catch (e) {
    if (!(e instanceof FileChanged)) throw e;
    send({ type: 'done', ok: false, reason: e.message });
  }
}

async function boardJob(job: BoardJob, send: (m: HelperMessage) => void, skip: SkipCheck): Promise<void> {
  const fail = (reason: string, detail?: string) => send({ type: 'done', ok: false, reason, ...(detail ? { detail } : {}) });
  if (job.kind === 'stage-disk' || job.kind === 'factory-card') return runDiskJob(job, send, fail, skip);
  const here = await boardHere();
  const board = woaBoard(job.boardId);
  if (!here.rk3576 || !board) return fail('This is not an RK3576 board the imager knows. Nothing was written.');
  if (here.board && here.board.id !== board.id) return fail(`This board is a ${here.board.name}, not a ${board.name}. Nothing was written.`);

  if (job.kind === 'spinor') {
    const mtd = here.mtd.find((m) => m.device === job.device);
    if (!mtd) return fail(`${job.device} is not an SPI NOR flash on this board. Nothing was written.`);
    const target = firmwareTargets(board).find((t) => t.id === (job.targetId ?? 'uefi'));
    if (!target) return fail(`Unknown firmware choice ${job.targetId}.`);
    const flashcp = ['/usr/sbin/flashcp', '/usr/bin/flashcp', '/sbin/flashcp'].find((p) => existsSync(p));
    if (!flashcp) return fail('flashcp is not installed. Install mtd-utils (it erases, writes and checks the flash) and try again. Nothing was written.');
    const img = fileSource(job.image);
    const dev = openSync(job.device, 'r');
    const dir = mkdtempSync(join(tmpdir(), 'maskrom-studio-spi-'));
    try {
      // The same checks as over MaskROM (firmware-plan.ts), reading the flash through its mtd device.
      const read = async (lba: number, sectors: number) => {
        const b = Buffer.alloc(sectors * 512);
        return readSync(dev, b, 0, b.length, lba * 512) === b.length ? new Uint8Array(b) : null;
      };
      const r = await firmwareRegions(board, target, img, { capacity: mtd.bytes, head: null, read });
      if ('stop' in r) return fail(r.stop);
      const g = r.regions[0];
      if (g.lba !== 0) return fail('The SPI NOR write does not start at sector 0. Nothing was written.');
      // flashcp writes a file from the start of the flash and erases only the blocks it covers,
      // so a file that ends at the settings (a 64 KiB block boundary) leaves them as they are.
      const part = join(dir, 'firmware.bin');
      const out = openSync(part, 'w');
      for (let at = 0; at < g.source.size; at += CHUNK) writeSync(out, g.source.read(at, Math.min(CHUNK, g.source.size - at)));
      closeSync(out);
      send({ type: 'progress', stage: 'write', bytes: 0, percent: 0, speed: 0 });
      const res = spawnSync(flashcp, ['-v', part, job.device], { encoding: 'utf8' });
      if (res.status !== 0) return fail('flashcp failed. The SPI NOR flash may be partly written: write it again before restarting.', `${res.stdout}\n${res.stderr}`.trim());
      send({ type: 'progress', stage: 'verify', bytes: g.source.size, percent: 100, speed: 0 });
      return send({ type: 'done', ok: true, sha256: '' });
    } finally {
      img.close();
      closeSync(dev);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  if (!here.emmc || here.emmc.device !== job.device) return fail(`${job.device} is not this board's eMMC. Nothing was written.`);
  if (here.emmcRefusal) return fail(`${here.emmcRefusal} Nothing was written.`);

  const fd = openSync(job.device, 'r');
  const head = Buffer.alloc(34 * 512);
  readSync(fd, head, 0, head.length, 0);
  const capacity = deviceBytes(fd, job.device);
  closeSync(fd);

  const open: Array<{ close(): void }> = [];
  try {
    let regions: Region[];
    let changed: () => string | null = () => null;
    if (job.kind === 'stage') {
      const winpe = fileSource(job.winpe);
      const file = fileSource(job.image.path, job.image.mark);
      open.push(winpe, file);
      changed = () => file.changed();
      const source = job.image.extents ? extentSource(file, { path: job.image.name, size: job.image.size, extents: job.image.extents }) : file;
      try {
        regions = planStage({
          board, diskBytes: capacity, head: new Uint8Array(head), winpe,
          image: { source, name: job.image.name, sha256: job.image.sha256, index: job.image.index, edition: job.image.edition, build: job.image.build },
          rand: (n) => new Uint8Array(randomBytes(n)), appVersion: job.appVersion,
          setup: job.setup, extras: readExtras(job.extras),
        }).regions;
      } catch (e) {
        if (e instanceof StageError) return fail(e.message);
        throw e;
      }
    } else {
      const target = firmwareTargets(board).find((t) => t.id === job.targetId);
      if (!target) return fail(`Unknown firmware choice ${job.targetId}.`);
      const img = fileSource(job.image);
      open.push(img);
      const r = await firmwareRegions(board, target, img, { capacity, head: new Uint8Array(head) });
      if ('stop' in r) return fail(r.stop);
      regions = r.regions;
    }
    const other = await otherDrive(job.device, here.emmc.bytes, job.expect);
    if (other) return fail(other);
    const now = changed();
    if (now) return fail(now);
    const end = await writeAndVerify(job.device, regions, send, skip);
    if (end !== null && end !== 'skipped') return fail(`${end.wrong} Write it again.`);
    send({ type: 'done', ok: true, sha256: '', ...(end ? { skipped: true as const } : {}) });
  } finally {
    for (const o of open) o.close();
  }
}
