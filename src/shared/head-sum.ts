// The start of a written image as one SHA-256, for the check that cannot be skipped (shared/verify.ts). Node only.
import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, openSync } from 'node:fs';
import { HEAD_BYTES } from './verify';

/** The SHA-256 of the first 32 MiB of a stream (or of all of a shorter one), given out once, with the piece that completes it. */
export function headSum(length: number): { add(b: Uint8Array, at: number): string | null; readonly sum: string | null } {
  const end = Math.min(length, HEAD_BYTES), h = createHash('sha256');
  let sum: string | null = null;
  return {
    add: (b, at) => {
      if (sum !== null || at >= end) return null;
      h.update(b.subarray(0, Math.min(b.length, end - at)));
      if (at + b.length < end) return null;
      return (sum = h.digest('hex'));
    },
    get sum() { return sum; },
  };
}

/** Keeps the first 32 MiB that go to a drive, wherever in the order of the writes they come: on Windows the first block is written last. */
export function keepHead(dest: { write(b: Buffer, from: number, length: number, at: number): Promise<unknown> }, size: number): () => string | null {
  const end = Math.min(size, HEAD_BYTES), head = Buffer.alloc(end), have = new Map<number, number>();
  const write = dest.write.bind(dest);
  dest.write = (b, from, length, at) => {
    if (at < end) { const n = Math.min(length, end - at); b.copy(head, at, from, from + n); have.set(at, Math.max(n, have.get(at) ?? 0)); }
    return write(b, from, length, at);
  };
  return () => {
    let at = 0;
    for (const [from, n] of [...have].sort((x, y) => x[0] - y[0])) { if (from > at) return null; at = Math.max(at, from + n); }
    return at >= end ? createHash('sha256').update(head).digest('hex') : null;
  };
}

/** What was written leaves the computer's and the drive's caches now, whether it is read back or not. Not every device knows the request. */
export function flushDevice(device: string): void {
  try { const fd = openSync(device, 'r+'); try { fsyncSync(fd); } finally { closeSync(fd); } } catch { /* the check says what is wrong */ }
}
