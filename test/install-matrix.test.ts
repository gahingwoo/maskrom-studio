// Every board, Windows build and driver package release: what the board's firmware needs (board-ids.ts),
// what the package's own install.cmd installs (boards\<board>-builds.txt) and what this app stages,
// compared. The packages are the released ones, one folder per release under INSTALL_MATRIX_DIR
// (scripts/fetch-driver-packages.mjs); without it only the parts that need none run.
//
// A gap that is known goes into test/fixtures/install-matrix-gaps.json with the releases that have it ("*": all). Anything
// missing that is not in that list fails, and so does an entry that is no longer true.

import { describe, expect, it } from 'vitest';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { unzip, type ZipEntry } from '../src/woa/zip';
import { driverStamp, parseManifest, selectPackage, type PackageSelection } from '../src/woa/driver-package';
import { AUDIT_WHAT, auditInstall, boardDevices } from '../src/woa/install-audit';
import { BROADCOM_FILES, SCRIPT_FILES, WIFI_CHIP } from '../src/woa/driver-firmware';
import { EHCI_NOINTERLOCKED, ehciNeeded, selectEhci } from '../src/woa/third-party-drivers';
import { pkcs7Certificates, isSelfSigned, trustedCerts } from '../src/woa/certs';
import { WOA_BOARDS, type BoardId } from '../src/woa/boards';
import { windowsVersion } from '../src/shared/windows-version';
import { readInf, takes } from '../src/woa/inf';
import { FIRSTBOOT_PS1 } from '../src/woa/firstboot-script';
import { finishExtras, INF_LIST, stagedFirmware, wantedFirmware } from '../src/woa/install-extras';
import { CONFIGURE, HOST_BUILD, INSTALL } from '../src/woa/stage-scripts';
import { MESSAGES } from '../src/renderer/messages';

const BUILDS = [19041, 19042, 19043, 19044, 19045, 22000, 22621, 22631, 26100, 26200, 26300];
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('the install audit', () => {
  const inf = (ids: string[], section = 'NTarm64') => enc(`[Version]\r\nCatalogFile = a.cat\r\n[Manufacturer]\r\n%M% = X,${section}\r\n[X.${section}]\r\n${ids.map((i) => `%D% = I,${i}`).join('\r\n')}\r\n[Strings]\r\nM="m"\r\n`);

  it('reads the models section Windows takes for the build', () => {
    const both = readInf(enc('[Manufacturer]\r\n%M%=A,NTarm64,NTarm64.10.0...22000 ; c\r\n[A.NTarm64]\r\nd=i,ACPI\\OLD\r\n[A.NTarm64.10.0...22000]\r\nd=i,ACPI\\NEW\r\n'));
    expect(takes(both, 'ACPI\\OLD', 19045)).toBe(true);
    expect(takes(both, 'ACPI\\NEW', 19045)).toBe(false);
    expect(takes(both, 'ACPI\\OLD', 22631)).toBe(false);
    expect(takes(both, 'acpi\\new', 22631)).toBe(true);
  });

  it('names a device without a driver, once per kind, and nothing when all are there', () => {
    const all = [...new Set(boardDevices('tspi3m', 22631).map((d) => d.id))];
    const files = (ids: string[]) => [{ path: 'rk3576-drivers/all/all.inf', data: inf(ids) }];
    const at = (ids: string[]) => auditInstall({ board: 'tspi3m', build: 22631, target: 'emmc', files: files(ids), wifiSetting: true }).leftOut.filter((x) => x.why === 'no-driver');
    expect(at(all)).toEqual([]);
    expect(at(all.filter((i) => i !== 'ACPI\\RKCP7402'))).toEqual([{ what: 'audit.what.gpu', why: 'no-driver', detail: 'ACPI\\RKCP7402' }]);
    expect(at(all.filter((i) => !/RKCP3004|RKCP8388/.test(i)))).toEqual([{ what: 'audit.what.audio', why: 'no-driver', detail: 'ACPI\\RKCP3004, ACPI\\RKCP8388' }]);
  });

  it('warns that the TaishanPi 4M freezes with an NVMe drive when the package has no rk3xnvme11', () => {
    const at = (board: BoardId, ids: string[]) => auditInstall({ board, build: 26100, target: 'emmc', files: [{ path: 'rk3576-drivers/all/all.inf', data: inf(ids) }], wifiSetting: true })
      .leftOut.filter((x) => x.what === 'audit.what.nvme');
    const all = boardDevices('tspi4m', 26100).map((d) => d.id);
    expect(at('tspi4m', all)).toEqual([]);
    expect(at('tspi4m', all.filter((i) => i !== 'PCI\\CC_010802'))).toEqual([{ what: 'audit.what.nvme', why: 'freezes', detail: 'PCI\\CC_010802' }]);
    expect(at('tspi1m', [])).toEqual([]);
  });

  it('says when the firmware option for SDIO Wi-Fi stays off', () => {
    const files = [{ path: 'rk3576-drivers/all/all.inf', data: inf(boardDevices('cm5io', 22631).map((d) => d.id)) }];
    const w = (board: BoardId, wifiSetting: boolean) => auditInstall({ board, build: 22631, target: 'nvme', files, wifiSetting }).leftOut.some((x) => x.why === 'setting');
    expect(w('cm5io', false)).toBe(true);
    expect(w('cm5io', true)).toBe(false);
    expect(w('rock4d', false)).toBe(false);
  });

  it('has words for everything it names, in both languages', () => {
    for (const k of AUDIT_WHAT) expect(MESSAGES[`audit.what.${k}`], k).toBeDefined();
    for (const k of ['no-driver', 'freezes', 'firmware-later', 'firmware-none', 'setting']) expect(MESSAGES[`audit.why.${k}`], k).toBeDefined();
  });

  it('gives the first boot the chip of every board with a Broadcom module', () => {
    const chips = Object.fromEntries([...FIRSTBOOT_PS1.slice(FIRSTBOOT_PS1.indexOf('$BoardChips = @{')).split('}')[0].matchAll(/(\w+) = '(\d+)'/g)].map((m) => [m[1], m[2]]));
    expect(chips).toEqual(Object.fromEntries(Object.entries(WIFI_CHIP).filter(([, c]) => c)));
    for (const [chip, files] of Object.entries(BROADCOM_FILES)) {
      expect(FIRSTBOOT_PS1).toContain(`'${chip}' = '${files.find((f) => f.dir === 'bcm4345bt')!.dest.slice(5)}'`);
    }
    const selection = { version: 'x', drivers: [], optional: [], firmware: [], files: [] } as PackageSelection;
    const stamp = (board: BoardId) => driverStamp({ release: 'x', commit: null, file: 'x', sha256: '0', selection, board });
    expect(stamp('tspi1m')).toContain('\r\nwifi_chip=43430\r\n');
    expect(stamp('rock4d')).not.toContain('wifi_chip');
  });
});

describe('the staged files', () => {
  const sel = {
    version: 'x', optional: [], drivers: [{ dir: 'maliwddm' }, { dir: 'rtkbtusb' }],
    firmware: [{ dir: 'maliwddm', script: 'a.ps1', what: 'w', stage: 'maliwddm-a.ps1' }, { dir: 'rtkbtusb', script: 'b.ps1', what: 'w', stage: 'rtkbtusb-b.ps1' }],
    files: [
      { path: 'rk3576-drivers/firmware/maliwddm-a.ps1', data: enc(SCRIPT_FILES.maliwddm.map((f) => `'${f.sha256}'`).join('\n')) },
      { path: 'rk3576-drivers/firmware/rtkbtusb-b.ps1', data: enc("'0000'") },
    ],
  } as unknown as PackageSelection;
  it('downloads only firmware files the package\'s own script names', () => {
    expect(wantedFirmware('tspi4m', sel).map((f) => f.dest)).toEqual(['mali_csffw.bin']);
  });
  it('marks a script as done only when all its files are there', () => {
    const got = (dir: string, n = 99) => SCRIPT_FILES[dir].slice(0, n).map((file) => ({ file, data: new Uint8Array(1) }));
    const paths = stagedFirmware(sel, [...got('maliwddm'), ...got('rtkbtusb', 1)]).map((f) => f.path);
    expect(paths).toContain('rk3576-drivers/firmware-files/mali_csffw.bin');
    expect(paths).toContain('rk3576-drivers/firmware/maliwddm-a.ps1.done');
    expect(paths).not.toContain('rk3576-drivers/firmware/rtkbtusb-b.ps1.done');
  });
  it('lists every INF for the check after DISM, and the install stops without the storage drivers', () => {
    const { files } = finishExtras({ board: 'tspi3m', build: 22631, target: 'emmc', wifiSetting: true, files: [
      { path: 'rk3576-drivers/dwcsdhc/dwcsdhc.inf', data: enc('') }, { path: 'third-party/x/usb.inf', data: enc('') }, { path: 'openssh/a.inf', data: enc('') }] });
    expect(dec(files.find((f) => f.path === INF_LIST)!.data)).toBe('dwcsdhc.inf\r\nusb.inf\r\n');
    for (const s of [INSTALL, HOST_BUILD]) {
      expect(s).toContain('dism /English /Image:W:\\ /Get-Drivers');
      expect(s.indexOf('/Get-Drivers')).toBeGreaterThan(s.lastIndexOf('/Add-Driver'));
      expect(s).toContain('for %%i in (dwcsdhc dwcmshc) do if exist "%LEFT%" find /i "Driver %%i.inf" "%LEFT%" >nul && goto :faillog');
      expect(s).toContain('W:\\ProgramData\\Maskrom Studio\\install-left-out.txt');
      // WinPE has no findstr.exe.
      expect(CONFIGURE).not.toMatch(/findstr/i);
    }
  });
});

const DIR = process.env.INSTALL_MATRIX_DIR;
interface Gap { releases: string[]; boards: BoardId[]; builds: [number, number]; what: string; why: string; note: string }
const GAPS = (JSON.parse(readFileSync(join(__dirname, 'fixtures', 'install-matrix-gaps.json'), 'utf8')) as { gaps: Gap[] }).gaps;

describe.skipIf(!DIR)('every board, Windows build and released package', () => {
  const releases = DIR ? readdirSync(DIR).filter((d) => statSync(join(DIR, d)).isDirectory() && readdirSync(join(DIR, d)).some((f) => /drivers-arm64.*\.zip$/.test(f))).sort() : [];
  const ehciZip = DIR && existsSync(join(DIR, EHCI_NOINTERLOCKED.file)) ? new Uint8Array(readFileSync(join(DIR, EHCI_NOINTERLOCKED.file))) : null;
  const inflate = (d: Uint8Array) => new Uint8Array(inflateRawSync(d));
  const usedGaps = new Set<Gap>();
  const lines: string[] = [];

  for (const rel of releases) {
    it(`${rel}`, () => {
      const zip = readdirSync(join(DIR!, rel)).find((f) => /drivers-arm64.*\.zip$/.test(f))!;
      let entries: ZipEntry[] = unzip(new Uint8Array(readFileSync(join(DIR!, rel, zip))), inflate);
      const root = 'rk3576-drivers/';
      const at = (p: string) => entries.find((e) => e.path === root + p);
      // The checksums once here (selectPackage would hash 200 MB again for every cell).
      const sums = new Map(dec(at('SHA256SUMS.txt')!.data).split(/\r?\n/).filter(Boolean).map((l) => [l.slice(66).replace(/^\*/, ''), l.slice(0, 64)]));
      for (const e of entries) if (e.path !== `${root}SHA256SUMS.txt` && e.path.startsWith(root)) expect(sums.get(e.path.slice(root.length)), e.path).toBe(sha(e.data));
      entries = entries.filter((e) => !e.path.endsWith('/SHA256SUMS.txt'));
      const m = parseManifest(dec(at('manifest.json')!.data));
      const signed = new Map<string, boolean>();
      const problems: string[] = [];
      let fine = 0;

      for (const b of WOA_BOARDS) {
        if (!m.boards.includes(b.id)) { lines.push(`| ${rel} | ${b.id} | all | refused by the app: the package has no list for this board |`); continue; }
        for (const build of BUILDS) {
          if (!windowsVersion(build, b.soc)) continue;
          const cell = `${rel} ${b.id} ${build}`;
          const sel = selectPackage(entries, b.id, build);
          // (b) against (c): install.cmd's list for the build.
          const list = at(`boards/${b.id}-builds.txt`);
          const theirs = list ? dec(list.data).split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')).filter((f) => build >= Number(f[1]) && build <= Number(f[2])).map((f) => f[0])
            : dec(at(`boards/${b.id}.txt`)!.data).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
          const ours = sel.drivers.map((d) => d.dir);
          if ([...theirs].sort().join() !== [...ours].sort().join()) problems.push(`${cell}: install.cmd installs ${theirs.filter((d) => !ours.includes(d)).join(',') || '-'} more, the app ${ours.filter((d) => !theirs.includes(d)).join(',') || '-'} more`);
          // Every catalog is signed, and the certificate goes into the image.
          for (const f of sel.files.filter((x) => /\.cat$/i.test(x.path))) {
            const k = sha(f.data);
            if (!signed.has(k)) signed.set(k, pkcs7Certificates(f.data).some(isSelfSigned) && trustedCerts([f.data]).length > 0);
            if (!signed.get(k)) problems.push(`${cell}: ${f.path} has no certificate the install can trust`);
          }
          // (a) against (c), with the third-party driver and the firmware files as the app adds them.
          const files = [...sel.files];
          if (ehciNeeded(b, build)) { expect(ehciZip, 'the worproject zip').not.toBeNull(); files.push(...selectEhci(unzip(ehciZip!, inflate), sha(ehciZip!))); }
          files.push(...stagedFirmware(sel, wantedFirmware(b.id, sel).map((file) => ({ file, data: new Uint8Array(1) }))));
          const a = auditInstall({ board: b.id, build, target: b.windowsTargets[0], files, wifiSetting: true });
          const left = a.leftOut.filter((x) => {
            const g = GAPS.find((y) => (y.releases.includes('*') || y.releases.includes(rel)) && y.boards.includes(b.id) && y.builds[0] <= build && build <= y.builds[1] && `audit.what.${y.what}` === x.what && y.why === x.why);
            if (g) { usedGaps.add(g); return false; }
            problems.push(`${cell}: ${x.what.slice(11)} ${x.why} (${x.detail})`);
            return true;
          });
          if (a.leftOut.length) lines.push(`| ${rel} | ${b.id} | ${build} | ${a.leftOut.map((x) => `${left.includes(x) ? '**' : ''}${x.what.slice(11)}: ${x.why} (${x.detail})${left.includes(x) ? '**' : ''}`).join('; ')} |`);
          else fine++;
        }
      }
      lines.push(`| ${rel} | | | ${fine} cells with everything |`);
      // The firmware table says what the package's scripts say, and all of it.
      const pins = (t: string) => [...t.matchAll(/'([0-9a-fA-F]{64})'/g)].map((x) => x[1].toLowerCase());
      const scriptOf: Record<string, string> = { maliwddm: 'install-gpu-firmware.ps1', rtw8852bewifi: 'drivers/rtw8852bewifi/install-firmware.ps1', rtkbtusb: 'drivers/rtkbtusb/install-firmware.ps1' };
      for (const [dir, p] of Object.entries(scriptOf)) {
        const s = at(p);
        if (s && pins(dec(s.data)).sort().join() !== SCRIPT_FILES[dir].map((f) => f.sha256).sort().join()) problems.push(`${rel}: driver-firmware.ts and ${p} name different files`);
      }
      for (const p of ['install-firmware.ps1', 'drivers/bcmwlwifi/install-firmware.ps1']) {
        const s = at(p);
        if (!s) continue;
        const named = pins(dec(s.data));
        for (const chip of ['43456', '43752', '43430'] as const) {
          if (!dec(s.data).includes(`armbian${chip === '43456' ? '' : chip} = @(`)) continue;
          // The patchram since 0.6.1 (install-matrix-gaps.json).
          for (const f of BROADCOM_FILES[chip].filter((x) => x.dir === 'bcmwl' || dec(s.data).includes('.hcd'))) if (!named.includes(f.sha256)) problems.push(`${rel}: ${p} does not name ${f.dest}`);
        }
      }
      const extra = m.drivers.map((d) => d.dir).filter((d) => at(`drivers/${d}/install-firmware.ps1`) && !/^bcmwl/.test(d) && !SCRIPT_FILES[d]);
      if (extra.length) problems.push(`${rel}: ${extra.join(', ')} has a firmware script driver-firmware.ts does not know`);
      expect(problems).toEqual([]);
    }, 300_000);
  }

  it('the known gaps are still true (for the releases here)', () => {
    if (lines.length) {
      const table = ['| Package | Board | Windows build | Left out |', '|---|---|---|---|', ...lines].join('\n');
      console.log(table);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
    }
    expect(releases.length).toBeGreaterThan(0);
    expect(GAPS.filter((g) => (g.releases.includes('*') || g.releases.some((r) => releases.includes(r))) && !usedGaps.has(g))).toEqual([]);
  });
});
