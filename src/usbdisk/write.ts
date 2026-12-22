// Writing a plan to the board's storage while it is a USB disk: everything
// is written, flushed, read back whole and compared. Unlike over MaskROM the
// disk reads back what is there everywhere, so nothing is only sampled.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Region } from '../woa/stage-layout';
import { SECTOR } from './contract';
import { DISK_BLOCK, type Disk } from './frames';

export interface WriteHooks {
  stage(s: 'write' | 'check'): void;
  progress(done: number, total: number): void;
  log(line: string): void;
  now?(): number;
}

/** The disk took a write but holds something else. */
export class CompareError extends Error {}

export interface WriteState {
  /** The boot region was touched: until all of it is written the board may not start at all. */
  boot: boolean;
  written: number;
}

const padded = (n: number) => Math.ceil(n / SECTOR) * SECTOR;

/** `state` is kept up to date, so the caller knows what a failure left behind. */
export async function writeDisk(disk: Disk, parts: { body: Region[]; tables: Region[]; boot: Region[] }, h: WriteHooks, state: WriteState): Promise<{ bytes: number; speed: number }> {
  const now = h.now ?? (() => performance.now());
  const all = [...parts.body, ...parts.tables, ...parts.boot];
  const total = all.reduce((n, r) => n + padded(r.source.size), 0);
  const sums: string[] = [];
  h.stage('write');
  const from = now();
  for (const [i, r] of all.entries()) {
    if (i === parts.body.length + parts.tables.length && parts.boot.length) {
      // What was sent so far is on the storage before the part without which nothing starts.
      await disk.flush();
      state.boot = true;
    }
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
    sums.push(bytesToHex(sum.digest()));
  }
  await disk.flush();
  const speed = (state.written * 1000) / Math.max(1, now() - from);
  h.log(`USB disk: ${(state.written / 1e6).toFixed(1)} MB written, ${(speed / 1e6).toFixed(1)} MB/s.`);

  h.stage('check');
  let checked = 0;
  for (const [i, r] of all.entries()) {
    const sum = sha256.create();
    const size = padded(r.source.size);
    for (let off = 0; off < size; off += DISK_BLOCK) {
      const d = await disk.read(r.lba * SECTOR + off, Math.min(DISK_BLOCK, size - off));
      sum.update(d);
      checked += d.length;
      h.progress(checked, total);
    }
    if (bytesToHex(sum.digest()) !== sums[i]) throw new CompareError(`${r.label} does not read back as written (sector ${r.lba})`);
  }
  h.log(`USB disk: all ${total} bytes read back and equal.`);
  return { bytes: state.written, speed };
}
