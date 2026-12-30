// Reads files from an NTFS volume through a raw disk, on any system: macOS
// mounts NTFS read only and Linux needs rights to mount it. Nothing here
// writes. What a change needs to know about a file, where each of its bytes
// lies on the disk, comes out of runs(); the change itself is in patch.ts.
// Format: the public descriptions of the Linux drivers (ntfs3, ntfs-3g).

export type Read = (offset: number, length: number) => Promise<Uint8Array>;
/** A piece of a file on the disk, in bytes; `at` null: a hole. */
export interface Run { from: number; bytes: number; at: number | null }

export class NtfsError extends Error {}
/** Nothing here is read whole that is larger: a registry, a log, a driver. The size comes from the disk. */
const MAX_READ = 1 << 30;
const bad = (why: string): never => { throw new NtfsError(`The Windows partition cannot be read (${why}).`); };

const SECTOR = 512;
const BLOCK = 1 << 20;
const ROOT = 5;
const TYPE = { standard: 0x10, list: 0x20, name: 0x30, volumeInfo: 0x70, data: 0x80, indexRoot: 0x90, indexAlloc: 0xa0 };

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const ascii = (b: Uint8Array, at: number, n: number) => new TextDecoder('latin1').decode(b.subarray(at, at + n));
const wide = (b: Uint8Array, at: number, chars: number) => new TextDecoder('utf-16le').decode(b.subarray(at, at + chars * 2));
const big = (v: DataView, at: number) => Number(v.getBigUint64(at, true));

/** Puts back the last two bytes of every sector; false when a part of the block is older than the rest. */
export function fixup(b: Uint8Array): boolean {
  const v = view(b);
  const at = v.getUint16(4, true), n = v.getUint16(6, true);
  if (n < 1 || at + n * 2 > SECTOR - 2 || (n - 1) * SECTOR !== b.length) return false;
  const mark = v.getUint16(at, true);
  for (let i = 1; i < n; i++) {
    const end = i * SECTOR - 2;
    if (v.getUint16(end, true) !== mark) return false;
    v.setUint16(end, v.getUint16(at + i * 2, true), true);
  }
  return true;
}

interface Attr { type: number; name: string; flags: number; /** The first cluster of this piece. */ first: number; data: Uint8Array | null; runs: Run[]; size: number; written: number }
export interface Entry { name: string; ref: number; folder: boolean; size: number; /** Last written, in ms since 1970. */ time: number }

export interface File {
  name: string;
  ref: number;
  size: number;
  /** Bytes from the start that were ever written; behind them Windows reads zeros. */
  written: number;
  /** In the file's record, for a very small file. */
  inline: Uint8Array | null;
  runs: Run[];
  /** Compressed or encrypted by Windows: its bytes on the disk are not its contents. */
  packed: boolean;
  /** Where the records that describe it lie on the disk, with the journal number of each. */
  records: Array<{ at: number; bytes: number; lsn: bigint }>;
  /** Clusters that hold more of its description (a long attribute list). */
  lists: Run[];
}

export type State = 'ok' | 'bitlocker' | 'not-ntfs';

export function volumeKind(boot: Uint8Array): State {
  const id = ascii(boot, 3, 8);
  return id === '-FVE-FS-' ? 'bitlocker' : id === 'NTFS    ' ? 'ok' : 'not-ntfs';
}

export class Ntfs {
  private mft: Run[] = [];
  private folders = new Map<number, Entry[]>();
  private constructor(private disk: Read, readonly start: number, readonly bytes: number, readonly cluster: number, readonly record: number, private index: number) {}

  /** `read` reads the disk, in whole sectors; the volume lies at `start`. */
  static async open(read: Read, start: number, bytes: number): Promise<Ntfs> {
    const boot = await read(start, 4096);
    if (volumeKind(boot) !== 'ok') bad('it is not NTFS');
    const v = view(boot);
    const sector = v.getUint16(11, true), raw = boot[13];
    const per = raw > 0x80 ? 2 ** (256 - raw) : raw;
    const cluster = sector * per;
    if (sector !== SECTOR || !per || cluster > 2 << 20 || cluster % SECTOR) bad('its cluster size');
    const length = (x: number) => (x > 0 ? x * cluster : 2 ** -x);
    const n = new Ntfs(read, start, Math.min(bytes, big(v, 40) * SECTOR), cluster, length(v.getInt8(64)), length(v.getInt8(68)));
    if (n.record < 1024 || n.record > 4096 || n.index < 512 || n.index > 65536) bad('its record size');
    // The first records are together; the rest of the table is found with the first one.
    n.mft = [{ from: 0, bytes: 16 * n.record, at: start + big(v, 48) * cluster }];
    const all = await n.attrs(0);
    const data = join(all, TYPE.data, '');
    if (!data || data.data) bad('its file table');
    n.mft = data!.runs;
    return n;
  }

  /** The bytes of these runs, any place and length. Holes read as zeros. */
  private async readRuns(runs: Run[], from: number, length: number): Promise<Uint8Array> {
    const out = new Uint8Array(length);
    for (const r of runs) {
      const a = Math.max(from, r.from), b = Math.min(from + length, r.from + r.bytes);
      if (a >= b || r.at === null) continue;
      out.set(await this.raw(r.at + a - r.from, b - a), a - from);
    }
    return out;
  }

  private async raw(at: number, length: number): Promise<Uint8Array> {
    if (at < this.start || at + length > this.start + this.bytes) bad('a place outside of it');
    const out = new Uint8Array(length);
    for (let done = 0; done < length;) {
      const p = at + done, lead = p % SECTOR;
      const n = Math.min(BLOCK - lead, length - done);
      const got = await this.disk(p - lead, Math.ceil((lead + n) / SECTOR) * SECTOR);
      out.set(got.subarray(lead, lead + n), done);
      done += n;
    }
    return out;
  }

  private place(ref: number): number {
    const from = ref * this.record;
    const r = this.mft.find((x) => from >= x.from && from + this.record <= x.from + x.bytes);
    return r && r.at !== null ? r.at + from - r.from : bad('a file number');
  }

  private async readRecord(ref: number): Promise<{ b: Uint8Array; at: number }> {
    const at = this.place(ref);
    const b = await this.raw(at, this.record);
    if (ascii(b, 0, 4) !== 'FILE' || !fixup(b)) bad(`file record ${ref}`);
    const v = view(b);
    if (!(v.getUint16(22, true) & 1)) bad(`file record ${ref} is not in use`);
    if (v.getUint16(4, true) >= 48 && v.getUint32(44, true) !== ref) bad(`file record ${ref} has another number`);
    return { b, at };
  }

  private parse(b: Uint8Array): Attr[] {
    const v = view(b), out: Attr[] = [];
    // The mark at the end has 8 bytes and may be the last in the record: a record can be full to that point.
    for (let at = v.getUint16(20, true); at + 8 <= b.length;) {
      const type = v.getUint32(at, true);
      if (type === 0xffffffff) return out;
      if (at + 24 > b.length) break;
      const size = v.getUint32(at + 4, true);
      if (size < 24 || size % 8 || at + size > b.length) break;
      const name = wide(b, at + v.getUint16(at + 10, true), b[at + 9]);
      const flags = v.getUint16(at + 12, true);
      if (b[at + 8]) {
        const first = big(v, at + 16);
        out.push({ type, name, flags, first, data: null, runs: this.runs(b.subarray(at + v.getUint16(at + 32, true), at + size), first),
          size: first ? 0 : big(v, at + 48), written: first ? 0 : big(v, at + 56) });
      } else {
        const len = v.getUint32(at + 16, true), off = v.getUint16(at + 20, true);
        if (off + len > size) break;
        out.push({ type, name, flags, first: 0, data: b.slice(at + off, at + off + len), runs: [], size: len, written: len });
      }
      at += size;
    }
    return bad('an attribute');
  }

  private runs(b: Uint8Array, first: number): Run[] {
    const out: Run[] = [];
    const int = (at: number, n: number, signed: boolean) => {
      let x = 0;
      for (let i = n - 1; i >= 0; i--) x = x * 256 + b[at + i];
      return signed && n && b[at + n - 1] & 0x80 ? x - 2 ** (8 * n) : x;
    };
    let lcn = 0, from = first * this.cluster;
    for (let at = 0; at < b.length && b[at];) {
      const n = b[at] & 15, m = b[at] >> 4;
      if (!n || n > 7 || m > 7 || at + 1 + n + m > b.length) bad('a list of clusters');
      const bytes = int(at + 1, n, false) * this.cluster;
      if (m) lcn += int(at + 1 + n, m, true);
      out.push({ from, bytes, at: m ? this.start + lcn * this.cluster : null });
      from += bytes;
      at += 1 + n + m;
    }
    return out;
  }

  private async attrs(ref: number, seen?: { records: File['records']; lists: Run[] }): Promise<Attr[]> {
    const take = async (n: number) => {
      const { b, at } = await this.readRecord(n);
      seen?.records.push({ at, bytes: this.record, lsn: view(b).getBigUint64(8, true) });
      return this.parse(b);
    };
    const all = await take(ref);
    const list = all.find((a) => a.type === TYPE.list);
    if (!list) return all;
    if (!list.data) seen?.lists.push(...list.runs);
    if (list.size > 1 << 20) bad('an attribute list');
    const d = list.data ?? await this.readRuns(list.runs, 0, list.size);
    const v = view(d);
    const more = new Set<number>();
    for (let at = 0; at + 26 <= d.length;) {
      const size = v.getUint16(at + 4, true);
      if (size < 26) bad('an attribute list');
      const n = v.getUint32(at + 16, true) + v.getUint16(at + 20, true) * 2 ** 32;
      if (n !== ref) more.add(n);
      at += size;
    }
    if (more.size > 4096) bad('an attribute list');
    for (const n of more) all.push(...await take(n));
    return all;
  }

  // --- files -------------------------------------------------------------------

  /** What is in a folder, by its number; the DOS names are left out. */
  private async entries(ref: number): Promise<Entry[]> {
    const had = this.folders.get(ref);
    if (had) return had;
    const all = await this.attrs(ref);
    const root = join(all, TYPE.indexRoot, '$I30');
    if (!root?.data) bad('a folder');
    const out: Entry[] = [];
    const walk = (b: Uint8Array, head: number) => {
      const v = view(b);
      const end = head + v.getUint32(head + 4, true);
      for (let at = head + v.getUint32(head, true); at + 16 <= end && end <= b.length;) {
        const size = v.getUint16(at + 8, true);
        if (v.getUint16(at + 12, true) & 2) return;
        if (size < 82 || at + size > end) bad('a folder');
        const k = at + 16;
        if (b[k + 65] !== 2) {
          out.push({ name: wide(b, k + 66, b[k + 64]), ref: v.getUint32(at, true) + v.getUint16(at + 4, true) * 2 ** 32,
            folder: (v.getUint32(k + 56, true) & 0x10000000) !== 0, size: big(v, k + 48), time: big(v, k + 16) / 10000 - 11644473600000 });
        }
        at += size;
      }
    };
    walk(root!.data!, 16);
    const more = join(all, TYPE.indexAlloc, '$I30');
    if (more && !more.data) {
      // Blocks that are free now still hold names: only those in the bitmap count.
      const map = join(all, 0xb0, '$I30');
      const used = map ? map.data ?? await this.readRuns(map.runs, 0, map.size) : null;
      if (more.size > 256 << 20) bad('a folder');
      const b = await this.readRuns(more.runs, 0, more.size);
      for (let at = 0, i = 0; at + this.index <= b.length; at += this.index, i++) {
        if (used && !(used[i >> 3] & (1 << (i & 7)))) continue;
        const x = b.subarray(at, at + this.index);
        if (ascii(x, 0, 4) !== 'INDX' || !fixup(x)) bad('a folder');
        walk(x, 24);
      }
    }
    this.folders.set(ref, out);
    return out;
  }

  private async find(path: string): Promise<Entry | null> {
    let at: Entry = { name: '', ref: ROOT, folder: true, size: 0, time: 0 };
    for (const p of path.split('\\').filter(Boolean)) {
      if (!at.folder) return null;
      const next = (await this.entries(at.ref)).find((e) => e.name.toLowerCase() === p.toLowerCase());
      if (!next) return null;
      at = next;
    }
    return at;
  }

  /** The names in a folder, or null when there is no such folder. */
  async list(path: string): Promise<Entry[] | null> {
    const e = await this.find(path);
    return e?.folder ? this.entries(e.ref) : null;
  }

  async file(path: string): Promise<File | null> {
    const e = await this.find(path);
    return e && !e.folder ? this.fileOf(e.ref, e.name) : null;
  }

  private async fileOf(ref: number, name: string): Promise<File> {
    const seen = { records: [] as File['records'], lists: [] as Run[] };
    const all = await this.attrs(ref, seen);
    const d = join(all, TYPE.data, '');
    if (!d) return bad(`${name} has no contents`);
    // Compressed, encrypted, or packed by "compact" (its contents are in a stream of their own).
    const packed = (d.flags & 0x40ff) !== 0 || all.some((a) => a.name === 'WofCompressedData');
    return { name, ref, size: d.size, written: d.written, inline: d.data, runs: d.runs, packed, ...seen };
  }

  /** The contents, or a part. */
  async read(f: File, from = 0, length = f.size - from): Promise<Uint8Array> {
    if (f.packed) throw new NtfsError(`${f.name} is compressed or encrypted.`);
    if (length > MAX_READ) throw new NtfsError(`${f.name} is too large to be read at once.`);
    if (f.inline) return f.inline.slice(from, from + length);
    const out = await this.readRuns(f.runs, from, length);
    if (from + length > f.written) out.fill(0, Math.max(0, f.written - from));
    return out;
  }

  /**
   * All that lies in the file's clusters, also behind its end. After a power cut the file's length may still wait in
   * the journal while the contents are there; only for contents that prove themselves (the registry's logs).
   */
  async readAll(f: File): Promise<Uint8Array> {
    if (f.inline || f.packed || !f.runs.length) return this.read(f);
    if (f.runs[f.runs.length - 1].from + f.runs[f.runs.length - 1].bytes > MAX_READ) throw new NtfsError(`${f.name} is too large to be read at once.`);
    return this.readRuns(f.runs, 0, f.runs[f.runs.length - 1].from + f.runs[f.runs.length - 1].bytes);
  }

  /** The disk places of a part of a file, for writing over it; throws when a part has none. */
  places(f: File, from: number, length: number): Array<{ at: number; from: number; bytes: number }> {
    if (f.packed || f.inline) throw new NtfsError(`${f.name} is not stored in a way that can be changed here.`);
    if (from + length > Math.min(f.size, f.written)) throw new NtfsError(`${f.name} is shorter than the change.`);
    const out: Array<{ at: number; from: number; bytes: number }> = [];
    for (const r of f.runs) {
      const a = Math.max(from, r.from), b = Math.min(from + length, r.from + r.bytes);
      if (a >= b) continue;
      if (r.at === null) throw new NtfsError(`${f.name} has a hole where the change goes.`);
      out.push({ at: r.at + a - r.from, from: a, bytes: b - a });
    }
    if (out.reduce((n, x) => n + x.bytes, 0) !== length) throw new NtfsError(`The places of ${f.name} are not all known.`);
    return out;
  }

  // --- the state of the volume ----------------------------------------------------

  /** Windows wants to check this volume ("dirty"). */
  async marked(): Promise<boolean> {
    const info = (await this.attrs(3)).find((a) => a.type === TYPE.volumeInfo)?.data;
    if (!info || info.length < 12) return bad('its state');
    return (view(info).getUint16(10, true) & 1) !== 0;
  }

  /** Windows sleeps in hiberfil.sys (hibernation, or the fast start after a shutdown). */
  async hibernated(): Promise<boolean> {
    const f = await this.file('hiberfil.sys');
    if (!f || f.size < 4096) return false;
    const id = ascii(await this.read(f, 0, 4096), 0, 4).toLowerCase();
    return id === 'hibr' || id === 'rstr';
  }

  journal(): Promise<File> { return this.fileOf(2, '$LogFile'); }

  /** Bytes that no file has. After a power cut the journal may know better, by a little. */
  async free(): Promise<number> {
    const map = await this.read(await this.fileOf(6, '$Bitmap'));
    const clusters = Math.min(map.length * 8, Math.floor(this.bytes / this.cluster));
    let used = 0;
    for (let c = 0; c < clusters; c++) if (map[c >> 3] & (1 << (c & 7))) used++;
    return (clusters - used) * this.cluster;
  }
}

/** An attribute that is spread over several records, as one. */
function join(all: Attr[], type: number, name: string): Attr | null {
  const parts = all.filter((a) => a.type === type && a.name === name).sort((a, b) => a.first - b.first);
  if (!parts.length) return null;
  if (parts[0].first) bad('an attribute without a start');
  const runs = parts.flatMap((p) => p.runs);
  for (let i = 1; i < runs.length; i++) if (runs[i].from !== runs[i - 1].from + runs[i - 1].bytes) bad('a list of clusters');
  return { ...parts[0], runs };
}
