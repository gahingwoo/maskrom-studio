// Windows on an RK3588 with an NVMe drive: the TaishanPi 4M's drive and the boards of the group "More boards"
// (docs/dev/design.md). Which WinPE, which drivers, what the install script is told, and the switch.
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { job, pickBoard, pickTask, pickWindows, start, type Choices } from '../src/job';
import { releasesForBoard } from '../src/shared/driver-releases';
import { featureGate, windowsPlaces } from '../src/shared/features';
import { MORE_BOARDS, woaBoard, type WindowsTarget, type WoaBoard } from '../src/woa/boards';
import { boardDrivers, parseManifest, selectPackage } from '../src/woa/driver-package';
import { buildGpt, randomGuid, SECTOR, TYPE_BASIC_DATA } from '../src/woa/gpt';
import { bytesSource } from '../src/woa/pieces';
import { winpeRelease } from '../src/woa/releases';
import { planStage } from '../src/woa/stage-layout';
import { INSTALL, LAUNCHER } from '../src/woa/stage-scripts';
import { winpeEnd, winpeKind } from '../src/woa/winpe-image';
import { MESSAGES } from '../src/renderer/messages';
import { releases as pageReleases } from './page-harness';
import { tempDir } from './temp';
import { windowsFile, world } from './one-core/worlds';

const m4 = woaBoard('tspi4m')!, rock = woaBoard('rock-5b')!, pi = woaBoard('orangepi-5')!;
const env = { ...process.env, MTOOLS_SKIP_CHECK: '1' };
const tools = ['mkfs.vfat', 'mcopy'].every((c) => !spawnSync(c, ['--help']).error);
const rand = (() => { let x = 7; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); })();
const enc = (s: string) => new TextEncoder().encode(s);
const image = (build: number) => ({ source: bytesSource(new Uint8Array(5 << 20).fill(0x5a)), name: 'install.wim' as const, sha256: null, index: 1, edition: 'Windows 11 Pro', build });

/** The RK3588 installer's image, small: WINPE, and the partition for the person's own file. `nvme`: with the driver. */
function installer(o: { nvme?: boolean; own?: boolean } = {}): Uint8Array {
  const dir = tempDir('rk3588-pe-'), fat = join(dir, 'fat.img'), MiB = 1 << 20;
  execFileSync('truncate', ['-s', '64M', fat]);
  execFileSync('mkfs.vfat', ['-F', '32', '-n', 'WINPE', fat]);
  const put = (path: string, data: string | Buffer) => {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) spawnSync('mmd', ['-D', 's', '-i', fat, `::/${parts.slice(0, i).join('/')}`], { env });
    writeFileSync(join(dir, 'f'), data);
    execFileSync('mcopy', ['-o', '-i', fat, join(dir, 'f'), `::/${path}`], { env });
  };
  put('EFI/Boot/bootaa64.efi', Buffer.alloc(9000, 1));
  put('sources/boot.wim', Buffer.alloc(100000, 2));
  if (o.own) { put('woa-debug/collect.cmd', Buffer.alloc(14566, 'r')); put('woa-drivers/dwcsdhc/dwcsdhc.inf', 'x'); if (o.nvme !== false) put('woa-drivers/rk3xnvme11/rk3xnvme11.inf', 'x'); }
  else { put('woa-deploy/deploy-rk3588.cmd', Buffer.alloc(16000, 'r')); put(`rk3576-drivers/drivers/${o.nvme === false ? 'other' : 'rk3xnvme11'}/x.inf`, 'x'); }
  const diskSectors = 400 * 2048, first = 2048, last = first + 64 * 2048 - 1;
  const gpt = buildGpt({ diskSectors, diskGuid: randomGuid(rand), keep: null, parts: [
    { type: TYPE_BASIC_DATA, guid: randomGuid(rand), firstLba: first, lastLba: last, name: 'WINPE' },
    ...(o.own ? [] : [{ type: TYPE_BASIC_DATA, guid: randomGuid(rand), firstLba: last + 1, lastLba: diskSectors - 2048, name: 'WINDOWS' }])] });
  // As main.ts keeps it: nothing behind the first partition.
  const whole = new Uint8Array(65 * MiB);
  whole.set(gpt.primary, 0);
  whole.set(readFileSync(fat), MiB);
  const end = winpeEnd(whole.subarray(0, 34 * SECTOR));
  expect(end).toBe(o.own ? null : 65 * MiB);
  execFileSync('rm', ['-rf', dir]);
  return whole;
}
const pkg = [{ path: 'rk3576-drivers/dwcsdhc/dwcsdhc.inf', data: enc('x') }];
const plan = (board: WoaBoard, target: WindowsTarget, build: number, pe: Uint8Array, more: object = {}) => planStage({ board, target, diskBytes: 15931539456, head: new Uint8Array(34 * SECTOR), winpe: bytesSource(pe),
  image: image(build), rand, appVersion: 't', extras: pkg, ...more });

describe('which WinPE', () => {
  it('is the RK3588\'s for a drive, and always on a board nobody here has', () => {
    expect((['emmc', 'nvme', 'board-nvme'] as const).map((x) => winpeKind(m4, x))).toEqual(['own', 'rk3588', 'rk3588']);
    expect(winpeKind(rock, 'emmc')).toBe('rk3588');
    expect(winpeKind(woaBoard('rock4d')!, 'board-nvme')).toBe('own');
    expect(winpeKind(woaBoard('opi5pro')!, 'emmc')).toBe('own');
  });
  it('is found in a release by its name, and its absence is no problem', () => {
    const rel = (names: string[]) => winpeRelease({ tag_name: '1', assets: names.map((name) => ({ name, size: 5, browser_download_url: 'u', digest: `sha256:${'a'.repeat(64)}` })) }, new Map());
    expect(rel(['woa-rockchip-winpe-1.img.xz', 'woa-rk3588-installer-1.img.xz']).rk3588?.file).toBe('woa-rk3588-installer-1.img.xz');
    const none = rel(['woa-rockchip-winpe-1.img.xz']);
    expect([none.rk3588, none.problems]).toEqual([null, []]);
  });
  it('is unpacked whole when it is not cut in partitions', () => {
    expect(winpeEnd(new Uint8Array(34 * SECTOR))).toBeNull();
  });
});

describe.skipIf(!tools)('the plan', () => {
  it('puts the launcher where that WinPE looks for its installer, and tells the script about the slot', () => {
    const p = plan(m4, 'board-nvme', 26200, installer());
    expect(p.ini).toMatch(/\r\ntarget=nvme\r\nstage_disk=sd\r\nnvme_location=PCIROOT\(0\)#\r\nnvme_location_len=11\r\nfw_offset=none\r\n/);
    expect(p.ini).toMatch(/\r\ndisk_gib=15\r\n/);
    expect(p.ini).toMatch(/\r\nmax_build=none\r\n/);
    expect(p.ini).not.toMatch(/sata_off/);
    const dir = tempDir('rk3588-card-'), disk = join(dir, 'pe.img');
    execFileSync('truncate', ['-s', '64M', disk]);
    const fd = openSync(disk, 'r+');
    for (const r of p.regions.filter((x) => x.label === 'WinPE')) writeSync(fd, r.source.read(0, r.source.size), 0, r.source.size, (r.lba - p.bootFirst) * SECTOR);
    closeSync(fd);
    expect(execFileSync('mtype', ['-i', disk, '::/woa-deploy/deploy-rk3588.cmd'], { env, encoding: 'latin1' })).toBe(LAUNCHER.replace(/\n/g, '\r\n'));
    execFileSync('rm', ['-rf', dir]);
  });
  it('takes the drive in an enclosure too, and leaves no other place open', () => {
    expect(plan(m4, 'nvme', 22631, installer(), { diskBytes: 128035676160 }).ini).toMatch(/\r\ntarget=nvme\r\nfw_offset=none\r\n/);
    expect(() => plan(m4, 'sd', 22631, installer())).toThrow(/not installed to an SD card/);
    // The WinPE of the RK3576 boards, made with the driver.
    expect(plan(m4, 'board-nvme', 22631, installer({ own: true })).ini).toMatch(/stage_disk=sd/);
  });
  it('refuses a WinPE that would stop with a drive in the board, and an install without the package', () => {
    for (const own of [true, false]) expect(() => plan(m4, 'board-nvme', 26200, installer({ own, nvme: false }))).toThrow(/no NVMe driver for the RK3588.*Nothing was written/);
    expect(() => plan(m4, 'board-nvme', 26200, installer(), { extras: [] })).toThrow(/needs the Windows driver package/);
  });
  it('on a board nobody here has: 24H2 or later, any PCIe slot, SATA off', () => {
    expect(plan(rock, 'board-nvme', 26100, installer()).ini).toMatch(/\r\nnvme_location=PCIROOT\(\r\nnvme_location_len=8\r\n[\s\S]*\r\nsata_off=1\r\n/);
    expect(() => plan(rock, 'board-nvme', 22631, installer())).toThrow(/needs Windows 11 24H2 \(26100\) or later/);
  });
});

describe('the drivers', () => {
  const row = (dir: string, dflt: string[], base: string[], builds: [number, number] = [0, 99999]) => ({ dir, what: dir, from: 'woa', default: dflt, optional: [], base, os: 'all', builds, infs: [`${dir}.inf`] });
  const text = JSON.stringify({ format: 1, version: 'x', boards: ['tspi4m', 'rk3588'], sources: {}, drivers: [
    row('dwcsdhc', ['tspi4m'], ['rk3588']), row('wp-dwcmshc', ['tspi4m'], ['rk3588']), row('rk3xnvme11', ['tspi4m'], ['rk3588'], [22000, 99999]), row('gt9271', ['tspi4m'], []), row('maliwddm', ['tspi4m', 'rk3588'], [])] });
  it('of a board without rows of its own are the chip\'s: what Windows starts with, and the rest', () => {
    for (const b of MORE_BOARDS) expect(boardDrivers(parseManifest(text), b.id, 26100).map((d) => d.dir), b.id).toEqual(['dwcsdhc', 'wp-dwcmshc', 'rk3xnvme11', 'maliwddm']);
    expect(boardDrivers(parseManifest(text), 'tspi4m', 26100).map((d) => d.dir)).toContain('gt9271');
  });
  it('bring the GPU\'s firmware script, which the package names for the TaishanPi 4M alone', () => {
    const files = [{ path: 'rk3576-drivers/manifest.json', data: enc(text) }, { path: 'rk3576-drivers/install-gpu-firmware.ps1', data: enc('# gpu') },
      { path: 'rk3576-drivers/install-online.ps1', data: enc("$BoardFirmware = @{\n    'tspi4m' = @(\n        @{ Dir = 'maliwddm'; Script = 'install-gpu-firmware.ps1'; What = 'GPU firmware' }\n        @{ Dir = 'gt9271'; Script = 'x.ps1'; What = 'no' }\n    )\n}\n") },
      ...parseManifest(text).drivers.map((d) => ({ path: `rk3576-drivers/drivers/${d.dir}/${d.dir}.inf`, data: enc(`; ${d.dir}\r\n`) }))];
    files.push({ path: 'rk3576-drivers/SHA256SUMS.txt', data: enc(files.map((f) => `${bytesToHex(sha256(f.data))}  ${f.path.slice(15)}`).join('\n')) });
    expect(selectPackage(files, 'rock-5b' as never, 26100, { target: 'board-nvme' }).firmware.map((x) => x.script)).toEqual(['install-gpu-firmware.ps1']);
  });
  it('come from a release whose table has the chip', () => {
    const r = (tag: string, boards: string[]) => ({ tag, boards }) as never;
    expect(releasesForBoard([r('old', ['all', 'tspi4m']), r('new', ['tspi4m', 'rk3588-base'])], 'rock-5b', rock.driversFrom!.board).map((x) => x.tag)).toEqual(['new']);
  });
});

describe('the switch', () => {
  const rule = (feature: string, boards: unknown) => ({ feature, boards, on: true });
  const at = (rules: unknown[], o: { pe?: boolean } = {}) => {
    const w = world('usual', 'tspi4m'), r = pageReleases();
    const uefi = (id: string) => [id, { project: 'edk2-rk3588', tag: 'v9', url: null, file: `${id}.img`, size: 7e6 }];
    return { ...w, platform: 'linux', releases: { ...r, gate: featureGate({ features: { features: rules } }, '0.5.3'), winpe: { ...r.winpe!, rk3588: o.pe === false ? null : { file: 'pe.img.xz', size: 1 } },
      boardUefi: Object.fromEntries(['tspi4m', 'rock-5b', 'orangepi-5'].map(uefi)) } } as typeof w;
  };
  const places = (b: WoaBoard, w: ReturnType<typeof at>) => windowsPlaces(b, { platform: 'linux', gate: w.releases!.gate });
  it('leaves the TaishanPi 4M with its eMMC until the catalog opens the drive', () => {
    expect(places(m4, at([]))).toEqual(['emmc']);
    const w = at([rule('windows-drive', ['tspi4m'])]);
    expect(places(m4, w)).toEqual(['emmc', 'board-nvme', 'nvme']);
    const c = pickBoard({ ...start('advanced'), board: 'cm5io', dest: 'nvme' }, at([]), 'tspi4m');
    expect(c.dest).toBe('emmc');
    expect(pickBoard({ ...start('advanced'), board: 'cm5io', dest: 'nvme' }, w, 'tspi4m').dest).toBe('nvme');
    // Simple mode keeps to the eMMC.
    expect(pickBoard(start('simple'), w, 'tspi4m').dest).toBe('emmc');
  });
  it('says so when the release has no WinPE for it', () => {
    const c: Choices = { ...pickTask(pickBoard(start('advanced'), at([]), 'tspi4m'), 'windows'), dest: 'board-nvme' };
    const why = (pe: boolean) => job(c, at([rule('windows-drive', ['tspi4m'])], { pe })).missing.map((x) => x.id);
    expect(why(false)).toContain('winpe');
    expect(why(true)).not.toContain('winpe');
  });
  it('says that the NVMe driver is our own, for a drive on an RK3588 alone', () => {
    const w = at([rule('windows-drive', ['tspi4m'])]);
    const own = (b: string, dest: WindowsTarget) => job({ ...pickTask(pickBoard(start('advanced'), w, b as never), 'windows'), dest }, w).facts.ownNvme;
    expect([own('tspi4m', 'nvme'), own('tspi4m', 'board-nvme'), own('tspi4m', 'emmc'), own('rock4d', 'board-nvme'), own('cm5io', 'nvme')]).toEqual([true, true, false, false, false]);
    expect(MESSAGES['nvme.own']['zh-CN']).toMatch(/^NVMe 驱动是我们自己写的，不保证稳定。/);
  });
  it('offers Rockchip Tools on every board, and Charsiu Desktop only with them', () => {
    const w = at([rule('more-boards', 'all'), rule('windows-emmc', ['rock-5b'])]);
    w.releases = { ...w.releases!, winpe: { ...w.releases!.winpe!, tools: { file: 'rockchip-tools-0.1.1-windows-arm64.zip', size: 1, everyBoard: true } }, charsiu: { tag: '0.3.1', file: 'c.exe', size: 1 } };
    const f = (b: string, more: Partial<Choices> = {}) => job({ ...pickTask(pickBoard(start('advanced'), w, b as never), 'windows'), ...more }, w).facts;
    for (const b of ['opi5pro', 'tspi4m', 'rock-5b', 'tspi3m']) {
      expect([f(b).tools, f(b).charsiu], b).toEqual([true, true]);
      expect([f(b, { tools: false }).tools, f(b, { tools: false }).charsiu], b).toEqual([false, false]);
    }
    expect([f('tspi1m').tools, f('tspi1m').charsiu]).toEqual([true, false]);
  });
  it('has no package for a board of the group in a release without the chip\'s start drivers', () => {
    const on = [rule('more-boards', 'all'), rule('windows-drive', ['rock-5b'])], w = at(on);
    const r = (boards: string[]) => ({ ...w, releases: { ...w.releases!, driversNeeded: true, driverReleases: [{ tag: w.releases!.winpe!.tag, label: '1', kind: 'stable', commit: null, date: null, file: 'f', size: 1, ranges: [], boards }] } }) as typeof w;
    const why = (boards: string[]) => job({ ...pickTask(pickBoard(start('advanced'), r(boards), rock.id), 'windows'), dest: 'board-nvme' }, r(boards)).missing.map((x) => x.id);
    expect(why(['all', 'tspi4m'])).toContain('drivers');
    expect(why(['all', 'tspi4m', 'rk3588-base'])).not.toContain('drivers');
  });
  it('opens Windows on a board of the group by itself, after the group', () => {
    const on = [rule('more-boards', 'all')];
    expect(places(rock, at(on))).toEqual([]);
    expect(places(rock, at([rule('windows-emmc', ['rock-5b'])]))).toEqual([]);
    const w = at([...on, rule('windows-emmc', ['rock-5b', 'orangepi-5']), rule('windows-drive', ['rock-5b', 'orangepi-5'])]);
    expect(places(rock, w)).toEqual(['emmc', 'board-nvme']);
    expect(places(pi, w)).toEqual(['board-nvme']);
    expect(pickBoard(start('simple'), w, pi.id).dest).toBe('board-nvme');
    const c = pickWindows(pickTask(pickBoard(start('advanced'), w, rock.id), 'windows'), windowsFile('RK3588', [22631]));
    expect(job(c, w).facts.tooOld).toBe(true);
    expect(job(c, w).missing.map((x) => x.id)).toContain('windows-file');
    expect(job(pickWindows(c, windowsFile('RK3588', [26100])), w).missing.map((x) => x.id)).not.toContain('windows-file');
  });
});

describe('the install script without wmic', () => {
  it('reads the disks, their size and the firmware\'s partitions with diskpart', () => {
    expect(INSTALL).toContain('for %%w in (wmic.exe wmic.cmd) do if not "%%~$PATH:w"=="" set WMIC=1');
    // Every other use of it stands behind the question whether it is there.
    const uses = INSTALL.split('\n').map((l, i, all) => ({ l, near: all.slice(Math.max(0, i - 1), i + 1).join('\n') })).filter((x) => /\bwmic (diskdrive|partition)/.test(x.l) );
    expect(uses.length).toBeGreaterThan(3);
    for (const u of uses) expect(u.near).toMatch(/if defined WMIC/);
  });
  it('waits without a program, and says before and after the first steps where it is', () => {
    expect(INSTALL.slice(0, INSTALL.indexOf('--- 4. apply'))).not.toMatch(/^\s*ping /m);
    const at = (x: string) => { const i = INSTALL.indexOf(x); expect(i, x).toBeGreaterThan(0); return i; };
    expect([at('call :note the script runs'), at('call :note waiting'), at('call :wait 15'), at('call :note the wait is over'), at('call :note wmic')]).toEqual([at('call :note the script runs'), at('call :note waiting'), at('call :wait 15'), at('call :note the wait is over'), at('call :note wmic')].sort((a, b) => a - b));
    // The script runs in a cmd of its own, and the launcher has the last word when it does not.
    expect(LAUNCHER).toMatch(/cmd \/d \/v:off \/c "X:\\woa-stage\\woa-stage\.cmd %PE% %STAGE%"[\s\S]*ended\.txt goto :eof\necho\.\necho .*stopped without saying why/);
  });
});
