// Puts a few files into the first folder of the EFI partition, through a raw
// disk. A new file on the Windows partition would mean new entries in NTFS'
// own tables, which nobody should make from outside; FAT32 is a list of
// clusters and a list of names. Windows takes the files from here at its next
// start and deletes them (update-task.ts).
//
// The contents go into free clusters first, where nothing is lost when a
// write breaks off. The list and the names come after them, as pieces that
// can be put back (patch.ts).
//
// The whole partition is walked before: a list that does not fit to the files
// is left alone.

import { parseFat32, type Fat32 } from '../woa/fat32';
import type { Read } from './ntfs';
import type { Fresh, Piece } from './patch';

export class EspError extends Error {}
const bad = (why: string): never => { throw new EspError(`The EFI partition cannot be changed safely (${why}).`); };

const SECTOR = 512;
const END = 0x0ffffff8;
/** Folders are read whole. Far more than an EFI partition has. */
const MAX_FOLDERS = 4000, MAX_FOLDER_BYTES = 2 << 20;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** "DRIVERS.ZIP" as the 11 letters of an entry. Only names of ours: capital letters and digits, 8 and 3. */
function short(name: string): string {
  const m = /^([A-Z0-9]{1,8})\.([A-Z0-9]{1,3})$/.exec(name);
  return m ? m[1].padEnd(8) + m[2].padEnd(3) : bad('a file name');
}

export class Esp {
  private taken = new Set<number>();
  /** Every file and folder, by its path in small letters. */
  private paths = new Set<string>();
  private root: number[] = [];
  private constructor(private disk: Read, private start: number, private fs: Fat32, private boot: Uint8Array, private fats: Uint8Array[], private info: { at: number; b: Uint8Array } | null) {}

  /** Throws EspError when it is no FAT32, or its lists do not fit together. */
  static async open(disk: Read, start: number, bytes: number): Promise<Esp> {
    const boot = await disk(start, SECTOR);
    let fs: Fat32;
    try { fs = parseFat32({ size: SECTOR, read: (at: number, n: number) => boot.subarray(at, at + n) } as never); } catch (e) { return bad((e as Error).message); }
    const v = view(boot);
    if (fs.numFats < 1 || fs.numFats > 2 || fs.fatSectors > 16384 || fs.sectorsPerCluster & (fs.sectorsPerCluster - 1) || fs.totalSectors * SECTOR > bytes
      || (fs.clusterCount + 2) * 4 > fs.fatSectors * SECTOR || v.getUint16(40, true) & 0x80) bad('its form');
    const e = new Esp(disk, start, fs, boot, [], null);
    for (let i = 0; i < fs.numFats; i++) e.fats.push(await e.bytes((fs.reservedSectors + i * fs.fatSectors) * SECTOR, fs.fatSectors * SECTOR));
    if (e.fats.length > 1 && e.fats[0].some((x, i) => x !== e.fats[1][i])) bad('its two lists are not the same');
    const at = v.getUint16(48, true);
    if (at > 0 && at < fs.reservedSectors) {
      const b = await e.bytes(at * SECTOR, SECTOR);
      if (view(b).getUint32(0, true) === 0x41615252 && view(b).getUint32(484, true) === 0x61417272) e.info = { at: at * SECTOR, b };
    }
    await e.walk();
    return e;
  }

  private async bytes(at: number, length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1 << 20) out.set(await this.disk(this.start + at + i, Math.min(1 << 20, length - i)), i);
    return out;
  }
  private place(c: number): number { return this.fs.dataStart + (c - 2) * this.fs.clusterBytes; }
  private next(c: number, fat = this.fats[0]): number { return view(fat).getUint32(c * 4, true) & 0x0fffffff; }

  /** The clusters of a file, each of them used by it alone. */
  private chain(first: number): number[] {
    const out: number[] = [];
    for (let c = first; c < END; c = this.next(c)) {
      if (c < 2 || c >= this.fs.clusterCount + 2 || this.taken.has(c)) bad('a list of clusters');
      this.taken.add(c);
      out.push(c);
    }
    return out;
  }

  private async folder(clusters: number[]): Promise<Uint8Array> {
    if (clusters.length * this.fs.clusterBytes > MAX_FOLDER_BYTES) bad('a folder');
    const out = new Uint8Array(clusters.length * this.fs.clusterBytes);
    for (const [i, c] of clusters.entries()) out.set(await this.bytes(this.place(c), this.fs.clusterBytes), i * this.fs.clusterBytes);
    return out;
  }

  private *entries(b: Uint8Array): Generator<{ at: number; key: string; name: string; attr: number; first: number; size: number }> {
    const v = view(b);
    let long: string[] = [];
    for (let at = 0; at + 32 <= b.length && b[at]; at += 32) {
      if (b[at] === 0xe5) { long = []; continue; }
      const attr = b[at + 11];
      if ((attr & 0x3f) === 0x0f) {
        let part = '';
        for (const o of [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30]) { const x = v.getUint16(at + o, true); if (!x || x === 0xffff) break; part += String.fromCharCode(x); }
        long[(b[at] & 0x1f) - 1] = part;
        continue;
      }
      const key = String.fromCharCode(...b.subarray(at, at + 11)), ext = key.slice(8).trimEnd();
      const name = long.join('') || key.slice(0, 8).trimEnd() + (ext ? `.${ext}` : '');
      long = [];
      if (attr & 0x08) continue;
      yield { at, key, name, attr, first: v.getUint16(at + 20, true) * 65536 + v.getUint16(at + 26, true), size: v.getUint32(at + 28, true) };
    }
  }

  private async walk(): Promise<void> {
    this.root = this.chain(this.fs.rootCluster);
    const todo = [{ path: '', clusters: this.root }];
    for (let n = 0; todo.length; n++) {
      if (n > MAX_FOLDERS) bad('too many folders');
      const f = todo.pop()!;
      for (const e of this.entries(await this.folder(f.clusters))) {
        if (e.name === '.' || e.name === '..') continue;
        const path = f.path + e.name.toLowerCase();
        this.paths.add(path);
        const clusters = e.first ? this.chain(e.first) : [];
        if (e.attr & 0x10) { if (!clusters.length) bad('a folder'); todo.push({ path: `${path}/`, clusters }); } else if (clusters.length * this.fs.clusterBytes < e.size) bad('a file is longer than its clusters');
      }
    }
  }

  /** "EFI/Microsoft/Boot/BCD" */
  has(path: string): boolean { return this.paths.has(path.toLowerCase()); }

  /** Bytes that could still be written. */
  free(): number {
    let n = 0;
    for (let c = 2; c < this.fs.clusterCount + 2; c++) if (!this.next(c)) n++;
    return n * this.fs.clusterBytes;
  }

  /**
   * What to write so that the first folder has these files and none of `gone`: `fresh` goes into free clusters, `pieces`
   * after it. Files with these names that are there already are replaced. Null: no room.
   */
  async put(files: Array<{ name: string; data: Uint8Array }>, gone: string[] = [], now = new Date()): Promise<{ fresh: Fresh[]; pieces: Piece[] } | null> {
    const fat = this.fats[0].slice(), fv = view(fat), old = await this.folder(this.root), dir = old.slice(), dv = view(dir), size = this.fs.clusterBytes;
    const set = (c: number, x: number) => fv.setUint32(c * 4, ((fv.getUint32(c * 4, true) & 0xf0000000) | x) >>> 0, true);
    const names = new Set([...files.map((f) => f.name), ...gone].map(short));
    /** Given back by a file that goes; still named by what is on the disk until the pieces are written, so not used here. */
    const given = new Set<number>();
    for (const e of this.entries(old)) {
      if (!names.has(e.key) || e.attr & 0x10) continue;
      for (let c = e.first; c >= 2 && c < END;) { const n = this.next(c); set(c, 0); given.add(c); c = n; }
      dir[e.at] = 0xe5;
    }
    const spare: number[] = [];
    for (let c = 2; c < this.fs.clusterCount + 2; c++) if (!this.next(c, fat) && !given.has(c)) spare.push(c);
    const fresh: Fresh[] = [];
    for (const f of files) {
      if (!f.data.length) bad('an empty file');
      const mine = spare.splice(0, Math.ceil(f.data.length / size));
      if (mine.length * size < f.data.length) return null;
      mine.forEach((c, i) => set(c, mine[i + 1] ?? 0x0fffffff));
      // Neighbours in one go.
      for (let i = 0; i < mine.length;) {
        let n = 1;
        while (i + n < mine.length && mine[i + n] === mine[i] + n) n++;
        const data = new Uint8Array(n * size);
        data.set(f.data.subarray(i * size, (i + n) * size));
        fresh.push({ at: this.start + this.place(mine[i]), data });
        i += n;
      }
      let at = 0;
      while (at < dir.length && dir[at] && dir[at] !== 0xe5) at += 32;
      if (at >= dir.length) return null;
      // Behind the first empty entry nobody has to look: what was there may be anything.
      if (!dir[at] && at + 32 < dir.length) dir[at + 32] = 0;
      dir.fill(0, at, at + 32);
      dir.set(Uint8Array.from(short(f.name), (c) => c.charCodeAt(0)), at);
      const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
      dir[at + 11] = 0x20;
      dv.setUint16(at + 14, time, true); dv.setUint16(at + 16, date, true); dv.setUint16(at + 18, date, true); dv.setUint16(at + 22, time, true); dv.setUint16(at + 24, date, true);
      dv.setUint16(at + 20, mine[0] >>> 16, true); dv.setUint16(at + 26, mine[0] & 0xffff, true); dv.setUint32(at + 28, f.data.length, true);
    }
    const pieces = this.fats.flatMap((x, i) => differ(x, fat, this.start + (this.fs.reservedSectors + i * this.fs.fatSectors) * SECTOR));
    if (this.info && pieces.length) {
      // "Not known": Windows counts anew.
      const b = this.info.b.slice();
      view(b).setUint32(488, 0xffffffff, true); view(b).setUint32(492, 0xffffffff, true);
      pieces.push(...differ(this.info.b, b, this.start + this.info.at));
    }
    this.root.forEach((c, i) => pieces.push(...differ(old.subarray(i * size, (i + 1) * size), dir.subarray(i * size, (i + 1) * size), this.start + this.place(c))));
    return { fresh, pieces };
  }
}

/** The sectors that are not the same, neighbours together, up to 64 KiB. */
function differ(old: Uint8Array, next: Uint8Array, at: number): Piece[] {
  const out: Piece[] = [];
  let from = -1;
  for (let s = 0; s <= old.length; s += SECTOR) {
    let other = false;
    for (let i = s; s < old.length && i < s + SECTOR; i++) if (old[i] !== next[i]) { other = true; break; }
    if (other && from < 0) from = s;
    if (from >= 0 && (!other || s + SECTOR - from >= 65536)) {
      const end = other ? s + SECTOR : s;
      out.push({ at: at + from, old: old.slice(from, end), new: next.slice(from, end) });
      from = -1;
    }
  }
  return out;
}
