// Writing a plan to the board's storage while it is a USB disk: everything
// is written, flushed, read back whole and compared. Unlike over MaskROM the
// disk reads back what is there everywhere, so nothing is only sampled. The
// person may skip what lies behind the first 32 MiB (shared/verify.ts).

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { checkedLog, checkOrder, cutAtHead, inHead, type SkipCheck } from '../shared/verify';
import type { Region } from '../woa/stage-layout';
import { LOADER, SECTOR } from './contract';
import { DISK_BLOCK, type Disk } from './frames';
import type { Parts } from './split';

export interface WriteHooks {
  stage(s: 'write' | 'check'): void;
  /** `skippable`: what is read back now may be skipped. */
  progress(done: number, total: number, skippable?: boolean): void;
  skip?: SkipCheck;
  log(line: string): void;
  now?(): number;
}

/** The disk took a write but holds something else. */
export class CompareError extends Error {}

export interface WriteState {
  /** The boot region was touched, but for the start of the loader. */
  boot: boolean;
  /** The start of the loader is gone: until the end the board starts nothing and comes up in MaskROM. */
  stopped: boolean;
  /** Something was sent to the disk, the interim table included: what was on it no longer starts. */
  touched: boolean;
  written: number;
}

const padded = (n: number) => Math.ceil(n / SECTOR) * SECTOR;

/**
 * `state` is kept up to date, so the caller knows what a failure left behind.
 *
 * First the interim table (split.ts), and the real ones only after everything else was read back and is equal: at no
 * moment is there a table that leads into a system that is not complete, whether the old one or the new one.
 *
 * An image with its own boot loader: the very first write zeroes the start of the loader, and the last one, when
 * everything else has been compared, writes the new one. In between a board that loses its power finds nothing to
 * start and ends in MaskROM by itself (docs/USB-DISK-AUTO.md, "The order for a whole disk"). One that only lost the
 * cable runs from memory and still shows its disk.
 */
export async function writeDisk(disk: Disk, parts: Parts, h: WriteHooks, state: WriteState): Promise<{ bytes: number; speed: number; skipped: boolean }> {
  const now = h.now ?? (() => performance.now());
  const body = cutAtHead(parts.body), first = [...body, ...cutAtHead(parts.boot)];
  const total = [...first, ...parts.tables, ...parts.loader].reduce((n, r) => n + padded(r.source.size), 0);
  const sums = new Map<Region, string>();
  const write = async (r: Region) => {
    const sum = sha256.create();
    for (let off = 0; off < r.source.size; off += DISK_BLOCK) {
      const n = Math.min(DISK_BLOCK, r.source.size - off);
      let d = r.source.read(off, n);
      if (d.length !== n) throw new Error(`${r.label} gave ${d.length} of ${n} bytes at ${off}`);
      if (n % SECTOR) { const p = new Uint8Array(padded(n)); p.set(d); d = p; }
      await disk.write(r.lba * SECTOR + off, d);
      sum.update(d);
      state.written += d.length;
      h.progress(state.written, total);
    }
    sums.set(r, bytesToHex(sum.digest()));
  };
  let checked = 0;
  /** False: skipped in the middle, nothing is said about it. */
  const check = async (r: Region, skippable = false): Promise<boolean> => {
    const sum = sha256.create();
    const size = padded(r.source.size);
    for (let off = 0; off < size; off += DISK_BLOCK) {
      const d = await disk.read(r.lba * SECTOR + off, Math.min(DISK_BLOCK, size - off));
      sum.update(d);
      checked += d.length;
      h.progress(checked, total, skippable);
      if (skippable && h.skip?.on) return false;
    }
    if (bytesToHex(sum.digest()) !== sums.get(r)) throw new CompareError(`${r.label} does not read back as written (sector ${r.lba})`);
    return true;
  };

  h.stage('write');
  state.touched = true;
  if (parts.loader.length) {
    state.stopped = true;
    await disk.write(LOADER.first * SECTOR, new Uint8Array((LOADER.last - LOADER.first + 1) * SECTOR));
    await disk.flush();
  }
  for (const r of parts.interim) await disk.write(r.lba * SECTOR, r.source.read(0, r.source.size));
  if (parts.interim.length) await disk.flush();
  const from = now();
  for (const [i, r] of first.entries()) {
    if (i === body.length) {
      // What was sent so far is on the storage before the part without which nothing starts.
      await disk.flush();
      state.boot = true;
    }
    await write(r);
  }
  await disk.flush();
  const speed = (state.written * 1000) / Math.max(1, now() - from);
  h.log(`USB disk: ${(state.written / 1e6).toFixed(1)} MB written, ${(speed / 1e6).toFixed(1)} MB/s.`);

  h.stage('check');
  let skipped = false;
  for (const r of checkOrder(first)) {
    const may = !inHead(r);
    if ((may && h.skip?.on) || !await check(r, may)) { skipped = true; break; }
  }
  if (skipped) h.log('USB disk: the check of the rest was skipped.');
  if (parts.loader.length) state.boot = true;
  for (const last of [parts.tables, parts.loader]) {
    for (const r of last) await write(r);
    if (last.length) await disk.flush();
    for (const r of last) await check(r);
  }
  h.log(`USB disk: ${checkedLog(checked, total, skipped)}`);
  return { bytes: state.written, speed, skipped };
}
