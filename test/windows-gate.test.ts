// What the release catalog opens and closes over MaskROM on Windows
// (shared/maskrom-host.ts windowsGate, catalog/windows-maskrom.json).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BUILT_IN_GATE, gateProblems, MASKROM_FUNCTIONS, maskromOff, windowsGate, WINDOWS_OPEN, type WindowsGate } from '../src/shared/maskrom-host';
import { CATALOG_FORMAT, CATALOG_URL, releaseSource, type Saved, type Store } from '../src/woa/release-source';
import { releaseSource as releaseSource040 } from './fixtures/release-source-0.4.0';
import { WOA_BOARDS } from '../src/woa/boards';

const VERSION = '0.4.1';
const isOpen = (g: WindowsGate) => MASKROM_FUNCTIONS.flatMap((f) => WOA_BOARDS.filter((b) => !maskromOff('win32', f, b.id, null, g.open)).map((b) => `${f} ${b.id}`));
const BUILT_IN = ['windows-emmc tspi3m', 'armbian-keep tspi3m'];
const reason = { en: 'It stops early.', 'zh-CN': '写入提前停止。' };
const closing = { function: 'windows-emmc', board: 'tspi3m', reason };

describe('the Windows list of the catalog', () => {
  it('opens a function for a board, on top of the built-in list', () => {
    expect(isOpen(BUILT_IN_GATE)).toEqual(BUILT_IN);
    expect(isOpen(windowsGate({ open: { firmware: ['cm5io'], 'windows-emmc': ['tspi4m'] }, closed: [] }, VERSION)))
      .toEqual(['windows-emmc tspi3m', 'windows-emmc tspi4m', 'firmware cm5io', 'armbian-keep tspi3m']);
    // Leaving something out closes nothing.
    expect(isOpen(windowsGate({ open: { 'windows-emmc': [] }, closed: [] }, VERSION))).toEqual(BUILT_IN);
  });
  it('closes one, which wins over the built-in list and over its own open list, with the reason', () => {
    const g = windowsGate({ open: { 'windows-emmc': ['tspi3m', 'cm5io'] }, closed: [closing] }, VERSION);
    expect(isOpen(g)).toEqual(['windows-emmc cm5io', 'armbian-keep tspi3m']);
    expect(g.closed).toEqual([{ fn: 'windows-emmc', board: 'tspi3m', reason }]);
    // Test builds try what is closed, and Linux and macOS do not use this way.
    expect(maskromOff('win32', 'windows-emmc', 'tspi3m', 'build', g.open)).toBe(false);
    expect(maskromOff('linux', 'windows-emmc', 'tspi3m', null, g.open)).toBe(false);
    expect(WINDOWS_OPEN['windows-emmc']).toEqual(['tspi3m']);
  });
  it('closes it only up to the version that has the fix', () => {
    const raw = { open: {}, closed: [{ ...closing, fixedIn: '0.4.10' }] };
    expect(isOpen(windowsGate(raw, '0.4.9'))).toEqual(['armbian-keep tspi3m']);
    expect(isOpen(windowsGate(raw, '0.4.10'))).toEqual(BUILT_IN);
    expect(isOpen(windowsGate({ open: {}, closed: [{ ...closing, fixedIn: 'soon' }] }, '9.0.0'))).toEqual(['armbian-keep tspi3m']);
  });
  it('ignores names it does not know, and what is no list', () => {
    const raw = { open: { erase: ['tspi3m'], firmware: ['tspi99', 5, null], constructor: ['tspi3m'], upgrade: 'tspi3m' },
      closed: [{ ...closing, function: 'erase' }, { ...closing, board: 'tspi99' }, null, 7], later: true };
    const g = windowsGate(raw, VERSION);
    expect(isOpen(g)).toEqual(BUILT_IN);
    expect(g.closed).toEqual([]);
    for (const x of [null, undefined, [], 'x', 3, {}, { open: [], closed: {} }]) expect(windowsGate(x, VERSION), JSON.stringify(x)).toEqual(BUILT_IN_GATE);
  });
  it('shows a reason as one line of limited length, and closes without one too', () => {
    const of = (r: unknown) => windowsGate({ closed: [{ ...closing, reason: r }] }, VERSION).closed[0].reason;
    expect(of({ en: 'a\n\u202eb\u0000c', 'zh-CN': '字'.repeat(500) })).toEqual({ en: 'a b c', 'zh-CN': '字'.repeat(160) });
    expect(of({ en: 'only this' })).toEqual({ en: 'only this', 'zh-CN': 'only this' });
    for (const r of [undefined, 'text', { en: 5 }, { en: ' ' }]) expect(of(r)).toBeNull();
  });
  it('comes from a file without mistakes', () => {
    expect(gateProblems(JSON.parse(readFileSync(join(__dirname, '../catalog/windows-maskrom.json'), 'utf8')))).toEqual([]);
    expect(gateProblems({ open: { firmware: ['cm5io'] }, closed: [{ ...closing, fixedIn: '0.4.2' }] })).toEqual([]);
    const bad = [{}, { open: { firmwre: ['cm5io'] }, closed: [] }, { open: { firmware: ['cm5-io'] }, closed: [] }, { open: { firmware: 'cm5io' }, closed: [] }, { open: {}, closed: [{ ...closing, board: 'x' }] },
      { open: {}, closed: [{ ...closing, function: 'x' }] }, { open: {}, closed: [{ ...closing, reason: { en: 'only' } }] }, { open: {}, closed: [{ ...closing, fixedin: '0.4.2' }] },
      { open: {}, closed: [{ ...closing, reason: { ...reason, en: 'x'.repeat(161) } }] }];
    for (const x of bad) expect(gateProblems(x), JSON.stringify(x)).not.toEqual([]);
  });
});

describe('the catalog that carries it', () => {
  const repo = 'gahingwoo/edk2-rk3576';
  const api = `https://api.github.com/repos/${repo}/releases?per_page=50`;
  const list = [{ tag_name: '0.6.2', name: '0.6.2', draft: false, prerelease: false, html_url: '', assets: [] }];
  const windowsMaskrom = { open: { firmware: ['tspi3m'] }, closed: [closing] };
  const catalog = (more: object) => ({ format: CATALOG_FORMAT, made: '2026-12-23T00:00:00Z', lists: { [repo]: list }, files: {}, ...more });
  const store = (): Store => { const m = new Map<string, Saved>(); return { get: (u) => m.get(u) ?? null, set: (u, s) => { m.set(u, s); } }; };
  const net = (body: unknown) => async (url: string) => { if (url !== CATALOG_URL || body === null) throw new Error(`no network for ${url}`); return new Response(JSON.stringify(body)); };
  const now = () => new Date('2026-12-23T01:00:00Z');

  it('gives the list to the app, from an old catalog too', async () => {
    expect((await releaseSource(net(catalog({ windowsMaskrom })), store(), { catalog: true, now }).gate()).windowsMaskrom).toEqual(windowsMaskrom);
    expect((await releaseSource(net(catalog({ windowsMaskrom })), store(), { catalog: true, now: () => new Date('2027-03-01T00:00:00Z') }).gate()).windowsMaskrom).toEqual(windowsMaskrom);
  });
  it('gives nothing when it is missing or older than this list: the built-in list counts', async () => {
    for (const s of [releaseSource(net(null), store(), { catalog: true, now }), releaseSource(net(catalog({})), store(), { catalog: true, now }), releaseSource(net(catalog({ windowsMaskrom })), store(), { now })]) {
      const raw = (await s.gate()).windowsMaskrom;
      expect(raw).toBeUndefined();
      expect(windowsGate(raw, VERSION)).toEqual(BUILT_IN_GATE);
    }
  });
  it('is read by 0.4.0 as before', async () => {
    const s = releaseSource040(net(catalog({ windowsMaskrom })), store(), { catalog: true, now });
    expect(await (await s.fetch(api)).json()).toEqual(list);
    expect(s.state(repo)).toEqual({ saved: null, fault: null });
  });
});
