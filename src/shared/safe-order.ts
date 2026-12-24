// The order in which a firmware update is written, so that a power cut at any
// moment leaves a board that still finds a whole copy of what it needs
// (format "safe-write-order/1"; the same cases are run against every writer:
// test/safe-write-order.json).
//
// A region is the idblock at one of its two places, or a FIT. Its first write
// unit carries the magic the BootROM or the SPL looks for, so it is the mark:
// taken away first, written last. In between only the units that differ from
// the image are written, lowest first, and never a unit that is kept (the
// UEFI settings). A region where nothing differs is not touched at all. The
// caller flushes and reads back at every "flush" before it starts the next
// region: writes of two regions must never be in flight together.

export interface SafeRegion {
  name: string;
  /** First sector on the medium. */
  lba: number;
  sectors: number;
  /** [first sector within the region, count]: sectors whose bytes on the medium differ from the image. */
  differ: Array<[number, number]>;
  /** What the first write unit holds on the medium now. */
  markOnMedium: 'zero' | 'other';
  /** [sector on the medium, count]: never written. */
  keep?: Array<[number, number]>;
  /** Only take the mark away (a copy of another version that must not stay). */
  clear?: boolean;
}

export type SafeStep =
  | { do: 'zero'; lba: number; sectors: number; region: string }
  | { do: 'write'; lba: number; sectors: number; region: string }
  | { do: 'flush'; region: string };

export interface SafeOrderInput {
  /** Sectors per write unit: 1 on eMMC and SD cards, 8 on SPI NOR (a 4 KiB erase block). */
  unit: number;
  /** In plan order: FIT B (when the image has one), idblock at 1088, idblock at 64, FIT A, a stale FIT B to clear. */
  regions: SafeRegion[];
}

const overlaps = (ranges: Array<[number, number]> | undefined, first: number, count: number) =>
  !!ranges && ranges.some(([a, n]) => n > 0 && a < first + count && first < a + n);

export function planSafeOrder(input: SafeOrderInput): SafeStep[] {
  const unit = input.unit;
  if (!Number.isInteger(unit) || unit < 1) throw new Error('safe order: the write unit must be a whole number of sectors');
  const steps: SafeStep[] = [];
  for (const g of input.regions) {
    if (g.sectors <= 0) continue;
    const mark = Math.min(unit, g.sectors);
    if (g.clear) {
      if (g.markOnMedium === 'zero') continue;
      steps.push({ do: 'zero', lba: g.lba, sectors: mark, region: g.name }, { do: 'flush', region: g.name });
      continue;
    }
    const units = Math.ceil(g.sectors / unit);
    // A unit is written when any of its sectors differs and none of them is kept.
    const size = (u: number) => Math.min(unit, g.sectors - u * unit);
    const kept = (u: number) => overlaps(g.keep, g.lba + u * unit, size(u));
    const wanted = (u: number) => overlaps(g.differ, u * unit, size(u)) && !kept(u);
    let any = false;
    for (let u = 0; u < units && !any; u++) any = wanted(u);
    if (!any) continue;
    if (g.markOnMedium !== 'zero') steps.push({ do: 'zero', lba: g.lba, sectors: mark, region: g.name });
    for (let u = 1; u < units; u++) {
      if (!wanted(u)) continue;
      let end = u;
      while (end + 1 < units && wanted(end + 1)) end++;
      steps.push({ do: 'write', lba: g.lba + u * unit, sectors: Math.min((end + 1) * unit, g.sectors) - u * unit, region: g.name });
      u = end;
    }
    steps.push({ do: 'write', lba: g.lba, sectors: mark, region: g.name }, { do: 'flush', region: g.name });
  }
  return steps;
}
