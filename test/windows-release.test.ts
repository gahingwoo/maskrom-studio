// Which release an image is once installed: Microsoft's media carry the build of the code base in their
// XML, and the enablement package inside makes 23H2 out of 22621 (shared/windows-version.ts releaseOfImage).
// The images are made by test/fixtures/wim/make.sh with wimlib; Microsoft's own 23H2 and Windows 10 22H2
// ARM64 ISOs were read the same way and compared with wimlib's listing.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { explain } from '../src/ai/codes';
import { inspectWindowsImage } from '../src/main/windows-image';
import { boardDevices } from '../src/woa/install-audit';
import { defaultDriverRelease } from '../src/shared/driver-releases';
import { releaseOfImage, versionIni, type Soc } from '../src/shared/windows-version';
import { MESSAGES } from '../src/renderer/messages';
import { bytesSource } from '../src/woa/pieces';
import { wimNames } from '../src/woa/wim-files';

const at = (n: string) => join(__dirname, 'fixtures', 'wim', `${n}.wim`);
const SOCS: Soc[] = ['RK3576', 'RK3566', 'RK3588'];
const look = (n: string, soc: Soc) => { const e = inspectWindowsImage(at(n), soc).editions[0]; return { build: e.build, sure: e.sure, release: e.release, code: e.check.code }; };
const P = (n: string, build = 22621, sp = 2355) => `Microsoft-Windows-${n}~31bf3856ad364e35~arm64~~10.0.${build}.${sp}.mum`;

describe('the names in a folder of an image', () => {
  it('are read from LZX and from uncompressed images, over many chunks', () => {
    for (const n of ['23h2', '23h2-plain']) {
      const got = wimNames(bytesSource(readFileSync(at(n))), 1, ['windows', 'Servicing', 'Packages'])!;
      expect(got.length, n).toBeGreaterThan(300);
      for (let i = 1; i <= 150; i++) for (const x of ['mum', 'cat']) expect(got).toContain(`Microsoft-Windows-Feature${i}-Package~31bf3856ad364e35~arm64~~10.0.22621.2428.${x}`);
    }
    const src = bytesSource(readFileSync(at('23h2')));
    expect(wimNames(src, 1, [])!.sort()).toEqual(['Users', 'Windows']);
    expect(wimNames(src, 1, ['Users'])).toEqual([]);
    expect(wimNames(src, 1, ['Windows', 'nothing'])).toBeNull();
    expect(() => wimNames(src, 2, ['Windows'])).toThrow(/no folder tree/);
    expect(() => wimNames(bytesSource(readFileSync(at('23h2-xpress'))), 1, ['Windows'])).toThrow(/not read here/);
  });
  it('end with an error, never without end, when the image is damaged', () => {
    const good = readFileSync(at('23h2'));
    for (let i = 0; i < 400; i++) {
      const b = new Uint8Array(good);
      for (let k = 0; k < 4; k++) b[208 + ((i * 7919 + k * 104729) % (b.length - 208))] ^= 1 + ((i * 31 + k) % 255);
      try { wimNames(bytesSource(b), 1, ['Windows', 'servicing', 'Packages']); } catch (e) { expect(e).toBeInstanceOf(Error); }
    }
  });
});

describe('the release of an image', () => {
  it('is 23H2 with the enablement package, on every SoC', () => {
    for (const s of SOCS) for (const n of ['23h2', '23h2-plain']) expect(look(n, s), `${s} ${n}`).toEqual({ build: 22631, sure: true, release: 'Windows 11 23H2', code: 'ok' });
  });
  it('is 22H2 without it, however high the number behind the build is; the RK3588 refuses it with the reason', () => {
    for (const s of ['RK3576', 'RK3566'] as const) expect(look('22h2-updated', s), s).toEqual({ build: 22621, sure: true, release: 'Windows 11 22H2', code: 'ok' });
    expect(look('22h2-updated', 'RK3588')).toMatchObject({ build: 22621, sure: true, code: 'socold' });
    expect(inspectWindowsImage(at('22h2-updated'), 'RK3588').editions[0].refuse).toMatch(/Windows 11 22H2 \(build 22621\).*need Windows 11 23H2 \(build 22631\) or later/);
  });
  it('is not known when the packages cannot be read: taken where both releases are, another file asked for on the RK3588', () => {
    for (const s of ['RK3576', 'RK3566'] as const) expect(look('23h2-xpress', s), s).toEqual({ build: 22621, sure: false, release: 'Windows 11 22H2', code: 'ok' });
    expect(look('23h2-xpress', 'RK3588')).toMatchObject({ sure: false, code: 'unsure' });
    for (const l of ['en', 'zh-CN'] as const) {
      expect(MESSAGES['win.check.unsure'][l]).toMatch(/22H2.*23H2/);
      expect(explain('WINDOWS_UNSURE', l).next_steps[0]).toMatch(/ISO/);
    }
  });
  it('is told by the other enablement packages too', () => {
    expect(look('win10-22h2', 'RK3576')).toEqual({ build: 19045, sure: true, release: 'Windows 10 22H2', code: 'ok' });
    expect(look('win10-2004', 'RK3576')).toEqual({ build: 19041, sure: true, release: 'Windows 10 2004', code: 'ok' });
    expect(look('win10-22h2', 'RK3588').code).toBe('socold');
    expect(look('24h2', 'RK3566')).toEqual({ build: 26100, sure: true, release: 'Windows 11 24H2', code: 'ok' });
    expect(look('26h2', 'RK3588')).toEqual({ build: 26300, sure: true, release: 'Windows 11 26H2', code: 'ok' });
    // Not taken on the RK3566, whatever its XML says (windows-version.ts NEWER_BY_SOC).
    expect(look('26h2', 'RK3566').code).toBe('notlisted');
    expect(look('24h2', 'RK3576').code).toBe('new');
  });
  it('goes by the package that is installed, not by its payload, and says when the names contradict', () => {
    const some = P('Foundation-Package');
    expect(releaseOfImage(22621, [some, P('23H2Enablement-Payload-Package')])).toEqual({ build: 22621, sure: true });
    expect(releaseOfImage(22621, [some, P('23H2Enablement-Package')])).toEqual({ build: 22631, sure: true });
    expect(releaseOfImage(22621, [some, P('23H2Enablement-Package').replace('.mum', '.cat')])).toEqual({ build: 22621, sure: false });
    expect(releaseOfImage(22621, [some, P('99H9Enablement-Package')])).toEqual({ build: 22621, sure: false });
    expect(releaseOfImage(26100, [P('Ge-Client-Server-26200-Version-Enablement-Package', 26100)])).toEqual({ build: 26200, sure: true });
    for (const none of [null, [], ['Foundation.mum'], [P('Foundation-Package', 22000)]]) expect(releaseOfImage(22621, none)).toEqual({ build: 22621, sure: false });
    for (const b of [22000, 22631, 26300, 19045, null]) expect(releaseOfImage(b, null)).toEqual({ build: b, sure: true });
  });
});

describe('what follows from the release', () => {
  it('is that of the installed Windows: its name on the stick, its drivers and its devices', () => {
    const b = look('23h2', 'RK3588').build!;
    expect(versionIni(b).windows_name).toBe('Windows 11 23H2');
    expect(boardDevices('tspi4m', b)).toEqual(boardDevices('tspi4m', 22631));
    const w = look('win10-22h2', 'RK3576').build!;
    const only45 = { tag: 'a', label: 'a', kind: 'stable', commit: null, date: null, file: 'a', size: 1, ranges: [{ boards: ['all'], builds: [19045, 21999] }] } as never;
    expect(defaultDriverRelease([only45], null, w, 'cm5io')).toEqual({ tag: 'a', why: 'win10' });
  });
});
