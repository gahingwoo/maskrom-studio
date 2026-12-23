// Takes one image out of a WIM (boot.wim of a Windows ISO), changes files in
// it, and gives a new WIM with only that image. Nothing is unpacked but what
// is asked for: the compressed files are copied as they are, so a boot.wim of
// 500 MB takes seconds, on any system and without DISM.
//
// What is new (the changed files, the folder tree, the file table) is stored
// uncompressed, which the format allows for each file on its own. wimlib's
// description of the format; checked with wimlib, with DISM and by starting
// the result (docs/dev/winpe-local.md).

import { sha1 } from '@noble/hashes/legacy.js';
import { concatSource, type ByteSource, type Piece } from './pieces';
import { reader, resHdr, type Resource } from './wim-files';
import { utf16 } from './regf';

const METADATA = 0x02, COMPRESSED = 0x04, SOLID = 0x10;
const FLAG_LZX = 0x40000, FLAG_COMPRESSED = 0x2, FLAG_RP_FIX = 0x80;
const DIR = 0x10, REPARSE = 0x400;

interface Entry {
  /** The entry as it stands in the tree, with its other streams after it, each padded to 8 bytes. */
  raw: Uint8Array;
  name: string;
  children: Entry[] | null;
}

interface Blob { res: Resource; hash: string }

const hex = (b: Uint8Array) => { let s = ''; for (const x of b) s += (x < 16 ? '0' : '') + x.toString(16); return s; };
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u64 = (v: DataView, o: number) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 2 ** 32;
const put64 = (v: DataView, o: number, n: number) => { v.setUint32(o, n % 2 ** 32, true); v.setUint32(o + 4, Math.floor(n / 2 ** 32), true); };
const pad8 = (n: number) => Math.ceil(n / 8) * 8;
const ZERO = '0'.repeat(40);
const damaged = (): never => { throw new Error('The folder tree of the image is damaged.'); };

export interface WimEdit {
  source: ByteSource;
  /** Files in it, and the bytes of the ones that were left out. */
  files: number;
}

export class WimImageEditor {
  private readonly blobs = new Map<string, Blob>();
  private readonly added = new Map<string, Uint8Array>();
  private readonly security: Uint8Array;
  private readonly root: Entry;
  private readonly header: Uint8Array;
  private readonly xml: string;

  /** `index`: 1, 2, ... */
  constructor(private readonly src: ByteSource, index: number) {
    if (src.size < 208) throw new Error('The file is too small to be a Windows image.');
    const h = src.read(0, 208), v = view(h);
    if (new TextDecoder('latin1').decode(h.subarray(0, 8)) !== 'MSWIM\0\0\0') throw new Error('The file is not a Windows image.');
    const flags = v.getUint32(16, true);
    if (v.getUint16(42, true) !== 1) throw new Error('This is one part of a split image.');
    if (flags & FLAG_COMPRESSED && (!(flags & FLAG_LZX) || v.getUint32(20, true) !== 32768) || v.getUint32(12, true) !== 0x10d00) {
      throw new Error('The image is compressed in a way this app does not read. Use an ISO from Microsoft.');
    }
    this.header = h;
    const table = resHdr(h, 48);
    if (table.size > 256 << 20) throw new Error('The file table of the image cannot be read.');
    const t = reader(src, table)(0, table.originalSize);
    let n = 0, meta: Resource | null = null;
    for (let o = 0; o + 50 <= t.length; o += 50) {
      const res = resHdr(t, o);
      if (res.flags & SOLID) throw new Error('The image is compressed in a way this app does not read. Use an ISO from Microsoft.');
      if (res.offset + res.size > src.size) throw new Error('The image is incomplete. Was the download cut short?');
      if (res.flags & METADATA) { if (++n === index) meta = res; continue; }
      const hash = hex(t.subarray(o + 30, o + 50));
      this.blobs.set(hash, { res, hash });
    }
    if (!meta) throw new Error(`The image file has no image ${index}.`);
    const tree = reader(src, meta)(0, meta.originalSize);
    const xml = resHdr(h, 72);
    if (xml.flags & COMPRESSED || xml.size > 64 << 20) throw new Error('The description in the image cannot be read.');
    this.xml = imageXml(new TextDecoder('utf-16le').decode(src.read(xml.offset, xml.size)), index);

    const tv = view(tree);
    const sec = pad8(tv.getUint32(0, true));
    if (sec < 8 || sec + 102 > tree.length) damaged();
    this.security = tree.slice(0, sec);
    let left = 400_000;
    const one = (at: number): { e: Entry; next: number; sub: number } => {
      const len = u64(tv, at);
      if (len < 102 || at + len > tree.length || !--left) damaged();
      let end = at + pad8(len);
      const nb = tv.getUint16(at + 100, true);
      if (102 + nb > len) damaged();
      for (let k = tv.getUint16(at + 96, true); k > 0; k--) {
        if (end + 38 > tree.length) damaged();
        const s = u64(tv, end);
        if (s < 38 || end + s > tree.length) damaged();
        end += pad8(s);
      }
      const raw = new Uint8Array(end - at);
      raw.set(tree.subarray(at, Math.min(end, tree.length)));
      return { e: { raw, name: new TextDecoder('utf-16le').decode(tree.subarray(at + 102, at + 102 + nb)), children: tv.getUint32(at + 8, true) & DIR ? [] : null }, next: end, sub: u64(tv, at + 16) };
    };
    const seen = new Set<number>();
    const fill = (e: Entry, at: number) => {
      if (!at || !e.children) return;
      if (seen.has(at)) damaged();
      seen.add(at);
      const subs: Array<[Entry, number]> = [];
      for (;;) {
        if (at + 8 > tree.length) damaged();
        if (u64(tv, at) <= 8) break;
        const x = one(at);
        e.children.push(x.e);
        if (x.e.children && !(view(x.e.raw).getUint32(8, true) & REPARSE)) subs.push([x.e, x.sub]);
        at = x.next;
      }
      for (const [c, s] of subs) fill(c, s);
    };
    const r = one(sec);
    if (!r.e.children) damaged();
    this.root = r.e;
    fill(this.root, r.sub);
  }

  private walk(path: string): Entry | null {
    let e: Entry = this.root;
    for (const p of parts(path)) {
      const c = e.children?.find((x) => x.name.toLowerCase() === p.toLowerCase());
      if (!c) return null;
      e = c;
    }
    return e;
  }

  has(path: string): boolean { return this.walk(path) !== null; }

  /** The names in a folder, or null when there is none. */
  names(path: string): string[] | null { return this.walk(path)?.children?.map((x) => x.name) ?? null; }

  read(path: string): Uint8Array {
    const e = this.walk(path);
    if (!e || e.children) throw new Error(`The image has no ${path}.`);
    const hash = dataHash(e.raw);
    if (hash === ZERO) return new Uint8Array(0);
    const mine = this.added.get(hash);
    if (mine) return mine;
    const b = this.blobs.get(hash);
    if (!b) throw new Error(`The contents of ${path} are missing in the image.`);
    if (b.res.originalSize > 256 << 20) throw new Error(`${path} is too big to be read here.`);
    const data = reader(this.src, b.res)(0, b.res.originalSize);
    if (hex(sha1(data)) !== hash) throw new Error(`${path} in the image is damaged. Download the ISO again.`);
    return data;
  }

  /** Puts a file in place, new or instead of the one there; missing folders are made. */
  write(path: string, data: Uint8Array): void {
    const p = parts(path), name = p.pop()!;
    let dir = this.root;
    for (const x of p) {
      let c = dir.children!.find((y) => y.name.toLowerCase() === x.toLowerCase());
      if (!c) { c = { raw: entry(x, DIR, dir.raw, null), name: x, children: [] }; dir.children!.push(c); }
      if (!c.children) throw new Error(`${path}: ${x} is a file in the image.`);
      dir = c;
    }
    const old = dir.children!.findIndex((y) => y.name.toLowerCase() === name.toLowerCase());
    if (old >= 0 && dir.children![old].children) throw new Error(`${path} is a folder in the image.`);
    const hash = data.length ? hex(sha1(data)) : ZERO;
    if (data.length && !this.blobs.has(hash)) this.added.set(hash, data);
    // The security of the file it replaces, else of a file beside it, else of its folder.
    const like = old >= 0 ? dir.children![old] : dir.children!.find((y) => !y.children) ?? dir;
    const e: Entry = { raw: entry(old >= 0 ? like.name : name, 0x20, like.raw, hash), name, children: null };
    if (old >= 0) dir.children![old] = e; else dir.children!.push(e);
  }

  remove(path: string): boolean {
    const p = parts(path), name = p.pop()!;
    const dir = this.walk(p.join('\\'));
    const i = dir?.children?.findIndex((y) => y.name.toLowerCase() === name.toLowerCase()) ?? -1;
    if (i < 0) return false;
    dir!.children!.splice(i, 1);
    return true;
  }

  /** The new WIM. The same input gives the same bytes on every system. */
  build(): WimEdit {
    // --- the folder tree, and how often each content is used
    const refs = new Map<string, number>();
    let files = 0, dirs = 0;
    const count = (e: Entry) => {
      for (const h of hashes(e.raw)) if (h !== ZERO) refs.set(h, (refs.get(h) ?? 0) + 1);
      if (e.children) { dirs++; e.children.forEach(count); } else files++;
    };
    count(this.root);
    const at = new Map<Entry, number>();
    let size = this.security.length + this.root.raw.length + 8;
    const place = (e: Entry) => {
      if (!e.children || view(e.raw).getUint32(8, true) & REPARSE) return;
      at.set(e, size);
      for (const c of e.children) size += c.raw.length;
      size += 8;
      e.children.forEach(place);
    };
    place(this.root);
    const tree = new Uint8Array(size), tv = view(tree);
    tree.set(this.security);
    const put = (e: Entry, o: number) => { tree.set(e.raw, o); put64(tv, o + 16, at.get(e) ?? 0); };
    put(this.root, this.security.length);
    for (const [e, o] of at) { let p = o; for (const c of e.children!) { put(c, p); p += c.raw.length; } }

    // --- the contents, in the order they had
    const pieces: Piece[] = [];
    let pos = 208;
    const table: Uint8Array[] = [];
    const row = (o: { size: number; flags: number; offset: number; originalSize: number }, n: number, hash: Uint8Array) => {
      const r = new Uint8Array(50), v = view(r);
      header(r, 0, o);
      v.setUint16(24, 1, true);
      v.setUint32(26, n, true);
      r.set(hash, 30);
      table.push(r);
    };
    let last: Extract<Piece, { kind: 'range' }> | null = null;
    let total = 0;
    for (const b of [...this.blobs.values()].sort((x, y) => x.res.offset - y.res.offset)) {
      const n = refs.get(b.hash);
      if (!n) continue;
      refs.delete(b.hash);
      if (last && last.offset + last.length === b.res.offset) last.length += b.res.size;
      else { last = { kind: 'range', source: this.src, offset: b.res.offset, length: b.res.size }; pieces.push(last); }
      row({ ...b.res, flags: b.res.flags & COMPRESSED, offset: pos }, n, unhex(b.hash));
      pos += b.res.size;
      total += b.res.originalSize * n;
    }
    const plain = (data: Uint8Array, flags: number) => {
      pieces.push({ kind: 'bytes', data });
      const res = { size: data.length, flags, offset: pos, originalSize: data.length };
      pos += data.length;
      return res;
    };
    for (const [hash, data] of this.added) {
      const n = refs.get(hash);
      if (!n) continue;
      refs.delete(hash);
      row(plain(data, 0), n, unhex(hash));
      total += data.length * n;
    }
    if (refs.size) throw new Error('Files of the image have no contents in the file. Download the ISO again.');
    const metaRes = plain(tree, METADATA);
    const treeHash = sha1(tree);
    row(metaRes, 1, treeHash);
    const list = new Uint8Array(table.length * 50);
    table.forEach((r, i) => list.set(r, i * 50));
    const tableRes = plain(list, METADATA);
    const xml = this.xml.replace('<IMAGE ', `<TOTALBYTES>${pos}</TOTALBYTES><IMAGE `)
      .replace(/(<\/?)(DIRCOUNT|FILECOUNT)>(\d*)/g, (m, open: string, tag: string, x: string) => (open === '<' && x ? `<${tag}>${tag === 'DIRCOUNT' ? dirs : files}` : m))
      .replace(/(<IMAGE [\s\S]*?<TOTALBYTES>)\d+/, `$1${total}`);
    const xmlRes = plain(utf16(`\ufeff${xml}`), METADATA);

    // --- the header: one image, and it is the one that starts
    const h = new Uint8Array(208), v = view(h);
    h.set(this.header.subarray(0, 24));
    v.setUint32(16, v.getUint32(16, true) & (FLAG_COMPRESSED | FLAG_LZX | FLAG_RP_FIX), true);
    h.set(treeHash.subarray(0, 16), 24);
    v.setUint16(40, 1, true);
    v.setUint16(42, 1, true);
    v.setUint32(44, 1, true);
    header(h, 48, tableRes);
    header(h, 72, xmlRes);
    header(h, 96, metaRes);
    v.setUint32(120, 1, true);
    return { source: concatSource([{ kind: 'bytes', data: h }, ...pieces]), files };
  }
}

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean);
const unhex = (s: string) => Uint8Array.from({ length: s.length / 2 }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));

function header(b: Uint8Array, o: number, r: Resource) {
  const v = view(b);
  put64(v, o, r.size);
  b[o + 7] = r.flags;
  put64(v, o + 8, r.offset);
  put64(v, o + 16, r.originalSize);
}

/** Every content an entry names: its own, and those of its other streams. */
function hashes(raw: Uint8Array): string[] {
  const v = view(raw), out = [hex(raw.subarray(64, 84))];
  let at = pad8(u64(v, 0));
  for (let k = v.getUint16(96, true); k > 0; k--) { out.push(hex(raw.subarray(at + 16, at + 36))); at += pad8(u64(v, at)); }
  return out;
}

/** The content of the file itself: with other streams it can stand among them, without a name. */
function dataHash(raw: Uint8Array): string {
  const own = hex(raw.subarray(64, 84));
  if (own !== ZERO) return own;
  const v = view(raw);
  let at = pad8(u64(v, 0));
  for (let k = v.getUint16(96, true); k > 0; k--) { if (!v.getUint16(at + 36, true)) return hex(raw.subarray(at + 16, at + 36)); at += pad8(u64(v, at)); }
  return ZERO;
}

/** A new entry with the security and the times of another one. */
function entry(name: string, attributes: number, like: Uint8Array, hash: string | null): Uint8Array {
  const n = utf16(name);
  const len = 102 + n.length + 2;
  const raw = new Uint8Array(pad8(len)), v = view(raw);
  put64(v, 0, pad8(len));
  v.setUint32(8, attributes, true);
  raw.set(like.subarray(12, 16), 12);
  raw.set(like.subarray(40, 64), 40);
  if (hash) raw.set(unhex(hash), 64);
  v.setUint16(100, n.length, true);
  raw.set(n, 102);
  return raw;
}

function imageXml(text: string, index: number): string {
  const m = new RegExp(`<IMAGE INDEX="${index}">[\\s\\S]*?</IMAGE>`).exec(text);
  if (!m) throw new Error(`The image file does not describe image ${index}.`);
  return `<WIM>${m[0].replace(/^<IMAGE INDEX="\d+">/, '<IMAGE INDEX="1">')}</WIM>`;
}
