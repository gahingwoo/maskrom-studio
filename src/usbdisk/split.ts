// The parts of a planned write: what goes over MaskROM so that the firmware
// starts and shows the disk, and what goes to that disk. Every byte of the
// plan is in exactly one of them.

import type { Region } from '../woa/stage-layout';
import { sliceSource } from '../woa/pieces';
import { LOADER, SECTOR, type Span } from './contract';

/** Sectors, first and last included. */
export interface Range { first: number; last: number }
export const rangesOf = (spans: Span[]): Range[] => spans.map((s) => ({ first: s.start / SECTOR, last: s.end / SECTOR - 1 }));

const lastOf = (r: Region) => r.lba + Math.ceil(r.source.size / SECTOR) - 1;

/** Sectors [first, last] of a region as a region of its own; the last sector may be short. */
function cut(r: Region, first: number, last: number): Region {
  if (first === r.lba && last === lastOf(r)) return r;
  const from = (first - r.lba) * SECTOR;
  return { lba: first, source: sliceSource(r.source, from, Math.min(r.source.size, (last + 1 - r.lba) * SECTOR) - from), label: r.label };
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

export interface Parts { body: Region[]; tables: Region[]; boot: Region[]; loader: Region[] }

/**
 * The order on the disk: data, then the partition tables; and only for an image that brings its own boot loader,
 * the boot region, and at the very end the start of the loader (write.ts). A write that breaks off before the boot
 * region leaves firmware that still starts.
 */
export function usbOrder(regions: Region[], diskSectors: number, boot: Range[]): Parts {
  const b = splitRegions(regions, boot);
  const t = splitRegions(b.outside, [PRIMARY, { first: diskSectors - 33, last: diskSectors - 1 }]);
  const l = splitRegions(b.inside, [LOADER]);
  return { body: t.outside, tables: t.inside, boot: l.outside, loader: l.inside };
}
