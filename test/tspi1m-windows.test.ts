// Windows on the TaishanPi 1M (RK3566): staged behind quartz64_uefi's two
// firmware partitions, 24H2 and later allowed (ARMv8.2 cores), the small
// eMMC's settings, and worproject's usbehci_nointerlocked, downloaded at
// install time and never shipped (third-party-drivers.ts).
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readSync, writeFileSync, writeSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planStage, rk356xFirmwareParts, RK356X_WINDOWS_FIRST_LBA, StageError } from '../src/woa/stage-layout';
import { parsePrimaryGpt } from '../src/woa/gpt';
import { hasWindows, woaBoard } from '../src/woa/boards';
import { bytesSource, type ByteSource } from '../src/woa/pieces';
import { INSTALL, CONFIGURE } from '../src/woa/stage-scripts';
import { checkEdition } from '../src/woa/wim';
import { maxBuild, versionIni, windowsVersion } from '../src/shared/windows-version';
import { EHCI_NOINTERLOCKED, ehciNeeded, selectEhci, THIRD_PARTY_STAGE_DIR } from '../src/woa/third-party-drivers';
import { RK356X_VARS_LBA, RK356X_VARS_SECTORS } from '../src/woa/rk356x-uefi';
import { rk356xImage } from './rk356x-fixture';
import { MESSAGES } from '../src/renderer/messages';

const has = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args); return r.status !== null && !r.error; };
const tools = has('mkfs.vfat', ['--help']) && has('mcopy', ['--version']) && has('sgdisk', ['--version']);
const env = { ...process.env, MTOOLS_SKIP_CHECK: '1' };
const rand = (() => { let x = 7; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); })();
const board = woaBoard('tspi1m')!;
const DISK = 30535680 * 512;
/** The eMMC's first 34 sectors after "UEFI firmware, whole image". */
const head1m = rk356xImage().slice(0, 34 * 512);
const image = (bytes = 5 << 20, build = 26100) => ({ source: bytesSource(new Uint8Array(bytes).fill(0x5a)), name: 'install.wim' as const, sha256: 'cd'.repeat(32), index: 1, edition: 'Windows 11 Pro', build });

function fileSource(path: string): ByteSource {
  const fd = openSync(path, 'r');
  const size = Number(execFileSync('stat', ['-c%s', path], { encoding: 'utf8' }).trim());
  return { size, read(p, n) { const b = Buffer.alloc(n); readSync(fd, b, 0, n, p); return new Uint8Array(b.buffer, b.byteOffset, n); } };
}

/** A small WinPE image (as stage-layout.test.ts makes it) whose dwcsdhc INF is `inf`. */
function fakeWinpe(dir: string, inf: string | Buffer): string {
  const fat = join(dir, 'fat.img');
  execFileSync('truncate', ['-s', '64M', fat]);
  execFileSync('mkfs.vfat', ['-F', '32', '-n', 'WINPE', fat]);
  const put = (path: string, data: string | Buffer) => {
    const f = join(dir, 'tmpfile');
    writeFileSync(f, data);
    execFileSync('mcopy', ['-i', fat, f, `::/${path}`], { env });
  };
  for (const d of ['EFI', 'EFI/Boot', 'sources', 'woa-drivers', 'woa-drivers/dwcsdhc', 'woa-debug']) execFileSync('mmd', ['-i', fat, `::/${d}`], { env });
  put('EFI/Boot/bootaa64.efi', Buffer.alloc(4096, 1));
  put('sources/boot.wim', Buffer.alloc(1 << 20, 2));
  put('woa-drivers/dwcsdhc/dwcsdhc.inf', inf);
  put('woa-debug/collect.cmd', Buffer.alloc(14566, 'r'));
  const img = join(dir, 'winpe.img');
  execFileSync('truncate', ['-s', String(66 << 20), img]);
  execFileSync('sgdisk', ['-o', '-n', `1:2048:${2048 + (64 << 11) - 1}`, '-t', '1:0700', '-c', '1:WINPE', img]);
  const fd = openSync(img, 'r+');
  writeSync(fd, readFileSync(fat), 0, 64 << 20, 1 << 20);
  closeSync(fd);
  return img;
}
const RK3566_INF = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('[Models]\r\n%D% = Install, ACPI\\RKCP0D40\r\n%D% = Install, ACPI\\RKCP6D40\r\n', 'utf16le')]);

describe('the TaishanPi 1M takes Windows', () => {
  it('on its eMMC only, with the small-eMMC settings, the RK3566 eMMC HID and the EHCI download', () => {
    expect(hasWindows(board)).toBe(true);
    expect(board.windowsTargets).toEqual(['emmc']);
    expect(board.windowsBooted).toBe(false);
    expect(board.smallWindows).toEqual({ minBytes: 10 * 1024 ** 3, pagefileMb: 2048 });
    expect(board.emmcHid).toBe('RKCP6D40');
    expect(board.ehciDownload).toBe(true);
    for (const id of ['tspi3m', 'cm5io', 'rock4d']) expect(woaBoard(id)!.ehciDownload ?? false, id).toBe(false);
  });

  it('24H2 and 25H2 on RK3566 only; RK3576 is unchanged', () => {
    for (const b of [26100, 26200]) {
      expect(checkEdition({ arch: 12, build: b }, 'RK3566'), String(b)).toMatchObject({ level: 'ok' });
      expect(checkEdition({ arch: 12, build: b }), String(b)).toMatchObject({ level: 'refuse', code: 'new' });
      expect(windowsVersion(b, 'RK3566')?.tested).toBe('less');
      expect(windowsVersion(b)).toBeNull();
    }
    expect(checkEdition({ arch: 12, build: 26120 }, 'RK3566')).toMatchObject({ level: 'refuse', code: 'preview' });
    expect(checkEdition({ arch: 12, build: 22631 }, 'RK3566')).toMatchObject({ level: 'ok' });
    expect(maxBuild('RK3566')).toBeNull();
    expect(maxBuild('RK3576')).toBe(22631);
    expect(versionIni(26100)).toMatchObject({ windows_family: 'win11', windows_name: 'Windows 11 24H2' });
  });
});

describe('quartz64_uefi firmware partitions', () => {
  it('are "loader" and "uboot" as entries 1 and 2, the settings inside "uboot"', () => {
    const parts = rk356xFirmwareParts(parsePrimaryGpt(head1m));
    expect(Array.isArray(parts) && parts.map((p) => [p.name, p.firstLba, p.lastLba])).toEqual([['loader', 64, 20479], ['uboot', 20480, 30719]]);
    expect(RK356X_VARS_LBA + RK356X_VARS_SECTORS - 1).toBeLessThanOrEqual(30719);
  });
  it('are refused elsewhere or in another order', () => {
    const moved = rk356xImage({ parts: [{ name: 'loader', first: 64, last: 20479 }, { name: 'uboot', first: 20544, last: 30719 }] }).slice(0, 34 * 512);
    expect(rk356xFirmwareParts(parsePrimaryGpt(moved))).toMatch(/20544, not at 64 and right after/);
    const swapped = rk356xImage({ parts: [{ name: 'uboot', first: 20480, last: 30719 }, { name: 'loader', first: 64, last: 20479 }] }).slice(0, 34 * 512);
    expect(rk356xFirmwareParts(parsePrimaryGpt(swapped))).toMatch(/entries 2 and 1/);
    const short = rk356xImage({ parts: [{ name: 'loader', first: 64, last: 20479 }, { name: 'uboot', first: 20480, last: 26000 }] }).slice(0, 34 * 512);
    expect(rk356xFirmwareParts(parsePrimaryGpt(short))).toMatch(/ends at sector 26000, not between the UEFI settings and sector 32768/);
  });
});

describe('staged Windows on the TaishanPi 1M', () => {
  it.skipIf(!tools)('keeps both firmware partitions byte for byte and never writes below 16 MiB but the table', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage1m-'));
    const winpe = fileSource(fakeWinpe(dir, RK3566_INF));
    const plan = planStage({ board, diskBytes: DISK, head: head1m, winpe, image: image(), rand, appVersion: 'test' });
    const t = parsePrimaryGpt(plan.regions[plan.regions.length - 1].source.read(0, 34 * 512));
    const old = parsePrimaryGpt(head1m).partitions;
    expect(t.partitions.slice(0, 2).map((p) => p.raw)).toEqual(old.map((p) => p.raw));
    expect(t.partitions.map((p) => p.name)).toEqual(['loader', 'uboot', 'WOA-STAGE-BOOT', 'WOA-STAGE-DATA']);
    for (const r of plan.regions.slice(0, -1)) expect(r.lba, r.label).toBeGreaterThanOrEqual(RK356X_WINDOWS_FIRST_LBA);
    expect(plan.removed).toEqual([]);
    expect(plan.ini).toContain('\r\nfw_offset=32768\r\nfw_size=10452992\r\nfw2_offset=10485760\r\nfw2_size=5242880\r\nmax_build=none\r\npagefile_mb=2048\r\n');
    expect(plan.ini).toContain('\r\nwindows_offset_kb=16384\r\n');
    expect(plan.ini).toContain('\r\nboard=tspi1m\r\n');
    expect(plan.ini).toContain('\r\nwindows_name=Windows 11 24H2\r\n');
  });

  it.skipIf(!tools)('refuses a WinPE release whose eMMC driver does not bind RKCP6D40', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage1m-'));
    const winpe = fileSource(fakeWinpe(dir, '[Models]\r\n%D% = Install, ACPI\\RKCP0D40\r\n'));
    expect(() => planStage({ board, diskBytes: DISK, head: head1m, winpe, image: image(), rand, appVersion: 'test' })).toThrow(/does not drive the RK3566 eMMC \(RKCP6D40\)/);
  });

  it.skipIf(!tools)('refuses an eMMC without the firmware, a fresh firmware write, and too little room', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage1m-'));
    const winpe = fileSource(fakeWinpe(dir, RK3566_INF));
    const mbr = new Uint8Array(34 * 512);
    expect(() => planStage({ board, diskBytes: DISK, head: mbr, winpe, image: image(), rand, appVersion: 'test' })).toThrow(/UEFI firmware, whole image/);
    const fw = { partition: parsePrimaryGpt(head1m).partitions[0], mbr: head1m.slice(0, 512), region: { lba: 64, source: bytesSource(new Uint8Array(512)), label: 'fw' } };
    expect(() => planStage({ board, diskBytes: DISK, head: head1m, winpe, image: image(), rand, appVersion: 'test', firmware: fw as never })).toThrow(StageError);
    // A 6 GB image leaves under 10 GiB on the 15.6 GB eMMC.
    const big = { ...image(), source: { size: 6e9 - (6e9 % 512), read: (_p: number, n: number) => new Uint8Array(n) } };
    expect(() => planStage({ board, diskBytes: DISK, head: head1m, winpe, image: big, rand, appVersion: 'test' })).toThrow(/at least 10\.7 GB are needed/);
  });

  it.skipIf(!tools)('stages the downloaded EHCI driver and trusts its catalog like the board\'s drivers', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage1m-'));
    const winpe = fileSource(fakeWinpe(dir, RK3566_INF));
    const cat = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'woa-rk3576-0.1.1-dwcsdhc.cat')));
    const plan = planStage({
      board, diskBytes: DISK, head: head1m, winpe, image: image(5 << 20, 22631), rand, appVersion: 'test',
      extras: [{ path: `${THIRD_PARTY_STAGE_DIR}/usbehci_nointerlocked/usbehci_nointerlocked.cat`, data: cat }],
    });
    expect(plan.certificates).toContain('FE74B735711614F79FDC6A0F58348419522857F3');
  });
});

describe('RK3576 staging is unchanged', () => {
  it.skipIf(!tools)('has no second firmware partition, build limit or page file in its ini', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage3m-'));
    const winpe = fileSource(fakeWinpe(dir, '[Version]\r\n'));
    const head = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'tspi3m-emmc-head.bin')));
    const plan = planStage({ board: woaBoard('tspi3m')!, diskBytes: 62008590336, head, winpe, image: image(5 << 20, 22631), rand, appVersion: 'test' });
    expect(plan.ini).toContain('\r\nfw_offset=32768\r\nfw_size=67076096\r\nwindows_offset_kb=65536\r\n');
    expect(plan.ini).not.toMatch(/fw2_|max_build|pagefile_mb/);
  });
});

describe('the install script', () => {
  it('checks and keeps the second firmware partition, reads the build limit, adds third-party drivers and the page file', () => {
    expect(INSTALL).toContain('if "!OFF!"=="%W_fw2_offset%" set KEEP=1');
    expect(INSTALL).toContain('DiskIndex=%DISK% and Index=1');
    expect(INSTALL).toContain('if not defined W_max_build set W_max_build=22631');
    expect(INSTALL).toContain('if /i not "%W_max_build%"=="none" if %BNUM% GTR %W_max_build% (');
    expect(CONFIGURE).toContain('/Add-Driver /Driver:"%STAGE%\\third-party" /Recurse /ForceUnsigned');
    expect(CONFIGURE).toContain('/v PagingFiles /t REG_MULTI_SZ /d "C:\\pagefile.sys %W_pagefile_mb% %W_pagefile_mb%"');
    expect(CONFIGURE).toContain('/Set-ReservedStorageState /State:Disabled');
    expect(INSTALL).toContain(CONFIGURE);
  });
});

describe('worproject usbehci_nointerlocked', () => {
  it('is pinned to the v0.2 release asset by URL and SHA-256', () => {
    expect(EHCI_NOINTERLOCKED.url).toBe('https://github.com/worproject/Rockchip-Windows-Drivers/releases/download/v0.2/RkDrvPkg_ARM64_Release_v0.2_testsigned.zip');
    expect(EHCI_NOINTERLOCKED.sha256).toBe('d95086a594b430de493727b4a18eb39312f5181e417c7f0e6f119a9baad35fc2');
  });
  it('is needed on the 1M below build 26100 only', () => {
    expect(ehciNeeded(board, 22631)).toBe(true);
    expect(ehciNeeded(board, 19045)).toBe(true);
    expect(ehciNeeded(board, 26100)).toBe(false);
    expect(ehciNeeded(board, null)).toBe(false);
    expect(ehciNeeded(woaBoard('tspi3m'), 22631)).toBe(false);
  });
  it('takes only the three files of its folder, and says where they came from', () => {
    const f = (p: string) => ({ path: p, data: new TextEncoder().encode(p) });
    const entries = [f('usbehci_nointerlocked/usbehci_nointerlocked.inf'), f('usbehci_nointerlocked/usbehci_nointerlocked.sys'),
      f('usbehci_nointerlocked/usbehci_nointerlocked.cat'), f('dwc_eqos/dwc_eqos.sys'), f('usbehci_nointerlocked/readme.txt')];
    const out = selectEhci(entries, EHCI_NOINTERLOCKED.sha256);
    expect(out.map((x) => x.path)).toEqual([
      'third-party/usbehci_nointerlocked/usbehci_nointerlocked.inf', 'third-party/usbehci_nointerlocked/usbehci_nointerlocked.sys',
      'third-party/usbehci_nointerlocked/usbehci_nointerlocked.cat', 'third-party/SOURCE.txt',
    ]);
    expect(new TextDecoder().decode(out[3].data)).toContain(EHCI_NOINTERLOCKED.url);
    expect(() => selectEhci(entries.slice(1), EHCI_NOINTERLOCKED.sha256)).toThrow(/no usbehci_nointerlocked\/usbehci_nointerlocked\.inf/);
    expect(() => selectEhci(entries, '00'.repeat(32))).toThrow(/pinned SHA-256/);
  });
  it('is explained to the user: what, from where, why, a modified Microsoft driver, and that it can be skipped', () => {
    const en = MESSAGES['ehci.text'].en;
    for (const w of ['modified copy of that Microsoft driver', 'worproject', '{url}', 'does not ship it', 'Skip it', '24H2']) expect(en).toContain(w);
    expect(MESSAGES['ehci.text']['zh-CN']).toContain('{url}');
  });
});
