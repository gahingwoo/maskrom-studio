// A new FAT32 volume with files in it, as pieces: a big file (boot.wim) is
// read from where it is while the volume is written. What mkfs.vfat and mcopy
// did in woa-rockchip's CI, on the user's computer, without administrator
// rights. fat32.ts reads it back; test/winpe-local.test.ts checks it with
// fsck.fat where there is one.
//
// 4 KiB clusters, two FATs, every file in one run of clusters.

import { concatSource, type ByteSource, type Piece } from './pieces';

export interface FatFile { path: string; source: ByteSource }

const SECTOR = 512, CLUSTER = 4096, RESERVED = 32, ENTRY = 32;
/** Fewer clusters would make it FAT16 for Windows. */
const MIN_CLUSTERS = 65536;
const END = 0x0fffffff;

interface Dir { name: string; dirs: Map<string, Dir>; files: Array<{ name: string; source: ByteSource; first: number }>; first: number; clusters: number; short?: Map<string, string> }

/** `freeBytes`: room left for logs. `firstSector`: where the partition starts on the disk. */
export function makeFat32(files: FatFile[], o: { label: string; serial: number; freeBytes: number; firstSector: number; date: Date }): ByteSource {
  const root: Dir = { name: '', dirs: new Map(), files: [], first: 2, clusters: 0 };
  for (const f of files) {
    const p = f.path.split('/');
    const name = p.pop()!;
    let d = root;
    for (const x of p) {
      const k = x.toLowerCase();
      let c = d.dirs.get(k);
      if (!c) { c = { name: check(x), dirs: new Map(), files: [], first: 0, clusters: 0 }; d.dirs.set(k, c); }
      d = c;
    }
    if (f.source.size >= 2 ** 32) throw new Error(`${f.path} is too big for FAT32.`);
    if (d.dirs.has(name.toLowerCase()) || d.files.some((x) => x.name.toLowerCase() === name.toLowerCase())) throw new Error(`${f.path} is there twice.`);
    d.files.push({ name: check(name), source: f.source, first: 0 });
  }

  // Folders first, then the files, each in one run.
  let next = 2;
  const dirs: Dir[] = [];
  const placeDir = (d: Dir) => {
    d.short = shortNames([...[...d.dirs.values()].map((x) => x.name), ...d.files.map((x) => x.name)]);
    let n = d === root ? 1 : 2;
    for (const x of [...d.dirs.values(), ...d.files]) n += 1 + longEntries(x.name, d.short.get(x.name)!);
    d.clusters = Math.ceil((n * ENTRY) / CLUSTER);
    d.first = next;
    next += d.clusters;
    dirs.push(d);
    d.dirs.forEach(placeDir);
  };
  placeDir(root);
  const runs: Array<[number, number]> = dirs.map((d) => [d.first, d.clusters]);
  for (const d of dirs) {
    for (const f of d.files) {
      const n = Math.ceil(f.source.size / CLUSTER);
      f.first = n ? next : 0;
      if (n) runs.push([next, n]);
      next += n;
    }
  }
  const used = next - 2;
  const clusters = Math.max(MIN_CLUSTERS, used + Math.ceil(o.freeBytes / CLUSTER));
  const fatSectors = Math.ceil(((clusters + 2) * 4) / SECTOR);
  // The volume ends on a full MiB of the disk.
  const sectors = Math.ceil((RESERVED + 2 * fatSectors + clusters * (CLUSTER / SECTOR)) / 2048) * 2048;
  const have = Math.floor((sectors - RESERVED - 2 * fatSectors) / (CLUSTER / SECTOR));
  const count = Math.min(have, (fatSectors * SECTOR) / 4 - 2);

  const fat = new Uint8Array(fatSectors * SECTOR), fv = new DataView(fat.buffer);
  fv.setUint32(0, 0x0ffffff8, true);
  fv.setUint32(4, END, true);
  for (const [a, n] of runs) for (let i = 0; i < n; i++) fv.setUint32((a + i) * 4, i === n - 1 ? END : a + i + 1, true);

  const boot = new Uint8Array(RESERVED * SECTOR), bv = new DataView(boot.buffer);
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) boot[at + i] = s.charCodeAt(i); };
  const label = o.label.toUpperCase().padEnd(11).slice(0, 11);
  boot.set([0xeb, 0x58, 0x90]);
  text(3, 'MSDOS5.0');
  bv.setUint16(11, SECTOR, true);
  boot[13] = CLUSTER / SECTOR;
  bv.setUint16(14, RESERVED, true);
  boot[16] = 2;
  boot[21] = 0xf8;
  bv.setUint16(24, 63, true);
  bv.setUint16(26, 255, true);
  bv.setUint32(28, o.firstSector, true);
  bv.setUint32(32, sectors, true);
  bv.setUint32(36, fatSectors, true);
  bv.setUint32(44, 2, true);
  bv.setUint16(48, 1, true);
  bv.setUint16(50, 6, true);
  boot[64] = 0x80;
  boot[66] = 0x29;
  bv.setUint32(67, o.serial, true);
  text(71, label);
  text(82, 'FAT32   ');
  boot.set([0xf4, 0xeb, 0xfd], 90); // hlt; jmp: not started by a PC's old BIOS
  bv.setUint16(510, 0xaa55, true);
  bv.setUint32(512, 0x41615252, true);
  bv.setUint32(512 + 484, 0x61417272, true);
  bv.setUint32(512 + 488, count - used, true);
  bv.setUint32(512 + 492, next, true);
  bv.setUint32(512 + 508, 0xaa550000, true);
  bv.setUint32(1024 + 508, 0xaa550000, true);
  boot.copyWithin(6 * SECTOR, 0, 3 * SECTOR);

  const day = ((o.date.getUTCFullYear() - 1980) << 9) | ((o.date.getUTCMonth() + 1) << 5) | o.date.getUTCDate();
  const pieces: Piece[] = [{ kind: 'bytes', data: boot }, { kind: 'bytes', data: fat }, { kind: 'bytes', data: fat }];
  const parent = new Map<Dir, Dir>();
  for (const d of dirs) for (const c of d.dirs.values()) parent.set(c, d);
  for (const d of dirs) {
    const b = new Uint8Array(d.clusters * CLUSTER), v = new DataView(b.buffer);
    let at = 0;
    const put = (short: string, attr: number, first: number, size: number) => {
      for (let i = 0; i < 11; i++) b[at + i] = short.charCodeAt(i);
      b[at + 11] = attr;
      v.setUint16(at + 16, day, true);
      v.setUint16(at + 18, day, true);
      v.setUint16(at + 20, first >>> 16, true);
      v.setUint16(at + 24, day, true);
      v.setUint16(at + 26, first & 0xffff, true);
      v.setUint32(at + 28, size, true);
      at += ENTRY;
    };
    if (d === root) put(label, 0x08, 0, 0);
    else {
      const up = parent.get(d)!;
      put('.'.padEnd(11), DIR, d.first, 0);
      put('..'.padEnd(11), DIR, up === root ? 0 : up.first, 0);
    }
    const named = (name: string, attr: number, first: number, size: number) => {
      const short = d.short!.get(name)!;
      const n = longEntries(name, short);
      let sum = 0;
      for (let i = 0; i < 11; i++) sum = (((sum & 1) << 7) + (sum >> 1) + short.charCodeAt(i)) & 0xff;
      for (let k = n; k > 0; k--) {
        b[at] = k | (k === n ? 0x40 : 0);
        b[at + 11] = 0x0f;
        b[at + 13] = sum;
        LONG.forEach((off, i) => {
          const c = (k - 1) * 13 + i;
          v.setUint16(at + off, c < name.length ? name.charCodeAt(c) : c === name.length ? 0 : 0xffff, true);
        });
        at += ENTRY;
      }
      put(short, attr, first, size);
    };
    for (const c of d.dirs.values()) named(c.name, DIR, c.first, 0);
    for (const f of d.files) named(f.name, 0x20, f.first, f.source.size);
    pieces.push({ kind: 'bytes', data: b });
  }
  for (const d of dirs) {
    for (const f of d.files) {
      if (!f.source.size) continue;
      pieces.push({ kind: 'range', source: f.source, offset: 0, length: f.source.size });
      const rest = -f.source.size & (CLUSTER - 1);
      if (rest) pieces.push({ kind: 'zero', length: rest });
    }
  }
  const written = (RESERVED + 2 * fatSectors) * SECTOR + used * CLUSTER;
  pieces.push({ kind: 'zero', length: sectors * SECTOR - written });
  return concatSource(pieces);
}

const DIR = 0x10;
const LONG = [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30];

function check(name: string): string {
  if (!name || name === '.' || name === '..' || name.length > 255 || /[\0-\x1f"*/:<>?\\|]/.test(name) || /[. ]$/.test(name)) throw new Error(`"${name}" cannot be a name on FAT32.`);
  return name;
}

const pack = (base: string, ext: string) => base.padEnd(8) + ext.padEnd(3);

/** The long name's entries; none when the short name says it all. */
const longEntries = (name: string, short: string): number => {
  const i = name.lastIndexOf('.');
  return pack(i > 0 ? name.slice(0, i) : name, i > 0 ? name.slice(i + 1) : '') === short ? 0 : Math.ceil(name.length / 13);
};

function shortNames(names: string[]): Map<string, string> {
  const out = new Map<string, string>(), taken = new Set<string>();
  const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9!#$%&'()@^_`{}~-]/g, '');
  const fits = (n: string) => /^[A-Z0-9!#$%&'()@^_`{}~-]{1,8}(\.[A-Z0-9!#$%&'()@^_`{}~-]{1,3})?$/.test(n);
  // Names that are short already keep theirs, whatever comes before them.
  for (const n of names) if (fits(n.toUpperCase())) { const [b, e = ''] = n.toUpperCase().split('.'); out.set(n, pack(b, e)); taken.add(pack(b, e)); }
  for (const n of names) {
    if (out.has(n)) continue;
    const i = n.lastIndexOf('.');
    const base = clean(i > 0 ? n.slice(0, i) : n) || '_', ext = clean(i > 0 ? n.slice(i + 1) : '').slice(0, 3);
    for (let k = 1; ; k++) {
      const tail = `~${k}`;
      const s = pack(base.slice(0, 8 - tail.length) + tail, ext);
      if (!taken.has(s)) { taken.add(s); out.set(n, s); break; }
    }
  }
  return out;
}
