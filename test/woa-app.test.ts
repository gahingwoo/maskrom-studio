import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boardFromIds, firmwareTargets, hasUefi, maskromSteps, WOA_BOARDS, woaBoard } from '../src/woa/boards';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { firmwareRelease, parseSums, winpeRelease } from '../src/woa/releases';
import { LOADERS } from '../src/maskrom/loaders';
import { bytesSource } from '../src/woa/pieces';
import { HOST_BUILD, INSTALL, LAUNCHER, crlf } from '../src/woa/stage-scripts';
import { inspectWindowsImage } from '../src/main/windows-image';
import { boardHere } from '../src/main/board-here';
import { tempDir } from './temp';

const fx = (n: string) => join(__dirname, 'fixtures', n);
const head = new Uint8Array(readFileSync(fx('tspi3m-emmc-head.bin')));

describe('boards (edk2-webflash data)', () => {
  it('keeps edk2-webflash\'s firmware sectors', () => {
    const t = woaBoard('tspi3m')!;
    expect(firmwareTargets(t).map((x) => [x.id, x.lba, x.slice ?? null])).toEqual([
      ['uefi', 0, null], ['uefi-keep', 64, [64 * 512, 43648 * 512]],
    ]);
    expect(firmwareTargets(woaBoard('cm5io')!).find((x) => x.id === 'uefi-keep')!.lba).toBe(64);
    expect(firmwareTargets(woaBoard('rock4d')!).map((x) => x.id)).toEqual(['uefi', 'uefi-keep']);
    expect(WOA_BOARDS.filter((b) => b.emmc).map((b) => b.id)).toEqual(['tspi3m', 'cm5io', 'tspi1m', 'tspi4m', 'opi5pro']);
    // The TaishanPi 1M has no edk2-rk3576 firmware: quartz64_uefi's two writes, their sectors taken from the image (rk356x-uefi.ts).
    expect(firmwareTargets(woaBoard('tspi1m')!).map((x) => [x.id, x.lba, x.slice ?? null])).toEqual([['uefi', 0, null], ['uefi-keep', 64, null]]);
    // The TaishanPi 4M: edk2-rk3588's whole image, or everything after its partition table (rk3588-uefi.ts).
    expect(firmwareTargets(woaBoard('tspi4m')!).map((x) => [x.id, x.lba, x.slice ?? null])).toEqual([['uefi', 0, null], ['uefi-keep', 34, null]]);
  });

  it('offers Windows only where each board can take it', () => {
    // The TaishanPi 3M has no M.2 slot; the ROCK 4D has no eMMC.
    expect(Object.fromEntries(WOA_BOARDS.map((b) => [b.id, b.windowsTargets]))).toEqual({
      tspi3m: ['emmc', 'sd'], cm5io: ['emmc', 'sd', 'nvme'], rock4d: ['board-nvme', 'nvme', 'sd'], tspi1m: ['emmc'], tspi4m: ['emmc', 'board-nvme', 'nvme'], opi5pro: ['emmc'],
    });
    for (const b of WOA_BOARDS.filter(hasUefi)) expect(b.windowsTargets.includes('emmc')).toBe(!!b.emmc);
    expect(WOA_BOARDS.map((b) => [b.id, b.maskromEntry, b.sdBoot])).toEqual([
      ['tspi3m', 'pads', 'spl-on-emmc'], ['cm5io', 'button', 'bootrom-emmc-first'], ['rock4d', 'button', 'spi-firmware'], ['tspi1m', 'pads', 'emmc-empty'], ['tspi4m', 'button', 'emmc-empty'], ['opi5pro', 'button', null],
    ]);
  });

  it('knows each board\'s SoC, MaskROM ID and loader', () => {
    expect(WOA_BOARDS.map((b) => [b.id, b.soc, b.maskromPid.toString(16), b.loader])).toEqual([
      ['tspi3m', 'RK3576', '350e', 'rk3576_spl_loader.bin'], ['cm5io', 'RK3576', '350e', 'rk3576_spl_loader.bin'],
      ['rock4d', 'RK3576', '350e', 'rk3576_spl_loader.bin'], ['tspi1m', 'RK3566', '350a', 'rk356x_spl_loader.bin'],
      ['tspi4m', 'RK3588', '350b', 'rk3588_spl_loader.bin'], ['opi5pro', 'RK3588', '350b', 'rk3588_spl_loader.bin'],
    ]);
    for (const b of WOA_BOARDS) expect(LOADERS[b.loader], b.id).toBeDefined();
  });

  it('has the TaishanPi 1M without edk2-rk3576 (Armbian, or quartz64_uefi)', () => {
    const b = woaBoard('tspi1m')!;
    expect(hasUefi(b)).toBe(false);
    expect([b.webflash, b.firmwareAsset, b.hybrid, b.armbianSlot]).toEqual([null, null, null, false]);
    // Its own MaskROM steps: the GND and MSK pads by the micro HDMI port, or REC with the factory U-Boot.
    const m = maskromSteps(b);
    expect(m.steps.join(' ')).toMatch(/GND and MSK.*micro HDMI/);
    expect(m.note).toMatch(/REC/);
// The TaishanPi 3M's own: the RECOVERY key first (edk2-rk3576 0.6.3), the pads for a board without that firmware.
    expect(maskromSteps(woaBoard('tspi3m')!).steps.join(' ')).toMatch(/OTG\+DP.*RECOVERY.*count to three/);
    expect(maskromSteps(woaBoard('tspi3m')!).note).toMatch(/0\.6\.3 or later.*MSK/);
    expect(maskromSteps(woaBoard('cm5io')!).steps).toEqual(woaBoard('cm5io')!.webflash!.maskrom);
    // Never taken for the board the app runs on.
    expect(boardFromIds(['lckfb,tspi-rk3566', 'rockchip,rk3566'], null)).toBeNull();
  });

  it('has the TaishanPi 4M with edk2-rk3588', () => {
    const b = woaBoard('tspi4m')!;
    expect(hasUefi(b)).toBe(false);
    expect(b.otherUefi).toEqual({ project: 'edk2-rk3588', repo: 'gahingwoo/edk2-rk3588', asset: 'tspi-4m_UEFI_Release_*.img', layout: 'rk3588', assetExclude: ['-from-lba34'], device: 'tspi-4m' });
    expect([b.webflash, b.firmwareAsset, b.hybrid, b.armbianSlot, b.npu]).toEqual([null, null, 'one-emmc', false, false]);
    expect(maskromSteps(b).steps.join(' ')).toMatch(/OTG.*MSK.*RST/);
    // Never taken for the board the app runs on.
    expect(boardFromIds(['lckfb,tspi-4m', 'rockchip,rk3588'], 'TaishanPi 4M')).toBeNull();
  });

  it('recognises a board by device tree or SMBIOS', () => {
    expect(boardFromIds(['armsom,cm5-io', 'armsom,cm5', 'rockchip,rk3576'], null)!.id).toBe('cm5io');
    expect(boardFromIds(['rockchip,rk3576'], 'TaishanPi 3M')!.id).toBe('tspi3m');
    expect(boardFromIds(['radxa,rock-5b', 'rockchip,rk3588'], null)).toBeNull();
  });
});

// A 32 MiB eMMC image with a minimal FIT at sector 16384 whose nvdata image
// starts at sector `nvLba`, laid out as edk2-rk3576 builds it.
function emmcImage(nvLba = 43648): Uint8Array {
  const enc = new TextEncoder();
  const build = (nvOffset: number) => {
    const words: number[] = [];
    const node = (name: string) => {
      words.push(1);
      const b = enc.encode(name + '\0'); const pad = new Uint8Array((b.length + 3) & ~3); pad.set(b);
      for (let i = 0; i < pad.length; i += 4) words.push(new DataView(pad.buffer).getUint32(i));
    };
    node(''); node('images'); node('nvdata'); words.push(3, 4, 0, nvOffset, 2, 2, 2, 9);
    const strings = enc.encode('data-offset\0');
    const offStrings = 40 + words.length * 4, total = offStrings + strings.length;
    const buf = new Uint8Array(total), v = new DataView(buf.buffer);
    v.setUint32(0, 0xd00dfeed); v.setUint32(4, total); v.setUint32(8, 40); v.setUint32(12, offStrings); v.setUint32(16, 40);
    v.setUint32(20, 17); v.setUint32(24, 16); v.setUint32(32, strings.length); v.setUint32(36, words.length * 4);
    words.forEach((w, i) => v.setUint32(40 + i * 4, w));
    buf.set(strings, offStrings);
    return buf;
  };
  const img = new Uint8Array(32 << 20).fill(1);
  const hdr = (build(0).length + 3) & ~3;
  img.set(build(nvLba * 512 - 16384 * 512 - hdr), 16384 * 512);
  return img;
}

describe('firmware writes', () => {
  const image = bytesSource(emmcImage());
  it('cuts "keep the partitions" as edk2-webflash does', async () => {
    const b = woaBoard('tspi3m')!;
    const keep = firmwareTargets(b).find((t) => t.id === 'uefi-keep')!;
    const r = await firmwareRegions(b, keep, image, { capacity: 62008590336, head });
    if ('stop' in r) throw new Error(r.stop);
    expect(r.regions[0].lba).toBe(64);
    expect(r.regions[0].source.size).toBe((43648 - 64) * 512);
  });
  it('refuses "keep the partitions" when the image\'s settings slot is not where the write stops', async () => {
    for (const id of ['tspi3m', 'cm5io'] as const) {
      const b = woaBoard(id)!;
      const keep = firmwareTargets(b).find((t) => t.id === 'uefi-keep')!;
      expect(await firmwareRegions(b, keep, bytesSource(emmcImage(43650)), { capacity: 62008590336, head })).toMatchObject({ stop: expect.stringMatching(/cannot keep the settings/) });
      expect(await firmwareRegions(b, keep, bytesSource(new Uint8Array(32 << 20)), { capacity: 62008590336, head })).toMatchObject({ stop: expect.stringMatching(/no FIT/) });
    }
  });
  it('refuses "keep the partitions" on an eMMC without the edk2-rk3576 layout', async () => {
    const b = woaBoard('cm5io')!;
    const keep = firmwareTargets(b).find((t) => t.id === 'uefi-keep')!;
    expect(await firmwareRegions(b, keep, image, { capacity: 31272730624, head: new Uint8Array(34 * 512) })).toMatchObject({ stop: expect.stringMatching(/whole image/) });
  });
  it('says which partitions the whole image drops', async () => {
    const b = woaBoard('tspi3m')!;
    const whole = firmwareTargets(b).find((t) => t.id === 'uefi')!;
    const r = await firmwareRegions(b, whole, image, { capacity: 62008590336, head });
    if ('stop' in r) throw new Error(r.stop);
    expect(r.summary.dropped.map((d) => d.name)).toEqual(['data']);
  });
  it('refuses an image larger than the ROCK 4D SPI NOR', async () => {
    const b = woaBoard('rock4d')!;
    expect(await firmwareRegions(b, firmwareTargets(b)[0], bytesSource(new Uint8Array(17 << 20)), { capacity: null, head: null })).toHaveProperty('stop');
  });
});

describe('releases', () => {
  const sums = parseSums('0f67ee93bc3470e6943e90624945a2af152d1fcfb13709eb1338c4854a13a716  woa-rk3576-winpe-0.1.1.img.xz\n');
  it('takes the WinPE image with its SHA-256', () => {
    const r = winpeRelease({ tag_name: '0.1.1', assets: [{ name: 'woa-rk3576-winpe-0.1.1.img.xz', size: 352252908, browser_download_url: 'https://x/w.img.xz' }] }, sums);
    expect(r.image).toMatchObject({ size: 352252908, sha256: '0f67ee93bc3470e6943e90624945a2af152d1fcfb13709eb1338c4854a13a716' });
  });
  it('refuses a file whose SHA-256 the release and GitHub disagree on', () => {
    const r = winpeRelease({ tag_name: '0.1.1', assets: [{ name: 'woa-rk3576-winpe-0.1.1.img.xz', size: 1, browser_download_url: 'u', digest: `sha256:${'0'.repeat(64)}` }] }, sums);
    expect(r.image).toBeNull();
    expect(r.problems[0]).toMatch(/disagree/);
  });
  it('finds each board\'s firmware image', () => {
    const names = ['CM5IO-emmc-edk2-0.4.1.img', 'TaishanPi3M-emmc-edk2-0.4.1.img', 'ROCK4D-spi-edk2-0.4.1.img', 'CM5IO-sdcard-edk2-0.4.1.img'];
    const s = new Map(names.map((n) => [n, 'a'.repeat(64)]));
    const r = firmwareRelease({ tag_name: '0.4.1', assets: names.map((n) => ({ name: n, size: 1, browser_download_url: n })) }, s);
    expect(Object.keys(r.images).sort()).toEqual(['cm5io', 'rock4d', 'tspi3m']);
    expect(r.images.cm5io!.file).toBe('CM5IO-emmc-edk2-0.4.1.img');
    expect(Object.keys(r.sdcard)).toEqual(['cm5io']);
    expect(r.sdcard.cm5io!.file).toBe('CM5IO-sdcard-edk2-0.4.1.img');
  });
});

describe('the Windows image', () => {
  it('reads install.wim inside an ISO, and a .wim file', () => {
    const dir = tempDir('win-');
    const iso = join(dir, 'w.iso');
    writeFileSync(iso, execFileSync('xz', ['-dc', fx('udf-small.iso.xz')]));
    const a = inspectWindowsImage(iso);
    expect(a).toMatchObject({ container: 'iso', imageName: 'install.wim', imageSize: 4220 });
    expect(a.editions.map((e) => [e.index, e.refuse === null])).toEqual([[1, true], [2, false]]);
    const b = inspectWindowsImage(fx('two-editions.wim'));
    expect(b).toMatchObject({ container: 'wim', extents: null });
    expect(() => inspectWindowsImage(fx('tspi3m-emmc-head.bin'))).toThrow();
  });
});

describe('the board this runs on', () => {
  it('finds the eMMC and SPI NOR of a pretend TaishanPi 3M', async () => {
    const root = tempDir('root-');
    const w = (p: string, v: string) => { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), v); };
    w('proc/device-tree/compatible', 'lckfb,tspi-3m-rk3576\0rockchip,rk3576\0');
    w('sys/block/mmcblk0/device/type', 'SD\n');
    w('sys/block/mmcblk0/size', '124735488\n');
    w('sys/block/mmcblk1/device/type', 'MMC\n');
    w('sys/block/mmcblk1/device/name', 'A3A561\n');
    w('sys/block/mmcblk1/size', '121110528\n');
    w('sys/class/mtd/mtd0/type', 'nor\n');
    w('sys/class/mtd/mtd0/name', 'sfc\n');
    w('sys/class/mtd/mtd0/size', '16777216\n');
    const h = await boardHere(root);
    expect(h.board!.id).toBe('tspi3m');
    expect(h.emmc).toMatchObject({ device: '/dev/mmcblk1', bytes: 62008590336, model: 'A3A561' });
    expect(h.mtd).toEqual([{ device: '/dev/mtd0', name: 'sfc', bytes: 16777216 }]);
  });
});

describe('the scripts the board runs', () => {
  for (const [name, s] of [['launcher', LAUNCHER], ['install', INSTALL]] as const) {
    it(`${name}: ASCII, CRLF, nothing WinPE lacks`, () => {
      const b = crlf(s);
      expect(b.every((x) => x === 9 || x === 10 || x === 13 || (x >= 32 && x < 127))).toBe(true);
      const t = new TextDecoder().decode(b);
      expect(t.split('\r\n').every((l) => !l.includes('\n') && l.length < 2000)).toBe(true);
      expect(t).not.toMatch(/findstr|powershell|\u2013|\u2014/i);
    });
  }
  it('install: refuses 24H2, keeps the firmware, removes the staging volumes, extends Windows', () => {
    expect(INSTALL).toMatch(/set W_max_build=22631/);
    expect(INSTALL).toMatch(/GTR %W_max_build%/);
    expect(INSTALL).toMatch(/call :checkfw/);
    expect(INSTALL).toMatch(/delete volume override[\s\S]*extend/);
    expect(INSTALL).toMatch(/\/Compact \/Verify/);
    // compact=0 (boards.ts uncompressedWindows): no /Compact, on the board and in a PC build.
    for (const script of [INSTALL, HOST_BUILD]) expect(script).toContain('if "%W_compact%"=="0" set APPLY_OPTS=/Verify');
  });
});
