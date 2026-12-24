// The storage of a simulated board after a run, from the file that
// test/fake-rockusb-process.ts writes (savePages): every 64 KiB page that was
// written and is not all zeros, each with its number (8 bytes) in front.
import { existsSync, readFileSync, statSync } from 'node:fs';

const PAGE = 65536;

/** What the board said (fake-rockusb-process.ts `log`), a line each. */
export const boardLog = (log) => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { broken: l }; } }) : []);

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/**
 * Waits until the board's process has gone and says how: `code` is its exit code, null when it was killed. Closing the
 * app does not wait for it, so its file may be half there until then; `early` is how much of it was.
 */
export async function boardGone(log, file, ms = 120000) {
  const size = () => (existsSync(file) ? statSync(file).size : null);
  const lines = boardLog(log), pid = lines.findLast((x) => x.start)?.start ?? null, early = { size: size(), running: pid !== null && alive(pid), last: lines.at(-1) ?? null };
  if (pid === null) return { pid, code: null, early, waited: 0, size: size() };
  const from = Date.now();
  while (alive(pid) && Date.now() - from < ms) await new Promise((r) => { setTimeout(r, 50); });
  const last = boardLog(log).at(-1);
  return { pid, code: last && 'exit' in last ? last.exit : null, early, waited: Date.now() - from, size: size() };
}

/** Written and empty ranges, for a person: what the board took, and what is in its file. */
export function rangeMap(log, file) {
  const took = boardLog(log).filter((x) => x.wrote).map(({ wrote: w }) => `  took  ${String(w.lba).padStart(10)} to ${String(w.lba + w.sectors - 1).padStart(10)}  ${w.bytes} bytes in ${w.commands} commands, ${w.filled} blocks not empty, ${w.sha256}`);
  const there = [];
  if (existsSync(file)) {
    const n = [...keptStorage(file).pages.keys()].sort((a, b) => a - b);
    for (const p of n) { const l = there.at(-1); if (l && l[1] === p - 1) l[1] = p; else there.push([p, p]); }
  }
  return [`${file}: ${existsSync(file) ? statSync(file).size : 'no'} bytes`, ...took, ...there.map(([a, b]) => `  kept  ${String(a * 128).padStart(10)} to ${String(b * 128 + 127).padStart(10)}`)].join('\n');
}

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
