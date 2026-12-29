// "Update drivers" of the page "Repair Windows": the package goes onto the EFI partition, Windows gets one service for
// its next start, and all of it can be taken back. What Windows makes of it: scripts/repair-windows-ci.ps1.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { Esp } from '../src/repair/esp';
import { apply, fill, type DiskIo } from '../src/repair/patch';
import { backwards, decodeKept, encodeKept } from '../src/repair/copy';
import { TASK_SERVICE } from '../src/repair/boot-task';
import { Ntfs } from '../src/repair/ntfs';
import { ESP_SCRIPT, ESP_ZIP, readVersion, updateCommand, updateScript, UPDATE_ROOM } from '../src/repair/update-task';
import { BoardWindows, Refused, type Action } from '../src/repair/windows';
import { MESSAGES } from '../src/renderer/messages';
import { feature, featureGate } from '../src/shared/features';
import { checkWholePackage, driverStamp } from '../src/woa/driver-package';
import { buildGpt, randomGuid, SECTOR, TYPE_BASIC_DATA, TYPE_ESP } from '../src/woa/gpt';
import { CONFIGURE } from '../src/woa/stage-scripts';
import { WOA_BOARDS } from '../src/woa/boards';
import { Hive } from '../src/woa/regf';
import { openPage, type Opened } from './page-harness';
import { tmpdir } from 'node:os';
import { removeTemp } from './temp';

const has = (x: string, a: string[]) => { const r = spawnSync(x, a); return r.error === undefined && r.status !== null; };
const tools = has('mkfs.vfat', ['--help']) && has('mcopy', ['--version']) && has('fsck.fat', ['--help']);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const noise = (n: number, seed = 1) => { const b = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; b[i] = x >>> 16; } return b; };

const NTFS = new Uint8Array(gunzipSync(readFileSync(new URL('./fixtures/ntfs/windows.ntfs.gz', import.meta.url))));
const ESP_MB = 36, ESP_AT = 2048 * SECTOR, WIN_AT = ESP_AT + (ESP_MB << 20);
let volume: Uint8Array | null = null;
/** One folder for all: a volume of 36 MB for each look would fill the disk. */
let folder = '';
const dir = () => (folder ||= mkdtempSync(join(tmpdir(), 'repair-update-')));
afterAll(() => { if (folder) removeTemp(folder); });
/** An EFI partition as Windows leaves it. */
function esp(): Uint8Array {
  if (volume) return volume.slice();
  const t = dir(), img = join(t, 'esp.img');
  writeFileSync(img, new Uint8Array(ESP_MB << 20));
  execFileSync('mkfs.vfat', ['-F', '32', '-s', '1', '-n', 'SYSTEM', img]);
  mkdirSync(join(t, 'EFI/Microsoft/Boot/Fonts'), { recursive: true }); mkdirSync(join(t, 'EFI/Boot'));
  writeFileSync(join(t, 'EFI/Microsoft/Boot/BCD'), noise(32768)); writeFileSync(join(t, 'EFI/Boot/bootaa64.efi'), noise(1_500_001));
  writeFileSync(join(t, 'EFI/Microsoft/Boot/Fonts/a font with a long name.ttf'), noise(70_000));
  execFileSync('mcopy', ['-s', '-i', img, join(t, 'EFI'), '::/'], { env: { ...process.env, MTOOLS_SKIP_CHECK: '1' } });
  volume = new Uint8Array(readFileSync(img));
  return volume.slice();
}
function disk(o: { esp?: Uint8Array | null; roomy?: boolean } = {}) {
  const e = o.esp === undefined ? esp() : o.esp, b = new Uint8Array(WIN_AT + NTFS.length + (1 << 20)), guid = (x: number) => randomGuid((n) => new Uint8Array(n).fill(x));
  const g = buildGpt({ diskSectors: b.length / SECTOR, diskGuid: guid(7), keep: null, parts: [
    ...(e ? [{ type: TYPE_ESP, guid: guid(8), name: 'EFI', firstLba: 2048, lastLba: WIN_AT / SECTOR - 1 }] : []),
    { type: TYPE_BASIC_DATA, guid: guid(9), name: 'Windows', firstLba: WIN_AT / SECTOR, lastLba: WIN_AT / SECTOR + NTFS.length / SECTOR - 1 }] as never }) as unknown as { primary: Uint8Array };
  b.set(g.primary); if (e) b.set(e, ESP_AT); b.set(NTFS, WIN_AT);
  const writes: Array<{ at: number; bytes: number }> = [];
  const io: DiskIo & { fail?: number } = {
    read: async (at, n) => { if (at % 512 || n % 512) throw new Error('not whole sectors'); return b.slice(at, at + n); },
    write: async (at, d) => { if (at % 512 || d.length % 512) throw new Error('not whole sectors'); if (io.fail === writes.length) { io.fail = undefined; throw new Error('pulled'); } writes.push({ at, bytes: d.length }); b.set(d, at); },
    flush: async () => {},
  };
  return { b, io, writes };
}
/** The files of the EFI partition on this disk, by the system's own tools. */
function look(b: Uint8Array): { ok: boolean; said: string; file(name: string): Uint8Array | null } {
  const t = dir(), img = join(t, 'esp.img'), out = join(t, 'out');
  writeFileSync(img, b.subarray(ESP_AT, WIN_AT));
  const r = spawnSync('fsck.fat', ['-n', '-v', img], { encoding: 'utf8' });
  return { ok: r.status === 0, said: r.stdout, file: (name) => {
    rmSync(out, { force: true });
    spawnSync('mcopy', ['-n', '-i', img, `::/${name}`, out], { env: { ...process.env, MTOOLS_SKIP_CHECK: '1' } });
    return existsSync(out) ? new Uint8Array(readFileSync(out)) : null;
  } };
}
const quiet = () => {};
/** The made-up Windows partition has 16 MB: room is what this test says it is. */
async function windows(io: DiskIo, free = 4 * UPDATE_ROOM): Promise<BoardWindows> { const w = await BoardWindows.open(io, quiet); w.vol.free = async () => free; return w; }
const refusal = async (p: Promise<unknown>) => p.then(() => 'no refusal', (e) => (e instanceof Refused ? e.reason : String(e)));
const services = async (io: DiskIo) => { const v = await Ntfs.open(io.read, WIN_AT, NTFS.length), h = new Hive(await v.read((await v.file('Windows\\System32\\config\\SYSTEM'))!)); return (s: string, n: string) => h.value(`ControlSet001\\Services\\${s}`, n)?.data ?? null; };
const ZIP = noise(3_000_123, 5);
const update = (o: Partial<Extract<Action, { do: 'update' }>> = {}): Action => ({ do: 'update', board: 'tspi3m', label: '0.9.3', zip: ZIP, noGraphics: false, ...o });

describe.skipIf(!tools)('the EFI partition', () => {
  it('takes new files into free clusters, and loses nothing of what is there', async () => {
    const d = disk(), before = d.b.slice(), e = await Esp.open(d.io.read, ESP_AT, ESP_MB << 20);
    expect([e.has('EFI/Microsoft/Boot/BCD'), e.has('efi/microsoft/boot/fonts/A FONT with a long name.ttf'), e.has('EFI/Microsoft/Boot/bcd2')]).toEqual([true, true, false]);
    const small = noise(700, 3), p = (await e.put([{ name: ESP_SCRIPT, data: small }, { name: ESP_ZIP, data: ZIP }]))!;
    // What goes first touches nothing that a file has: cut off here, the partition is as it was.
    await fill(d.io, p.fresh);
    const cut = look(d.b);
    expect([cut.ok, cut.file(ESP_ZIP)]).toEqual([true, null]);
    expect(cut.file('EFI/Boot/bootaa64.efi')).toEqual(noise(1_500_001));
    await apply(d.io, p.pieces);
    const now = look(d.b);
    expect(now.said).not.toMatch(/differ|Reclaim|lost/i);
    expect(now.ok).toBe(true);
    expect([sha(now.file(ESP_ZIP)!), sha(now.file(ESP_SCRIPT)!), sha(now.file('EFI/Microsoft/Boot/BCD')!)]).toEqual([sha(ZIP), sha(small), sha(noise(32768))]);
    // A second one takes the place of the first; then both go.
    const other = noise(5000, 9), again = await Esp.open(d.io.read, ESP_AT, ESP_MB << 20), room = again.free();
    const q = (await again.put([{ name: ESP_ZIP, data: other }]))!;
    await fill(d.io, q.fresh); await apply(d.io, q.pieces);
    expect(sha(look(d.b).file(ESP_ZIP)!)).toBe(sha(other));
    const third = await Esp.open(d.io.read, ESP_AT, ESP_MB << 20);
    expect(third.free()).toBeGreaterThan(room);
    const gone = (await third.put([], [ESP_ZIP, ESP_SCRIPT]))!;
    expect(gone.fresh).toEqual([]);
    await apply(d.io, gone.pieces);
    const end = look(d.b);
    expect([end.ok, end.file(ESP_ZIP), end.file(ESP_SCRIPT)]).toEqual([true, null, null]);
    await apply(d.io, backwards(gone.pieces)); await apply(d.io, backwards(q.pieces)); await apply(d.io, backwards(p.pieces));
    // The lists and the names are as before; only free clusters hold something else.
    expect(look(d.b).ok).toBe(true);
    expect((await Esp.open(d.io.read, ESP_AT, ESP_MB << 20)).free()).toBe((await Esp.open(async (at, n) => before.slice(at, at + n), ESP_AT, ESP_MB << 20)).free());
  });
  it('is left alone when its lists do not fit together, and when it is full', async () => {
    const fat = ESP_AT + 32 * SECTOR, open = (d: ReturnType<typeof disk>) => Esp.open(d.io.read, ESP_AT, ESP_MB << 20).then(() => 'opened', (e: Error) => e.message);
    const one = disk(); one.b[fat + 400] ^= 1;
    expect(await open(one)).toContain('its two lists are not the same');
    // A folder's cluster that the list calls free.
    const v = new DataView(one.b.buffer), size = v.getUint32(ESP_AT + 36, true) * SECTOR, two = disk();
    for (const k of [0, 1]) new DataView(two.b.buffer).setUint32(fat + k * size + 3 * 4, 0, true);
    expect(await open(two)).toContain('a list of clusters');
    const w = await windows(two.io);
    expect(await refusal(w.change(update()))).toBe('esp-odd');
    const full = await windows(disk().io);
    expect(await refusal(full.change(update({ zip: new Uint8Array(ESP_MB << 20).fill(1) })))).toBe('esp-full');
    expect(await refusal((await windows(disk({ esp: null }).io)).change(update()))).toBe('no-esp');
  });
});

describe.skipIf(!tools)('update drivers', () => {
  it('puts the package there, one service, and turns the graphics driver off only when asked to', async () => {
    const d = disk();
    let w = await windows(d.io);
    const c = await w.change(update());
    expect(d.writes).toEqual([]);
    const steps: number[] = [];
    w = await w.write(c, (done, total) => { steps.push(done / total); });
    expect(steps.at(-1)).toBe(1);
    const at = look(d.b), script = at.file(ESP_SCRIPT)!, text = new TextDecoder().decode(script);
    expect([at.ok, sha(at.file(ESP_ZIP)!)]).toEqual([true, sha(ZIP)]);
    expect(text).toContain(`$ZipSha = '${sha(ZIP)}'`);
    expect(text).toContain("$Board = 'tspi3m'");
    expect(text).toContain('$Graphics = $false');
    let s = await services(d.io);
    expect([s(TASK_SERVICE, 'Start')![0], s('maliwddm', 'Start')![0]]).toEqual([2, 3]);
    expect(new TextDecoder('utf-16le').decode(s(TASK_SERVICE, 'ImagePath')!)).toBe(`${updateCommand(sha(script))}\0`);
    expect((await w.state()).waiting).toBe(true);
    expect(await refusal(w.change(update()))).toBe('task-waits');
    // Called off: the package goes too.
    w = await w.write(await w.change({ do: 'forget-task' })); w.vol.free = async () => 4 * UPDATE_ROOM;
    expect([(await w.state()).waiting, look(d.b).file(ESP_ZIP)]).toEqual([false, null]);
    await w.write(await w.change(update({ noGraphics: true })));
    s = await services(d.io);
    expect(s('maliwddm', 'Start')![0]).toBe(4);
    expect(new TextDecoder().decode(look(d.b).file(ESP_SCRIPT)!)).toContain('$Graphics = $true');
  });
  it('a graphics driver that is off already comes back with the update', async () => {
    const d = disk();
    let w = await windows(d.io);
    w = await w.write(await w.change({ do: 'driver', service: 'maliwddm', on: false })); w.vol.free = async () => 4 * UPDATE_ROOM;
    await w.write(await w.change(update()));
    expect(new TextDecoder().decode(look(d.b).file(ESP_SCRIPT)!)).toContain('$Graphics = $true');
  });
  it('cut off anywhere it can be taken back from the kept copy, and Windows never looks for a half package', async () => {
    const whole = disk(), c = await (await windows(whole.io)).change(update({ noGraphics: true }));
    const kept = decodeKept(encodeKept({ disk: 'x', what: c.what, pieces: c.pieces }))!, places = c.fresh!.reduce((n, f) => n + Math.ceil(f.data.length / (1 << 20)), 0);
    const d = disk(), clean = d.b.slice(), before = await services(d.io);
    for (let at = places - 2; at < places + c.pieces.length; at++) {
      d.b.set(clean);
      // The cable goes at the write number `at`, and nothing can be put back any more.
      let n = 0;
      const dead: DiskIo = { ...d.io, write: async (o, x) => { if (n++ >= at) throw new Error('gone'); await d.io.write(o, x); } };
      const w = await windows(dead);
      await expect(w.write(c)).rejects.toMatchObject({ restored: at < places });
      // The service is there only when every list and name of the package is. A registry cut off in the middle needs the kept copy.
      const waits = await services(d.io).then((s) => !!s(TASK_SERVICE, 'Start'), () => false).catch(() => false);
      if (waits) expect(sha(look(d.b).file(ESP_ZIP)!)).toBe(sha(ZIP));
      await apply(d.io, backwards(kept.pieces), true);
      const now = look(d.b), t = await services(d.io);
      expect([now.ok, now.file(ESP_ZIP), t(TASK_SERVICE, 'Start'), t('maliwddm', 'Start')]).toEqual([true, null, null, before('maliwddm', 'Start')]);
    }
  });
  it('needs room on the Windows partition', async () => {
    const d = disk();
    expect(await refusal((await windows(d.io, UPDATE_ROOM - 1)).change(update()))).toBe('disk-full');
    const v = await Ntfs.open(d.io.read, WIN_AT, NTFS.length), free = await v.free();
    expect(free).toBeGreaterThan(0); expect(free).toBeLessThan(NTFS.length); expect(free % 4096).toBe(0);
  });
});

describe('what Windows runs', () => {
  it('the service: no quotation mark inside, no variable behind the first %v, and only this script', () => {
    const c = updateCommand('a'.repeat(64)), inner = /^%SystemRoot%\\System32\\cmd\.exe \/d \/c start "" \/b cmd\.exe \/d \/q \/c "([^"]+)"$/.exec(c)?.[1];
    expect(inner).toBeTruthy();
    expect(inner!.slice(inner!.indexOf('%v')).match(/%\w+%/g)).toBeNull();
    // Else what follows the loop is a part of it.
    expect(inner).toContain('(for /f %v in (');
    expect(inner).toContain('run.ps1 %v)) & if not exist');
    expect(c.length).toBeLessThan(2000);
    expect(() => updateCommand('x')).toThrow();
  });
  it('the script is plain ASCII, takes no foreign text, and counts its tries before it does anything', () => {
    const s = updateScript({ board: 'tspi4m', sha256: 'b'.repeat(64), label: "CI build 1'; evil", graphics: true });
    expect(s).toMatch(/^[\x00-\x7f]+$/);
    expect(s).toContain("$Label = 'CI build 1 evil'");
    expect(s.indexOf("Set-Number $Service 'Tries' $tries")).toBeLessThan(s.indexOf('    Expand-Package\r\n    Log'));
    // The service is gone before the restart: it cannot come around again.
    expect(s.lastIndexOf('Complete-Update')).toBeGreaterThan(0);
    expect(s.indexOf('    Complete-Update\r\n    if ($restart)')).toBeLessThan(s.indexOf("'shutdown.exe') /r"));
    expect(() => updateScript({ board: "x' ", sha256: 'b'.repeat(64), label: '', graphics: false })).toThrow();
  });
  it('the version in use is read from what an install and an update write down', () => {
    const sel = { version: '0.9.2', drivers: [], optional: [], firmware: [], files: [] } as never;
    expect(readVersion(driverStamp({ release: '0.9.2', commit: null, file: 'f', sha256: 'c'.repeat(64), selection: sel, board: 'tspi3m' }))).toEqual({ release: '0.9.2', version: '0.9.2', board: 'tspi3m' });
    expect(readVersion('0.9.3\r\n')).toEqual({ release: null, version: '0.9.3', board: null });
    expect(readVersion('something else')).toBeNull();
  });
  it('an install leaves the package for the first start, when it was staged', () => {
    expect(CONFIGURE).toContain('copy /y "%STAGE%\\rk3576-drivers\\package.zip" "W:\\ProgramData\\Maskrom Studio\\driver-package.zip"');
  });
});

describe('the whole package', () => {
  const utf8 = (s: string) => new TextEncoder().encode(s);
  const make = (change: (f: Map<string, Uint8Array>) => void = () => {}) => {
    const f = new Map<string, Uint8Array>();
    const dirs = ['dwcsdhc', 'dwcmshc'];
    f.set('manifest.json', utf8(JSON.stringify({ format: 1, version: '0.9.3', boards: ['tspi3m'], drivers: dirs.map((d) => ({ dir: d, what: d, default: ['tspi3m'], optional: [], os: 'all', builds: [0, 99999], infs: [`${d}.inf`] })) })));
    for (const n of ['install.cmd', 'install-online.ps1', 'VERSION.txt', 'boards/tspi3m.txt']) f.set(n, utf8(n));
    for (const d of dirs) f.set(`drivers/${d}/${d}.inf`, utf8('[Version]\r\nDriverVer = 12/01/2026,1.0.0.0\r\n'));
    f.set('SHA256SUMS.txt', utf8([...f].map(([n, b]) => `${sha(b)}  ${n}`).join('\n')));
    change(f);
    return [...f].map(([n, data]) => ({ path: `rk3576-drivers/${n}`, data }));
  };
  it('is taken when every file is listed and right, for a board it has', () => {
    expect(checkWholePackage(make(), 'tspi3m', 22631)).toBe('0.9.3');
    expect(() => checkWholePackage(make((f) => f.set('install.cmd', utf8('changed'))), 'tspi3m')).toThrow('install.cmd in the driver package does not match');
    expect(() => checkWholePackage(make((f) => f.set('more.cmd', utf8('x'))), 'tspi3m')).toThrow('more.cmd');
    expect(() => checkWholePackage(make((f) => f.delete('install-online.ps1')), 'tspi3m')).toThrow('has no install-online.ps1');
    expect(() => checkWholePackage(make(), 'cm5io')).toThrow('no drivers for this board');
    expect(() => checkWholePackage([...make(), { path: '../x', data: utf8('x') }], 'tspi3m')).toThrow('not its own');
  });
});

describe('the page', () => {
  let p: Opened | null = null;
  afterEach(() => { p?.close(); p = null; });
  const gate = featureGate({ features: { features: [{ feature: 'repair-update-drivers', boards: ['tspi3m'], on: true }] } }, '0.5.2');
  const state = (o: object = {}) => ({ build: '22631.2428', registry: null, sshd: true, waiting: false, package: { version: '0.9.2', release: '0.9.2' }, drivers: [{ id: 'graphics', service: 'maliwddm', on: true, byFile: false, version: null, before: null, kept: null }], ...o });
  async function open(o: { open?: boolean; mode?: 'simple' | 'advanced'; newest?: object; state?: object; lang?: 'en' | 'zh-CN' } = {}) {
    const { releases } = await import('./page-harness'), asked: Array<Record<string, unknown>> = [];
    p = await openPage({ mode: o.mode ?? 'simple', lang: o.lang, api: { releases: async () => ({ ...releases(), ...(o.open === false ? {} : { gate }) }), repairKeep: async () => ({ path: '~/kept/x' }),
      repairNewest: async () => (o.newest ?? { label: '0.9.3', size: 72_808_981 }) as never, repairPackage: async () => ({ label: '0.9.3', zip: new Uint8Array(9) }) } });
    class Pretend {
      onmessage: ((e: { data: unknown }) => void) | null = null; onerror = null;
      say(data: unknown) { setTimeout(() => this.onmessage?.({ data }), 0); }
      postMessage(m: { type: string; ask?: Record<string, unknown> }) {
        if (m.type === 'repair-start') this.say({ type: 'code', code: '123456' });
        if (m.type === 'repair-code') this.say({ type: 'answer', answer: { ok: true, undo: false, state: state(o.state) } });
        if (m.type === 'repair-ask') { asked.push(m.ask!); this.say({ type: 'keep', files: [], notes: [] }); }
        if (m.type === 'repair-kept') this.say({ type: 'answer', answer: { ok: true, undo: true, state: state({ waiting: true }) } });
      }
      terminate() {}
    }
    const { MessageChannel } = await import('node:worker_threads');
    Object.assign(p.win, { Worker: Pretend, MessageChannel });
    await p.click('#help-toggle'); await p.click('#help-repair'); await p.click('#repair-connect');
    await p.until(() => p!.$('#repair-code'), 'the number'); await p.click('#repair-code-same');
    await p.until(() => p!.$('#repair-logs'), 'the things to do');
    return { p, asked };
  }
  const usable = (sel: string) => { const b = p!.$(sel) as HTMLButtonElement | null; return !!b && !b.disabled; };

  it('has nothing of it until it is opened', async () => {
    await open({ open: false });
    expect(p!.$('#repair-update')).toBeNull();
    expect(p!.calls.some(([n]) => n === 'repairNewest')).toBe(false);
    for (const b of WOA_BOARDS) for (const platform of ['linux', 'darwin', 'win32']) expect(feature('repair-update-drivers', b.id, { platform }).state).toMatch(/hidden|none/);
  });
  it.each(['simple', 'advanced'] as const)('says both versions and sends the package with the choice, in %s mode', async (mode) => {
    const { asked } = await open({ mode });
    await p!.until(() => usable('#repair-update-go'), 'the newest version');
    expect(p!.$('#repair-update-versions')!.textContent).toMatch(/0\.9\.2.*0\.9\.3/);
    expect(p!.$('#repair-update-go')!.textContent).toBe(MESSAGES['repair.update.go'].en);
    expect((p!.$('#repair-update-plain') as HTMLInputElement).checked).toBe(false);
    await p!.click('#repair-update-plain');
    await p!.click('#repair-update-go');
    await p!.until(() => /~\/kept\/x/.test(p!.text()), 'the end');
    expect(asked).toEqual([{ do: 'update', label: '0.9.3', zip: new Uint8Array(9), noGraphics: true }]);
    expect(p!.calls.find(([n]) => n === 'repairPackage')![1]).toEqual(['release', 'tspi3m', 22631]);
    // One thing at a time, until Windows has started.
    expect(usable('#repair-update-go')).toBe(false);
    expect(p!.$('#repair-undo')).not.toBeNull();
  });
  it('up to date: said, and it can be installed again; without the lists a file can still be used', async () => {
    await open({ state: { package: { version: '0.9.3', release: '0.9.3' } } });
    await p!.until(() => usable('#repair-update-go'), 'the newest version');
    expect(p!.text()).toContain(MESSAGES['repair.update.same'].en);
    expect(p!.$('#repair-update-go')!.textContent).toBe(MESSAGES['repair.update.again'].en);
    p!.close();
    await open({ newest: { error: 'No network.' }, state: { package: null } });
    await p!.until(() => p!.text().includes('No network.'), 'why');
    expect([usable('#repair-update-go'), usable('#repair-update-file')]).toEqual([false, true]);
  });
  it('is not offered for a registry that cannot be changed', async () => {
    await open({ state: { registry: 'registry' } });
    expect(p!.$('#repair-update')).toBeNull();
  });
});
