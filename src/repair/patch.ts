// Writes over the contents of a file where it lies on the disk. The file
// keeps its size and its place, and nothing of the volume's own tables is
// written. Only the sectors that differ go out; each is compared with what
// was read before, written, and read back.

import type { File, Ntfs, Read } from './ntfs';

export type Write = (offset: number, data: Uint8Array) => Promise<void>;
export interface DiskIo { read: Read; write: Write; flush(): Promise<void> }

export interface Piece { at: number; old: Uint8Array; new: Uint8Array }
/** Goes where nothing is: into clusters that no file has. */
export interface Fresh { at: number; data: Uint8Array }

const SECTOR = 512;
/** Written in one go: a page of a registry hive. */
const PAGE = 4096;

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * What to write, in this order: everything behind the first page, then the first page. A registry hive's first page
 * says whether the rest counts, so a write that breaks off leaves the hive as unfinished as it was.
 */
export function plan(vol: Ntfs, f: File, old: Uint8Array, next: Uint8Array): Piece[] {
  if (old.length !== f.size || next.length !== old.length) throw new Error(`${f.name} would change its size.`);
  const out: Piece[] = [];
  for (let p = 0; p < old.length; p += PAGE) {
    const end = Math.min(p + PAGE, old.length);
    let first = -1, last = -1;
    for (let s = p; s < end; s += SECTOR) {
      const e = Math.min(s + SECTOR, end);
      let differs = false;
      for (let i = s; i < e; i++) if (old[i] !== next[i]) { differs = true; break; }
      if (differs) { if (first < 0) first = s; last = e; }
    }
    if (first < 0) continue;
    if ((last - first) % SECTOR) throw new Error(`The end of ${f.name} is not a whole sector.`);
    for (const x of vol.places(f, first, last - first)) out.push({ at: x.at, old: old.slice(x.from, x.from + x.bytes), new: next.slice(x.from, x.from + x.bytes) });
  }
  const head = new Set(old.length && f.runs.length ? vol.places(f, 0, Math.min(PAGE, old.length)).map((x) => x.at) : []);
  const inHead = (p: Piece) => [...head].some((h) => p.at >= h && p.at < h + PAGE);
  return [...out.filter((p) => !inHead(p)), ...out.filter(inHead)];
}

export class PatchFailed extends Error {
  /** `restored`: everything is as it was. */
  constructor(why: string, readonly restored: boolean) { super(why); }
}

/** Each sector is the one or the other: a write that broke off can end within a piece. */
function oneOfTwo(now: Uint8Array, p: Piece): boolean {
  for (let s = 0; s < now.length; s += SECTOR) {
    const x = now.subarray(s, s + SECTOR);
    if (!same(x, p.old.subarray(s, s + SECTOR)) && !same(x, p.new.subarray(s, s + SECTOR))) return false;
  }
  return true;
}

/**
 * Writes the pieces and reads them back. When one fails, those before it are put back. `partly`: some of it may be
 * written already (the way back of a change that broke off in the middle).
 */
export async function apply(io: DiskIo, all: Piece[], partly = false): Promise<void> {
  const pieces: Piece[] = [];
  for (const p of all) {
    const now = await io.read(p.at, p.old.length);
    if (now.length !== p.old.length || !(partly ? oneOfTwo(now, p) : same(now, p.old))) throw new PatchFailed('The disk changed since it was read.', true);
    if (!partly) pieces.push(p);
    else if (!same(now, p.new)) pieces.push({ ...p, old: now.slice() });
  }
  const done: Piece[] = [];
  try {
    for (const p of pieces) { done.push(p); await io.write(p.at, p.new); }
    await io.flush();
    for (const p of pieces) if (!same(await io.read(p.at, p.new.length), p.new)) throw new Error('What was written does not read back.');
  } catch (e) {
    let restored = true;
    try {
      for (const p of done.reverse()) await io.write(p.at, p.old);
      await io.flush();
      for (const p of done) if (!same(await io.read(p.at, p.old.length), p.old)) restored = false;
    } catch { restored = false; }
    throw new PatchFailed((e as Error).message, restored);
  }
}

/** Writes into free places and reads them back. Whatever goes wrong here, no file has changed. */
export async function fill(io: DiskIo, all: Fresh[], progress: (done: number, total: number) => void = () => {}): Promise<void> {
  const BLOCK = 1 << 20, total = all.reduce((n, f) => n + f.data.length, 0) * 2;
  let done = 0;
  const each = async (what: (at: number, data: Uint8Array) => Promise<void>) => {
    for (const f of all) for (let i = 0; i < f.data.length; i += BLOCK) {
      const data = f.data.subarray(i, i + BLOCK);
      await what(f.at + i, data);
      progress(done += data.length, total);
    }
  };
  try {
    await each((at, data) => io.write(at, data));
    await io.flush();
    await each(async (at, data) => { if (!same(await io.read(at, data.length), data)) throw new Error('What was written does not read back.'); });
  } catch (e) { throw new PatchFailed((e as Error).message, true); }
}
