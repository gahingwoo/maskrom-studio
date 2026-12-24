// A firmware update as regions in the order of src/shared/safe-order.ts:
// the idblock at sector 1088, then the one at sector 64, then the FIT, each
// with its first write unit taken away first and written last, only the
// sectors that differ, never the UEFI settings, and nothing of the zeros an
// image carries between its parts. A power cut then leaves a whole idblock at
// one of the two places the BootROM looks at, and a FIT that is either whole
// or has no header (the SPL then goes on instead of starting half of it).
//
// The medium is read to find what differs. Where it cannot be read, or the
// read is not trusted (over MaskROM past 32 MiB), everything counts as
// different and is written.

import { planSafeOrder, type SafeRegion } from '../shared/safe-order';
import { bytesSource, sliceSource, type ByteSource } from './pieces';
import type { Region } from './stage-layout';

const SECTOR = 512;
/** The idblock's first place, and the second one the BootROM looks at: 1024 sectors on. */
export const IDB_LBA = 64;
export const IDB_SECOND_LBA = 1088;
/** A second place only for an idblock this short: the TaishanPi 4M's FIT starts at sector 2048. */
export const IDB_SECOND_MAX = 960;
/** Differing sectors closer than this are written as one run (fewer writes; what lies between is the same bytes). */
const JOIN = 256;
const CHUNK = 1024;

type Read = (lba: number, sectors: number) => Promise<Uint8Array | null> | Uint8Array | null;

export interface SafeFirmware {
  /** The image; its byte 0 is sector 0 of the medium. */
  image: ByteSource;
  /** Reads the medium; absent or null results: nothing is known, everything is written. */
  read?: Read;
  /** Reads are trusted below this sector (MaskROM: 65536). */
  trustedSectors?: number;
  /** Sectors per write unit: 1, or 8 on SPI NOR. */
  unit?: number;
  /** The FIT: first sector, and the first sector past what is written of it. */
  fit: { lba: number; endLba: number };
  /** [sector, count] never written: the UEFI settings. */
  keep?: Array<[number, number]>;
  /** A second idblock place on this medium (not on the ROCK 4D's flash, where sector 1088 is inside the FIT). */
  secondIdblock: boolean;
  /** Where a second FIT's header would be (0x3000 on RK3576 eMMC): cleared last when the image has none there. */
  staleFitLba?: number;
  labels?: { loader?: string; loaderSecond?: string; firmware?: string };
}

/** The idblock's length in sectors: from its header ("RKNS", up to four images), else what the image holds before the FIT. */
export function idblockSectors(image: ByteSource, fitLba: number): number {
  const limit = Math.min(1024, fitLba - IDB_LBA);
  const head = image.read(IDB_LBA * SECTOR, 4 * SECTOR);
  let n = 0;
  if (head[0] === 0x52 && head[1] === 0x4b && head[2] === 0x4e && head[3] === 0x53) {
    const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const images = Math.min(v.getUint32(8, true) >>> 16, 4);
    for (let i = 0; i < images; i++) {
      const so = v.getUint32(120 + i * 88, true);
      n = Math.max(n, (so & 0xffff) + (so >>> 16));
    }
  }
  if (n > 4 && n <= limit) return n;
  // No usable header: up to the last sector that is not zeros.
  const all = image.read(IDB_LBA * SECTOR, limit * SECTOR);
  let last = 0;
  for (let i = all.length - 1; i >= 0; i--) if (all[i] !== 0) { last = Math.floor(i / SECTOR) + 1; break; }
  return Math.max(last, 1);
}

const isFit = (b: Uint8Array | null) => !!b && b[0] === 0xd0 && b[1] === 0x0d && b[2] === 0xfe && b[3] === 0xed;

/** What of [lba, lba+sectors) on the medium differs from `want`, as runs of sectors, and whether the first unit is zeros. */
async function compare(p: SafeFirmware, lba: number, want: ByteSource, unit: number, blank: number): Promise<Pick<SafeRegion, 'differ' | 'markOnMedium'>> {
  const sectors = want.size / SECTOR;
  const all: Pick<SafeRegion, 'differ' | 'markOnMedium'> = { differ: [[0, sectors]], markOnMedium: 'other' };
  if (!p.read || (p.trustedSectors !== undefined && lba + sectors > p.trustedSectors)) return all;
  const differ: Array<[number, number]> = [];
  let mark: 'zero' | 'other' = 'other';
  for (let at = 0; at < sectors; at += CHUNK) {
    const n = Math.min(CHUNK, sectors - at);
    const got = await p.read(lba + at, n);
    if (!got || got.length < n * SECTOR) return all;
    const exp = want.read(at * SECTOR, n * SECTOR);
    if (at === 0) mark = got.subarray(0, Math.min(unit, n) * SECTOR).every((x) => x === blank) ? 'zero' : 'other';
    for (let s = 0; s < n; s++) {
      let same = true;
      for (let i = s * SECTOR, e = i + SECTOR; i < e; i++) if (got[i] !== exp[i]) { same = false; break; }
      if (same) continue;
      const last = differ[differ.length - 1];
      if (last && at + s - (last[0] + last[1]) < JOIN) last[1] = at + s + 1 - last[0];
      else differ.push([at + s, 1]);
    }
  }
  return { differ, markOnMedium: mark };
}

/** The regions of a firmware update, in the order they are written. */
export async function safeFirmwareRegions(p: SafeFirmware): Promise<Region[]> {
  const unit = p.unit ?? 1;
  const blank = 0;        // the first unit is taken away by writing zeros, on every medium
  const idb = idblockSectors(p.image, p.fit.lba);
  const loader = p.labels?.loader ?? 'The boot loader';
  const want: Array<{ name: string; lba: number; source: ByteSource }> = [];
  if (p.secondIdblock && idb <= IDB_SECOND_MAX && IDB_SECOND_LBA + idb <= p.fit.lba) {
    want.push({ name: p.labels?.loaderSecond ?? `${loader}, second place`, lba: IDB_SECOND_LBA, source: sliceSource(p.image, IDB_LBA * SECTOR, idb * SECTOR) });
  }
  want.push({ name: loader, lba: IDB_LBA, source: sliceSource(p.image, IDB_LBA * SECTOR, idb * SECTOR) });
  want.push({ name: p.labels?.firmware ?? 'The firmware', lba: p.fit.lba, source: sliceSource(p.image, p.fit.lba * SECTOR, (p.fit.endLba - p.fit.lba) * SECTOR) });

  const regions: SafeRegion[] = [];
  const sources = new Map<string, { lba: number; source: ByteSource }>();
  for (const w of want) {
    regions.push({ name: w.name, lba: w.lba, sectors: w.source.size / SECTOR, keep: p.keep, ...(await compare(p, w.lba, w.source, unit, blank)) });
    sources.set(w.name, w);
  }
  // A second FIT of another version must not stay behind a firmware that has none.
  if (p.staleFitLba !== undefined && p.read && !isFit(p.image.read(p.staleFitLba * SECTOR, SECTOR))
    && (p.trustedSectors === undefined || p.staleFitLba < p.trustedSectors) && isFit(await p.read(p.staleFitLba, 1))) {
    regions.push({ name: 'The second copy of an earlier firmware', lba: p.staleFitLba, sectors: unit, differ: [], markOnMedium: 'other', clear: true });
  }

  const out: Region[] = [];
  for (const s of planSafeOrder({ unit, regions })) {
    if (s.do === 'flush') {
      if (out.length) out[out.length - 1].settle = true;
      continue;
    }
    if (s.do === 'zero') {
      out.push({ lba: s.lba, source: bytesSource(new Uint8Array(s.sectors * SECTOR).fill(blank)), label: `${s.region}: first sector off`, transient: !regions.find((g) => g.name === s.region)?.clear });
      continue;
    }
    const w = sources.get(s.region)!;
    out.push({ lba: s.lba, source: sliceSource(w.source, (s.lba - w.lba) * SECTOR, s.sectors * SECTOR), label: s.lba === w.lba ? `${s.region}: first sector` : s.region });
  }
  return out;
}
