// The storage of a simulated board after a run, from the file that
// test/fake-rockusb-process.ts writes (savePages): every 64 KiB page that was
// written and is not all zeros, each with its number (8 bytes) in front.
import { readFileSync } from 'node:fs';

const PAGE = 65536;

export function keptStorage(file) {
  const pages = new Map();
  const kept = readFileSync(file);
  for (let o = 0; o < kept.length; o += 8 + PAGE) pages.set(kept.readDoubleLE(o), kept.subarray(o + 8, o + 8 + PAGE));
  /** `n` bytes from a sector on. */
  const at = (lba, n) => {
    const from = lba * 512, first = Math.floor(from / PAGE);
    const all = [];
    for (let p = first; p * PAGE < from + n; p++) all.push(pages.get(p) ?? Buffer.alloc(PAGE));
    return Buffer.concat(all).subarray(from - first * PAGE, from - first * PAGE + n);
  };
  const table = at(2, 128 * 128);
  const parts = [];
  for (let i = 0; i < 128 && table.subarray(i * 128, i * 128 + 16).some((x) => x); i++) {
    const e = table.subarray(i * 128, i * 128 + 128);
    parts.push({ name: e.subarray(56).toString('utf16le').replace(/\0+$/, ''), first: Number(e.readBigUInt64LE(32)), last: Number(e.readBigUInt64LE(40)), attributes: e.readBigUInt64LE(48) });
  }
  return { pages, at, parts };
}
