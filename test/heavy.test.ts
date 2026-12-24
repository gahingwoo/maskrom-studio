// Work that would freeze the window: it runs on a thread of its own (main/heavy.ts), and the 450 MB of files for an
// install go to who writes them without one message or one text that holds them all (main/extras-store.ts).
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readExtras } from '../src/helper/board-write';
import { dropExtras, extraAt, holdExtras, packExtras } from '../src/main/extras-store';
import { heavy, watchLoop } from '../src/main/heavy';
import { zip } from '../src/repair/zip-write';

const dir = mkdtempSync(join(tmpdir(), 'heavy-'));
const worker = join(dir, 'heavy-worker.js');
beforeAll(async () => { await build({ entryPoints: [join(__dirname, '../src/main/heavy-worker.ts')], bundle: true, platform: 'node', target: 'node22', format: 'cjs', external: ['drivelist', 'etcher-sdk'], outfile: worker, logLevel: 'error' }); }, 120_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const data = (n: number, x: number) => new Uint8Array(n).fill(x);

describe('a thread for the heavy work', () => {
  it('unpacks, and says what is wrong; the thread that asks goes on meanwhile', async () => {
    const file = join(dir, 'a.zip');
    writeFileSync(file, await zip([{ path: 'a/one.sys', data: data(40 << 20, 1) }, { path: 'two.inf', data: data(9, 2) }]));
    let beats = 0;
    const id = setInterval(() => { beats++; }, 5);
    const r = await heavy('unzip', { zip: file }, worker);
    clearInterval(id);
    expect(r.map((x) => [x.path, x.data.length, x.data[0]])).toEqual([['a/one.sys', 40 << 20, 1], ['two.inf', 9, 2]]);
    expect(beats, 'the event loop turned').toBeGreaterThan(3);
    writeFileSync(file, 'no zip');
    await expect(heavy('unzip', { zip: file }, worker)).rejects.toThrow('not a zip file');
    await expect(heavy('inspect', { path: file, soc: 'RK3576' }, worker)).rejects.toThrow();
    await expect(heavy('inspect', { path: join(dir, 'gone.iso'), soc: 'RK3576' }, worker)).rejects.toThrow(/ENOENT/);
  }, 60_000);
  it('the main process has none of it itself', () => {
    const main = readFileSync(join(__dirname, '../src/main/main.ts'), 'utf8');
    expect(main).not.toMatch(/inspectWindowsImage\(|selectPackage\(/);
    // One small archive with a pinned size stays (third-party-drivers.ts).
    expect(main.match(/[^.\w]unzip\(/g)?.length).toBe(1);
    expect(main).not.toMatch(/toString\('base64'\)/);
  });
  it('a loop that did not turn for a second is in the log, a short stop is not', async () => {
    const lines: string[] = [];
    let at = 0;
    const stop = watchLoop((l) => lines.push(l), { every: 5, now: () => at });
    const turn = async (ms: number) => { at += ms; const n = at; await new Promise((r) => { setTimeout(r, 30); }); return n; };
    await turn(900);
    expect(lines).toEqual([]);
    await turn(4005);
    stop();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/did not answer for 4\.0 s/);
  });
});

describe('the files of an install', () => {
  const files = [{ path: 'rk3576-drivers/a.sys', data: data(3 << 20, 7) }, { path: 'empty', data: data(0, 0) }, { path: 'b', data: data(5, 9) }];
  const read = async (name: string) => { const x = extraAt(name); if (!x) return null; const out: Buffer[] = []; for await (const c of x.body) out.push(Buffer.from(c as Uint8Array)); return Buffer.concat(out); };
  it('are read one by one under a token, until it is given back or another job takes the place', async () => {
    const a = holdExtras(files);
    expect(a.files.map((f) => [f.path, f.size])).toEqual(files.map((f) => [f.path, f.data.length]));
    const name = (url: string) => url.replace('app://local/extras/', '');
    for (const [i, f] of a.files.entries()) expect(Buffer.compare((await read(name(f.url)))!, Buffer.from(files[i].data))).toBe(0);
    expect(extraAt(`${a.token}/3`)).toBeNull();
    expect(extraAt(`${'0'.repeat(32)}/0`)).toBeNull();
    const b = holdExtras(files);
    expect(extraAt(`${a.token}/0`)).toBeNull();
    dropExtras(a.token);
    expect(extraAt(`${b.token}/0`)).not.toBeNull();
    dropExtras(b.token);
    expect(extraAt(`${b.token}/0`)).toBeNull();
  });
  it('go to the writer in one file, which takes no other one', async () => {
    const x = await packExtras(files, join(dir, 'extras.bin'));
    expect(JSON.stringify(x).length, 'the job stays small').toBeLessThan(600);
    const back = readExtras(x);
    expect(back.map((f) => f.path)).toEqual(files.map((f) => f.path));
    for (const [i, f] of back.entries()) expect(Buffer.compare(Buffer.from(f.data), Buffer.from(files[i].data))).toBe(0);
    const bytes = readFileSync(x.file);
    bytes[100] ^= 1;
    writeFileSync(x.file, bytes);
    expect(() => readExtras(x)).toThrow('not the ones the app prepared');
    writeFileSync(x.file, bytes.subarray(1));
    expect(() => readExtras(x)).toThrow('not the ones the app prepared');
    expect(readExtras({ file: 'nowhere', sha256: '', list: [] })).toEqual([]);
  });
});
