// The checks around a write over MaskROM (maskrom/checked-runner.ts,
// woa/before-write.ts), with the app's write flow: a scripted rkdeveloptool,
// and the real WASM one against a pretend board (skipped without
// vendor/rkdeveloptool-wasm/).
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FakeBoard, type FakeOptions } from './fake-rockchip';
import { syntheticLoader } from './synthetic-loader';
import { checkedRunner, listedPids } from '../src/maskrom/checked-runner';
import { createRunner } from '../src/maskrom/runner';
import type { ByteSink } from '../src/maskrom/rkcore';
import type { Runner } from '../src/maskrom/sequence';
import { keepEmmc, outcome } from '../src/woa/before-write';
import { buildGpt } from '../src/woa/gpt';
import { writeRegions, type RegionHooks, type RegionJob, type RegionResult } from '../src/woa/maskrom-regions';
import { bytesSource } from '../src/woa/pieces';

const MiB = 1 << 20;
const PID = 0x350e;
const SIZE = 256 * MiB;
const fill = (n: number, v: number) => new Uint8Array(n).fill(v);
const hooks: RegionHooks = { stage: () => {}, progress: () => {}, log: () => {}, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 200))), cancelled: () => false };
const job = (more: Partial<RegionJob> = {}): RegionJob => ({
  loader: syntheticLoader(), readHead: true, spotCheck: false, resetAfter: false, reconnectTimeout: 5000,
  plan: async () => ({ summary: null, regions: [{ lba: 0, source: bytesSource(fill(MiB, 0x5a)), label: 'The image' }] }),
  confirm: async () => true, ...more,
});
const DEV = (pid: number, type = 'Maskrom') => `DevNo=1\tVid=0x2207,Pid=0x${pid.toString(16)},LocationID=101\t${type}`;
const INFO = (sectors: number) => ['Flash Info:', `\tFlash Size: ${sectors} Sectors`];

/** A board that answers everything; `on` changes the answer to one command, by how often it was asked. */
function scripted(on: (cmd: string, nth: number) => { code: number; lines: string[]; data?: number } | undefined = () => undefined) {
  const asked: string[] = [];
  const sinks = new Map<string, ByteSink>();
  const r: Runner = {
    async run(args) {
      asked.push(args[0]);
      const own = on(args[0], asked.filter((x) => x === args[0]).length);
      if (args[0] === 'rl' && (own?.code ?? 0) === 0) sinks.get(args[3])!.write(fill(Number(args[2]) * 512, own?.data ?? 0));
      return own ?? { code: 0, lines: args[0] === 'ld' ? [DEV(PID)] : args[0] === 'rfi' ? INFO(SIZE / 512) : [] };
    },
    mountSource: () => 'src', mountSink: (s) => { const p = `sink-${sinks.size}`; sinks.set(p, s); return p; }, writeFile: (n) => n,
  };
  return { asked, run: checkedRunner(r, PID) };
}
const done = async (s: ReturnType<typeof scripted>, more: Partial<RegionJob> = {}) => outcome(await writeRegions(s.run, job(more), hooks), 'eMMC', s.run);

describe('the chosen board only', () => {
  it('reads the USB IDs from ld', () => {
    expect(listedPids([DEV(0x350b), 'DevNo=2\tVid=0x2207,Pid=0x350e,LocationID=102\tLoader'])).toEqual([0x350b, 0x350e]);
    expect(listedPids(['not found any devices!'])).toEqual([]);
  });

  it('refuses another chip, in MaskROM mode or with its loader running, before anything is sent to it', async () => {
    for (const type of ['Maskrom', 'Loader']) {
      const s = scripted((c) => (c === 'ld' ? { code: 0, lines: [DEV(0x350b, type)] } : undefined));
      expect(await done(s)).toEqual({ ok: false, written: 0, reason: 'The connected board has the USB ID 2207:350b, the chosen one 2207:350e. Connect the board you chose. Nothing was written.' });
      expect(s.asked).toEqual(['ld']);
    }
  });

  it('refuses a board that was changed before the first write', async () => {
    const cases: Array<[Parameters<typeof scripted>[0], RegExp]> = [
      [(c, n) => (c === 'rfi' && n === 2 ? { code: 0, lines: INFO(1234) } : undefined), /not the one that was read before \(another storage\)\. Start again\. Nothing was written\.$/],
      [(c, n) => (c === 'ld' && n === 2 ? { code: 0, lines: [DEV(0x350a)] } : undefined), /2207:350a.*Nothing was written\.$/],
      [(c, n) => (c === 'ld' && n === 2 ? { code: 0, lines: [DEV(PID), DEV(PID)] } : undefined), /^More than one Rockchip device.*Nothing was written\.$/],
      // The same model and the same size: only the partition table tells them apart.
      [(c, n) => (c === 'rl' && n === 2 ? { code: 0, lines: [], data: 7 } : undefined), /\(another partition table\)\. Start again\. Nothing was written\.$/],
      [(c, n) => (c === 'rl' && n >= 2 ? { code: 1, lines: [] } : undefined), /^The partition table could not be read again/],
      [(c) => (c === 'rfi' ? { code: 0, lines: ['?'] } : undefined), /^The board did not report the size of its storage\. Nothing was written\.$/],
    ];
    for (const [on, words] of cases) {
      const s = scripted(on);
      const r = await done(s);
      expect(r, String(words)).toMatchObject({ ok: false, reason: expect.stringMatching(words) });
      expect(r).not.toHaveProperty('partly');
      expect(s.asked).not.toContain('wl');
    }
  });

  it('asks once per job, not before every write', async () => {
    const s = scripted();
    expect(await done(s, { before: [{ what: 'Writing the partition table', files: [], args: () => ['gpt', 'x'] }, { what: 'Writing the boot loader', files: [], args: () => ['ul', 'x'] }] })).toMatchObject({ ok: true });
    expect(s.asked).toEqual(['ld', 'rfi', 'rl', 'ld', 'rfi', 'rl', 'gpt', 'ul', 'wl']);
  });
});

describe('what a failed job leaves behind', () => {
  it('is said once a write was sent, and only then', async () => {
    expect(await done(scripted((c) => (c === 'wl' ? { code: 1, lines: [] } : undefined)))).toMatchObject({ ok: false, reason: 'Writing The image failed (rkdeveloptool exit 1).', partly: 'eMMC' });
    const pulled = await done(scripted((c, n) => (c === 'ld' && n >= 2 ? { code: 1, lines: ['not found any devices!'] } : undefined)));
    expect(pulled).toMatchObject({ ok: false, reason: 'The board was disconnected.' });
    expect(pulled).not.toHaveProperty('partly');
    expect(await done(scripted())).not.toHaveProperty('partly');
  });
  it('also for the partition table of an update.img, before any partition', async () => {
    const s = scripted((c) => (c === 'gpt' ? { code: 1, lines: [] } : undefined));
    expect(await done(s, { before: [{ what: 'Writing the partition table', files: [], args: () => ['gpt', 'x'] }] })).toMatchObject({ ok: false, partly: 'eMMC' });
  });
});

const WASM_DIR = new URL('../vendor/rkdeveloptool-wasm/', import.meta.url);
describe.skipIf(!existsSync(new URL('rkdeveloptool.wasm', WASM_DIR)))('through the WASM rkdeveloptool', () => {
  const run = async (o: Partial<FakeOptions>, more: Partial<RegionJob> = {}, prepare: (b: FakeBoard) => void = () => {}): Promise<{ r: RegionResult & { partly?: string }; board: FakeBoard }> => {
    const board = new FakeBoard({ storages: { 1: SIZE }, defaultStorage: 1, ...o });
    prepare(board);
    Object.defineProperty(globalThis.navigator, 'usb', { value: board.usb(), configurable: true });
    const mod = await import(pathToFileURL(new URL('rkdeveloptool.js', WASM_DIR).pathname).href);
    const w = checkedRunner(await createRunner(mod.default, { log: () => {}, wasmBinary: readFileSync(new URL('rkdeveloptool.wasm', WASM_DIR)) }), PID);
    return { r: outcome(await writeRegions(w, job(more), hooks), 'eMMC', w), board };
  };
  const writes = (b: FakeBoard) => b.log.filter((l) => l === 'cmd 0x15').length;

  it('writes the chosen board', async () => {
    const { r, board } = await run({});
    expect(r).toMatchObject({ ok: true, written: MiB });
    expect(board.contents(1, MiB).every((x) => x === 0x5a)).toBe(true);
  });
  it('sends another chip nothing, not even with its loader running', async () => {
    for (const loaderAlreadyRunning of [false, true]) {
      const { r, board } = await run({ productId: 0x350b, loaderAlreadyRunning });
      expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/2207:350b/) });
      expect([board.loaderBytes, writes(board)]).toEqual([0, 0]);
    }
  });
  it('takes no status but 0 for success (packaging/rkdeveloptool-status.patch)', async () => {
    for (const status of [1, 2, 3]) {
      expect((await run({ writeStatus: status })).r, `write status ${status}`).toMatchObject({ ok: false, partly: 'eMMC' });
      expect((await run({ readStatus: status }, { plan: async (p) => { const k = await keepEmmc('tspi3m', p, () => {}); return 'stop' in k ? k : { stop: 'read' }; } })).r, `read status ${status}`)
        .toMatchObject({ ok: false, reason: expect.stringMatching(/^Reading the eMMC failed at sector 0/) });
    }
  });
  it('a board swapped while the confirmation is open, same model and size, is not written', async () => {
    const table = (name: string) => buildGpt({ diskSectors: SIZE / 512, diskGuid: '11111111-2222-3333-4444-555555555555', keep: null, parts: [
      { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '66666666-7777-8888-9999-aaaaaaaaaaaa', firstLba: 16384, lastLba: 60000, name }] }).primary;
    let there!: FakeBoard;
    const { r, board } = await run({}, { confirm: async () => { there.storages.get(1)!.write(0, table('second')); return true; } }, (b) => { there = b; b.storages.get(1)!.write(0, table('first')); });
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/another partition table/) });
    expect(writes(board)).toBe(0);
  });

  const kept = async (times: number) => {
    const seen: unknown[] = [];
    const x = await run({ badRead: { lba: 0, times } }, { plan: async (p) => {
      const k = await keepEmmc('tspi3m', p, () => {});
      if ('stop' in k) return k;
      seen.push(k.lost.table, k.backup.files.map((f) => f.name));
      return { summary: null, regions: [{ lba: 0, source: bytesSource(fill(MiB, 0x5a)), label: 'The image' }] };
    } });
    return { ...x, seen };
  };
  it('a partition table that cannot be read once is read again', async () => {
    const { r, seen } = await kept(1);
    expect(r.ok).toBe(true);
    expect(seen).toEqual(['none', ['gpt-sectors-0-33.bin']]);
  });
  it('and is not taken for an empty eMMC when it cannot be read at all', async () => {
    const { r, seen, board } = await kept(99);
    expect(r).toMatchObject({ ok: false, reason: 'Reading the eMMC failed at sector 0, so what is on it is not known. Nothing was written.' });
    expect([seen, writes(board)]).toEqual([[], 0]);
  });
});
