// Choosing the woa-rk3576 release whose driver package a Windows install uses, and the Windows 10 guard.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultDriverRelease, driverRanges, osRange, parseDriverTable, releasesForBoard, sortDriverReleases, TABLE_ALL_BOARDS, tableBoards, win10Notice, win10Support, type DriverRange, type DriverRelease } from '../src/shared/driver-releases';
import { WOA_BOARDS } from '../src/woa/boards';
import { driverReleaseList, loadDriverReleases, releaseRef, type GithubRelease } from '../src/woa/releases';
import { boardDrivers, driverStamp, DRIVERS_STAMP, parseManifest, selectPackage } from '../src/woa/driver-package';
import { CONFIGURE } from '../src/woa/stage-scripts';

// drivers.tsv as woa-rk3576 0.5.0 has it (no os column) and as main has it since the Windows 10 work (excerpts).
const TSV_050 = `# dir default optional from [os] what
dwcsdhc      all            -         woa    eMMC (dwcsdhc)
dwcmshc      all            -         woa    SD card and SDIO (dwcmshc)
dwc_eqos     all            -         woa    Ethernet (GMAC)
rk3xuart     all            -         woa    40-pin UART
maliwddm     all            -         gpu    GPU (Mali-G52, maliwddm, with the D3D and OpenGL user-mode drivers)
rknpu        all            -         npu    NPU (rknpu)
`;
const TSV_MAIN = `# dir default optional from [os] what
dwcsdhc      all            -         woa    eMMC (dwcsdhc)
dwcmshc      all            -         woa    SD card and SDIO (dwcmshc)
rk3xnvme     cm5io,rock4d   -         woa    19041-21999  NVMe for Windows 10 (rk3xnvme; Windows 11 keeps stornvme)
dwc_eqos     all            -         woa    win11  Ethernet (GMAC)
dwc_eqos10   all            -         woa    win10:dwc_eqos  Ethernet (GMAC), NetAdapterCx 2.0 build for Windows 10
rk3xuart     all            -         woa    40-pin UART
maliwddm     all            -         gpu    GPU (Mali-G52, maliwddm, with the D3D and OpenGL user-mode drivers)
`;

const asset = (name: string, size = 79e6) => ({ name, size, browser_download_url: `https://example.invalid/${name}` });
const SUMS = asset('SHA256SUMS.txt', 300);
// woa-rk3576's releases as GitHub lists them on 2026-11-29.
const RELEASES: GithubRelease[] = [
  { tag_name: 'ci', name: 'CI build 6830eaf 2026-11-29', prerelease: true, target_commitish: 'a6b9849e018ed1048903298ba333f780e197f778', published_at: '2026-11-24T09:12:54Z',
    assets: [asset('rk3576-drivers-arm64.zip'), asset('rk3576-tools-arm64.zip'), SUMS, asset('woa-rk3576-winpe-ci-c260d60.img.xz')] },
  { tag_name: '0.5.0', name: '0.5.0', prerelease: false, published_at: '2026-11-27T08:51:00Z',
    assets: [asset('rk3576-drivers-arm64-0.5.0.zip'), asset('rk3576-tools-arm64-0.5.0.zip'), SUMS, asset('woa-rk3576-winpe-0.5.0.img.xz')] },
  { tag_name: '0.1.1', name: '0.1.1: eMMC data corruption fix', published_at: '2026-11-13T02:48:25Z',
    assets: [SUMS, asset('woa-rk3576-drivers-0.1.1.zip', 121373), asset('woa-rk3576-winpe-0.1.1.img.xz')] },
  { tag_name: '0.6.0', draft: true, assets: [asset('rk3576-drivers-arm64-0.6.0.zip')] },
];

// A release whose table has Windows 10 rows for every board ('yes'), none ('no'), or could not be read ('unknown').
const RANGES: Record<'yes' | 'no' | 'unknown', DriverRange[] | null> = { yes: [{ boards: ['all'], builds: [0, 21999] }, { boards: ['all'], builds: [22000, 99999] }], no: [], unknown: null };
const rel = (tag: string, kind: DriverRelease['kind'], win10: 'yes' | 'no' | 'unknown'): DriverRelease =>
  ({ tag, label: tag === 'ci' ? 'CI build 6830eaf' : tag, kind, commit: tag === 'ci' ? '6830eaf' : null, date: null, file: 'x.zip', size: 1, ranges: RANGES[win10] });
const support = (text: string, build: number, board?: string) => win10Support({ ranges: driverRanges(parseDriverTable(text)) }, build, board);

describe('which releases have a driver package', () => {
  it('lists the CI build and the versions with rk3576-drivers-arm64*.zip, newest first, no drafts', () => {
    const l = driverReleaseList(RELEASES).map((x) => x.info);
    expect(l.map((r) => r.tag)).toEqual(['ci', '0.5.0']);
    expect(l[0]).toMatchObject({ label: 'CI build 6830eaf', kind: 'ci', commit: '6830eaf', date: '2026-11-29', file: 'rk3576-drivers-arm64.zip' });
    expect(l[1]).toMatchObject({ label: '0.5.0', kind: 'stable', commit: null, date: '2026-11-27', file: 'rk3576-drivers-arm64-0.5.0.zip' });
  });
  it('reads a release\'s files at its tag, the CI build\'s at the commit its name gives', () => {
    expect(releaseRef(RELEASES[1])).toBe('0.5.0');
    expect(releaseRef(RELEASES[0])).toBe('6830eaf');
    expect(releaseRef({ tag_name: 'ci', assets: [] })).toBe('ci');
  });
  it('sorts pre-releases by version under the CI build', () => {
    expect(sortDriverReleases([rel('0.5.0', 'stable', 'no'), rel('0.6.0-rc.1', 'prerelease', 'yes'), rel('ci', 'ci', 'yes'), rel('0.5.1', 'stable', 'yes')]).map((r) => r.tag))
      .toEqual(['ci', '0.6.0-rc.1', '0.5.1', '0.5.0']);
  });
});

describe('whether a package is for Windows 10, from its drivers.tsv', () => {
  it('reads the os tokens as woa-rk3576 assemble.py does', () => {
    expect(osRange('win10')).toEqual({ builds: [0, 21999], of: null });
    expect(osRange('win11')).toEqual({ builds: [22000, 99999], of: null });
    expect(osRange('19041-21999')).toEqual({ builds: [19041, 21999], of: null });
    expect(osRange('22621-')).toEqual({ builds: [22621, 99999], of: null });
    expect(osRange('win10:dwc_eqos')).toEqual({ builds: [0, 21999], of: 'dwc_eqos' });
    expect(osRange('40-pin')).toBeNull();
    expect(osRange('eMMC')).toBeNull();
    expect(osRange('5-3')).toBeNull();
  });
  it('0.5.0 has no rows for some builds only: not for Windows 10', () => {
    const old = parseDriverTable(TSV_050)!;
    expect(old.every((r) => r.os === null)).toBe(true);
    expect(driverRanges(old)).toEqual([]);
    expect(support(TSV_050, 19045, 'tspi3m')).toBe('no');
  });
  it('main has rows made for Windows 10, per board and build', () => {
    const now = parseDriverTable(TSV_MAIN)!;
    expect(now.find((r) => r.dir === 'dwc_eqos10')).toMatchObject({ boards: ['all'], os: 'win10:dwc_eqos', builds: [0, 21999], of: 'dwc_eqos' });
    expect(now.find((r) => r.dir === 'rk3xnvme')).toMatchObject({ boards: ['cm5io', 'rock4d'], builds: [19041, 21999] });
    expect(now.find((r) => r.dir === 'rk3xuart')!.os).toBeNull();
    for (const b of ['tspi3m', 'cm5io', 'rock4d']) expect(support(TSV_MAIN, 19045, b), b).toBe('yes');
    expect(support(TSV_MAIN, 19041)).toBe('yes');
    // The Windows 11 only row (dwc_eqos "win11") does not make a package one for Windows 10.
    expect(support(`${TSV_050.replace('woa    Ethernet', 'woa    win11  Ethernet')}`, 19045, 'tspi3m')).toBe('no');
    // A Windows 10 row for one board only.
    const nvmeOnly = `${TSV_050}rk3xnvme cm5io - woa 19041-21999 NVMe for Windows 10\n`;
    expect(support(nvmeOnly, 19045, 'cm5io')).toBe('yes');
    expect(support(nvmeOnly, 19045, 'tspi3m')).toBe('no');
  });
  it('a table that cannot be read is not known', () => {
    expect(win10Support({ ranges: null }, 19045, 'tspi3m')).toBe('unknown');
    expect(driverRanges(parseDriverTable('404: Not Found'))).toBeNull();
    expect(driverRanges(parseDriverTable('<html><body>rate limited</body></html>'))).toBeNull();
  });
  it('reads each release\'s table from raw.githubusercontent.com, caches it by ref, and never caches the ci tag', async () => {
    const asked: string[] = [];
    const fetchFn = async (url: string) => {
      asked.push(url);
      if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify(RELEASES));
      if (url.includes('/0.5.0/')) return new Response(TSV_050);
      if (url.includes('/6830eaf/')) return new Response(TSV_MAIN);
      return new Response('Not Found', { status: 404 });
    };
    const tables = new Map<string, string>();
    const l = await loadDriverReleases('gahingwoo/woa-rockchip', fetchFn, tables);
    expect(l.map((x) => [x.info.tag, win10Support(x.info, 19045, 'tspi3m')])).toEqual([['ci', 'yes'], ['0.5.0', 'no']]);
    expect(asked).toContain('https://raw.githubusercontent.com/gahingwoo/woa-rockchip/0.5.0/tools/rk3576-drivers/drivers.tsv');
    expect(asked).toContain('https://raw.githubusercontent.com/gahingwoo/woa-rockchip/6830eaf/tools/rk3576-drivers/drivers.tsv');
    asked.length = 0;
    await loadDriverReleases('gahingwoo/woa-rockchip', fetchFn, tables);
    expect(asked.filter((u) => u.includes('raw.githubusercontent.com'))).toEqual([]);
    const down = await loadDriverReleases('gahingwoo/woa-rockchip', async (url) => (url.startsWith('https://api.github.com/') ? new Response(JSON.stringify(RELEASES)) : Promise.reject(new Error('offline'))));
    expect(down.map((x) => x.info.ranges)).toEqual([null, null]);
  });
});

describe('the default choice and the Windows 10 guard', () => {
  const list = [rel('ci', 'ci', 'yes'), rel('0.5.0', 'stable', 'no')];
  it('gives what the tier gives for Windows 11 and when no image is chosen yet', () => {
    expect(defaultDriverRelease(list, '0.5.0', 22631)).toEqual({ tag: '0.5.0', why: 'channel' });
    expect(defaultDriverRelease(list, '0.5.0', 22000)).toEqual({ tag: '0.5.0', why: 'channel' });
    expect(defaultDriverRelease(list, '0.5.0', null)).toEqual({ tag: '0.5.0', why: 'channel' });
    expect(defaultDriverRelease(list, 'ci', 22631)).toEqual({ tag: 'ci', why: 'channel' });
  });
  it('for Windows 10 on Stable 0.5.0 picks the CI build, the one with Windows 10 drivers', () => {
    expect(defaultDriverRelease(list, '0.5.0', 19045)).toEqual({ tag: 'ci', why: 'win10' });
    expect(defaultDriverRelease(list, '0.5.0', 19045, 'tspi3m')).toEqual({ tag: 'ci', why: 'win10' });
  });
  it('asks per board: a release with Windows 10 drivers for another board only is not picked', () => {
    const cm5only: DriverRelease = { ...rel('ci', 'ci', 'yes'), ranges: [{ boards: ['cm5io'], builds: [19041, 21999] }] };
    expect(defaultDriverRelease([cm5only, list[1]], '0.5.0', 19045, 'cm5io')).toEqual({ tag: 'ci', why: 'win10' });
    expect(defaultDriverRelease([cm5only, list[1]], '0.5.0', 19045, 'tspi3m')).toEqual({ tag: '0.5.0', why: 'win10-none' });
  });
  it('prefers the newest stable release with Windows 10 drivers, then a pre-release, then the CI build', () => {
    const more = [...list, rel('0.5.1', 'stable', 'yes'), rel('0.6.0-rc.1', 'prerelease', 'yes')];
    expect(defaultDriverRelease(more, '0.5.0', 19041)).toEqual({ tag: '0.5.1', why: 'win10' });
    expect(defaultDriverRelease(more.filter((r) => r.tag !== '0.5.1'), '0.5.0', 19041)).toEqual({ tag: '0.6.0-rc.1', why: 'win10' });
  });
  it('keeps the tier\'s package when it is for Windows 10 already', () => {
    expect(defaultDriverRelease([...list, rel('0.5.1', 'stable', 'yes')], 'ci', 19045)).toEqual({ tag: 'ci', why: 'channel' });
  });
  it('keeps the tier\'s package, and says why, when nothing listed is known to be for Windows 10', () => {
    expect(defaultDriverRelease([rel('0.5.0', 'stable', 'no')], '0.5.0', 19045)).toEqual({ tag: '0.5.0', why: 'win10-none' });
    expect(defaultDriverRelease([rel('0.5.0', 'stable', 'unknown'), rel('ci', 'ci', 'unknown')], '0.5.0', 19045)).toEqual({ tag: '0.5.0', why: 'win10-unknown' });
    expect(defaultDriverRelease([], '0.1.1', 19045)).toEqual({ tag: null, why: 'win10-unknown' });
  });
  it('warns about a package not for Windows 10, notes one not known, says nothing for Windows 11', () => {
    expect(win10Notice(list[1], 19045)).toBe('warn');
    expect(win10Notice(list[0], 19045)).toBeNull();
    expect(win10Notice(rel('x', 'stable', 'unknown'), 19045)).toBe('unknown');
    expect(win10Notice(null, 19045)).toBe('unknown');
    expect(win10Notice(list[1], 22631)).toBeNull();
    expect(win10Notice(list[1], undefined)).toBeNull();
  });
});

describe('a package with build ranges, and the stamp the install keeps', () => {
  const m = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'rk3576-drivers-manifest.json'), 'utf8')) as { drivers: Array<Record<string, unknown>> };
  const eqos = m.drivers.find((d) => d.dir === 'dwc_eqos')!;
  Object.assign(eqos, { os: 'win11', builds: [22000, 99999] });
  m.drivers.push({ ...eqos, dir: 'dwc_eqos10', os: 'win10:dwc_eqos', builds: [0, 21999], of: 'dwc_eqos' });
  m.drivers.push({ dir: 'rk3xnvme', what: 'NVMe for Windows 10', from: 'woa', default: ['cm5io', 'rock4d'], optional: [], os: '19041-21999', builds: [19041, 21999], of: null, infs: [] });
  const text = JSON.stringify(m);
  it('reads N-M and win10:<dir> rows, and picks by build as install.cmd does', () => {
    const man = parseManifest(text);
    const dirs = (b?: number) => boardDrivers(man, 'cm5io', b).map((d) => d.dir);
    expect(dirs(19045)).toEqual(expect.arrayContaining(['dwc_eqos10', 'rk3xnvme', 'dwcsdhc']));
    expect(dirs(19045)).not.toContain('dwc_eqos');
    expect(dirs(22631)).toContain('dwc_eqos');
    expect(dirs(22631)).not.toContain('dwc_eqos10');
    expect(dirs(22631)).not.toContain('rk3xnvme');
    expect(dirs()).toEqual(dirs(22631));
    // A manifest without builds gets them from the token.
    const noBuilds = JSON.parse(text) as { drivers: Array<Record<string, unknown>> };
    for (const d of noBuilds.drivers) delete d.builds;
    expect(boardDrivers(parseManifest(JSON.stringify(noBuilds)), 'cm5io', 19045).map((d) => d.dir)).toContain('rk3xnvme');
  });
  it('writes which release, package and drivers it staged, and the install keeps it', () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const man = parseManifest(text);
    const files = [{ path: 'rk3576-drivers/manifest.json', data: enc(text) }];
    for (const d of man.drivers) files.push({ path: `rk3576-drivers/drivers/${d.dir}/${d.dir}.inf`, data: enc('[Version]\r\n') });
    const selection = selectPackage(files, 'cm5io', 19045);
    const s = driverStamp({ release: 'CI build 6830eaf', commit: '6830eaf', file: 'rk3576-drivers-arm64.zip', sha256: 'ab'.repeat(32), selection, board: 'cm5io', build: 19045 });
    expect(s).toContain('release=woa-rockchip CI build 6830eaf\r\n');
    expect(s).toContain('commit=6830eaf\r\n');
    expect(s).toContain('windows_build=19045\r\n');
    expect(s).toMatch(/drivers=.*\bdwc_eqos10\b/);
    expect(DRIVERS_STAMP).toBe('rk3576-drivers/VERSION.txt');
    expect(CONFIGURE).toContain('type "%STAGE%\\rk3576-drivers\\VERSION.txt" >> "%LOG%"');
    expect(CONFIGURE).toContain('"W:\\ProgramData\\Maskrom Studio\\rk3576-drivers-VERSION.txt"');
  });
});

describe('the driver releases a board can use', () => {
  // drivers.tsv of woa-rockchip 0.7.0 (excerpt): "all" is the RK3576 boards, the TaishanPi 1M is named.
  const TSV_070 = `# dir default optional from [os] what
dwcsdhc      all,tspi1m     -         woa    eMMC (dwcsdhc)
dwc_eqos10   all,tspi1m     -         woa    win10:dwc_eqos  Ethernet (GMAC), NetAdapterCx 2.0 build for Windows 10
rknpu        all            -         npu    NPU (rknpu)
`;
  const rel = (tag: string, tsv: string): DriverRelease => {
    const rows = parseDriverTable(tsv);
    return { tag, label: tag, kind: 'stable', commit: null, date: null, file: 'x.zip', size: 1, ranges: driverRanges(rows), boards: tableBoards(rows) };
  };
  it('reads "all" as the RK3576 boards, as woa-rockchip assemble.py does', () => {
    expect([...TABLE_ALL_BOARDS].sort()).toEqual(WOA_BOARDS.filter((b) => b.soc === 'RK3576').map((b) => b.id).sort());
  });
  it('lists for the TaishanPi 1M only the releases with drivers for it', () => {
    const list = [rel('0.7.0', TSV_070), rel('0.5.0', TSV_050), { ...rel('0.6.9', TSV_050), boards: null }];
    expect(releasesForBoard(list, 'tspi1m').map((r) => r.tag)).toEqual(['0.7.0', '0.6.9']);
    expect(releasesForBoard(list, 'tspi3m').map((r) => r.tag)).toEqual(['0.7.0', '0.5.0', '0.6.9']);
  });
  it('does not take a Windows 10 row for "all" as one for the TaishanPi 1M', () => {
    const old = rel('0.6.0', TSV_MAIN);
    expect(win10Support(old, 19045, 'cm5io')).toBe('yes');
    expect(win10Support(old, 19045, 'tspi1m')).toBe('no');
    expect(win10Support(rel('0.7.0', TSV_070), 19045, 'tspi1m')).toBe('yes');
  });
});
