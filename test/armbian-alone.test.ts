import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALONE_FIRST_LBA, armbianKeepOffered, armbianKeepsFirmware, armbianKeepsFirmwareOnSd, armbianTargets, planArmbianAlone } from '../src/woa/armbian-alone';
import { readArmbianImage, resizeLeavesTableAlone, SLOT_LBA, SLOT_SECTORS, TYPE_LINUX_ROOT_ARM64 } from '../src/woa/armbian-hybrid';
import { checkArmbianOnce } from '../src/woa/armbian-once';
import { planFreshFirmware } from '../src/woa/fresh-firmware';
import { parsePrimaryGpt, SECTOR } from '../src/woa/gpt';
import { woaBoard } from '../src/woa/boards';
import { bytesSource } from '../src/woa/pieces';
import { StageError } from '../src/woa/stage-layout';
import { fakeArmbian } from './armbian-fixture';
import { edk2Image } from './edk2-fixture';

const head = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'tspi3m-emmc-head.bin')));
const rand = (() => { let x = 7; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); })();
const tspi = woaBoard('tspi3m')!;
const cm5io = woaBoard('cm5io')!;
const rock4d = woaBoard('rock4d')!;
const TSPI_BYTES = 62008590336;
const CM5IO_BYTES = 31272730624;
const parts = readArmbianImage(bytesSource(fakeArmbian()));
const tableOf = (plan: ReturnType<typeof planArmbianAlone>) => parsePrimaryGpt(plan.regions[plan.regions.length - 1].source.read(0, 34 * SECTOR));

describe('Armbian alone on the eMMC, the UEFI firmware kept', () => {
  it('is offered where the SPL on the eMMC takes the slot request', () => {
    expect(armbianKeepsFirmware(tspi)).toBe(true);
    expect(armbianKeepsFirmware(cm5io)).toBe(true);
    // Firmware on the SPI NOR flash, no eMMC: Armbian only from an SD card.
    expect(armbianKeepsFirmware(rock4d)).toBe(false);
  });

  it('on the ROCK 4D keeps the firmware on the SPI NOR flash and puts Armbian on an SD card', () => {
    expect(armbianKeepsFirmwareOnSd(rock4d)).toBe(true);
    expect(armbianKeepsFirmwareOnSd(tspi)).toBe(false);
    expect(armbianKeepsFirmwareOnSd(cm5io)).toBe(false);
    // An SPI NOR board whose SPL takes no request on the card (no one-shot layout) gets no such choice.
    expect(armbianKeepsFirmwareOnSd({ ...rock4d, hybrid: null })).toBe(false);
    expect(armbianTargets(tspi)).toEqual(['emmc', 'drive']);
    expect(armbianTargets(cm5io)).toEqual(['emmc', 'drive']);
    expect(armbianTargets(rock4d)).toEqual(['drive']);
    expect(armbianKeepOffered(rock4d, 'drive')).toBe(true);
    expect(armbianKeepOffered(rock4d, 'emmc')).toBe(false);
    // On the eMMC boards a card written on this computer is Armbian's own, as before.
    expect(armbianKeepOffered(tspi, 'emmc')).toBe(true);
    expect(armbianKeepOffered(tspi, 'drive')).toBe(false);
    expect(armbianKeepOffered(cm5io, 'drive')).toBe(false);
  });

  it('writes the TaishanPi 1M\'s eMMC whole by default, or a card (for a board without an eMMC): no firmware to keep', () => {
    const tspi1m = woaBoard('tspi1m')!;
    expect(armbianTargets(tspi1m)).toEqual(['emmc', 'drive']);
    expect(armbianKeepsFirmware(tspi1m)).toBe(false);
    expect(armbianKeepOffered(tspi1m, 'emmc')).toBe(false);
  });

  it('keeps the firmware partition, puts Armbian after it to the end of the eMMC and its U-Boot in the slot', () => {
    const plan = planArmbianAlone({ board: tspi, diskBytes: TSPI_BYTES, head, parts, rand });
    const sectors = TSPI_BYTES / SECTOR;
    const t = tableOf(plan);
    expect(t.partitions.map((p) => [p.name, p.firstLba, p.lastLba])).toEqual([['firmware', 64, 131071], ['Armbian', 131072, sectors - 34]]);
    const a = t.partitions[1];
    expect(a.type).toBe(TYPE_LINUX_ROOT_ARM64);
    expect(a.attributes).toBe(4n);
    expect(plan.armbian).toEqual({ firstLba: ALONE_FIRST_LBA, lastLba: sectors - 34, bytes: (sectors - 34 - 131072 + 1) * SECTOR, guid: a.guid });
    // Armbian's resize then only runs resize2fs.
    expect(resizeLeavesTableAlone(a.lastLba, sectors)).toBe(true);
    // What is written: the root file system, the FIT into the slot, then the backup and primary tables. Nothing in the firmware but the slot.
    expect(plan.regions.map((r) => [r.label, r.lba])).toEqual([
      ['Armbian root file system', 131072], ['Armbian U-Boot (firmware slot)', SLOT_LBA],
      ['backup partition table', sectors - 33], ['partition table', 0],
    ]);
    expect(plan.regions[0].source).toBe(parts.root);
    expect(plan.regions[1].source).toBe(parts.fit);
    expect(SLOT_LBA + SLOT_SECTORS).toBeLessThanOrEqual(ALONE_FIRST_LBA);
    expect(plan.removed.map((p) => p.name)).toEqual(['data']);
    expect(plan.totalBytes).toBe(parts.root.size + parts.fit.size + 33 * SECTOR + 34 * SECTOR);
  });

  it('fits the CM5-IO\'s 31 GB eMMC the same way', () => {
    const plan = planArmbianAlone({ board: cm5io, diskBytes: CM5IO_BYTES, head, parts, rand });
    const sectors = Math.floor(CM5IO_BYTES / SECTOR);
    expect(plan.armbian.firstLba).toBe(131072);
    expect(plan.armbian.lastLba).toBe(sectors - 34);
    expect(resizeLeavesTableAlone(plan.armbian.lastLba, sectors)).toBe(true);
  });

  it('writes a fresh firmware first and takes its partition entry, on an eMMC with no table', async () => {
    const f = await planFreshFirmware({ board: tspi, image: bytesSource(edk2Image({ boot: true, version: '0.6.1' })), read: undefined, keepSettings: true, log: () => {} });
    if ('stop' in f) throw new Error(f.stop);
    const zeroed = new Uint8Array(34 * SECTOR);
    const plan = planArmbianAlone({ board: tspi, diskBytes: TSPI_BYTES, head: zeroed, parts, rand, firmware: f.firmware });
    expect(plan.regions[0]).toBe(f.firmware.region);
    expect(plan.regions[1].lba).toBe(131072);
    expect(tableOf(plan).partitions.map((p) => p.name)).toEqual(['firmware', 'Armbian']);
    expect(plan.removed).toEqual([]);
    // On the board's own table, what goes is listed.
    expect(planArmbianAlone({ board: tspi, diskBytes: TSPI_BYTES, head, parts, rand, firmware: f.firmware }).removed.map((p) => p.name)).toEqual(['data']);
  });

  it('refuses what it cannot do, before anything is written', () => {
    const zeroed = new Uint8Array(34 * SECTOR);
    expect(() => planArmbianAlone({ board: tspi, diskBytes: TSPI_BYTES, head: zeroed, parts, rand })).toThrow(/Erase the eMMC first/);
    expect(() => planArmbianAlone({ board: rock4d, diskBytes: 64e9, head, parts, rand })).toThrow(/not offered on the Radxa ROCK 4D/);
    expect(() => planArmbianAlone({ board: tspi, diskBytes: 16e9, head, parts, rand })).toThrow(/not the size of the JLCLab \(LCKFB\) TaishanPi 3M's eMMC/);
    const huge = { ...parts, root: { size: 40e9, read: parts.root.read } } as typeof parts;
    expect(() => planArmbianAlone({ board: cm5io, diskBytes: CM5IO_BYTES, head, parts: huge, rand })).toThrow(/does not fit the eMMC after the firmware/);
    const bigFit = { ...parts, fit: { size: (SLOT_SECTORS + 1) * SECTOR, read: parts.fit.read } } as typeof parts;
    expect(() => planArmbianAlone({ board: tspi, diskBytes: TSPI_BYTES, head, parts: bigFit, rand })).toThrow(StageError);
  });

  it('asks the board\'s SPL for the one-shot and says how to get it when missing', async () => {
    const img = new Uint8Array(2 * 1024 * 1024).fill(0x11);
    img.set(new TextEncoder().encode('U-Boot SPL 2026.04'), 64 * 512 + 100);
    const read = async (lba: number, n: number) => img.slice(lba * SECTOR, (lba + n) * SECTOR);
    const r = await checkArmbianOnce(tspi, read, 'slot');
    expect(!r.ok && r.reason).toMatch(/^The firmware on this JLCLab \(LCKFB\) TaishanPi 3M cannot start Armbian from the eMMC: .*Erase the eMMC first.*Nothing was written\.$/);
    img.set(new TextEncoder().encode('ArmbianOnce/1'), 64 * 512 + 200);
    expect((await checkArmbianOnce(tspi, read, 'slot')).ok).toBe(true);
  });
});
