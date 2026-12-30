import { labelProblem } from '../src/woa/windows-layout';
// Which Windows releases the app installs, what each lacks on these boards,
// and how that decides the targets, the notes, the driver list and the
// staging files (shared/windows-version.ts).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { familyOfBuild, NEWEST_BUILD, OLDEST_BUILD, versionIni, versionLabel, versionNotes, WINDOWS_VERSIONS, windowsVersion, scriptEdition } from '../src/shared/windows-version';
import { checkEdition } from '../src/woa/wim';
import { boardDrivers, parseManifest } from '../src/woa/driver-package';
import { woaBoard } from '../src/woa/boards';
import { MESSAGES } from '../src/renderer/messages';
import { WINDOWS_SOURCES } from '../src/shared/windows-sources';

const v = (b: number) => windowsVersion(b)!;

describe('the Windows releases', () => {
  it('are Windows 10 2004 to 22H2 and Windows 11 21H2, 22H2, 23H2, by their real names', () => {
    expect(WINDOWS_VERSIONS.map(versionLabel)).toEqual([
      'Windows 10 2004 (19041)', 'Windows 10 20H2 (19042)', 'Windows 10 21H1 (19043)', 'Windows 10 21H2 (19044)', 'Windows 10 22H2 (19045)',
      'Windows 11 21H2 (22000)', 'Windows 11 22H2 (22621)', 'Windows 11 23H2 (22631)',
    ]);
    expect([OLDEST_BUILD, NEWEST_BUILD]).toEqual([19041, 22631]);
    for (const b of [17763, 19046, 20348, 22632, 26100]) expect(windowsVersion(b), String(b)).toBeNull();
  });
  it('agree with the image check: every release is ok, nothing else is', () => {
    for (let b = 17000; b <= 27000; b++) expect(checkEdition({ arch: 12, build: b }).level === 'ok', String(b)).toBe(windowsVersion(b) !== null);
  });
  it('say which KMDF and WiFiCx each has', () => {
    for (const x of WINDOWS_VERSIONS) {
      expect(x.kmdf, x.name).toBe(x.build < 22000 ? '1.31' : '1.33');
      expect(x.wificx, x.name).toBe(x.build < 22000 ? null : '1.0');
      expect(x.family).toBe(familyOfBuild(x.build));
    }
    expect(v(22000).tested).toBe('less');
    expect(WINDOWS_VERSIONS.filter((x) => x.tested === 'less').map((x) => x.build)).toEqual([22000]);
  });
});

describe('where each release can go', () => {
  it('notes NVMe only where the board takes NVMe, no Wi-Fi note, and no note for 21H2', () => {
    expect(versionNotes(v(19045), woaBoard('rock4d')!.windowsTargets)).toEqual(['ver.note.nvme']);
    expect(versionNotes(v(19041), woaBoard('cm5io')!.windowsTargets)).toEqual(['ver.note.nvme']);
    expect(versionNotes(v(19045), woaBoard('tspi3m')!.windowsTargets)).toEqual([]);
    expect(versionNotes(v(19045), ['emmc'])).toEqual([]);
    expect(versionNotes(v(22000), ['emmc', 'nvme'])).toEqual([]);
    expect(versionNotes(v(22621), ['emmc', 'nvme'])).toEqual([]);
    expect(versionNotes(v(22631), ['emmc', 'sd', 'nvme'])).toEqual([]);
    expect(versionNotes(null, ['nvme'])).toEqual([]);
    // 24H2 on the TaishanPi 1M (RK3566): its own note, not the 21H2 one.
    expect(versionNotes(windowsVersion(26100, 'RK3566'), ['emmc'])).toEqual(['ver.note.armv81']);
  });
  it('has every note and refusal in both languages, plain, without dashes', () => {
    for (const k of ['ver.note.nvme', 'ver.note.wifi', 'ver.note.armv81', 'ver.notes.title']) {
      for (const l of ['en', 'zh-CN'] as const) {
        const m = MESSAGES[k]?.[l];
        expect(m, `${k} ${l}`).toBeTruthy();
        expect(m, `${k} ${l}`).not.toMatch(/[\u2013\u2014]/);
      }
    }
    expect(MESSAGES['ver.note.less']).toBeUndefined();
  });
});

describe('the version as data for the install', () => {
  it('goes into woa-stage.ini and host-build.ini', () => {
    expect(versionIni(19045)).toEqual({ windows_family: 'win10', windows_name: 'Windows 10 22H2', windows_kmdf: '1.31', windows_wificx: 'none' });
    expect(versionIni(22000)).toEqual({ windows_family: 'win11', windows_name: 'Windows 11 21H2', windows_kmdf: '1.33', windows_wificx: '1.0' });
    expect(versionIni(22631)).toEqual({ windows_family: 'win11', windows_name: 'Windows 11 23H2', windows_kmdf: '1.33', windows_wificx: '1.0' });
  });
  it('picks the driver package\'s Windows 10 list below 22000, as its install.cmd does', () => {
    const text = readFileSync(join(__dirname, 'fixtures', 'rk3576-drivers-manifest.json'), 'utf8');
    const m = JSON.parse(text) as { drivers: Array<Record<string, unknown>> };
    // A package with the os column: a Windows 11 only Wi-Fi driver and its Windows 10 build.
    m.drivers.push({ dir: 'wifi11', what: 'Wi-Fi (WiFiCx)', from: 'woa', default: ['tspi3m'], optional: [], os: 'win11', infs: [] });
    m.drivers.push({ dir: 'wifi10', what: 'Wi-Fi (NDIS)', from: 'woa', default: ['tspi3m'], optional: [], os: 'win10', infs: [] });
    const man = parseManifest(JSON.stringify(m));
    const dirs = (b?: number) => boardDrivers(man, 'tspi3m', b).map((d) => d.dir);
    expect(dirs(19045)).toContain('wifi10');
    expect(dirs(19045)).not.toContain('wifi11');
    expect(dirs(22000)).toContain('wifi11');
    expect(dirs(22631)).not.toContain('wifi10');
    expect(dirs()).toEqual(dirs(22631));
    // Rows without the column (packages before it) are for every Windows.
    expect(dirs(19045)).toEqual(expect.arrayContaining(['dwcsdhc', 'dwcmshc']));
    expect(man.drivers.find((d) => d.dir === 'dwcsdhc')!.os).toBe('all');
    // Build ranges and stand-ins, as woa-rk3576 packages write them since 2026-11-28.
    m.drivers.push({ dir: 'nvme10', what: 'NVMe', from: 'woa', default: ['tspi3m'], optional: [], os: '19041-21999', builds: [19041, 21999], infs: [] });
    m.drivers.push({ dir: 'eth10', what: 'Ethernet', from: 'woa', default: ['tspi3m'], optional: [], os: 'win10:dwc_eqos', builds: [0, 21999], of: 'dwc_eqos', infs: [] });
    m.drivers.push({ dir: 'new24h2', what: 'x', from: 'woa', default: ['tspi3m'], optional: [], os: '26100-', infs: [] });
    const ranged = parseManifest(JSON.stringify(m));
    const rdirs = (b?: number) => boardDrivers(ranged, 'tspi3m', b).map((d) => d.dir);
    expect(rdirs(19045)).toEqual(expect.arrayContaining(['nvme10', 'eth10']));
    expect(rdirs(22631)).not.toEqual(expect.arrayContaining(['nvme10']));
    expect(rdirs(22631)).not.toContain('eth10');
    expect(rdirs(22631)).not.toContain('new24h2');
    expect(rdirs(26100)).toContain('new24h2');
    expect(ranged.drivers.find((d) => d.dir === 'new24h2')!.builds).toEqual([26100, 99999]);
    m.drivers.push({ dir: 'odd', what: 'x', from: 'woa', default: [], optional: [], os: 'win12', infs: [] });
    expect(() => parseManifest(JSON.stringify(m))).toThrow(/win12/);
  });
});

describe('where to get Windows', () => {
  it('lists a Windows 10 22H2 ARM64 source and a Windows 11 23H2 one', () => {
    expect(WINDOWS_SOURCES.some((s) => s.fits && /19045/.test(s.url + s.text.en))).toBe(true);
    expect(WINDOWS_SOURCES.some((s) => s.fits && /22631/.test(s.url + s.text.en))).toBe(true);
  });
});

it('says what 24H2 needs also for a version that came through the main process', () => {
  for (const build of [26100, 26200]) expect(versionNotes(structuredClone(windowsVersion(build, 'RK3566')), ['emmc'], 'RK3566')).toContain('ver.note.armv81');
});
it('recommends 24H2 and later on the RK3588, where the USB 2.0 driver needs it', () => {
  expect(versionNotes(windowsVersion(22631, 'RK3588'), ['emmc'], 'RK3588')).toEqual(['ver.note.rk3588']);
  for (const build of [26100, 26200, 26300]) expect(versionNotes(windowsVersion(build, 'RK3588'), ['emmc'], 'RK3588')).toEqual([]);
  for (const k of ['s.windows.which.rk3588', 'win.lead.rk3588', 'win.24h2.ok.text.rk3588', 'ver.note.rk3588']) for (const l of ['en', 'zh-CN'] as const) expect(MESSAGES[k][l], k).not.toMatch(/23H2 is recommended|推荐(使用)? Windows 11 23H2/);
});

describe('the edition in the installer on the board, whose console shows plain letters only', () => {
  const of = (name: string, editionId = '', build: number | null = 22631) => scriptEdition({ name, editionId, build });
  it('keeps an English name, and puts the English one in place of any other', () => {
    expect(of('Windows 11 Pro', 'Professional')).toBe('Windows 11 Pro');
    expect(of('Windows 11 专业版', 'Professional')).toBe('Windows 11 Pro');
    expect(of('Windows 11 家庭中文版', 'CoreCountrySpecific')).toBe('Windows 11 Home China');
    expect(of('Windows 11 专业版 N', 'ProfessionalN')).toBe('Windows 11 Pro N');
    expect(of('Windows 11 企业版', 'Enterprise')).toBe('Windows 11 Enterprise');
    expect(of('Windows 11 Entreprise LTSC évaluation', 'EnterpriseS')).toBe('Windows 11 Enterprise LTSC');
    expect(of('Windows 10 專業版', 'Professional', 19045)).toBe('Windows 10 Pro');
    // One this list does not have is named by its id; without an id Windows alone is named.
    expect(of('Windows 11 某版', 'NewEdition')).toBe('Windows 11 NewEdition');
    expect(of('Windows 11 某版')).toBe('Windows 11');
  });
  it('goes into every job that makes the script, and nothing else from the image or the person that is not plain', () => {
    const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    for (const f of ['main/main.ts', 'renderer/use-run.ts']) { expect(src(f)).toContain('edition: scriptEdition(ed),'); expect(src(f)).not.toContain('edition: ed.name,'); }
    // The image's name in the script is one of these two, never the name of the file that was chosen.
    expect(src('main/windows-image.ts').match(/imageName = [^;]+;/g)!.every((x) => !/path\)?;$|basename/.test(x))).toBe(true);
    expect(labelProblem('数据')).not.toBeNull();
  });
});
