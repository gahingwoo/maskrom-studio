// The names in one folder of an edition inside install.wim, without applying
// or extracting the image: which packages it was serviced with is only there
// (shared/windows-version.ts packagedBuild). An image's folder tree is its
// "metadata resource": chunks of 32 KiB, each compressed on its own, so only
// the few chunks on the way to the folder are read (wimlib's documentation of
// the format, and Microsoft's [MS-PATCH] for LZX; checked against wimlib's
// own listing of Microsoft's images). LZX, what Microsoft's install.wim
// files have, and uncompressed images are read. LZMS (install.esd) and
// XPRESS are not: the caller then does not know, and says so.

import type { ByteSource } from './pieces';

const le16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const le32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const le64 = (b: Uint8Array, o: number) => le32(b, o) + le32(b, o + 4) * 2 ** 32;

/** Flags of a resource, and the header's flag for LZX. */
const METADATA = 0x02, COMPRESSED = 0x04, SOLID = 0x10, LZX = 0x40000;
const CHUNK = 32768;
/** More than any Windows image has in the folders read here; a damaged tree ends instead of going round. */
const MAX_NAMES = 200_000;

// --- LZX, one chunk -------------------------------------------------------------

const EXTRA: number[] = [], BASE: number[] = [];
for (let i = 0, at = 0; i < 30; i++) { EXTRA[i] = i < 4 ? 0 : (i >> 1) - 1; BASE[i] = at; at += 2 ** EXTRA[i]; }
const MAIN = 256 + 30 * 8, LENGTHS = 249;

/** Bits from 16-bit little-endian words, the highest first. */
class Bits {
  /** The next bits, the first one highest of `left`. */
  private word = 0;
  private left = 0;
  constructor(private readonly b: Uint8Array, private at = 0) {}
  /** The next n bits (at most 16) without taking them; past the end there are zeros. */
  peek(n: number): number {
    if (this.left < n) {
      if (this.at > this.b.length + 2) throw new Error('LZX: the chunk ends too early');
      const w = this.at < this.b.length ? this.b[this.at] | (this.b[this.at + 1] << 8) : 0;
      this.word = ((this.word & ((1 << this.left) - 1)) << 16) | w;
      this.at += 2;
      this.left += 16;
    }
    return (this.word >>> (this.left - n)) & ((1 << n) - 1);
  }
  skip(n: number) { this.left -= n; }
  bit(): number { return this.take(1); }
  take(n: number): number {
    if (n > 16) { const h = this.take(n - 16); return h * 65536 + this.take(16); }
    if (!n) return 0;
    const x = this.peek(n);
    this.left -= n;
    return x;
  }
  /** An uncompressed block starts at the next word; 1 to 16 bits are left out. */
  align(): number { if (!this.left) this.at += 2; if (this.left > 16) this.at -= 2; this.left = 0; return this.at; }
  seek(at: number) { this.at = at; this.left = 0; }
}

/** Codes up to this long are looked up at once. */
const FAST = 10;

/** A canonical prefix code from its lengths; reads one symbol. */
function code(lens: Uint8Array): (r: Bits) => number {
  const count = new Array<number>(18).fill(0);
  for (const l of lens) count[l]++;
  count[0] = 0;
  const start = new Array<number>(18).fill(0);
  for (let i = 1; i < 18; i++) start[i] = start[i - 1] + count[i - 1];
  const syms = new Uint16Array(lens.length), next = [...start];
  lens.forEach((l, s) => { if (l) syms[next[l]++] = s; });
  // symbol * 32 + length, for every start of FAST bits; 0: a longer code, or none
  const fast = new Uint16Array(1 << FAST);
  for (let l = 1, c = 0; l <= FAST; l++, c *= 2) {
    for (let i = 0; i < count[l]; i++, c++) {
      const from = c << (FAST - l);
      if (from < fast.length) fast.fill(syms[start[l] + i] * 32 + l, from, from + (1 << (FAST - l)));
    }
  }
  return (r) => {
    const f = fast[r.peek(FAST)];
    if (f) { r.skip(f & 31); return f >> 5; }
    const x = r.peek(16);
    let c = 0, first = 0;
    for (let l = 1; l <= 16; l++) {
      c = (x >> (16 - l)) & ((1 << l) - 1);
      if (c - first < count[l]) { r.skip(l); return syms[start[l] + c - first]; }
      first = (first + count[l]) * 2;
    }
    throw new Error('LZX: a code that does not exist');
  };
}

/** Code lengths as differences to the ones before, through a small code of their own. */
function readLengths(r: Bits, lens: Uint8Array, from: number, to: number) {
  const pre = new Uint8Array(20);
  for (let i = 0; i < 20; i++) pre[i] = r.take(4);
  const sym = code(pre);
  const delta = (s: number, old: number) => { if (s > 16) throw new Error('LZX: a length that does not exist'); return (old - s + 17) % 17; };
  for (let i = from; i < to;) {
    const s = sym(r);
    let n = 1, v = 0;
    if (s === 17) n = 4 + r.take(4);
    else if (s === 18) n = 20 + r.take(5);
    else if (s === 19) { n = 4 + r.take(1); v = delta(sym(r), lens[i]); }
    else v = delta(s, lens[i]);
    if (i + n > to) throw new Error('LZX: too many lengths');
    while (n--) lens[i++] = v;
  }
}

export function lzxChunk(b: Uint8Array, size: number): Uint8Array {
  const out = new Uint8Array(size), r = new Bits(b);
  const main = new Uint8Array(MAIN), length = new Uint8Array(LENGTHS);
  let r0 = 1, r1 = 1, r2 = 1, at = 0, e8 = false;
  while (at < size) {
    const type = r.take(3);
    const end = at + (r.bit() ? CHUNK : r.take(16));
    if (end > size || end === at) throw new Error('LZX: a block that does not fit');
    if (type === 3) {
      let p = r.align();
      if (p + 12 + end - at > b.length) throw new Error('LZX: the chunk ends too early');
      r0 = le32(b, p); r1 = le32(b, p + 4); r2 = le32(b, p + 8);
      p += 12;
      out.set(b.subarray(p, p + end - at), at);
      r.seek(p + (end - at) + ((end - at) & 1));
      at = end;
      e8 = true;
      continue;
    }
    if (type !== 1 && type !== 2) throw new Error('LZX: a block of no known kind');
    let aligned: ((r: Bits) => number) | null = null;
    if (type === 2) { const a = new Uint8Array(8); for (let i = 0; i < 8; i++) a[i] = r.take(3); aligned = code(a); }
    readLengths(r, main, 0, 256);
    readLengths(r, main, 256, MAIN);
    readLengths(r, length, 0, LENGTHS);
    if (main[0xe8]) e8 = true;
    const mainSym = code(main), lengthSym = code(length);
    while (at < end) {
      const s = mainSym(r);
      if (s < 256) { out[at++] = s; continue; }
      const slot = (s - 256) >> 3;
      let n = ((s - 256) & 7) + 2;
      if (n === 9) n += lengthSym(r);
      let d: number;
      if (slot === 0) d = r0;
      else if (slot === 1) { d = r1; r1 = r0; r0 = d; }
      else if (slot === 2) { d = r2; r2 = r0; r0 = d; }
      else {
        const x = EXTRA[slot];
        d = BASE[slot] - 2 + (aligned && x >= 3 ? r.take(x - 3) * 8 + aligned(r) : r.take(x));
        r2 = r1; r1 = r0; r0 = d;
      }
      if (d > at || at + n > end) throw new Error('LZX: a match outside the chunk');
      while (n--) { out[at] = out[at - d]; at++; }
    }
  }
  if (e8) undoE8(out);
  return out;
}

/** The call instructions of x86 code were made absolute before compression, in every kind of data. */
function undoE8(b: Uint8Array) {
  const FILE = 12_000_000;
  for (let i = 0; i < b.length - 10; i++) {
    if (b[i] !== 0xe8) continue;
    const abs = le32(b, i + 1) | 0;
    if (abs >= -i && abs < FILE) {
      const rel = abs >= 0 ? abs - i : abs + FILE;
      b[i + 1] = rel; b[i + 2] = rel >> 8; b[i + 3] = rel >> 16; b[i + 4] = rel >> 24;
    }
    i += 4;
  }
}

// --- the folder tree -------------------------------------------------------------

export interface Resource { size: number; flags: number; offset: number; originalSize: number }
export function resHdr(b: Uint8Array, o: number): Resource {
  const size = le32(b, o) + b[o + 4] * 2 ** 32 + b[o + 5] * 2 ** 40 + b[o + 6] * 2 ** 48;
  return { size, flags: b[o + 7], offset: le64(b, o + 8), originalSize: le64(b, o + 16) };
}

/** Reads anywhere in a resource, unpacking only the chunks it needs. */
export function reader(src: ByteSource, res: Resource): (off: number, n: number) => Uint8Array {
  if (!(res.flags & COMPRESSED)) return (off, n) => src.read(res.offset + off, Math.min(n, res.originalSize - off));
  const chunks = Math.ceil(res.originalSize / CHUNK);
  const table = (chunks - 1) * 4;
  if (res.originalSize > 1 << 30 || table >= res.size) throw new Error('the folder tree of the image is damaged');
  const t = table ? src.read(res.offset, table) : new Uint8Array(0);
  const startOf = (i: number) => (i === 0 ? 0 : le32(t, (i - 1) * 4));
  const kept = new Map<number, Uint8Array>();
  const chunk = (i: number): Uint8Array => {
    const there = kept.get(i);
    if (there) return there;
    const from = startOf(i), to = i + 1 < chunks ? startOf(i + 1) : res.size - table;
    const size = Math.min(CHUNK, res.originalSize - i * CHUNK);
    if (to <= from || to - from > size || table + to > res.size) throw new Error('the folder tree of the image is damaged');
    const raw = src.read(res.offset + table + from, to - from);
    const x = raw.length === size ? raw : lzxChunk(raw, size);
    if (kept.size > 200) kept.clear();
    kept.set(i, x);
    return x;
  };
  return (off, n) => {
    const out = new Uint8Array(Math.max(0, Math.min(n, res.originalSize - off)));
    for (let at = 0; at < out.length;) {
      const c = chunk(Math.floor((off + at) / CHUNK)), o = (off + at) % CHUNK;
      const part = c.subarray(o, o + out.length - at);
      out.set(part, at);
      at += part.length;
    }
    return out;
  };
}

/**
 * The names in a folder of image `index` (1, 2, ...; the XML's INDEX), or
 * null when the image has no such folder. Throws when it cannot be read.
 */
export function wimNames(src: ByteSource, index: number, folder: string[]): string[] | null {
  const h = src.read(0, 208);
  const flags = le32(h, 16);
  const table = resHdr(h, 48);
  if (table.flags & COMPRESSED || table.size > 256 << 20 || table.offset + table.size > src.size) throw new Error('the file table of the image cannot be read');
  const t = src.read(table.offset, table.size);
  // The metadata resources stand in the order of the images.
  let res: Resource | null = null;
  for (let o = 0, n = 0; o + 50 <= t.length; o += 50) if (t[o + 7] & METADATA && !(t[o + 7] & SOLID) && ++n === index) { res = resHdr(t, o); break; }
  if (!res || res.offset + res.size > src.size) throw new Error('the image has no folder tree');
  if (res.flags & COMPRESSED && (!(flags & LZX) || le32(h, 20) !== CHUNK)) throw new Error('the image is compressed in a way that is not read here');
  const read = reader(src, res);

  let left = MAX_NAMES;
  const entries = (at: number): Array<{ name: string; sub: number }> => {
    const out: Array<{ name: string; sub: number }> = [];
    for (;;) {
      const len = le64(read(at, 8), 0);
      if (len <= 8) return out;
      if (len < 102 || len > 1 << 17 || !--left) throw new Error('the folder tree of the image is damaged');
      const d = read(at, len);
      if (d.length < len) throw new Error('the folder tree of the image is damaged');
      const n = le16(d, 100);
      if (102 + n > len) throw new Error('the folder tree of the image is damaged');
      out.push({ name: new TextDecoder('utf-16le').decode(d.subarray(102, 102 + n)), sub: le64(d, 16) });
      at += Math.ceil(len / 8) * 8;
      // The entries of its other streams follow it.
      for (let k = le16(d, 96); k > 0; k--) {
        const s = le64(read(at, 8), 0);
        if (s < 38 || s > 1 << 17) throw new Error('the folder tree of the image is damaged');
        at += Math.ceil(s / 8) * 8;
      }
    }
  };
  // The security data stands first, then the root, whose only field of interest is where its folder is.
  let at = le64(read(Math.ceil(le32(read(0, 4), 0) / 8) * 8 + 16, 8), 0);
  for (const name of folder) {
    const e = at ? entries(at).find((x) => x.name.toLowerCase() === name.toLowerCase()) : undefined;
    if (!e) return null;
    at = e.sub;
  }
  return at ? entries(at).map((x) => x.name) : [];
}
