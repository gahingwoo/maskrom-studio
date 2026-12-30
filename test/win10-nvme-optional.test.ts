// Windows 10 onto an NVMe drive (rk3xnvme as its boot driver) and the
// package's optional drivers (Advanced mode). And every Windows 10 install that stages rk3xnvme takes stornvme off
// PCI\CC_010802, as woa-rk3576's win10-nvme.cmd does.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { driverStamp, optionalDrivers, parseManifest, selectPackage, WIN10_NVME_DRIVER } from '../src/woa/driver-package';
import { optionalFor, optionalRows, parseDriverTable } from '../src/shared/driver-releases';
import { CONFIGURE, HOST_BUILD, INSTALL } from '../src/woa/stage-scripts';
import { woaBoard } from '../src/woa/boards';
import { planStage, type StageInput } from '../src/woa/stage-layout';
import { MESSAGES } from '../src/renderer/messages';

const enc = (s: string) => new TextEncoder().encode(s);
const manifestText = readFileSync(join(__dirname, 'fixtures', 'rk3576-drivers-manifest.json'), 'utf8');
const base = JSON.parse(manifestText) as { drivers: Array<Record<string, unknown>> };
// The fixture with woa-rk3576 0.6.0's rk3xnvme row (cm5io and rock4d, Windows 10 builds).
const withNvme = JSON.stringify({ ...base, drivers: [...base.drivers, { dir: 'rk3xnvme', what: 'NVMe for Windows 10', from: 'woa', default: ['cm5io', 'rock4d'], optional: [], os: '19041-21999', builds: [19041, 21999], infs: ['rk3xnvme.inf'] }] });

function fakePackage(text: string) {
  const m = JSON.parse(text) as { drivers: Array<{ dir: string }> };
  const files: Array<{ path: string; data: Uint8Array }> = [{ path: 'rk3576-drivers/manifest.json', data: enc(text) }];
  for (const d of m.drivers) files.push({ path: `rk3576-drivers/drivers/${d.dir}/${d.dir}.inf`, data: enc(`; ${d.dir}\r\n`) });
  const sums = files.map((f) => `${bytesToHex(sha256(f.data))}  ${f.path.slice('rk3576-drivers/'.length)}`).join('\n');
  files.push({ path: 'rk3576-drivers/SHA256SUMS.txt', data: enc(`${sums}\n`) });
  return files;
}

/**
 * The NVME10 decision of CONFIGURE, run: its "set NVME10" lines with their
 * "if /i "%X%"=="y"" and "if exist" conditions, for these settings and folders.
 */
function nvme10(vars: Record<string, string>, staged: string[]): boolean {
  let on = false;
  const lines = CONFIGURE.split('\n').filter((l) => /set NVME10=/.test(l));
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) {
    let rest = line.trim();
    let ok = true;
    for (;;) {
      const a = /^if \/i "%(\w+)%"=="(\w+)" /.exec(rest);
      const b = /^if exist "%STAGE%\\([^"]+)" /.exec(rest);
      if (a) { ok &&= (vars[a[1]] ?? '').toLowerCase() === a[2].toLowerCase(); rest = rest.slice(a[0].length); continue; }
      if (b) { ok &&= staged.includes(b[1]); rest = rest.slice(b[0].length); continue; }
      break;
    }
    const s = /^set NVME10=(1?)$/.exec(rest);
    expect(s, line).not.toBeNull();
    if (ok) on = s![1] === '1';
  }
  return on;
}

const NVME_DIR = 'rk3576-drivers\\rk3xnvme';

describe('Windows 10 on an NVMe drive', () => {
  it('needs rk3xnvme in the driver package', () => {
    expect(() => selectPackage(fakePackage(manifestText), 'rock4d', 19045, { target: 'nvme' })).toThrow(/rk3xnvme/);
    const s = selectPackage(fakePackage(withNvme), 'rock4d', 19045, { target: 'nvme' });
    expect(s.drivers.map((d) => d.dir)).toContain(WIN10_NVME_DRIVER);
    // Windows 11 keeps stornvme: no rk3xnvme, and none needed.
    const s11 = selectPackage(fakePackage(withNvme), 'rock4d', 22631, { target: 'nvme' });
    expect(s11.drivers.map((d) => d.dir)).not.toContain(WIN10_NVME_DRIVER);
    // The eMMC and SD targets never need it.
    expect(() => selectPackage(fakePackage(manifestText), 'cm5io', 19045, { target: 'emmc' })).not.toThrow();
  });

  it('makes rk3xnvme the boot driver in the offline SYSTEM hive', () => {
    const at = CONFIGURE.indexOf('Services\\rk3xnvme /v Start /t REG_DWORD /d 0');
    expect(at).toBeGreaterThan(CONFIGURE.indexOf('reg load HKLM\\WOASYS'));
    expect(at).toBeLessThan(CONFIGURE.indexOf('reg unload HKLM\\WOASYS >> "%LOG%" 2>&1\n\necho Letting OOBE'));
    expect(CONFIGURE).toMatch(/if \/i "%W_target%"=="nvme" if \/i "%W_windows_family%"=="win10" \(\n  reg query HKLM\\WOASYS\\ControlSet00!CS!\\Services\\rk3xnvme [^\n]*\|\| \(/);
  });
});

describe('stornvme off PCI\\CC_010802 on Windows 10 (win10-nvme.cmd)', () => {
  it('is done for Windows 10 onto the eMMC when rk3xnvme is staged', () => {
    expect(nvme10({ W_windows_family: 'win10', W_target: 'emmc' }, [NVME_DIR])).toBe(true);
    expect(nvme10({ W_windows_family: 'win10', W_target: 'sd' }, [NVME_DIR])).toBe(true);
  });

  it('is done for Windows 10 onto an NVMe drive, staged or not (the step then fails with a log)', () => {
    expect(nvme10({ W_windows_family: 'win10', W_target: 'nvme' }, [NVME_DIR])).toBe(true);
    expect(nvme10({ W_windows_family: 'win10', W_target: 'nvme' }, [])).toBe(true);
  });

  it('leaves Windows 11, and Windows 10 without rk3xnvme on the eMMC, untouched', () => {
    for (const target of ['emmc', 'sd', 'nvme']) expect(nvme10({ W_windows_family: 'win11', W_target: target }, [NVME_DIR]), target).toBe(false);
    expect(nvme10({ W_windows_family: 'win10', W_target: 'emmc' }, [])).toBe(false);
  });

  it('deletes the stornvme.inf value in the DRIVERS and SYSTEM hives and checks it went, before the boot files', () => {
    const block = CONFIGURE.slice(CONFIGURE.indexOf('if defined NVME10 ('), CONFIGURE.indexOf('rem The same settings for every target'));
    expect(block).toContain('for %%H in (DRIVERS SYSTEM) do (');
    expect(block).toContain('reg load HKLM\\WOANVDB W:\\Windows\\System32\\config\\%%H');
    expect(block).toContain('reg delete HKLM\\WOANVDB\\DriverDatabase\\DeviceIds\\PCI\\CC_010802 /v stornvme.inf /f');
    expect(block).toContain('reg query HKLM\\WOANVDB\\DriverDatabase\\DeviceIds\\PCI\\CC_010802 /v stornvme.inf >nul 2>&1 && (');
    expect(block).toContain('find /i "oem"');
    expect(block.match(/reg unload HKLM\\WOANVDB/g)!.length).toBe(2);
    // On a PC the build runs as an administrator, who may not write there: a SYSTEM task does, before the check.
    expect(block.indexOf('schtasks /run /tn MaskromStudioNvme')).toBeGreaterThan(block.indexOf('/v stornvme.inf /f >>'));
    expect(block.indexOf('schtasks /delete /tn MaskromStudioNvme')).toBeLessThan(block.indexOf('echo Could not remove stornvme.inf'));
    // WinPE has no findstr.exe; win10-nvme.cmd's findstr is find here.
    expect(block).not.toMatch(/findstr/i);
    // After the drivers went in.
    expect(CONFIGURE.indexOf('if defined NVME10 (')).toBeGreaterThan(CONFIGURE.indexOf('/Driver:"%STAGE%\\rk3576-drivers"'));
    // The stornvme service stays here (the TaishanPi 4M's is turned off with the SYSTEM hive).
    expect(block).not.toMatch(/Services\\stornvme/);
  });

  it('runs on the board and on a Windows PC alike', () => {
    expect(INSTALL).toContain(CONFIGURE);
    expect(HOST_BUILD).toContain(CONFIGURE);
  });
});

describe('the TaishanPi 4M (rk3xnvme11)', () => {
  const DIR11 = 'rk3576-drivers\\rk3xnvme11';
  const with11 = JSON.stringify({ ...base, boards: [...((base as { boards?: string[] }).boards ?? []), 'tspi4m'], drivers: [
    ...['dwcsdhc', 'wp-dwcmshc'].map((dir) => ({ dir, what: dir, from: 'woa', default: ['tspi4m'], optional: [], os: 'all', builds: [0, 99999], infs: [`${dir}.inf`] })),
    { dir: 'rk3xnvme11', what: 'NVMe', from: 'woa', default: ['tspi4m'], optional: [], os: '22000-', builds: [22000, 99999], infs: ['rk3xnvme11.inf'] },
  ] });

  it('takes stornvme off the NVMe ID on Windows 11, onto any disk, only when rk3xnvme11 is staged', () => {
    expect(nvme10({ W_windows_family: 'win11', W_target: 'emmc' }, [DIR11])).toBe(true);
    expect(nvme10({ W_windows_family: 'win11', W_target: 'nvme' }, [DIR11])).toBe(true);
    expect(nvme10({ W_windows_family: 'win11', W_target: 'emmc' }, [NVME_DIR])).toBe(false);
  });

  it('turns the stornvme service off only there, inside the SYSTEM hive', () => {
    const at = CONFIGURE.indexOf('Services\\stornvme /v Start /t REG_DWORD /d 4');
    const open = CONFIGURE.lastIndexOf('\nif exist "%STAGE%\\rk3576-drivers\\rk3xnvme11" (', at);
    expect(open).toBeGreaterThan(CONFIGURE.indexOf('reg load HKLM\\WOASYS'));
    expect(CONFIGURE.slice(open, at)).not.toContain('\n)\n');
    expect(CONFIGURE.match(/Services\\stornvme /g)!.length).toBe(1);
    expect(at).toBeLessThan(CONFIGURE.indexOf('echo Letting OOBE'));
  });

  it('is not offered an NVMe install, and the package check would ask for rk3xnvme11', () => {
    const b = woaBoard('tspi4m')!;
    expect(b.windowsTargets).toEqual(['emmc']);
    for (const target of ['nvme', 'board-nvme'] as const) expect(() => planStage({ board: b, target, diskBytes: 256e9, head: new Uint8Array(0) } as unknown as StageInput)).toThrow(/not installed to .*NVMe drive.*TaishanPi 4M.*Nothing was written/);
    expect(selectPackage(fakePackage(with11), 'tspi4m', 26300, { target: 'nvme' }).drivers.map((d) => d.dir)).toContain('rk3xnvme11');
    const without = JSON.stringify({ ...JSON.parse(with11), drivers: JSON.parse(with11).drivers.slice(0, 2) });
    expect(() => selectPackage(fakePackage(without), 'tspi4m', 26300, { target: 'nvme' })).toThrow(/rk3xnvme11/);
    expect(() => selectPackage(fakePackage(without), 'tspi4m', 26300, { target: 'emmc' })).not.toThrow();
  });
});

describe('optional drivers', () => {
  const m = parseManifest(manifestText);

  it('are the package\'s optional entries for the board, never its defaults', () => {
    expect(optionalDrivers(m, 'cm5io').map((d) => d.dir)).toEqual(['bcm4345bt']);
    expect(optionalDrivers(m, 'tspi3m')).toEqual([]);
    expect(optionalDrivers(m, 'rock4d')).toEqual([]);
  });

  it('are not installed unless asked for, and then recorded in the stamp', () => {
    const plain = selectPackage(fakePackage(manifestText), 'cm5io', 22631);
    expect(plain.drivers.map((d) => d.dir)).not.toContain('bcm4345bt');
    expect(plain.optional).toEqual([]);
    const s = selectPackage(fakePackage(manifestText), 'cm5io', 22631, { optional: ['bcm4345bt'] });
    expect(s.drivers.map((d) => d.dir)).toContain('bcm4345bt');
    expect(s.optional).toEqual(['bcm4345bt']);
    expect(s.files.map((f) => f.path)).toContain('rk3576-drivers/bcm4345bt/bcm4345bt.inf');
    const stamp = driverStamp({ release: 'ci', commit: null, file: 'x.zip', sha256: '0', selection: s, board: 'cm5io', build: 22631 });
    expect(stamp).toMatch(/\r\noptional=bcm4345bt \(asked for in Advanced mode\)\r\n/);
  });

  it('refuses a name the package does not offer as optional for the board', () => {
    expect(() => selectPackage(fakePackage(manifestText), 'rock4d', 22631, { optional: ['bcm4345bt'] })).toThrow(/no optional driver bcm4345bt/);
    expect(() => selectPackage(fakePackage(manifestText), 'cm5io', 22631, { optional: ['dwcsdhc'] })).toThrow(/no optional driver dwcsdhc/);
  });

  it('are read from a release\'s drivers.tsv for the setup page', () => {
    const tsv = [
      'dwcsdhc      all            -         woa    eMMC (dwcsdhc)',
      'rk3xnvme     cm5io,rock4d   -         woa    19041-21999  NVMe for Windows 10 (rk3xnvme; Windows 11 keeps stornvme)',
      'bcm4345bt    tspi3m         cm5io     woa    Bluetooth (BCM4345C5; CM5-IO BCM4362A2 untested)',
      'later10      -              rock4d    woa    win10  Something for Windows 10',
    ].join('\n');
    const rows = optionalRows(parseDriverTable(tsv));
    expect(rows).toEqual([
      { dir: 'bcm4345bt', what: 'Bluetooth (BCM4345C5; CM5-IO BCM4362A2 untested)', boards: ['cm5io'], builds: [0, 99999] },
      { dir: 'later10', what: 'Something for Windows 10', boards: ['rock4d'], builds: [0, 21999] },
    ]);
    const rel = { optional: rows };
    expect(optionalFor(rel, 'cm5io', 22631).map((x) => x.dir)).toEqual(['bcm4345bt']);
    expect(optionalFor(rel, 'rock4d', 22631)).toEqual([]);
    expect(optionalFor(rel, 'rock4d', 19045).map((x) => x.dir)).toEqual(['later10']);
    expect(optionalFor(rel, 'tspi3m', 22631)).toEqual([]);
    expect(optionalFor({ optional: null }, 'cm5io', 22631)).toEqual([]);
    expect(optionalFor(null, 'cm5io', 22631)).toEqual([]);
  });
});

describe('optional driver words', () => {
  it('are there in both languages', () => {
    for (const k of ['drv.optional.label', 'drv.optional.help', 'review.drivers.optional']) {
      expect(MESSAGES[k]?.en, k).toBeTruthy();
      expect(MESSAGES[k]?.['zh-CN'], k).toBeTruthy();
    }
  });

  it('say nothing about board testing', () => {
    for (const [k, v] of Object.entries(MESSAGES)) {
      expect(`${v.en}`, k).not.toMatch(/not (been )?tested on (a|this) board|not run on a board|has not started on this board/i);
      expect(`${v['zh-CN']}`, k).not.toMatch(/尚未在开发板上测试|未在这块开发板上测试|还没有在这块板上启动过/);
    }
    expect(CONFIGURE).not.toContain('untested');
  });
});
