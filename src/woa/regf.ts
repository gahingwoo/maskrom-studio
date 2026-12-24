// Reads and changes a registry hive file (SYSTEM, SOFTWARE, BCD) that no
// Windows is using, on any system: what `reg load`, `reg add` and `reg
// delete` do on a Windows PC. Needed because WinPE is made here from the
// boot.wim of the user's own ISO (winpe-local.ts): the storage drivers have
// to be in its SYSTEM hive before it starts.
//
// Cells are never moved. A change writes new cells into new bins at the end
// of the file and marks the old ones as free, so everything not touched
// keeps its bytes. Format: msuhanov/regf's description of it, and hives
// Microsoft made. test/regf.test.ts reads the result with a second reader;
// CI loads it into Windows and compares it with DISM's result.

const NONE = 0xffffffff;
const BINS = 4096;
/** Longer values are kept in a list of cells ("db"), which is read here but never written. */
const BIG = 16344;
/** Entries of one list of subkeys, as many as Windows puts into one. */
const LEAF = 507;

export const REG_SZ = 1, REG_EXPAND_SZ = 2, REG_BINARY = 3, REG_DWORD = 4, REG_MULTI_SZ = 7;

export interface RegValue { name: string; type: number; data: Uint8Array }

export class NoRoom extends Error { constructor() { super('The registry hive has no room for this change.'); } }

const bad = (why: string): never => { throw new Error(`The registry hive is damaged (${why}).`); };
/** Windows sorts and finds names by their upper-case letters, one UTF-16 unit for one. */
const upper = (s: string) => { let o = ''; for (const c of s) { const u = c.toUpperCase(); o += u.length === c.length ? u : c; } return o; };

export const utf16 = (s: string): Uint8Array => {
  const b = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) { b[i * 2] = s.charCodeAt(i); b[i * 2 + 1] = s.charCodeAt(i) >> 8; }
  return b;
};
export const regSz = (s: string): Uint8Array => utf16(`${s}\0`);
export const dword = (n: number): Uint8Array => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };

export class Hive {
  private b: Uint8Array;
  private v: DataView;
  /** Bytes in use: the header and the bins. */
  private end: number;
  /** The free rest of the last bin added here. */
  private free = { at: 0, size: 0 };
  readonly minor: number;
  /** The size the file may have at most, or null. */
  private limit: number | null;

  /**
   * `limit`: for a hive that is written back over itself in place (src/repair), whose file cannot get larger. New
   * cells are then taken from the free ones first, and a change without room throws.
   */
  constructor(file: Uint8Array, o: { limit?: number } = {}) {
    this.limit = o.limit ?? null;
    if (file.length < BINS + 4096 || new TextDecoder('latin1').decode(file.subarray(0, 4)) !== 'regf') throw new Error('This is not a registry hive.');
    const h = new DataView(file.buffer, file.byteOffset, file.byteLength);
    if (h.getUint32(4, true) !== h.getUint32(8, true)) throw new Error('The registry hive was not closed properly: part of it is only in its log.');
    this.minor = h.getUint32(24, true);
    if (h.getUint32(20, true) !== 1 || this.minor < 3 || this.minor > 6) bad('its version');
    this.end = BINS + h.getUint32(40, true);
    if (this.end > file.length || this.end % 4096) bad('its size');
    if (checksum(h) !== h.getUint32(508, true)) bad('its checksum');
    this.b = new Uint8Array(this.end + (1 << 20));
    this.b.set(file.subarray(0, this.end));
    this.v = new DataView(this.b.buffer);
  }

  // --- cells ---------------------------------------------------------------------

  /** Where the contents of a cell are in the file, checked. */
  private cell(off: number, min = 4): { at: number; size: number } {
    const at = off + BINS;
    if (off === NONE || at + 4 > this.end || at % 8) bad('an offset');
    const size = -this.v.getInt32(at, true) - 4;
    if (size < min || at + 4 + size > this.end) bad('a cell');
    return { at: at + 4, size };
  }

  private alloc(bytes: number): number {
    const need = (bytes + 4 + 7) & ~7;
    if (this.limit !== null) { const at = this.fit(need); if (at !== null) return at; }
    if (this.free.size < need) {
      const size = Math.ceil((need + 32) / 4096) * 4096;
      const at = this.end;
      if (this.limit !== null && at + size > this.limit) throw new NoRoom();
      if (at + size > this.b.length) {
        const n = new Uint8Array(Math.max(at + size, this.b.length * 1.5 | 0));
        n.set(this.b.subarray(0, at));
        this.b = n; this.v = new DataView(n.buffer);
      }
      this.b.set([0x68, 0x62, 0x69, 0x6e], at); // "hbin"
      this.v.setUint32(at + 4, at - BINS, true);
      this.v.setUint32(at + 8, size, true);
      this.v.setInt32(at + 32, size - 32, true);
      this.end += size;
      // With a limit the new bin is a free cell like the others: fit() must be the only one that gives it out.
      if (this.limit !== null) return this.fit(need)!;
      this.free = { at: at + 32, size: size - 32 };
    }
    const at = this.free.at;
    const rest = this.free.size - need;
    this.free = { at: at + need, size: rest };
    if (rest) this.v.setInt32(at + need, rest, true);
    this.v.setInt32(at, -need, true);
    this.b.fill(0, at + 4, at + need);
    return at - BINS;
  }

  /** The first free cell that is large enough, in the bins that are there. */
  private fit(need: number): number | null {
    for (let bin = BINS; bin < this.end;) {
      const size = this.v.getUint32(bin + 8, true);
      if (this.v.getUint32(bin, true) !== 0x6e696268 || size < 4096 || size % 4096 || bin + size > this.end) bad('a bin');
      for (let at = bin + 32; at < bin + size;) {
        let s = this.v.getInt32(at, true);
        // Free cells next to each other are one.
        for (let next = at + s; s > 0 && next < bin + size; next = at + s) { const m = this.v.getInt32(next, true); if (m <= 0) break; s += m; }
        const n = Math.abs(s);
        if (n < 8 || n % 8 || at + n > bin + size) bad('a cell');
        if (s >= need) {
          if (s > need) this.v.setInt32(at + need, s - need, true);
          this.v.setInt32(at, -need, true);
          this.b.fill(0, at + 4, at + need);
          return at - BINS;
        }
        at += n;
      }
      bin += size;
    }
    return null;
  }

  private release(off: number) {
    if (off === NONE) return;
    const at = off + BINS;
    const size = this.v.getInt32(at, true);
    if (size >= 0) bad('a cell freed twice');
    this.v.setInt32(at, -size, true);
  }

  // --- keys ----------------------------------------------------------------------

  private nk(off: number): number {
    const { at } = this.cell(off, 76);
    if (this.v.getUint16(at, true) !== 0x6b6e) bad('a key');
    return at;
  }

  private name(at: number, len: number, ascii: boolean): string {
    if (at + len > this.end) bad('a name');
    return new TextDecoder(ascii ? 'latin1' : 'utf-16le').decode(this.b.subarray(at, at + len));
  }

  private keyName(off: number): string {
    const k = this.nk(off);
    return this.name(k + 76, this.v.getUint16(k + 72, true), (this.v.getUint16(k + 2, true) & 0x20) !== 0);
  }

  /** The subkeys of a key, in the hive's order; `lists` gets the cells that hold the order. */
  private kids(off: number, lists?: number[]): number[] {
    const k = this.nk(off);
    const out: number[] = [];
    const count = this.v.getUint32(k + 20, true);
    if (!count) return out;
    const leaf = (l: number, deep: number) => {
      const { at, size } = this.cell(l);
      lists?.push(l);
      const sig = this.v.getUint16(at, true), n = this.v.getUint16(at + 2, true);
      const step = sig === 0x666c || sig === 0x686c ? 8 : 4; // "lf", "lh"; "li", "ri"
      if (4 + n * step > size) bad('a list of keys');
      for (let i = 0; i < n; i++) {
        const o = this.v.getUint32(at + 4 + i * step, true);
        // Never more than the key says it has: a list of lists may name one list thousands of times.
        if (sig === 0x6972) { if (deep) bad('a list of keys'); leaf(o, 1); } else if (step === 8 || sig === 0x696c) { if (out.length >= count) bad('a count of keys'); out.push(o); } else bad('a list of keys');
      }
    };
    leaf(this.v.getUint32(k + 28, true), 0);
    if (out.length !== count) bad('a count of keys');
    return out;
  }

  private child(off: number, name: string): number | null {
    const n = upper(name);
    for (const o of this.kids(off)) if (upper(this.keyName(o)) === n) return o;
    return null;
  }

  private root(): number { return this.v.getUint32(36, true); }

  private find(path: string): number | null {
    let o = this.root();
    for (const p of split(path)) { const c = this.child(o, p); if (c === null) return null; o = c; }
    return o;
  }

  has(path: string): boolean { return this.find(path) !== null; }

  /** The names of the subkeys, or null when there is no such key. */
  keys(path: string): string[] | null {
    const o = this.find(path);
    return o === null ? null : this.kids(o).map((k) => this.keyName(k));
  }

  /** Makes a key and the ones above it that are not there; they get the security of the key they are in. */
  private make(path: string): number {
    let o = this.root();
    for (const p of split(path)) o = this.child(o, p) ?? this.add(o, p);
    return o;
  }

  createKey(path: string): void { this.make(path); }

  private add(parent: number, name: string): number {
    const lists: number[] = [];
    const kids = this.kids(parent, lists);
    const ascii = /^[\0-\xff]*$/.test(name);
    const raw = ascii ? Uint8Array.from(name, (c) => c.charCodeAt(0)) : utf16(name);
    if (!name.length || name.length > 255) throw new Error('A registry key needs a name of at most 255 characters.');
    const o = this.alloc(76 + raw.length);
    const k = this.nk0(o), p = this.nk(parent);
    const v = this.v;
    v.setUint16(k, 0x6b6e, true);
    v.setUint16(k + 2, ascii ? 0x20 : 0, true);
    this.b.copyWithin(k + 4, p + 4, p + 12); // the time of the key above
    v.setUint32(k + 16, parent, true);
    v.setUint32(k + 28, NONE, true);
    v.setUint32(k + 32, NONE, true);
    v.setUint32(k + 40, NONE, true);
    const sk = v.getUint32(p + 44, true);
    v.setUint32(k + 44, sk, true);
    const s = this.cell(sk, 20).at;
    if (v.getUint16(s, true) !== 0x6b73) bad('its security');
    v.setUint32(s + 12, v.getUint32(s + 12, true) + 1, true);
    v.setUint32(k + 48, NONE, true);
    v.setUint16(k + 72, raw.length, true);
    this.b.set(raw, k + 76);

    const u = upper(name);
    let i = kids.findIndex((x) => upper(this.keyName(x)) > u);
    if (i < 0) i = kids.length;
    kids.splice(i, 0, o);
    const list = this.writeLists(kids);
    for (const l of lists) this.release(l);
    const q = this.nk(parent);
    this.v.setUint32(q + 20, kids.length, true);
    this.v.setUint32(q + 28, list, true);
    // The longest name among the subkeys, in bytes as UTF-16; the upper half holds flags.
    if ((this.v.getUint16(q + 52, true)) < name.length * 2) this.v.setUint16(q + 52, name.length * 2, true);
    return o;
  }

  /** The place of a new key, before it has a signature. */
  private nk0(off: number): number { return this.cell(off, 76).at; }

  private writeLists(kids: number[]): number {
    const leaves: number[] = [];
    for (let i = 0; i < kids.length; i += LEAF) {
      const part = kids.slice(i, i + LEAF);
      const o = this.alloc(4 + part.length * 8);
      const at = o + BINS + 4;
      this.v.setUint16(at, this.minor >= 5 ? 0x686c : 0x666c, true);
      this.v.setUint16(at + 2, part.length, true);
      part.forEach((x, n) => {
        const name = this.keyName(x);
        this.v.setUint32(at + 4 + n * 8, x, true);
        this.v.setUint32(at + 8 + n * 8, this.minor >= 5 ? hash(name) : hint(name), true);
      });
      leaves.push(o);
    }
    if (leaves.length === 1) return leaves[0];
    const r = this.alloc(4 + leaves.length * 4);
    const at = r + BINS + 4;
    this.v.setUint16(at, 0x6972, true);
    this.v.setUint16(at + 2, leaves.length, true);
    leaves.forEach((x, n) => this.v.setUint32(at + 4 + n * 4, x, true));
    return r;
  }

  // --- values --------------------------------------------------------------------

  private valueCells(k: number): number[] {
    const n = this.v.getUint32(k + 36, true);
    if (!n) return [];
    const { at, size } = this.cell(this.v.getUint32(k + 40, true));
    if (n * 4 > size) bad('a list of values');
    return Array.from({ length: n }, (_, i) => this.v.getUint32(at + i * 4, true));
  }

  private vk(off: number): number {
    const { at } = this.cell(off, 20);
    if (this.v.getUint16(at, true) !== 0x6b76) bad('a value');
    return at;
  }

  private valueName(off: number): string {
    const x = this.vk(off);
    return this.name(x + 20, this.v.getUint16(x + 2, true), (this.v.getUint16(x + 16, true) & 1) !== 0);
  }

  private valueData(off: number): Uint8Array {
    const x = this.vk(off);
    const raw = this.v.getUint32(x + 4, true), len = raw & 0x7fffffff;
    if (raw & 0x80000000) return this.b.slice(x + 8, x + 8 + Math.min(len, 4));
    if (!len) return new Uint8Array(0);
    const c = this.cell(this.v.getUint32(x + 8, true));
    if (len <= BIG || this.v.getUint16(c.at, true) !== 0x6264) {
      if (len > c.size) bad('the data of a value');
      return this.b.slice(c.at, c.at + len);
    }
    const n = this.v.getUint16(c.at + 2, true);
    // Before the memory is taken: a length of 2 GiB in a hive of a few kilobytes.
    if (len > n * BIG) bad('the data of a value');
    const out = new Uint8Array(len);
    const list = this.cell(this.v.getUint32(c.at + 4, true));
    if (n * 4 > list.size) bad('the data of a value');
    for (let i = 0, at = 0; i < n && at < len; i++) {
      const part = this.cell(this.v.getUint32(list.at + i * 4, true));
      const take = Math.min(BIG, len - at, part.size);
      out.set(this.b.subarray(part.at, part.at + take), at);
      at += take;
    }
    return out;
  }

  /** The values of a key, or null when there is no such key. "" is the default value. */
  values(path: string): RegValue[] | null {
    const o = this.find(path);
    if (o === null) return null;
    return this.valueCells(this.nk(o)).map((x) => ({ name: this.valueName(x), type: this.v.getUint32(this.vk(x) + 12, true), data: this.valueData(x) }));
  }

  value(path: string, name: string): RegValue | null {
    return this.values(path)?.find((x) => upper(x.name) === upper(name)) ?? null;
  }

  /** Sets a value; the key is made when it is not there. */
  setValue(path: string, name: string, type: number, data: Uint8Array): void {
    if (data.length > BIG) throw new Error(`The registry value ${name} is too long to be written here.`);
    const key = this.make(path);
    const ascii = /^[\0-\xff]*$/.test(name);
    const raw = ascii ? Uint8Array.from(name, (c) => c.charCodeAt(0)) : utf16(name);
    let where = 0;
    if (data.length > 4) {
      where = this.alloc(data.length);
      this.b.set(data, where + BINS + 4);
    }
    const o = this.alloc(20 + raw.length);
    const x = o + BINS + 4;
    this.v.setUint16(x, 0x6b76, true);
    this.v.setUint16(x + 2, raw.length, true);
    this.v.setUint32(x + 4, data.length > 4 ? data.length : (data.length | 0x80000000) >>> 0, true);
    if (data.length > 4) this.v.setUint32(x + 8, where, true); else this.b.set(data, x + 8);
    this.v.setUint32(x + 12, type, true);
    this.v.setUint16(x + 16, ascii ? 1 : 0, true);
    this.b.set(raw, x + 20);

    const list = this.valueCells(this.nk(key));
    const i = list.findIndex((c) => upper(this.valueName(c)) === upper(name));
    if (i >= 0) { this.dropValue(list[i]); list[i] = o; } else list.push(o);
    this.writeValues(key, list);
    const k = this.nk(key);
    if (this.v.getUint32(k + 60, true) < name.length * 2) this.v.setUint32(k + 60, name.length * 2, true);
    if (this.v.getUint32(k + 64, true) < data.length) this.v.setUint32(k + 64, data.length, true);
  }

  deleteValue(path: string, name: string): boolean {
    const key = this.find(path);
    if (key === null) return false;
    const list = this.valueCells(this.nk(key));
    const i = list.findIndex((c) => upper(this.valueName(c)) === upper(name));
    if (i < 0) return false;
    this.dropValue(list[i]);
    list.splice(i, 1);
    this.writeValues(key, list);
    return true;
  }

  /**
   * Replaces a text in every string value of the hive, upper and lower case alike, by one that is not longer:
   * the values stay where they are. How many values were changed.
   */
  replaceText(from: string, to: string): number {
    if (to.length > from.length) throw new Error('The new text must not be longer.');
    const re = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    let n = 0;
    const walk = (key: number) => {
      for (const o of this.valueCells(this.nk(key))) {
        const x = this.vk(o), type = this.v.getUint32(x + 12, true), raw = this.v.getUint32(x + 4, true);
        if ((type !== REG_SZ && type !== REG_EXPAND_SZ && type !== REG_MULTI_SZ) || raw & 0x80000000 || raw < from.length * 2 || raw > BIG) continue;
        const old = new TextDecoder('utf-16le').decode(this.valueData(o)), next = old.replace(re, () => to);
        if (next === old) continue;
        const b = utf16(next), at = this.cell(this.v.getUint32(x + 8, true)).at;
        this.b.set(b, at);
        this.b.fill(0, at + b.length, at + raw);
        // Up to four bytes stand in the value itself; a path that short cannot come out of this.
        if (b.length <= 4) throw new Error('The new text is too short.');
        this.v.setUint32(x + 4, b.length, true);
        n++;
      }
      for (const k of this.kids(key)) walk(k);
    };
    walk(this.root());
    return n;
  }

  private dropValue(off: number) {
    const x = this.vk(off);
    const raw = this.v.getUint32(x + 4, true);
    // The parts of a long value stay behind unused: harmless, and none is replaced here.
    if (!(raw & 0x80000000) && raw) this.release(this.v.getUint32(x + 8, true));
    this.release(off);
  }

  private writeValues(key: number, list: number[]) {
    let o = NONE;
    if (list.length) {
      o = this.alloc(list.length * 4);
      list.forEach((x, i) => this.v.setUint32(o + BINS + 4 + i * 4, x, true));
    }
    const k = this.nk(key);
    if (this.v.getUint32(k + 36, true)) this.release(this.v.getUint32(k + 40, true));
    this.v.setUint32(k + 36, list.length, true);
    this.v.setUint32(k + 40, o, true);
  }

  // --- the file --------------------------------------------------------------------

  /** The hive as a file, closed properly, so that Windows does not look into the old logs beside it. */
  bytes(): Uint8Array {
    const seq = (this.v.getUint32(4, true) + 1) >>> 0;
    this.v.setUint32(4, seq, true);
    this.v.setUint32(8, seq, true);
    this.v.setUint32(40, this.end - BINS, true);
    this.v.setUint32(508, checksum(this.v), true);
    return this.b.slice(0, this.end);
  }
}

const split = (path: string) => path.split('\\').filter(Boolean);

function checksum(h: DataView): number {
  let x = 0;
  for (let i = 0; i < 508; i += 4) x ^= h.getUint32(i, true);
  x >>>= 0;
  return x === 0 ? 1 : x === 0xffffffff ? 0xfffffffe : x;
}

function hash(name: string): number {
  let h = 0;
  const u = upper(name);
  for (let i = 0; i < u.length; i++) h = (Math.imul(h, 37) + u.charCodeAt(i)) >>> 0;
  return h;
}

/** The first four letters, as older hives (BCD) have them. */
function hint(name: string): number {
  let h = 0;
  for (let i = 0; i < 4 && i < name.length; i++) { const c = name.charCodeAt(i); if (c > 255) return 0; h |= c << (i * 8); }
  return h >>> 0;
}
