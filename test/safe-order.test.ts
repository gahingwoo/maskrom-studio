// The safe write order (src/shared/safe-order.ts). The cases of
// test/safe-write-order.json are the ones every writer of this firmware is run
// against (Maskrom Studio, the web flasher, the update from the running
// system); the file is a copy and must stay byte for byte the shared one.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { planSafeOrder, type SafeOrderInput, type SafeStep } from '../src/shared/safe-order';
import { bytesSource } from '../src/woa/pieces';
import { safeFirmwareRegions } from '../src/woa/safe-regions';

const VECTORS = new URL('safe-write-order.json', import.meta.url);
const SUM = new URL('safe-write-order.sha256', import.meta.url);

describe('the safe write order', () => {
  const idb = (lba: number, differ: Array<[number, number]>, mark: 'zero' | 'other' = 'other') =>
    ({ name: `idblock at ${lba}`, lba, sectors: 400, differ, markOnMedium: mark });

  it('takes the first sector away, writes what differs, writes the first sector last, then flushes', () => {
    expect(planSafeOrder({ unit: 1, regions: [idb(1088, [[0, 400]])] })).toEqual([
      { do: 'zero', lba: 1088, sectors: 1, region: 'idblock at 1088' },
      { do: 'write', lba: 1089, sectors: 399, region: 'idblock at 1088' },
      { do: 'write', lba: 1088, sectors: 1, region: 'idblock at 1088' },
      { do: 'flush', region: 'idblock at 1088' },
    ]);
  });
  it('does not touch a region where nothing differs, and finishes one region before the next', () => {
    const steps = planSafeOrder({ unit: 1, regions: [idb(1088, []), idb(64, [[10, 2], [300, 1]])] });
    expect(steps).toEqual([
      { do: 'zero', lba: 64, sectors: 1, region: 'idblock at 64' },
      { do: 'write', lba: 74, sectors: 2, region: 'idblock at 64' },
      { do: 'write', lba: 364, sectors: 1, region: 'idblock at 64' },
      { do: 'write', lba: 64, sectors: 1, region: 'idblock at 64' },
      { do: 'flush', region: 'idblock at 64' },
    ]);
  });
  it('never writes a kept sector, and skips the zeroing when the first sector is zeros already', () => {
    const steps = planSafeOrder({ unit: 1, regions: [{ name: 'FIT A', lba: 20480, sectors: 6144, differ: [[0, 6144]], markOnMedium: 'zero', keep: [[26368, 256]] }] });
    expect(steps).toEqual([
      { do: 'write', lba: 20481, sectors: 5887, region: 'FIT A' },
      { do: 'write', lba: 20480, sectors: 1, region: 'FIT A' },
      { do: 'flush', region: 'FIT A' },
    ]);
  });
  it('works in erase blocks on SPI NOR, and clears a stale second FIT with one write', () => {
    const steps = planSafeOrder({ unit: 8, regions: [
      { name: 'FIT A', lba: 768, sectors: 64, differ: [[3, 1], [17, 2]], markOnMedium: 'other' },
      { name: 'FIT B', lba: 0x3000, sectors: 8, differ: [], markOnMedium: 'other', clear: true },
      { name: 'gone', lba: 0x3000, sectors: 8, differ: [], markOnMedium: 'zero', clear: true },
    ] });
    expect(steps).toEqual([
      { do: 'zero', lba: 768, sectors: 8, region: 'FIT A' },
      { do: 'write', lba: 784, sectors: 8, region: 'FIT A' },
      { do: 'write', lba: 768, sectors: 8, region: 'FIT A' },
      { do: 'flush', region: 'FIT A' },
      { do: 'zero', lba: 0x3000, sectors: 8, region: 'FIT B' },
      { do: 'flush', region: 'FIT B' },
    ]);
  });

  it.skipIf(!existsSync(VECTORS))('passes every case of the shared file, which is the shared file', () => {
    const raw = readFileSync(VECTORS);
    if (existsSync(SUM)) expect(createHash('sha256').update(raw).digest('hex')).toBe(readFileSync(SUM, 'utf8').trim().split(/\s+/)[0]);
    const file = JSON.parse(raw.toString('utf8')) as { format: string; cases: Array<{ name: string; input: SafeOrderInput; steps: SafeStep[] }> };
    expect(file.format).toBe('safe-write-order/1');
    expect(file.cases.length).toBeGreaterThan(0);
    for (const c of file.cases) expect(planSafeOrder(c.input), c.name).toEqual(c.steps);
  });
});

describe('a firmware update as regions', () => {
  const S = 512;
  /** A medium and an image of 2 MiB: idblock (RKNS, 3 sectors) at 64, a FIT of 100 sectors at 2048, settings at 2100..2109. */
  const make = (tag: number) => {
    const b = new Uint8Array(4096 * S);
    b.set([0x52, 0x4b, 0x4e, 0x53], 64 * S);
    b.fill(tag, 65 * S, 67 * S);
    b.set([0xd0, 0x0d, 0xfe, 0xed], 2048 * S);
    b.fill(tag, 2049 * S, 2148 * S);
    return b;
  };
  const plan = (disk: Uint8Array, image: Uint8Array, read = true) => safeFirmwareRegions({
    image: bytesSource(image), fit: { lba: 2048, endLba: 2148 }, keep: [[2100, 10]], secondIdblock: true,
    ...(read ? { read: (lba: number, n: number) => disk.slice(lba * S, (lba + n) * S) } : {}),
  });
  /** Play the regions with a power cut after every one of them: an idblock and a FIT header must never both be gone. */
  const play = (disk: Uint8Array, regions: Awaited<ReturnType<typeof plan>>, each: (d: Uint8Array) => void) => {
    for (const g of regions) { disk.set(g.source.read(0, g.source.size), g.lba * S); each(disk); }
  };
  const rkns = (d: Uint8Array, lba: number) => d[lba * S] === 0x52 && d[lba * S + 1] === 0x4b;

  it('orders them: second place, first place, FIT; settings and filler untouched; a whole boot loader at every cut', async () => {
    const disk = make(1);
    disk.fill(7, 2100 * S, 2110 * S);       // the board's settings
    disk.fill(9, 1000 * S, 1001 * S);       // something of another feature between the parts
    const image = make(2);
    const regions = await plan(disk, image);
    expect(regions.map((g) => g.lba)).toEqual([1089, 1088, 64, 65, 64, 2048, 2049, 2110, 2048]);
    expect(regions.filter((g) => g.settle).map((g) => g.lba)).toEqual([1088, 64, 2048]);
    play(disk, regions, (d) => expect(rkns(d, 64) || rkns(d, 1088)).toBe(true));
    expect(Buffer.compare(disk.subarray(64 * S, 67 * S), image.subarray(64 * S, 67 * S))).toBe(0);
    expect(Buffer.compare(disk.subarray(1088 * S, 1091 * S), image.subarray(64 * S, 67 * S))).toBe(0);
    expect(Buffer.compare(disk.subarray(2048 * S, 2100 * S), image.subarray(2048 * S, 2100 * S))).toBe(0);
    expect(disk.subarray(2100 * S, 2110 * S).every((x) => x === 7)).toBe(true);
    expect(disk[1000 * S]).toBe(9);
    // Run again: nothing differs any more, nothing is written.
    expect(await plan(disk, image)).toHaveLength(0);
  });
  it('writes everything when the medium cannot be read', async () => {
    const regions = await plan(make(1), make(2), false);
    expect(regions.map((g) => [g.lba, g.source.size / S])).toEqual([[1088, 1], [1089, 2], [1088, 1], [64, 1], [65, 2], [64, 1], [2048, 1], [2049, 51], [2110, 38], [2048, 1]]);
  });
});
