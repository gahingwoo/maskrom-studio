// The Orange Pi 5 Pro (RK3588S): edk2-rk3588's two writes with the TaishanPi
// 4M's sectors, the board the image and the eMMC must name (all RK3588 boards
// answer with one MaskROM ID), the image given as a file (firmware-file.ts),
// (the staged install is in tspi4m.test.ts), and the TaishanPi 4M rows of woa-rockchip's
// package limited to the devices this board's firmware publishes.
import { noReleaseYet, otherUefiRelease } from '../src/woa/releases';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';
import { boardFromIds, emmcSizeProblem, firmwareTargets, hasUefi, hasWindows, maskromSteps, woaBoard, WOA_BOARDS, writesUefi } from '../src/woa/boards';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { readFirmwareFile } from '../src/woa/firmware-file';
import { buildGpt } from '../src/woa/gpt';
import { bytesSource } from '../src/woa/pieces';
import { readPreWriteBackup } from '../src/woa/pre-write-backup';
import { assetMatches } from '../src/woa/releases';
import { readOtherUefiLayout } from '../src/woa/other-uefi';
import { RK3588_VARS_END, RK3588_VARS_LBA } from '../src/woa/rk3588-uefi';
import { armbianTargets } from '../src/woa/armbian-alone';
import { ARMBIAN_RESTORE } from '../src/woa/armbian-restore';
import { simpleTasks } from '../src/woa/simple-mode';
import { boardDrivers, optionalDrivers, packageRow, parseManifest, requiredDrivers, BOARD_BASE_KIND, BOARD_EXTRA_KINDS } from '../src/woa/driver-package';
import { releasesForBoard, type DriverRelease } from '../src/shared/driver-releases';
import { MESSAGES } from '../src/renderer/messages';
import { rk3588Image, rk3588Store, RK3588_IMAGE_SECTORS } from './rk3588-fixture';

const SECTOR = 512;
const DEVICE = 'orangepi-5pro';
const board = woaBoard('opi5pro')!;
const whole = firmwareTargets(board).find((t) => t.id === 'uefi')!;
const keep = firmwareTargets(board).find((t) => t.id === 'uefi-keep')!;
/** A 32 GB module. */
const DISK_SECTORS = 61071360;
const image = (o: Parameters<typeof rk3588Image>[0] = {}) => rk3588Image({ device: DEVICE, ...o });

/** The first 32 MiB of an eMMC, read over a pretend MaskROM. */
function emmc(at0: Uint8Array, store: Uint8Array | null = null) {
  const disk = new Uint8Array(32 * 1024 * 1024);
  disk.set(at0, 0);
  if (store) disk.set(store, RK3588_VARS_LBA * SECTOR);
  return {
    capacity: DISK_SECTORS * SECTOR, head: disk.slice(0, 34 * SECTOR),
    read: async (lba: number, n: number) => disk.slice(lba * SECTOR, (lba + n) * SECTOR),
  };
}

/** A .zip as GitHub makes it for an artifact: one deflated entry per file. */
function zip(files: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const parts: Buffer[] = []; const dir: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name); const z = deflateRawSync(f.data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc32(f.data), 14);
    h.writeUInt32LE(z.length, 18); h.writeUInt32LE(f.data.length, 22); h.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(f.data), 16);
    c.writeUInt32LE(z.length, 20); c.writeUInt32LE(f.data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, name, z); dir.push(c, name);
    at += h.length + name.length + z.length;
  }
  const d = Buffer.concat(dir); const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, d, e]));
}
const inflate = (d: Uint8Array) => new Uint8Array(inflateRawSync(d));

describe('the Orange Pi 5 Pro board', () => {
  it('has edk2-rk3588 on its eMMC module, Windows behind it, or Armbian', () => {
    expect([hasUefi(board), writesUefi(board), hasWindows(board)]).toEqual([false, true, true]);
    expect(firmwareTargets(board).map((x) => [x.id, x.lba])).toEqual([['uefi', 0], ['uefi-keep', 34]]);
    expect(armbianTargets(board)).toEqual(['emmc']);
    expect(ARMBIAN_RESTORE.opi5pro!.slug).toBe('orangepi5pro');
    // Simple mode has every task of Advanced mode.
    expect(simpleTasks(board)).toEqual(['windows', 'armbian', 'uefi', 'uefi-keep']);
    expect(maskromSteps(board).steps.join(' ')).toMatch(/TF card.*USB-A to USB-A.*MaskROM button.*Release/);
    expect(boardFromIds(['xunlong,orangepi-5-pro', 'rockchip,rk3588s'], 'Orange Pi 5 Pro')).toBeNull();
  });

  it('takes modules from 32 to 256 GB, not 16 GB', () => {
    for (const gb of [31.2e9, 62e9, 125e9, 250e9]) expect(emmcSizeProblem(board, gb), String(gb)).toBeNull();
    for (const gb of [15.6e9, 512e9]) expect(emmcSizeProblem(board, gb), String(gb)).toMatch(/32, 64, 128 or 256 GB/);
  });

  it('takes its own release asset, not another board\'s, the Debug build or a cut image', () => {
    const o = board.otherUefi!;
    expect(assetMatches(o.asset, 'orangepi-5pro_UEFI_Release_v1.2.img', o.assetExclude)).toBe(true);
    for (const n of ['orangepi-5plus_UEFI_Release_v1.2.img', 'tspi-4m_UEFI_Release_v1.2.img', 'orangepi-5pro_UEFI_Debug_v1.2.img', 'orangepi-5pro_UEFI_Release_v1.2-from-lba34.img']) {
      expect(assetMatches(o.asset, n, o.assetExclude), n).toBe(false);
    }
  });

  it('has its words in both languages', () => {
    for (const k of ['s.ready.opi5pro.1', 's.ready.opi5pro.2', 's.ready.opi5pro.3', 's.ready.cable.opi5pro', 'board.maskrom.opi5pro', 'fw.opi5pro.uefi-keep.label',
      BOARD_BASE_KIND.opi5pro, ...BOARD_EXTRA_KINDS.opi5pro]) {
      expect(MESSAGES[k]?.en && MESSAGES[k]?.['zh-CN'], k).toBeTruthy();
    }
    // The English of these is boards.ts; the Chinese must be there for each.
    for (let i = 1; i <= maskromSteps(board).steps.length; i++) expect(MESSAGES[`maskrom.opi5pro.${i}`]?.['zh-CN'], String(i)).toBeTruthy();
  });
});

describe('Orange Pi 5 Pro firmware writes', () => {
  it('writes the whole image from sector 0, or from sector 34 with the table, and never the settings', async () => {
    const img = bytesSource(image());
    const w = await firmwareRegions(board, whole, img, emmc(new Uint8Array(0)));
    if ('stop' in w) throw new Error(w.stop);
    expect(w.regions.map((r) => [r.lba, r.source.size / SECTOR])).toEqual([[0, RK3588_IMAGE_SECTORS]]);
    const k = await firmwareRegions(board, keep, img, emmc(image({ seed: 9 }), rk3588Store(0x42)));
    if ('stop' in k) throw new Error(k.stop);
    expect(k.regions.map((r) => [r.lba, r.source.size / SECTOR])).toEqual([[34, RK3588_IMAGE_SECTORS - 34]]);
    for (const r of [...w.regions, ...k.regions]) expect(r.lba + r.source.size / SECTOR).toBeLessThanOrEqual(RK3588_VARS_LBA);
  });

  it('refuses another RK3588 board\'s image, both ways round', async () => {
    const blank = emmc(new Uint8Array(0));
    for (const t of [whole, keep]) {
      expect(await firmwareRegions(board, t, bytesSource(rk3588Image()), blank)).toMatchObject({ stop: expect.stringMatching(/built for "tspi-4m", not for "orangepi-5pro".*Nothing was written/) });
    }
    const fourM = woaBoard('tspi4m')!;
    expect(await firmwareRegions(fourM, firmwareTargets(fourM)[0], bytesSource(image()), blank)).toMatchObject({ stop: expect.stringMatching(/built for "orangepi-5pro", not for "tspi-4m"/) });
    expect(await firmwareRegions(board, whole, bytesSource(image({ device: '' })), blank)).toMatchObject({ stop: expect.stringMatching(/does not say/) });
  });

  it('refuses "keep the partition table" and Windows on an eMMC with another board\'s firmware', async () => {
    const fourM = emmc(rk3588Image(), rk3588Store());
    expect(await firmwareRegions(board, keep, bytesSource(image()), fourM)).toMatchObject({ stop: expect.stringMatching(/another board's firmware.*tspi-4m/) });
    expect(await readOtherUefiLayout(board, fourM.read)).toMatchObject({ wrongBoard: expect.stringMatching(/tspi-4m/) });
    expect(await readOtherUefiLayout(board, emmc(image()).read)).toMatchObject({ wrongBoard: null });
  });

  it('keeps the partition table and the UEFI settings on the computer first', async () => {
    const b = await readPreWriteBackup('opi5pro', emmc(image(), rk3588Store(0x42)), () => {});
    expect(b!.files.map((f) => [f.name, f.data.length])).toEqual(expect.arrayContaining([
      ['gpt-sectors-0-33.bin', 34 * SECTOR], [`nvdata-sector-${RK3588_VARS_LBA}-384.bin`, 384 * SECTOR],
    ]));
  });
});

describe('the firmware given as a file', () => {
  it('takes the .img, and the .zip GitHub makes of a CI artifact', async () => {
    const img = image();
    // Compared as bytes: toEqual walks the 7 MB element by element.
    const is = (r: unknown, name: string) => {
      const f = r as { name: string; data: Uint8Array };
      expect(f.name).toBe(name);
      expect(Buffer.compare(f.data, img)).toBe(0);
    };
    is(await readFirmwareFile(board, 'a.img', img, inflate), 'a.img');
    // As the app reads it from disk: a Buffer, whose slice() is not a copy.
    const buf = Buffer.from(img);
    is(await readFirmwareFile(board, 'a.img', buf, inflate), 'a.img');
    expect(Buffer.compare(buf, img)).toBe(0);
    const name = 'orangepi-5pro_UEFI_Release_13d99f1.img';
    is(await readFirmwareFile(board, 'orangepi-5pro UEFI Release image.zip', zip([{ name, data: img }]), inflate), name);
  });

  it('refuses everything else, saying why', async () => {
    const no = async (name: string, d: Uint8Array, why: RegExp) => expect(await readFirmwareFile(board, name, d, inflate), name).toMatch(why);
    await no('4m.img', rk3588Image(), /built for "tspi-4m"/);
    await no('4m.zip', zip([{ name: 'x.img', data: rk3588Image() }]), /built for "tspi-4m"/);
    await no('cut.img', image().slice(34 * SECTOR), /no GPT/);
    await no('short.img', image({ sectors: 9000 }), /shorter than its own FIT/);
    await no('odd.img', image().slice(0, -5), /whole number of sectors/);
    await no('empty.img', new Uint8Array(0), /whole number of sectors/);
    await no('none.zip', zip([{ name: 'readme.txt', data: new Uint8Array(4) }]), /holds no \.img files/);
    await no('two.zip', zip([{ name: 'a.img', data: image() }, { name: 'b.img', data: image() }]), /holds 2 \.img files/);
    await no('broken.zip', zip([{ name: 'a.img', data: image() }]).slice(0, 4000), /could not be read/);
  });

  it('is for this board only', async () => {
    expect(WOA_BOARDS.filter((b) => b.otherUefi?.fromFile).map((b) => b.id)).toEqual(['opi5pro']);
    expect(await readFirmwareFile(woaBoard('tspi4m')!, 'a.img', rk3588Image(), inflate)).toMatch(/takes no firmware file/);
  });
});

describe('Windows on the Orange Pi 5 Pro', () => {
  // The TaishanPi 4M rows of the woa-rockchip package 0.9.3 with their Windows builds, as its manifest has them.
  const ROWS: Array<[string, [number, number]]> = [['dwcsdhc', [0, 99999]], ['wp-dwcmshc', [0, 99999]], ['rk3xnvme11', [22000, 99999]], ['rk3xgpio', [0, 99999]], ['rk3xi2c', [0, 99999]], ['pl330dma', [0, 99999]],
    ['dwc_eqos', [22000, 99999]], ['vdpu383', [0, 99999]], ['wp-rk3xi2sbus', [0, 99999]], ['wp-csaudiork3x', [0, 99999]], ['wp-es8323', [0, 99999]], ['rkcp0d20-ehci', [26100, 99999]], ['rkohci', [0, 99999]],
    ['maliwddm', [0, 99999]], ['rknpumcdm', [26100, 99999]], ['rknpu-kmdf', [0, 26099]]];
  it('takes the video decoder on every build, USB 2.0 from 26100, and the NPU driver of the build', () => {
    const m = parseManifest(JSON.stringify({ format: 1, version: '0.9.3', boards: ['tspi3m', 'tspi4m', 'rk3588'], sources: {},
      drivers: ROWS.map(([dir, builds]) => ({ dir, what: dir, default: ['tspi4m'], optional: [], os: 'all', builds, infs: [`${dir}.inf`] })) }));
    const all = ['dwcsdhc', 'maliwddm', 'pl330dma', 'rk3xgpio', 'rkohci', 'vdpu383', 'wp-csaudiork3x', 'wp-dwcmshc', 'wp-rk3xi2sbus'];
    const of = (n: number) => boardDrivers(m, 'opi5pro', n).map((d) => d.dir).sort();
    for (const n of [22631, 26099]) expect(of(n), String(n)).toEqual([...all, 'rknpu-kmdf'].sort());
    for (const n of [26100, 26200, 26300]) expect(of(n), String(n)).toEqual([...all, 'rkcp0d20-ehci', 'rknpumcdm'].sort());
  });

  it('takes the TaishanPi 4M rows of the package for the devices its firmware has, and nothing else', () => {
    const m = parseManifest(readFileSync(join(__dirname, 'fixtures', 'woa-rockchip-ci-36c66c6-manifest.json'), 'utf8'));
    expect(m.boards).not.toContain('opi5pro');
    expect(packageRow(m, 'opi5pro').row).toBe('tspi4m');
    for (const n of [22631, 26100, 26200]) {
      // This older package has the video decoder and the USB 2.0 port for other boards only.
      expect(boardDrivers(m, 'opi5pro', n).map((d) => d.dir).sort(), String(n)).toEqual(board.driversFrom!.dirs!.filter((x) => ![n < 26100 ? 'rknpumcdm' : 'rknpu-kmdf', 'vdpu383', 'rkcp0d20-ehci'].includes(x)).sort());
      expect(optionalDrivers(m, 'opi5pro', n)).toEqual([]);
    }
    for (const r of requiredDrivers('opi5pro')) expect(board.driversFrom!.dirs).toContain(r);
    // A package that names the board is taken as it is.
    const own = { ...m, boards: [...m.boards, 'opi5pro'], drivers: m.drivers.map((d) => (d.dir === 'dwcsdhc' ? { ...d, default: [...d.default, 'opi5pro'] } : d)) };
    expect(boardDrivers(own, 'opi5pro', 22631).map((d) => d.dir)).toEqual(['dwcsdhc']);
    // One without the TaishanPi 4M has nothing for it.
    expect(boardDrivers({ ...m, boards: ['tspi3m'] }, 'opi5pro', 22631)).toEqual([]);
  });

  it('lists the releases whose package has those rows', () => {
    const r = (tag: string, boards: string[] | null) => ({ tag, label: tag, kind: 'stable', commit: null, date: null, file: 'x.zip', size: 1, ranges: [], boards }) as DriverRelease;
    const list = [r('0.8.0', ['all', 'tspi1m', 'tspi4m']), r('0.7.0', ['all', 'tspi1m']), r('0.6.9', null)];
    expect(releasesForBoard(list, 'opi5pro', board.driversFrom!.board).map((x) => x.tag)).toEqual(['0.8.0', '0.6.9']);
    expect(releasesForBoard(list, 'opi5pro').map((x) => x.tag)).toEqual(['0.6.9']);
  });
});

describe('while no release has the image', () => {
  it('is told apart from a release that cannot be used', async () => {
    const o = board.otherUefi!;
    expect(await otherUefiRelease([], o, async () => new Map() as never)).toBe(noReleaseYet(o));
    expect(noReleaseYet(o)).toBe('edk2-rk3588 has no release with orangepi-5pro_UEFI_Release_*.img');
  });
});
