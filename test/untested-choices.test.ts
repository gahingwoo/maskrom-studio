// Advanced mode allows what has not run on a board yet (Windows 10 starting
// from an NVMe drive, optional drivers, Armbian next to Windows, the factory
// restore), with a warning and a record; Simple mode keeps to what has run.
// And every Windows 10 install that stages rk3xnvme takes stornvme off
// PCI\CC_010802, as woa-rk3576's win10-nvme.cmd does.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { driverStamp, optionalDrivers, parseManifest, selectPackage, WIN10_NVME_DRIVER } from '../src/woa/driver-package';
import { targetProblem, targetUntested, UNTESTED_WIN10_NVME, windowsVersion } from '../src/shared/windows-version';
import { optionalFor, optionalRows, parseDriverTable } from '../src/shared/driver-releases';
import { untestedIni } from '../src/woa/setup-files';
import { stageIni } from '../src/woa/stage-layout';
import { CONFIGURE, HOST_BUILD, INSTALL } from '../src/woa/stage-scripts';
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
  const w10 = windowsVersion(19045);
  const w11 = windowsVersion(22631);

  it('is refused unless accepted as untested, which only Advanced mode does', () => {
    expect(targetUntested(w10, 'nvme')).toBe(UNTESTED_WIN10_NVME);
    expect(targetProblem(w10, 'nvme')).toBe('ver.nvme.blocked');
    expect(targetProblem(w10, 'nvme', [UNTESTED_WIN10_NVME])).toBeNull();
    expect(targetProblem(w10, 'nvme', ['hybrid'])).toBe('ver.nvme.blocked');
    for (const tg of ['emmc', 'sd'] as const) expect(targetUntested(w10, tg)).toBeNull();
    expect(targetUntested(w11, 'nvme')).toBeNull();
    expect(targetProblem(w11, 'nvme')).toBeNull();
  });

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

  it('deletes the stornvme.inf value in the DRIVERS hive and checks it went, before the boot files', () => {
    const block = CONFIGURE.slice(CONFIGURE.indexOf('if defined NVME10 ('), CONFIGURE.indexOf('echo Writing the boot files.'));
    expect(block).toContain('reg load HKLM\\WOANVDB W:\\Windows\\System32\\config\\DRIVERS');
    expect(block).toContain('reg delete HKLM\\WOANVDB\\DriverDatabase\\DeviceIds\\PCI\\CC_010802 /v stornvme.inf /f');
    expect(block).toContain('reg query HKLM\\WOANVDB\\DriverDatabase\\DeviceIds\\PCI\\CC_010802 /v stornvme.inf >nul 2>&1 && (');
    expect(block).toContain('find /i "oem"');
    expect(block.match(/reg unload HKLM\\WOANVDB/g)!.length).toBe(3);
    // WinPE has no findstr.exe; win10-nvme.cmd's findstr is find here.
    expect(block).not.toMatch(/findstr/i);
    // After the drivers went in.
    expect(CONFIGURE.indexOf('if defined NVME10 (')).toBeGreaterThan(CONFIGURE.indexOf('/Driver:"%STAGE%\\rk3576-drivers"'));
    // The service and the stornvme driver file stay.
    expect(block).not.toMatch(/Services\\stornvme/);
  });

  it('runs on the board and on a Windows PC alike', () => {
    expect(INSTALL).toContain(CONFIGURE);
    expect(HOST_BUILD).toContain(CONFIGURE);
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
    expect(stamp).toMatch(/\r\noptional=bcm4345bt \(asked for in Advanced mode, not tested on this board\)\r\n/);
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

describe('the record of untested choices', () => {
  it('goes into the ini as untested=, which the install log says first', () => {
    expect(untestedIni({})).toEqual({});
    expect(untestedIni({ untested: [] })).toEqual({});
    const u = untestedIni({ untested: [UNTESTED_WIN10_NVME, 'optional-driver:bcm4345bt', 'bad%!name'] });
    expect(u).toEqual({ untested: 'win10-nvme optional-driver:bcm4345bt badname' });
    expect(stageIni(u)).toContain('\r\nuntested=win10-nvme optional-driver:bcm4345bt badname\r\n');
    expect(CONFIGURE).toMatch(/^rem --- 4\. apply[^\n]*\necho\.\nrem [^\n]*\nif defined W_untested \(/);
    expect(CONFIGURE).toContain('echo untested=%W_untested% ^(chosen in Advanced mode, not tested on a board yet^) >> "%LOG%"');
  });

  it('has words for every choice in both languages', () => {
    for (const k of ['untested.title', 'untested.item.win10-nvme', 'untested.item.hybrid', 'untested.item.factory-restore', 'untested.item.optional', 'run.log.untested', 'ver.nvme.untested', 'ver.nvme.untested.here', 'drv.optional.label', 'drv.optional.help']) {
      expect(MESSAGES[k]?.en, k).toBeTruthy();
      expect(MESSAGES[k]?.['zh-CN'], k).toBeTruthy();
    }
  });
});
