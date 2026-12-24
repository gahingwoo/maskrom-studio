// The parts of a planned write: what goes over MaskROM so that the firmware
// starts and shows the disk, and what goes to that disk. Every byte of the
// plan is in exactly one of them.

import type { Region } from '../woa/stage-layout';
import { buildGpt, parsePrimaryGpt } from '../woa/gpt';
import { bytesSource, sliceSource } from '../woa/pieces';
import { LOADER, SECTOR, type Span } from './contract';

/** Sectors, first and last included. */
export interface Range { first: number; last: number }
export const rangesOf = (spans: Span[]): Range[] => spans.map((s) => ({ first: s.start / SECTOR, last: s.end / SECTOR - 1 }));

const lastOf = (r: Region) => r.lba + Math.ceil(r.source.size / SECTOR) - 1;

/** Sectors [first, last] of a region as a region of its own; the last sector may be short. */
function cut(r: Region, first: number, last: number): Region {
  if (first === r.lba && last === lastOf(r)) return r;
  const from = (first - r.lba) * SECTOR;
  // A piece keeps what the safe order says of its region: not checked at the end when it is written over later,
  // and the flush behind the piece that ends the region.
  return {
    lba: first, source: sliceSource(r.source, from, Math.min(r.source.size, (last + 1 - r.lba) * SECTOR) - from), label: r.label,
    ...(r.transient ? { transient: true } : {}), ...(r.settle && last === lastOf(r) ? { settle: true } : {}),
  };
}

/** `inside`: the parts of the regions within the ranges; `outside`: the rest. Both in the order of the plan. */
export function splitRegions(regions: Region[], ranges: Range[]): { inside: Region[]; outside: Region[] } {
  const sorted = [...ranges].sort((a, b) => a.first - b.first);
  const inside: Region[] = [];
  const outside: Region[] = [];
  for (const r of regions) {
    if (r.source.size === 0) continue;
    let at = r.lba;
    const end = lastOf(r);
    for (const g of sorted) {
      if (g.last < at || g.first > end) continue;
      if (g.first > at) outside.push(cut(r, at, g.first - 1));
      const last = Math.min(end, g.last);
      inside.push(cut(r, Math.max(at, g.first), last));
      at = last + 1;
      if (at > end) break;
    }
    if (at <= end) outside.push(cut(r, at, end));
  }
  return { inside, outside };
}

export const PRIMARY: Range = { first: 0, last: 33 };

export interface Parts {
  /** What stands in the place of `tables` until everything else is written and compared. */
  interim: Region[];
  body: Region[]; tables: Region[]; boot: Region[]; loader: Region[];
}

/**
 * The parts of a plan, for the order of write.ts: an interim table, data, the partition tables; and only for an image
 * that brings its own boot loader (`whole`) the boot region, and at the very end the start of the loader.
 */
export function usbOrder(regions: Region[], diskSectors: number, boot: Range[], whole = false): Parts {
  const b = splitRegions(regions, boot);
  const t = splitRegions(b.outside, [PRIMARY, { first: diskSectors - 33, last: diskSectors - 1 }]);
  const l = splitRegions(b.inside, [LOADER]);
  return { interim: interimTables(t.inside, diskSectors, whole ? [] : boot), body: t.outside, tables: t.inside, boot: l.outside, loader: l.inside };
}

/**
 * The table of the system that is replaced would lead the firmware into a half-written one when the power goes in
 * between. So the first write is this: the new table with only the firmware's partitions in it, which a later install
 * that keeps the firmware needs, or zeros when there are none.
 */
function interimTables(tables: Region[], diskSectors: number, firmware: Range[]): Region[] {
  const primary = tables.find((r) => r.lba === PRIMARY.first && r.source.size === (PRIMARY.last + 1) * SECTOR);
  const end = Math.max(-1, ...firmware.map((f) => f.last));
  let made: ReturnType<typeof buildGpt> | null = null;
  if (primary && end >= 0) {
    try {
      const t = parsePrimaryGpt(primary.source.read(0, primary.source.size));
      const keep = t.partitions.filter((p) => p.firstLba <= end);
      if (keep.length) made = buildGpt({ diskSectors, diskGuid: t.diskGuid, keep, parts: [], mbr: t.mbr });
    } catch { /* not a GPT: zeros */ }
  }
  return tables.map((r) => {
    const size = Math.ceil(r.source.size / SECTOR) * SECTOR;
    const b = made && r === primary ? made.primary : made && r.lba === made.backupStart && size === made.backup.length ? made.backup : new Uint8Array(size);
    return { lba: r.lba, source: bytesSource(b), label: 'interim partition table' };
  });
}
