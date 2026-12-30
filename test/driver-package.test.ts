import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { BOARD_BASE_KIND, BOARD_EXTRA_KINDS, boardDrivers, boardFirmwareTable, DRIVERS_ASSET, driverStamp, FIRMWARE_DIR_STAGE, FIRMWARE_LIST, FIRMWARE_SCRIPT_STAGE, needsFirmwareScript, parseManifest, REQUIRED_DRIVERS, requiredDrivers, selectPackage, WIFI_FIX_SCRIPT, WIFI_FIX_STAGE } from '../src/woa/driver-package';
import { BROADCOM_FILES, mirrorUrl, SCRIPT_FILES } from '../src/woa/driver-firmware';
import { hasUefi, hasWindows, WOA_BOARDS, type BoardId } from '../src/woa/boards';
import { MESSAGES } from '../src/renderer/messages';
import { winpeRelease, type GithubRelease } from '../src/woa/releases';
import { CONFIGURE, HOST_BUILD, INSTALL } from '../src/woa/stage-scripts';
import { trustedCerts } from '../src/woa/certs';

// The manifest woa-rk3576's tools/rk3576-drivers/assemble.py wrote from its
// drivers.tsv (real GPU, NPU and woa-rk3576 builds of 2026-11-26).
const manifestText = readFileSync(join(__dirname, 'fixtures', 'rk3576-drivers-manifest.json'), 'utf8');
const manifest = parseManifest(manifestText);
const dirs = (b: BoardId) => boardDrivers(manifest, b).map((d) => d.dir);
const enc = (s: string) => new TextEncoder().encode(s);

/** An unzipped package: the manifest, two files per driver, and SHA256SUMS.txt over them. */
function fakePackage(text = manifestText, tamper?: (files: Array<{ path: string; data: Uint8Array }>) => void) {
  const m = JSON.parse(text) as { drivers: Array<{ dir: string }> };
  const files: Array<{ path: string; data: Uint8Array }> = [{ path: 'rk3576-drivers/manifest.json', data: enc(text) }];
  for (const d of m.drivers) {
    files.push({ path: `rk3576-drivers/drivers/${d.dir}/${d.dir}.inf`, data: enc(`[Version]\r\n; ${d.dir}\r\n`) });
    files.push({ path: `rk3576-drivers/drivers/${d.dir}/${d.dir}.sys`, data: enc(`MZ ${d.dir}`) });
  }
  files.push({ path: 'rk3576-drivers/install.cmd', data: enc('@echo off\r\n') });
  const sums = files.map((f) => `${bytesToHex(sha256(f.data))}  ${f.path.slice('rk3576-drivers/'.length)}`).join('\n');
  tamper?.(files);
  files.push({ path: 'rk3576-drivers/SHA256SUMS.txt', data: enc(`${sums}\n`) });
  return files;
}

describe('the RK3576 driver package, per board', () => {
  it('gives every board its storage, network, GPU, video decoder, NPU and audio drivers', () => {
    // The Windows boards: not the TaishanPi 1M (RK3566).
    for (const b of WOA_BOARDS.filter(hasUefi)) {
      const got = dirs(b.id);
      for (const d of [...REQUIRED_DRIVERS, 'dwc_eqos', 'rk3xgpio', 'rk3xi2c', 'pl330dma', 'rk3xspi', 'maliwddm', 'vdpu383', 'rknpu', 'es8323', 'csaudiork3x', 'rk3xi2sbus']) {
        expect(got, `${b.id} ${d}`).toContain(d);
      }
    }
  });

  it('puts the TaishanPi 3M touch screen and Bluetooth on the TaishanPi 3M only', () => {
    expect(dirs('tspi3m')).toEqual(expect.arrayContaining(['gt9271', 'bcm4345bt']));
    for (const b of ['cm5io', 'rock4d'] as const) {
      expect(dirs(b)).not.toContain('gt9271');
      expect(dirs(b)).not.toContain('bcm4345bt');
    }
    // CM5-IO Bluetooth is optional: not installed by default.
    expect(manifest.drivers.find((d) => d.dir === 'bcm4345bt')!.optional).toEqual(['cm5io']);
  });

  it('puts the RK806 power button on the CM5-IO and ROCK 4D, the EEPROM on the ROCK 4D', () => {
    expect(dirs('tspi3m')).not.toContain('rk806pwrkey');
    expect(dirs('cm5io')).toContain('rk806pwrkey');
    expect(dirs('rock4d')).toEqual(expect.arrayContaining(['rk806pwrkey', 'rkeeprom']));
    expect(dirs('cm5io')).not.toContain('rkeeprom');
    expect(dirs('tspi3m')).not.toContain('rkeeprom');
  });

  it('words exactly the drivers a board gets beyond the common ones', () => {
    // The woa-rockchip package of 2026-12-13 (CI build of main 1836212, the drivers.tsv of 0.7.0), over
    // Windows 10, Windows 11 and 24H2 (the TaishanPi 1M takes 24H2).
    const now = parseManifest(readFileSync(join(__dirname, 'fixtures', 'woa-rockchip-ci-1836212-manifest.json'), 'utf8'));
    const all = (b: BoardId) => [...new Set([19045, 22631, 26100].flatMap((n) => boardDrivers(now, b, n).map((d) => d.dir)))];
    const kind: Record<string, string> = {
      gt9271: 'drivers.kind.touch', ft5x06: 'drivers.kind.touch', gp7101: 'drivers.kind.backlight', bcm4345bt: 'drivers.kind.bluetooth',
      bcmwlwdi: 'drivers.kind.wifi', bcmwlwifi: 'drivers.kind.wifi', rk806pwrkey: 'drivers.kind.pwrkey', rkeeprom: 'drivers.kind.eeprom',
      rk3xnvme: 'drivers.kind.nvme10', rk809codec: 'drivers.kind.speaker', 'rkcp0d20-ehci': 'drivers.kind.usb2',
    };
    // The RK3588 (TaishanPi 4M) came into the package later: its own test below.
    const windowsBoards = WOA_BOARDS.filter((b) => hasWindows(b) && b.soc !== 'RK3588');
    expect(windowsBoards.map((b) => b.id)).toContain('tspi1m');
    const common = (bs: typeof windowsBoards) => all(bs[0].id).filter((d) => bs.every((b) => all(b.id).includes(d)));
    // drivers.kind.all: what every RK3576 board gets; drivers.kind.all.rk3566: what every board gets.
    const rk3576 = common(windowsBoards.filter((b) => b.soc === 'RK3576'));
    const every = common(windowsBoards);
    expect([...every].sort()).toEqual(['csaudiork3x', 'dwc_eqos', 'dwc_eqos10', 'dwcmshc', 'dwcsdhc', 'maliwddm', 'pl330dma',
      'rk3576-null', 'rk3xgpio', 'rk3xi2c', 'rk3xi2sbus', 'rk3xsaradc', 'rkled']);
    expect(rk3576.filter((d) => !every.includes(d)).sort()).toEqual(['es8323', 'malivop', 'rk3xspi', 'rk3xuart', 'rknpu', 'vdpu383']);
    for (const b of windowsBoards) {
      const base = b.soc === 'RK3576' ? rk3576 : every;
      expect(BOARD_BASE_KIND[b.id]).toBe(b.soc === 'RK3576' ? 'drivers.kind.all' : 'drivers.kind.all.rk3566');
      const extra = all(b.id).filter((d) => !base.includes(d));
      expect(extra.every((d) => kind[d]), `${b.id}: ${extra.join(',')} has no wording`).toBe(true);
      expect([...new Set(extra.map((d) => kind[d]))].sort(), b.id).toEqual([...BOARD_EXTRA_KINDS[b.id]].sort());
      for (const k of [BOARD_BASE_KIND[b.id], ...BOARD_EXTRA_KINDS[b.id]]) expect(MESSAGES[k], k).toBeDefined();
    }
  });

  it('words exactly the TaishanPi 4M drivers, and requires its own SD card driver', () => {
    // woa-rockchip ci-36c66c6 (2026-12-19), the first package that names tspi4m, over 23H2 and 24H2.
    const now = parseManifest(readFileSync(join(__dirname, 'fixtures', 'woa-rockchip-ci-36c66c6-manifest.json'), 'utf8'));
    expect(now.boards).toContain('tspi4m');
    const at = (n: number) => boardDrivers(now, 'tspi4m', n).map((d) => d.dir);
    const all = [...new Set([22631, 26100].flatMap(at))].sort();
    expect(all).toEqual(['dwc_eqos', 'dwcsdhc', 'gt9271', 'maliwddm', 'pl330dma', 'rk3xgpio', 'rk3xhdmirx', 'rk3xi2c', 'rk3xsaradc',
      'rkled', 'rknpu-kmdf', 'rknpumcdm', 'rkohci', 'rtw8852bewifi', 'wp-csaudiork3x', 'wp-dwcmshc', 'wp-es8323', 'wp-rk3xi2sbus']);
    // The NPU: KMDF below 26100, MCDM from 26100, never both.
    expect(at(22631)).toContain('rknpu-kmdf');
    expect(at(22631)).not.toContain('rknpumcdm');
    expect(at(26100)).toContain('rknpumcdm');
    expect(at(26100)).not.toContain('rknpu-kmdf');
    for (const r of requiredDrivers('tspi4m')) expect(all, r).toContain(r);
    expect(requiredDrivers('tspi4m')).toEqual(['dwcsdhc', 'wp-dwcmshc']);
    expect(requiredDrivers('tspi3m')).toEqual(REQUIRED_DRIVERS);
    // What the setup page says: the base list, then touch, Wi-Fi, OHCI and HDMI IN.
    expect(BOARD_BASE_KIND.tspi4m).toBe('drivers.kind.all.rk3588');
    expect(BOARD_EXTRA_KINDS.tspi4m).toEqual(['drivers.kind.touch', 'drivers.kind.wifi', 'drivers.kind.usb11', 'drivers.kind.hdmiin']);
    for (const k of [BOARD_BASE_KIND.tspi4m, ...BOARD_EXTRA_KINDS.tspi4m]) expect(MESSAGES[k], k).toBeDefined();
  });

  it('gives a board the NPU capability (Charsiu Desktop) exactly when its package installs rknpu', () => {
    const now = parseManifest(readFileSync(join(__dirname, 'fixtures', 'woa-rockchip-ci-1836212-manifest.json'), 'utf8'));
    for (const b of WOA_BOARDS.filter(hasWindows)) {
      const npu = [19045, 22631, 26100].some((n) => boardDrivers(now, b.id, n).some((d) => /^rknpu/.test(d.dir)));
      expect(b.npu, b.id).toBe(npu);
    }
    expect(WOA_BOARDS.find((b) => b.id === 'tspi1m')!.npu).toBe(false);
  });
});

describe('taking the board\'s drivers out of the package', () => {
  it('stages the default list under rk3576-drivers/, checked against SHA256SUMS.txt', () => {
    const s = selectPackage(fakePackage(), 'cm5io');
    expect(s.version).toBe('ci-test');
    const staged = new Set(s.files.map((f) => f.path.split('/')[1]));
    expect([...staged].sort()).toEqual([...dirs('cm5io')].sort());
    expect(s.files.some((f) => f.path === 'rk3576-drivers/maliwddm/maliwddm.inf')).toBe(true);
    expect(s.files.some((f) => f.path.includes('gt9271') || f.path.includes('bcm4345bt'))).toBe(false);
    // Nothing besides the drivers goes onto the staging volume from the package.
    expect(s.files.every((f) => f.path.startsWith('rk3576-drivers/') && f.path.split('/').length === 3)).toBe(true);
  });

  it('refuses a file that does not match the package\'s SHA-256', () => {
    const files = fakePackage(manifestText, (fs) => { fs.find((f) => f.path.endsWith('maliwddm.sys'))!.data = enc('MZ changed'); });
    expect(() => selectPackage(files, 'tspi3m')).toThrow(/maliwddm\.sys.*SHA-256/);
    // A driver only the other boards get is not checked, because it is not staged.
    const other = fakePackage(manifestText, (fs) => { fs.find((f) => f.path.endsWith('rkeeprom.sys'))!.data = enc('MZ changed'); });
    expect(() => selectPackage(other, 'tspi3m')).not.toThrow();
  });

  it('refuses a package without the eMMC or SD driver, without a manifest, or with a folder name that escapes', () => {
    const m = JSON.parse(manifestText);
    const noSd = JSON.stringify({ ...m, drivers: m.drivers.filter((d: { dir: string }) => d.dir !== 'dwcmshc') });
    expect(() => selectPackage(fakePackage(noSd), 'rock4d')).toThrow(/dwcmshc/);
    expect(() => selectPackage(fakePackage().filter((f) => !f.path.endsWith('manifest.json')), 'rock4d')).toThrow(/manifest/);
    const bad = JSON.stringify({ ...m, drivers: [...m.drivers, { dir: '..', what: 'x', from: 'woa', default: ['rock4d'], optional: [], infs: [] }] });
    expect(() => parseManifest(bad)).toThrow();
    expect(() => parseManifest(JSON.stringify({ ...m, format: 2 }))).toThrow(/Update Maskrom Studio/);
  });

  it('refuses a listed driver with no .inf', () => {
    const files = fakePackage().filter((f) => !f.path.endsWith('vdpu383.inf'));
    expect(() => selectPackage(files, 'tspi3m')).toThrow(/vdpu383/);
  });
});

describe('the firmware fetcher in the driver package (Wi-Fi and Bluetooth patchram)', () => {
  // woa-rk3576 assemble.py: install-firmware.ps1 at the package root, and
  // (--driver-file bcmwlwdi=...) in the Windows 10 Wi-Fi driver's folder too.
  // From woa-rk3576 63d1afc the script also fetches the Bluetooth patchram,
  // and Windows 11 has no bcmwl* driver: only the root copy is there for it.
  const m = JSON.parse(manifestText);
  const wifi = JSON.stringify({ ...m, drivers: [...m.drivers, { dir: 'bcmwlwdi', what: 'Wi-Fi', from: 'woa', default: ['tspi3m', 'cm5io'], optional: [], os: '19041-21999', builds: [19041, 21999], infs: ['bcmwlwdi.inf'] }] });
  const oldFw = enc('param([string]$Chip)\r\n# brcmfmac43456-sdio.bin\r\n');
  const newFw = enc("param([string]$Chip)\r\n$patchram = @{ '43456' = @{ Name = 'BCM4345C5.hcd' }; '43752' = @{ Name = 'BCM4362A2.hcd' } }\r\n");
  // fakePackage sums the files before tamper: add the extra files' sums too.
  const pkg = (o: { root?: Uint8Array | null; inFolder?: boolean; badSum?: boolean } = {}) => {
    const fw = o.root === undefined ? newFw : o.root;
    const files = fakePackage(wifi, (fs) => {
      if (fw) fs.push({ path: 'rk3576-drivers/install-firmware.ps1', data: fw });
      if (o.inFolder ?? true) fs.push({ path: 'rk3576-drivers/drivers/bcmwlwdi/install-firmware.ps1', data: fw ?? oldFw });
    });
    const sums = files.find((f) => f.path.endsWith('SHA256SUMS.txt'))!;
    const extra = files.filter((f) => f.path.endsWith('install-firmware.ps1')).map((f) => `${o.badSum ? '0'.repeat(64) : bytesToHex(sha256(f.data))}  ${f.path.slice('rk3576-drivers/'.length)}`);
    sums.data = enc(new TextDecoder().decode(sums.data) + extra.join('\n') + '\n');
    return files;
  };
  const paths = (s: { files: Array<{ path: string }> }) => s.files.map((f) => f.path);
  const glob = /for \/d %%d in \("%STAGE%\\rk3576-drivers\\(bcmwl)\*"\) do if exist "%%d\\install-firmware\.ps1"/;
  const rootCopy = 'if exist "%STAGE%\\rk3576-drivers\\install-firmware.ps1" copy /y "%STAGE%\\rk3576-drivers\\install-firmware.ps1" W:\\Windows\\Setup\\Scripts\\woa-wifi-firmware.ps1 >nul';

  it('the install script takes the root copy over the Wi-Fi driver\'s, so one script runs', () => {
    expect(CONFIGURE).toMatch(glob);
    expect(CONFIGURE).toContain(rootCopy);
    expect(CONFIGURE.indexOf(rootCopy)).toBeGreaterThan(CONFIGURE.search(glob));
  });

  it('stages the root copy once on Windows 10, where Wi-Fi and Bluetooth both need it', () => {
    for (const b of ['tspi3m', 'cm5io'] as const) {
      const s = selectPackage(pkg(), b, 19045);
      expect(paths(s)).toContain('rk3576-drivers/bcmwlwdi/install-firmware.ps1');
      expect(paths(s)).toContain('rk3576-drivers/bcmwlwdi/bcmwlwdi.inf');
      expect(paths(s).filter((p) => p === FIRMWARE_SCRIPT_STAGE)).toHaveLength(1);
      // The first boot picks the chip from the stamp's board line.
      const stamp = driverStamp({ release: 'ci', commit: null, file: 'x.zip', sha256: '0', selection: s, board: b, build: 19045 });
      expect(stamp).toContain(`\r\nboard=${b}\r\n`);
    }
  });

  it('stages it on Windows 11 for Bluetooth (TaishanPi 3M; CM5-IO when asked for), where there is no Wi-Fi driver', () => {
    const t = selectPackage(pkg(), 'tspi3m', 22631);
    expect(paths(t).some((p) => p.includes('bcmwl'))).toBe(false);
    expect(paths(t)).toContain('rk3576-drivers/bcm4345bt/bcm4345bt.inf');
    expect(paths(t)).toContain(FIRMWARE_SCRIPT_STAGE);
    expect(paths(selectPackage(pkg(), 'cm5io', 22631))).not.toContain(FIRMWARE_SCRIPT_STAGE);
    expect(paths(selectPackage(pkg(), 'cm5io', 22631, { optional: ['bcm4345bt'] }))).toContain(FIRMWARE_SCRIPT_STAGE);
  });

  it('leaves a script that cannot fetch the patchram out when only Bluetooth needs it (packages before woa-rk3576 63d1afc)', () => {
    expect(paths(selectPackage(pkg({ root: oldFw }), 'tspi3m', 22631))).not.toContain(FIRMWARE_SCRIPT_STAGE);
    // Wi-Fi still gets it, from the root or (no root copy) from its own folder.
    expect(paths(selectPackage(pkg({ root: oldFw }), 'tspi3m', 19045))).toContain(FIRMWARE_SCRIPT_STAGE);
    const noRoot = selectPackage(pkg({ root: null }), 'tspi3m', 19045);
    expect(paths(noRoot)).not.toContain(FIRMWARE_SCRIPT_STAGE);
    expect(paths(noRoot)).toContain('rk3576-drivers/bcmwlwdi/install-firmware.ps1');
  });

  it('has nothing to fetch on the ROCK 4D, and refuses a root copy that does not match its SHA-256', () => {
    const r = selectPackage(pkg(), 'rock4d', 19045);
    expect(paths(r).some((p) => p.endsWith('install-firmware.ps1'))).toBe(false);
    expect(() => selectPackage(pkg({ badSum: true, inFolder: false }), 'tspi3m', 22631)).toThrow(/install-firmware\.ps1.*SHA-256/);
  });

  it('takes Fix Wi-Fi along on every board, with the script it runs where there is a Wi-Fi driver, both checked', () => {
    const add = (text: string) => (f: Array<{ path: string; data: Uint8Array }>) => {
      f.push({ path: `rk3576-drivers/${WIFI_FIX_SCRIPT}`, data: enc(text) }, { path: 'rk3576-drivers/install-firmware.ps1', data: newFw });
    };
    const withFix = (sum = 'fix') => {
      const f = fakePackage(manifestText, add('fix')).filter((x) => !x.path.endsWith('SHA256SUMS.txt'));
      const sums = f.map((x) => `${bytesToHex(sha256(x.path.endsWith(WIFI_FIX_SCRIPT) ? enc(sum) : x.data))}  ${x.path.slice('rk3576-drivers/'.length)}`).join('\n');
      return [...f, { path: 'rk3576-drivers/SHA256SUMS.txt', data: enc(`${sums}\n`) }];
    };
    for (const b of WOA_BOARDS.filter(hasUefi)) {
      const s = selectPackage(withFix(), b.id, 22631);
      expect(paths(s), b.id).toContain(WIFI_FIX_STAGE);
      if (s.drivers.some((d) => /^(bcmwl|rtw8852be)/.test(d.dir))) expect(paths(s).filter((p) => p === FIRMWARE_SCRIPT_STAGE), b.id).toHaveLength(1);
    }
    expect(() => selectPackage(withFix('other'), 'tspi3m', 22631)).toThrow(/woa-wifi-fix\.ps1.*SHA-256/);
    // A package from before it: nothing to copy, no shortcut.
    expect(paths(selectPackage(pkg(), 'tspi3m', 22631))).not.toContain(WIFI_FIX_STAGE);
  });

  it('knows the same file at another server, for a network that blocks the first one', () => {
    expect(mirrorUrl(BROADCOM_FILES['43456'][0].url)).toBe('https://cdn.jsdelivr.net/gh/armbian/firmware@db8cc456dad5ad511b04f8a5130acda392cad20b/brcm/brcmfmac43456-sdio.bin');
    for (const f of Object.values(SCRIPT_FILES).flat()) expect(mirrorUrl(f.url), f.dest).toMatch(/^https:\/\/git\.kernel\.org\/.*\/plain\/.+\?id=[0-9a-f]{40}$/);
    expect(mirrorUrl('https://github.com/x/y/releases/download/1/z.zip')).toBeNull();
  });

  it('decides by the drivers chosen and what the script fetches', () => {
    const txt = new TextDecoder().decode(newFw);
    expect(needsFirmwareScript(['bcmwlwdi'], null)).toBe(true);
    expect(needsFirmwareScript(['bcm4345bt'], txt)).toBe(true);
    expect(needsFirmwareScript(['bcm4345bt'], new TextDecoder().decode(oldFw))).toBe(false);
    expect(needsFirmwareScript(['bcm4345bt'], null)).toBe(false);
    expect(needsFirmwareScript(['dwcsdhc', 'maliwddm'], txt)).toBe(false);
  });
});

describe('the driver package on a woa-rk3576 release', () => {
  const rel = (names: string[], digests: Record<string, string> = {}): GithubRelease => ({
    tag_name: 'ci', assets: names.map((name) => ({ name, size: 100, browser_download_url: `https://example.invalid/${name}`, digest: digests[name] ?? null })),
  });
  const sum = 'c'.repeat(64);

  it('is found by its name and carries the SHA-256 the release gives', () => {
    expect(DRIVERS_ASSET.test('rk3576-drivers-arm64.zip')).toBe(true);
    expect(DRIVERS_ASSET.test('rk3576-drivers-arm64-0.5.0.zip')).toBe(true);
    expect(DRIVERS_ASSET.test('rockchip-drivers-arm64-0.9.0.zip')).toBe(true);
    expect(DRIVERS_ASSET.test('woa-rk3576-drivers-0.1.1.zip')).toBe(false);
    // the names after 0.8.0, alone and next to the old ones
    const names = ['woa-rockchip-winpe-0.9.0.img.xz', 'rockchip-drivers-arm64-0.9.0.zip', 'rockchip-tools-arm64-0.9.0.zip'];
    const old = ['rk3576-drivers-arm64-0.9.0.zip', 'rk3576-tools-arm64-0.9.0.zip', 'woa-rk3576-winpe-0.9.0.img.xz'];
    for (const list of [names, [...old, ...names], old]) {
      const n = winpeRelease(rel(list), new Map(list.map((f) => [f, sum])));
      expect(n.problems).toEqual([]);
      expect(n.image?.file).toMatch(/winpe-0\.9\.0/);
      expect(n.drivers?.file).toMatch(/drivers-arm64-0\.9\.0/);
      expect(n.tools?.file).toMatch(/tools-arm64-0\.9\.0/);
    }
    const sums = new Map([['woa-rk3576-winpe-ci-abc.img.xz', 'a'.repeat(64)], ['rk3576-drivers-arm64.zip', sum]]);
    const w = winpeRelease(rel(['woa-rk3576-winpe-ci-abc.img.xz', 'rk3576-drivers-arm64.zip']), sums);
    expect(w.drivers).toMatchObject({ file: 'rk3576-drivers-arm64.zip', sha256: sum });
    expect(w.problems).toEqual([]);
  });

  it('is left out, and said so, when the release gives no SHA-256 for it or two different ones', () => {
    const sums = new Map([['woa-rk3576-winpe-ci-abc.img.xz', 'a'.repeat(64)]]);
    const w = winpeRelease(rel(['woa-rk3576-winpe-ci-abc.img.xz', 'rk3576-drivers-arm64.zip']), sums);
    expect(w.drivers).toBeNull();
    expect(w.problems.join()).toMatch(/no SHA-256 for rk3576-drivers-arm64\.zip/);
    const both = new Map([...sums, ['rk3576-drivers-arm64.zip', sum]]);
    const x = winpeRelease(rel(['woa-rk3576-winpe-ci-abc.img.xz', 'rk3576-drivers-arm64.zip'], { 'rk3576-drivers-arm64.zip': `sha256:${'d'.repeat(64)}` }), both);
    expect(x.drivers).toBeNull();
    expect(x.problems.join()).toMatch(/disagree/);
  });

  it('is absent on 0.1.1, whose WinPE drivers are installed instead', () => {
    const sums = new Map([['woa-rk3576-winpe-0.1.1.img.xz', 'a'.repeat(64)], ['woa-rk3576-drivers-0.1.1.zip', sum]]);
    const w = winpeRelease(rel(['woa-rk3576-winpe-0.1.1.img.xz', 'woa-rk3576-drivers-0.1.1.zip']), sums);
    expect(w.drivers).toBeNull();
    expect(w.problems).toEqual([]);
  });
});

describe('the install scripts and the package', () => {
  it('add the package when it is staged, else the WinPE drivers and audio', () => {
    expect(CONFIGURE).toMatch(/if exist "%STAGE%\\rk3576-drivers\\dwcsdhc" \(\n.*\n\s+dism \/English \/Image:W:\\ \/Add-Driver \/Driver:"%STAGE%\\rk3576-drivers" \/Recurse/);
    expect(CONFIGURE).toMatch(/\) else \(\n.*\n\s+dism .*\/Driver:"%DRIVERS%"[^\n]*\n\s+if exist "%AUDIO%" dism .*\/Driver:"%AUDIO%"/);
    expect(INSTALL).toContain('set AUDIO=%PE%\\woa-audio');
    expect(HOST_BUILD).toContain('set AUDIO=%HERE%\\woa-audio');
  });

  it('trust the GPU package\'s own test certificate', () => {
    const cat = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'wddm-mali-g52-malivop.cat')));
    const woa = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'woa-rk3576-0.1.1-dwcsdhc.cat')));
    const certs = trustedCerts([woa, cat]);
    expect(certs.length).toBe(2);
  });
});

describe('the package\'s other firmware scripts (FirmwareScript)', () => {
  // install-online.ps1's table as woa-rockchip ci-36c66c6 writes it.
  const online = [
    '$WifiFirmware = @{',
    "    'bcmwlwifi' = @{ 'tspi3m' = '43456'; 'cm5io' = '43752'; 'tspi1m' = '43430' }",
    '}',
    '# Firmware per board and driver that is not the Broadcom set above: the',
    '# script (relative to the package root) and what it puts in place.',
    '$BoardFirmware = @{',
    "    'tspi4m' = @(",
    "        @{ Dir = 'maliwddm'; Script = 'install-gpu-firmware.ps1'; What = 'Mali-G610 firmware, mali_csffw.bin' }",
    "        @{ Dir = 'rtw8852bewifi'; Script = 'drivers\\rtw8852bewifi\\install-firmware.ps1'; What = 'RTL8852B Wi-Fi firmware' }",
    '    )',
    '}',
    '$MarkOnlyIfNoDriver = @{',
    "    'wp-dwcmshc' = 'x'",
    '}',
  ].join('\r\n');
  const text4m = readFileSync(join(__dirname, 'fixtures', 'woa-rockchip-ci-36c66c6-manifest.json'), 'utf8');
  const gpu = enc("param([string]$WindowsDir = '', [string]$Dir = '')\r\n# mali_csffw.bin\r\n");
  const rtw = enc("param([string]$Dir = '', [string]$WindowsDir = '')\r\n# rtw8852b_fw-2.bin\r\n");
  const brcm = enc("param([Parameter(Mandatory)][string]$Chip, [string]$WindowsDir = '')\r\n");
  const pkg4m = (o: { drop?: string; badSum?: string; newDriverScript?: boolean } = {}) => fakePackage(text4m, (fs) => {
    const add = [
      { path: 'rk3576-drivers/install-online.ps1', data: enc(online) },
      { path: 'rk3576-drivers/install-gpu-firmware.ps1', data: gpu },
      { path: 'rk3576-drivers/drivers/rtw8852bewifi/install-firmware.ps1', data: rtw },
      { path: 'rk3576-drivers/drivers/bcmwlwifi/install-firmware.ps1', data: brcm },
      // A later driver with its own script that the table does not name yet: found anyway.
      ...(o.newDriverScript ? [{ path: 'rk3576-drivers/drivers/rkohci/install-firmware.ps1', data: enc('param([string]$WindowsDir)\r\n') }] : []),
    ].filter((f) => f.path !== o.drop);
    fs.push(...add);
    // The sums are made before tamper runs: add theirs to the list fakePackage writes after it.
    const extra = add.map((f) => `${f.path === o.badSum ? '0'.repeat(64) : bytesToHex(sha256(f.data))}  ${f.path.slice('rk3576-drivers/'.length)}`);
    fs.push({ path: 'rk3576-drivers/.extra-sums', data: enc(extra.join('\n')) });
  });
  /** fakePackage writes SHA256SUMS.txt from the files before tamper; fold the extra sums into it. */
  const fold = (files: Array<{ path: string; data: Uint8Array }>) => {
    const extra = files.find((f) => f.path === 'rk3576-drivers/.extra-sums');
    const sums = files.find((f) => f.path === 'rk3576-drivers/SHA256SUMS.txt')!;
    sums.data = enc(`${new TextDecoder().decode(sums.data)}${new TextDecoder().decode(extra!.data)}\n`);
    return files.filter((f) => f !== extra);
  };

  it('reads install-online.ps1\'s table for the board, and nothing for a board it does not name', () => {
    expect(boardFirmwareTable(online, 'tspi4m')).toEqual([
      { dir: 'maliwddm', script: 'install-gpu-firmware.ps1', what: 'Mali-G610 firmware, mali_csffw.bin' },
      { dir: 'rtw8852bewifi', script: 'drivers\\rtw8852bewifi\\install-firmware.ps1', what: 'RTL8852B Wi-Fi firmware' },
    ]);
    expect(boardFirmwareTable(online, 'tspi3m')).toEqual([]);
    expect(boardFirmwareTable('# no table\r\n', 'tspi4m')).toEqual([]);
  });

  it('stages the TaishanPi 4M\'s G610 and RTL8852B scripts with their list, never a Broadcom -Chip copy', () => {
    const s = selectPackage(fold(pkg4m()), 'tspi4m', 22631);
    expect(s.firmware.map((f) => [f.dir, f.script, f.stage])).toEqual([
      ['maliwddm', 'install-gpu-firmware.ps1', 'maliwddm-install-gpu-firmware.ps1'],
      ['rtw8852bewifi', 'drivers/rtw8852bewifi/install-firmware.ps1', 'rtw8852bewifi-install-firmware.ps1'],
    ]);
    const at = (p: string) => s.files.find((f) => f.path === `${FIRMWARE_DIR_STAGE}/${p}`)?.data;
    expect(at('maliwddm-install-gpu-firmware.ps1')).toEqual(gpu);
    expect(at('rtw8852bewifi-install-firmware.ps1')).toEqual(rtw);
    expect(new TextDecoder().decode(at(FIRMWARE_LIST))).toBe(
      'maliwddm-install-gpu-firmware.ps1\tmaliwddm\tMali-G610 firmware, mali_csffw.bin\r\nrtw8852bewifi-install-firmware.ps1\trtw8852bewifi\tRTL8852B Wi-Fi firmware\r\n');
    expect(driverStamp({ release: 'ci', commit: null, file: 'x.zip', sha256: 'a'.repeat(64), selection: s, board: 'tspi4m', build: 22631 }))
      .toContain('firmware_scripts=install-gpu-firmware.ps1 (maliwddm: Mali-G610 firmware, mali_csffw.bin); drivers/rtw8852bewifi/install-firmware.ps1');
  });

  it('finds a driver folder\'s own script the table does not name yet', () => {
    const s = selectPackage(fold(pkg4m({ newDriverScript: true })), 'tspi4m', 22631);
    expect(s.firmware.map((f) => f.stage)).toContain('rkohci-install-firmware.ps1');
  });

  it('refuses a missing or tampered script, and stages none for a board whose drivers need none', () => {
    expect(() => selectPackage(fold(pkg4m({ drop: 'rk3576-drivers/install-gpu-firmware.ps1' })), 'tspi4m', 22631)).toThrow(/has no install-gpu-firmware\.ps1, which maliwddm needs/);
    expect(() => selectPackage(fold(pkg4m({ badSum: 'rk3576-drivers/install-gpu-firmware.ps1' })), 'tspi4m', 22631)).toThrow(/install-gpu-firmware\.ps1 in the driver package does not match its SHA-256/);
    const t = selectPackage(fold(pkg4m()), 'tspi3m', 22631);
    expect(t.firmware).toEqual([]);
    expect(t.files.some((f) => f.path.startsWith(FIRMWARE_DIR_STAGE))).toBe(false);
  });

  it('the install copies them for the first start, which runs each', () => {
    expect(CONFIGURE).toContain('copy /y "%STAGE%\\rk3576-drivers\\firmware\\*" W:\\Windows\\Setup\\Scripts\\woa-firmware\\ >nul || goto :faillog');
    expect(CONFIGURE).toContain('type "%STAGE%\\rk3576-drivers\\firmware\\scripts.tsv" >> "%LOG%"');
  });
});
