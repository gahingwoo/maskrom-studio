// The TaishanPi 4M (RK3588): edk2-rk3588's two writes, their sectors taken from
// the image's own table and FIT and checked against the board's eMMC
// (rk3588-uefi.ts, firmware-plan.ts), the copy kept before a write, which
// release the app takes the firmware from, which Windows it takes, and Windows
// staged behind the firmware's "uboot" partition (stage-layout.ts).
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, readSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { firmwareTargets, hasUefi, hasWindows, woaBoard, writesUefi } from '../src/woa/boards';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { buildGpt, parsePrimaryGpt } from '../src/woa/gpt';
import { bytesSource, type ByteSource } from '../src/woa/pieces';
import { readPreWriteBackup } from '../src/woa/pre-write-backup';
import { assetMatches, otherUefiRelease, type GithubRelease } from '../src/woa/releases';
import { readRk3588Layout, RK3588_VARS_END, RK3588_VARS_LBA } from '../src/woa/rk3588-uefi';
import { otherUefiFirmwareParts, otherUefiWindowsFirst } from '../src/woa/other-uefi';
import { planStage } from '../src/woa/stage-layout';
import { checkEdition } from '../src/woa/wim';
import { maxBuild, minBuild, windowsVersion } from '../src/shared/windows-version';
import { armbianTargets } from '../src/woa/armbian-alone';
import { simpleTasks } from '../src/woa/simple-mode';
import { LOADERS } from '../src/maskrom/loaders';
import { rk3588Gpt, rk3588Image, rk3588Store, RK3588_IMAGE_SECTORS } from './rk3588-fixture';
import { tempDir } from './temp';

const SECTOR = 512;
const board = woaBoard('tspi4m')!;
const whole = firmwareTargets(board).find((t) => t.id === 'uefi')!;
const keep = firmwareTargets(board).find((t) => t.id === 'uefi-keep')!;
const DISK_SECTORS = 121110528;
const LINUX_DATA = '0fc63daf-8483-4772-8e79-3d69d8477de4';

/** A 32 MiB stand-in for the start of the eMMC: `at0` written from sector 0, read over a pretend MaskROM. */
function emmc(at0: Uint8Array) {
  const disk = new Uint8Array(32 * 1024 * 1024);
  disk.set(at0, 0);
  return {
    disk,
    probe: () => ({
      capacity: DISK_SECTORS * SECTOR, head: disk.slice(0, 34 * SECTOR),
      read: async (lba: number, n: number) => disk.slice(lba * SECTOR, (lba + n) * SECTOR),
    }),
  };
}

/** The eMMC with Windows installed behind the firmware: "uboot" kept as entry 1, then ESP, MSR, Windows. */
function windowsHead(ubootLast = 18431): Uint8Array {
  const p = (i: number, first: number, last: number, name: string, type = LINUX_DATA) =>
    ({ type, guid: `7a1e2b3c-4d5e-4f60-8172-93a4b5c6d7e${i}`, firstLba: first, lastLba: last, name });
  return buildGpt({ diskSectors: DISK_SECTORS, diskGuid: '6c5b4a39-2817-4f6e-9d8c-7b6a59483726', keep: null, parts: [
    p(1, 2048, ubootLast, 'uboot'), p(2, 196608, 397311, 'EFI system partition', 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b'),
    p(3, 397312, 659455, 'Microsoft reserved partition', 'e3c9e316-0b5c-4db8-817d-f92df00215ae'), p(4, 659456, 121108479, 'Basic data partition', 'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7'),
  ] }).primary;
}

/** The factory Android table: uboot at 0x4000, then misc and rootfs. */
function factoryHead(): Uint8Array {
  return buildGpt({ diskSectors: DISK_SECTORS, diskGuid: '11111111-2222-3333-4444-555555555555', keep: null, parts: [
    { type: LINUX_DATA, guid: '21111111-2222-3333-4444-555555555555', firstLba: 0x4000, lastLba: 0x5fff, name: 'uboot' },
    { type: LINUX_DATA, guid: '31111111-2222-3333-4444-555555555555', firstLba: 0x6000, lastLba: 0x7fff, name: 'misc' },
    { type: LINUX_DATA, guid: '41111111-2222-3333-4444-555555555555', firstLba: 0x8000, lastLba: 0x40000, name: 'rootfs' },
  ] }).primary;
}

/** An eMMC that has had the firmware's whole image, then `head` as its table and `store` at the settings. */
function withFirmware(head: Uint8Array, store: Uint8Array | null, seed = 1): Uint8Array {
  const d = new Uint8Array(32 * 1024 * 1024);
  d.set(rk3588Image({ seed }), 0);
  d.set(head, 0);
  if (store) d.set(store, RK3588_VARS_LBA * SECTOR);
  return d;
}

describe('the TaishanPi 4M board', () => {
  it('has edk2-rk3588, Windows on the eMMC behind it, Armbian over the eMMC', () => {
    expect(hasUefi(board)).toBe(false);
    expect(writesUefi(board)).toBe(true);
    expect(hasWindows(board)).toBe(true);
    expect(board.soc).toBe('RK3588');
    expect(board.maskromPid).toBe(0x350b);
    expect(LOADERS[board.loader]).toMatchObject({ name: 'rk3588_spl_loader.bin', size: 487872, ini: 'RKBOOT/RK3588MINIALL.ini' });
    expect(armbianTargets(board)).toEqual(['emmc', 'drive']);
    expect(simpleTasks(board)).toEqual(['windows', 'armbian', 'uefi', 'uefi-keep', 'factory-card', 'usb-drive']);
    // Applied without /Compact; no other board is.
    expect(board.uncompressedWindows).toEqual({ minBytes: 20 * 1024 ** 3 });
    for (const id of ['tspi1m', 'tspi3m', 'cm5io', 'rock4d']) expect(woaBoard(id)!.uncompressedWindows, id).toBeUndefined();
  });

  it('takes Windows 11 23H2 and later: 24H2, 25H2 and 26H2 (ARMv8.2), not Windows 10 or older Windows 11', () => {
    expect(minBuild('RK3588')).toBe(22631);
    expect(maxBuild('RK3588')).toBeNull();
    for (const b of [22631, 26100, 26200, 26300]) expect(checkEdition({ arch: 12, build: b }, 'RK3588'), String(b)).toMatchObject({ level: 'ok' });
    for (const b of [19045, 22000, 22621]) {
      expect(checkEdition({ arch: 12, build: b }, 'RK3588'), String(b)).toMatchObject({ level: 'refuse', code: 'socold', vars: { soc: 'RK3588', min: '22631' } });
      expect(windowsVersion(b, 'RK3588')).toBeNull();
    }
    expect(windowsVersion(26300, 'RK3588')).toMatchObject({ release: '26H2' });
    expect(windowsVersion(26300, 'RK3566')).toBeNull();
    // What it names instead is what it takes, never Windows 10.
    expect(checkEdition({ arch: 12, build: 26220 }, 'RK3588')).toMatchObject({ level: 'refuse', code: 'notlisted', text: expect.stringMatching(/Use Windows 11 23H2 \(22631\), 24H2 \(26100\), 25H2 \(26200\), 26H2 \(26300\)\.$/) });
    // Unchanged elsewhere.
    expect(checkEdition({ arch: 12, build: 19045 })).toMatchObject({ level: 'ok' });
    expect(checkEdition({ arch: 12, build: 19045 }, 'RK3566')).toMatchObject({ level: 'ok' });
  });
});

describe('the TaishanPi 4M UEFI image', () => {
  it('names its firmware sectors in its own table and FIT', async () => {
    const img = rk3588Image();
    const l = await readRk3588Layout((lba, n) => ((lba + n) * SECTOR <= img.length ? img.slice(lba * SECTOR, (lba + n) * SECTOR) : null));
    if (typeof l === 'string') throw new Error(l);
    expect([l.firstLba, l.lastLba, l.fitLba, l.vars, l.store]).toEqual([64, 18431, 2048, { lba: 15872, sectors: 384 }, false]);
    expect(l.fitEndLba).toBeLessThanOrEqual(RK3588_IMAGE_SECTORS);
  });

  it('is refused without the firmware, or with the settings elsewhere', async () => {
    const e = emmc(new Uint8Array(0)).probe();
    expect(await firmwareRegions(board, whole, bytesSource(rk3588Image({ edk2: false })), e)).toEqual({ stop: expect.stringMatching(/no "edk2" image/) });
    expect(await firmwareRegions(board, whole, bytesSource(rk3588Image({ nvPosition: 0x6b0000 })), e)).toEqual({ stop: expect.stringMatching(/puts the UEFI settings at byte/) });
    expect(await firmwareRegions(board, whole, bytesSource(rk3588Image({ parts: [{ name: 'uboot', first: 4096, last: 18431 }] })), e)).toEqual({ stop: expect.stringMatching(/starts at sector 4096, not at 2048/) });
    expect(await firmwareRegions(board, whole, bytesSource(rk3588Image({ sectors: 12000 })), e)).toEqual({ stop: expect.stringMatching(/shorter than its own FIT/) });
    const noIdb = rk3588Image(); noIdb.fill(0, 64 * SECTOR, 65 * SECTOR);
    expect(await firmwareRegions(board, whole, bytesSource(noIdb), e)).toEqual({ stop: expect.stringMatching(/no idblock \(RKNS\) at sector 64/) });
  });
});

describe('writing the TaishanPi 4M UEFI firmware', () => {
  it('"whole image": the file from sector 0, dropping the factory partitions, never the settings past it', async () => {
    const img = rk3588Image();
    const r = await firmwareRegions(board, whole, bytesSource(img), emmc(factoryHead()).probe());
    if ('stop' in r) throw new Error(r.stop);
    expect(r.regions.map((x) => [x.lba, x.source.size / SECTOR])).toEqual([[0, RK3588_IMAGE_SECTORS]]);
    expect(r.summary).toMatchObject({ lba: 0, bytes: img.length, settings: { kept: true, first: 15872, last: 16255 } });
    expect(r.summary.dropped.map((p) => p.name)).toEqual(['uboot', 'misc', 'rootfs']);
    // Over an installed Windows it drops the Windows partitions, and says so.
    const w = await firmwareRegions(board, whole, bytesSource(img), emmc(withFirmware(windowsHead(), null)).probe());
    if ('stop' in w) throw new Error(w.stop);
    expect(w.summary.dropped.map((p) => p.name)).toEqual(['EFI system partition', 'Microsoft reserved partition', 'Basic data partition']);
  });

  it('"keep the partition table" writes sector 34 to the image\'s end over an installed Windows: the table and settings stay', async () => {
    const saved = rk3588Store(0x42);
    const e = emmc(withFirmware(windowsHead(), saved, 1));
    const img = rk3588Image({ seed: 2 });
    const r = await firmwareRegions(board, keep, bytesSource(img), e.probe());
    if ('stop' in r) throw new Error(r.stop);
    expect(r.regions.map((x) => [x.lba, x.source.size / SECTOR])).toEqual([[34, RK3588_IMAGE_SECTORS - 34]]);
    expect(r.summary).toMatchObject({ lba: 34, bytes: (RK3588_IMAGE_SECTORS - 34) * SECTOR, settings: { kept: true, first: 15872, last: 16255 } });
    for (const x of r.regions) {
      expect(x.lba + x.source.size / SECTOR - 1 < RK3588_VARS_LBA || x.lba > RK3588_VARS_END).toBe(true);
      expect(Buffer.compare(x.source.read(0, x.source.size), img.subarray(x.lba * SECTOR, x.lba * SECTOR + x.source.size))).toBe(0);
    }
  });

  it('an image that reached the settings is written around them, unless it is the whole image', async () => {
    const big = rk3588Image({ sectors: 17000 });
    const k = await firmwareRegions(board, keep, bytesSource(big), emmc(withFirmware(windowsHead(), rk3588Store())).probe());
    if ('stop' in k) throw new Error(k.stop);
    expect(k.regions.map((x) => [x.lba, x.lba + x.source.size / SECTOR - 1])).toEqual([[34, 15871], [16256, 16999]]);
    expect(k.summary.settings).toEqual({ kept: true, first: 15872, last: 16255 });
    const w = await firmwareRegions(board, whole, bytesSource(big), emmc(factoryHead()).probe());
    if ('stop' in w) throw new Error(w.stop);
    expect(w.summary.settings).toEqual({ kept: false });
  });

  it('"keep the partition table" is refused on the factory eMMC, an Armbian one, or one where a partition is in the way', async () => {
    const img = bytesSource(rk3588Image());
    expect(await firmwareRegions(board, keep, img, emmc(factoryHead()).probe())).toEqual({ stop: expect.stringMatching(/^This eMMC does not have this firmware's partition table .*Choose "UEFI firmware, whole image". Nothing was written\.$/) });
    const mbr = new Uint8Array(512); mbr[510] = 0x55; mbr[511] = 0xaa;
    expect(await firmwareRegions(board, keep, img, emmc(mbr).probe())).toEqual({ stop: expect.stringMatching(/There is no GPT/) });
    const inWay = withFirmware(rk3588Gpt([{ name: 'uboot', first: 2048, last: 18431 }, { name: 'x', first: 40, last: 1000 }], DISK_SECTORS).primary, null);
    expect(await firmwareRegions(board, keep, img, emmc(inWay).probe())).toEqual({ stop: expect.stringMatching(/partition x \(sectors 40 to 1000\) lies where the firmware goes/) });
  });

  it('keeps the table and the saved settings on the computer first', async () => {
    const saved = rk3588Store(0x42);
    const b = await readPreWriteBackup('tspi4m', emmc(withFirmware(windowsHead(), saved)).probe(), () => {});
    expect(b!.files.map((f) => f.name)).toEqual(['gpt-sectors-0-33.bin', 'nvdata-sector-15872-384.bin']);
    expect(b!.files[1].data).toEqual(saved);
    expect(b!.settings).toBe('kept');
  });
});

describe('the edk2-rk3588 release the app takes', () => {
  const asset = (name: string) => ({ name, size: 6999040, browser_download_url: `https://example.invalid/${name}`, digest: `sha256:${'b'.repeat(64)}` });
  const rel = (tag: string, names: string[], o: Partial<GithubRelease> = {}): GithubRelease => ({ tag_name: tag, html_url: `https://example.invalid/${tag}`, assets: names.map(asset), ...o });
  const o = { project: 'edk2-rk3588', asset: board.otherUefi!.asset, assetExclude: board.otherUefi!.assetExclude };
  const noSums = async () => new Map<string, string>();

  it('matches the versioned asset name, and nothing else', () => {
    expect(assetMatches(o.asset, 'tspi-4m_UEFI_Release_v1.2.img')).toBe(true);
    expect(assetMatches(o.asset, 'tspi-4m_UEFI_Debug_v1.2.img')).toBe(false);
    expect(assetMatches(o.asset, 'rock-5b_UEFI_Release_v1.2.img')).toBe(false);
    expect(assetMatches(o.asset, 'tspi-4m_UEFI_Release_v1.2.img.sha256')).toBe(false);
    expect(assetMatches('TAISHANPI-1M_EFI.img.gz', 'TAISHANPI-1M_EFI.img.gz')).toBe(true);
    // The hand-flashing payload without the first 34 sectors is never taken.
    expect(assetMatches(o.asset, 'tspi-4m_UEFI_Release_v1.1-tspi4m.1-from-lba34.img', o.assetExclude)).toBe(false);
    expect(assetMatches(o.asset, 'tspi-4m_UEFI_Release_v1.1-tspi4m.1.img', o.assetExclude)).toBe(true);
  });

  it('is the newest release with the image; none yet means the firmware and Windows wait', async () => {
    const r = await otherUefiRelease([rel('v1.2', ['rock-5b_UEFI_Release_v1.2.img']), rel('v1.1-tspi4m.1', ['tspi-4m_UEFI_Release_v1.1-tspi4m.1.img'])], o, noSums);
    expect(r).toMatchObject({ tag: 'v1.1-tspi4m.1', asset: { file: 'tspi-4m_UEFI_Release_v1.1-tspi4m.1.img', sha256: 'b'.repeat(64) } });
    expect(await otherUefiRelease([], o, noSums)).toBe('edk2-rk3588 has no release with tspi-4m_UEFI_Release_*.img');
    // The first one, as GitHub lists it: a pre-release, its assets in name order (the -from-lba34 payload before the
    // whole image), the SHA-256 from SHA256SUMS.txt only (no GitHub digest).
    const first = rel('v1.1-tspi4m.1', ['SHA256SUMS.txt', 'tspi-4m_UEFI_Debug_v1.1-tspi4m.1-from-lba34.img', 'tspi-4m_UEFI_Debug_v1.1-tspi4m.1.img',
      'tspi-4m_UEFI_Release_v1.1-tspi4m.1-from-lba34.img', 'tspi-4m_UEFI_Release_v1.1-tspi4m.1.img'], { prerelease: true });
    for (const a of first.assets) a.digest = null;
    const sums = async () => new Map([['tspi-4m_UEFI_Release_v1.1-tspi4m.1.img', 'fecac7144f45c5a91ffaafda6406846ec8a66387a111fb9ec2e3498ff1bf7f91'],
      ['tspi-4m_UEFI_Release_v1.1-tspi4m.1-from-lba34.img', '858f3184f5b584d147903d30d85075ee0c0f323da5b3ed005f39fcb383ce01dc']]);
    expect(await otherUefiRelease([first], o, sums)).toMatchObject({ tag: 'v1.1-tspi4m.1',
      asset: { file: 'tspi-4m_UEFI_Release_v1.1-tspi4m.1.img', sha256: 'fecac7144f45c5a91ffaafda6406846ec8a66387a111fb9ec2e3498ff1bf7f91' } });
  });
});

// --- Windows staged behind the firmware --------------------------------------------------------------

const has = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args); return r.status !== null && !r.error; };
const tools = has('mkfs.vfat', ['--help']) && has('mcopy', ['--version']) && has('sgdisk', ['--version']);
const env = { ...process.env, MTOOLS_SKIP_CHECK: '1' };
const rand = (() => { let x = 11; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); })();
const wim = (build = 22631) => ({ source: bytesSource(new Uint8Array(5 << 20).fill(0x5a)), name: 'install.wim' as const, sha256: 'cd'.repeat(32), index: 1, edition: 'Windows 11 Pro', build });

function fileSource(path: string): ByteSource {
  const fd = openSync(path, 'r');
  const size = Number(execFileSync('stat', ['-c%s', path], { encoding: 'utf8' }).trim());
  return { size, read(p, n) { const b = Buffer.alloc(n); readSync(fd, b, 0, n, p); return new Uint8Array(b.buffer, b.byteOffset, n); } };
}

function fakeWinpe(dir: string): string {
  const fat = join(dir, 'fat.img');
  execFileSync('truncate', ['-s', '64M', fat]);
  execFileSync('mkfs.vfat', ['-F', '32', '-n', 'WINPE', fat]);
  const put = (path: string, data: string | Buffer) => { const f = join(dir, 'tmpfile'); writeFileSync(f, data); execFileSync('mcopy', ['-i', fat, f, `::/${path}`], { env }); };
  for (const d of ['EFI', 'EFI/Boot', 'sources', 'woa-drivers', 'woa-drivers/dwcsdhc', 'woa-debug']) execFileSync('mmd', ['-i', fat, `::/${d}`], { env });
  put('EFI/Boot/bootaa64.efi', Buffer.alloc(4096, 1));
  put('sources/boot.wim', Buffer.alloc(1 << 20, 2));
  put('woa-drivers/dwcsdhc/dwcsdhc.inf', '[Models]\r\n%D% = Install, ACPI\\RKCP0D40\r\n');
  put('woa-debug/collect.cmd', Buffer.alloc(14566, 'r'));
  const img = join(dir, 'winpe.img');
  execFileSync('truncate', ['-s', String(66 << 20), img]);
  execFileSync('sgdisk', ['-o', '-n', `1:2048:${2048 + (64 << 11) - 1}`, '-t', '1:0700', '-c', '1:WINPE', img]);
  const fd = openSync(img, 'r+');
  writeSync(fd, readFileSync(fat), 0, 64 << 20, 1 << 20);
  closeSync(fd);
  return img;
}

describe('the firmware partition Windows keeps on the TaishanPi 4M', () => {
  it('is "uboot" at 2048 as entry 1, holding the settings; Windows from 32768 or after it', () => {
    const parts = otherUefiFirmwareParts(board, parsePrimaryGpt(rk3588Gpt([{ name: 'uboot', first: 2048, last: 18431 }], DISK_SECTORS).primary));
    if (typeof parts === 'string') throw new Error(parts);
    expect(parts.map((p) => [p.name, p.firstLba, p.lastLba])).toEqual([['uboot', 2048, 18431]]);
    expect(otherUefiWindowsFirst(parts)).toBe(32768);
    // woa-rockchip's own deploy gives it 64 MiB: Windows starts after it.
    const big = otherUefiFirmwareParts(board, parsePrimaryGpt(windowsHead(133119)));
    if (typeof big === 'string') throw new Error(big);
    expect(otherUefiWindowsFirst(big)).toBe(133120);
    expect(otherUefiFirmwareParts(board, parsePrimaryGpt(factoryHead()))).toMatch(/starts at sector 16384, not at 2048/);
    expect(otherUefiFirmwareParts(board, parsePrimaryGpt(rk3588Gpt([{ name: 'uboot', first: 2048, last: 16000 }], DISK_SECTORS).primary))).toMatch(/before the end of the UEFI settings/);
    expect(otherUefiFirmwareParts(board, parsePrimaryGpt(rk3588Gpt([{ name: 'esp', first: 34, last: 2047 }, { name: 'uboot', first: 2048, last: 18431 }], DISK_SECTORS).primary))).toMatch(/entry 2, not 1/);
  });

  it.skipIf(!tools)('keeps "uboot" byte for byte, writes nothing below 16 MiB but the table, and takes 24H2', () => {
    const dir = tempDir('stage4m-');
    const winpe = fileSource(fakeWinpe(dir));
    const head = windowsHead();
    const plan = planStage({ board, diskBytes: DISK_SECTORS * SECTOR, head, winpe, image: wim(26100), rand, appVersion: 'test' });
    const t = parsePrimaryGpt(plan.regions[plan.regions.length - 1].source.read(0, 34 * SECTOR));
    expect(t.partitions[0].raw).toEqual(parsePrimaryGpt(head).partitions[0].raw);
    expect(t.partitions.map((p) => p.name)).toEqual(['uboot', 'WOA-STAGE-BOOT', 'WOA-STAGE-DATA']);
    for (const r of plan.regions.slice(0, -1)) expect(r.lba, r.label).toBeGreaterThanOrEqual(32768);
    expect(plan.removed.map((p) => p.name)).toEqual(['EFI system partition', 'Microsoft reserved partition', 'Basic data partition']);
    expect(plan.ini).toContain(`\r\nfw_offset=${2048 * SECTOR}\r\nfw_size=${(18431 - 2048 + 1) * SECTOR}\r\nmax_build=none\r\n`);
    expect(plan.ini).not.toContain('fw2_offset');
    expect(plan.ini).toContain('\r\nwindows_offset_kb=16384\r\n');
    expect(plan.ini).toContain('\r\nboard=tspi4m\r\n');
    expect(plan.ini).toContain('\r\ncompact=0\r\n');
  });

  it.skipIf(!tools)('stages the Orange Pi 5 Pro the same way, on a 32 GB module fresh from the whole image', () => {
    const dir = tempDir('stageopi-');
    const sectors = 61071360;
    const head = rk3588Image({ device: 'orangepi-5pro' }).slice(0, 34 * SECTOR);
    const plan = planStage({ board: woaBoard('opi5pro')!, diskBytes: sectors * SECTOR, head, winpe: fileSource(fakeWinpe(dir)), image: wim(26200), rand, appVersion: 'test' });
    const t = parsePrimaryGpt(plan.regions[plan.regions.length - 1].source.read(0, 34 * SECTOR));
    expect(t.partitions.map((p) => p.name)).toEqual(['uboot', 'WOA-STAGE-BOOT', 'WOA-STAGE-DATA']);
    for (const r of plan.regions.slice(0, -1)) expect(r.lba, r.label).toBeGreaterThanOrEqual(32768);
    expect(plan.removed).toEqual([]);
    expect(plan.ini).toContain('\r\nboard=opi5pro\r\n');
  });

  it.skipIf(!tools)('fits Windows without /Compact on the smallest eMMC taken, and refuses too little room', () => {
    const dir = tempDir('stage4m-');
    const winpe = fileSource(fakeWinpe(dir));
    const disk = 28e9 - (28e9 % 512);
    const lazy = (bytes: number) => ({ ...wim(), source: { size: bytes - (bytes % 512), read: (_p: number, n: number) => new Uint8Array(n) } });
    const head = rk3588Gpt([{ name: 'uboot', first: 2048, last: 18431 }], disk / SECTOR).primary;
    // A 6 GB image on a 28 GB eMMC leaves over 20 GiB.
    const plan = planStage({ board, diskBytes: disk, head, winpe, image: lazy(6e9), rand, appVersion: 'test' });
    expect(plan.windowsBytes).toBeGreaterThanOrEqual(20 * 1024 ** 3);
    expect(plan.ini).toContain('\r\ncompact=0\r\n');
    expect(() => planStage({ board, diskBytes: disk, head, winpe, image: lazy(8e9), rand, appVersion: 'test' })).toThrow(/at least 21\.5 GB are needed/);
  }, 60000);

  it.skipIf(!tools)('refuses an eMMC without the firmware\'s table', () => {
    const dir = tempDir('stage4m-');
    const winpe = fileSource(fakeWinpe(dir));
    expect(() => planStage({ board, diskBytes: DISK_SECTORS * SECTOR, head: factoryHead(), winpe, image: wim(), rand, appVersion: 'test' }))
      .toThrow(/not at 2048\. Write the firmware with "UEFI firmware, whole image" first/);
  });
});
