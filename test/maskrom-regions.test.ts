// The staged install's MaskROM writes through the real rkdeveloptool WASM,
// against the pretend board of fake-rockchip.ts.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FakeBoard } from './fake-rockchip';
import { syntheticLoader } from './synthetic-loader';
import { createRunner } from '../src/maskrom/runner';
import { writeRegions, type RegionHooks, type RegionJob } from '../src/woa/maskrom-regions';
import { BUSY, NOT_WINUSB, SILENT } from '../src/woa/maskrom-regions';
import { probeBoard } from '../src/shared/usb-probe';
import { bytesSource } from '../src/woa/pieces';
import { firmwareTargets, woaBoard } from '../src/woa/boards';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { spiImage, store } from './edk2-fixture';

const WASM_DIR = new URL('../vendor/rkdeveloptool-wasm/', import.meta.url);
const haveWasm = existsSync(new URL('rkdeveloptool.wasm', WASM_DIR));
const loader = syntheticLoader();
const MiB = 1024 * 1024;

async function setup(board: FakeBoard) {
  Object.defineProperty(globalThis.navigator, 'usb', { value: board.usb(), configurable: true });
  const mod = await import(pathToFileURL(new URL('rkdeveloptool.js', WASM_DIR).pathname).href);
  return createRunner(mod.default, { log: () => {}, wasmBinary: readFileSync(new URL('rkdeveloptool.wasm', WASM_DIR)) });
}

const hooks = (stages: string[]): RegionHooks => ({
  stage: (s) => stages.push(s), progress: () => {}, log: () => {},
  sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 200))), cancelled: () => false,
});

const fill = (n: number, v: number) => new Uint8Array(n).fill(v);

describe.skipIf(!haveWasm)('regions over MaskROM', () => {
  it('reads the partition table, writes every region at its sector, checks samples and resets', async () => {
    const board = new FakeBoard({ storages: { 1: 256 * MiB }, defaultStorage: 1 });
    board.storages.get(1)!.write(0, fill(34 * 512, 0x11));
    const runner = await setup(board);
    const stages: string[] = [];
    let seenHead: Uint8Array | null = null;
    const job: RegionJob = {
      loader, readHead: true, spotCheck: true, resetAfter: true, reconnectTimeout: 5000,
      async plan(p) {
        seenHead = p.head;
        expect(p.capacity).toBe(256 * MiB);
        return { summary: 'two regions', regions: [
          { lba: 100 * 2048, source: bytesSource(fill(3 * MiB, 0x22)), label: 'data' },
          { lba: 0, source: bytesSource(fill(34 * 512, 0x33)), label: 'partition table' },
        ] };
      },
      confirm: async (s) => s === 'two regions',
    };
    const res = await writeRegions(runner, job, hooks(stages));
    expect(res).toMatchObject({ ok: true, written: 3 * MiB + 34 * 512 });
    expect(seenHead!.every((b) => b === 0x11)).toBe(true);
    expect(board.storages.get(1)!.read(100 * MiB, 3 * MiB).every((b) => b === 0x22)).toBe(true);
    expect(board.storages.get(1)!.read(0, 34 * 512).every((b) => b === 0x33)).toBe(true);
    expect(stages).toEqual(['detect', 'loader', 'reconnect', 'probe', 'confirm', 'write', 'check', 'reset']);
    if (res.ok) expect(res.checks).toMatchObject({ matched: res.checks!.samples, filler: 0 });
    expect(board.resets).toBe(1);
  });

  it('writes nothing when the user does not confirm', async () => {
    const board = new FakeBoard({ storages: { 1: 64 * MiB }, defaultStorage: 1 });
    const runner = await setup(board);
    const res = await writeRegions(runner, {
      loader, readHead: false, spotCheck: false, resetAfter: false, reconnectTimeout: 5000,
      plan: async () => ({ summary: null, regions: [{ lba: 2048, source: bytesSource(fill(MiB, 9)), label: 'x' }] }),
      confirm: async () => false,
    }, hooks([]));
    expect(res).toMatchObject({ ok: false, written: 0 });
    expect(board.storages.get(1)!.read(MiB, MiB).every((b) => b === 0)).toBe(true);
  });

  it('counts 0xCC filler past 32 MiB as unknown, not as a failed write', async () => {
    const board = new FakeBoard({ storages: { 1: 256 * MiB }, defaultStorage: 1, fillerFrom: 32 * MiB });
    const runner = await setup(board);
    const res = await writeRegions(runner, {
      loader, readHead: false, spotCheck: true, resetAfter: false, reconnectTimeout: 5000,
      plan: async () => ({ summary: null, regions: [{ lba: 200 * 2048, source: bytesSource(fill(MiB, 5)), label: 'image' }] }),
      confirm: async () => true,
    }, hooks([]));
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.checks).toMatchObject({ matched: 0, filler: 3 });
  });

  it('refuses a region past the end of the storage before writing', async () => {
    const board = new FakeBoard({ storages: { 1: 64 * MiB }, defaultStorage: 1 });
    const runner = await setup(board);
    const res = await writeRegions(runner, {
      loader, readHead: false, spotCheck: false, resetAfter: false, reconnectTimeout: 5000,
      plan: async () => ({ summary: null, regions: [{ lba: 64 * 2048 - 1, source: bytesSource(fill(4096, 1)), label: 'tail' }] }),
      confirm: async () => true,
    }, hooks([]));
    expect(res).toMatchObject({ ok: false, reason: expect.stringMatching(/does not fit/) });
  });

  // The ROCK 4D: the SPI NOR (cs 9) is chosen even when the loader starts on
  // another storage (a UFS module), and "keep the settings" leaves them alone.
  const rock4d = woaBoard('rock4d')!;
  const spiJob = (targetId: string, image: Uint8Array): RegionJob => ({
    loader, readHead: false, spotCheck: false, resetAfter: false, reconnectTimeout: 5000,
    storage: { code: 9, label: 'SPI NOR flash' }, checkHeadBytes: 16 * MiB,
    plan: (p) => firmwareRegions(rock4d, firmwareTargets(rock4d).find((t) => t.id === targetId)!, bytesSource(image), p),
    confirm: async () => true,
  });

  it('selects the SPI NOR and keeps the UEFI settings there', async () => {
    const board = new FakeBoard({ storages: { 1: 128 * MiB, 9: 16 * MiB }, defaultStorage: 1 });
    const old = spiImage({ version: '0.4.1', settings: store() });
    board.storages.get(9)!.write(0, old);
    board.storages.get(1)!.write(0, fill(MiB, 0x77));
    const runner = await setup(board);
    const next = spiImage({ version: '0.4.2' });
    const res = await writeRegions(runner, spiJob('uefi-keep', next), hooks([]));
    expect(res).toMatchObject({ ok: true, written: 32256 * 512 });
    const spi = board.storages.get(9)!.read(0, 16 * MiB);
    expect(Buffer.compare(Buffer.from(spi.subarray(0, 32256 * 512)), Buffer.from(next.subarray(0, 32256 * 512)))).toBe(0);
    expect(Buffer.compare(Buffer.from(spi.subarray(32256 * 512)), Buffer.from(old.subarray(32256 * 512)))).toBe(0);
    // The other storage was never written.
    expect(board.storages.get(1)!.read(0, MiB).every((b) => b === 0x77)).toBe(true);
    expect(board.storages.get(1)!.read(MiB, MiB).every((b) => b === 0)).toBe(true);
  });

  it('writes nothing when the loader cannot select a 16 MiB SPI NOR', async () => {
    const board = new FakeBoard({ storages: { 1: 128 * MiB }, defaultStorage: 1 });
    const runner = await setup(board);
    const res = await writeRegions(runner, spiJob('uefi', spiImage()), hooks([]));
    expect(res).toMatchObject({ ok: false, written: 0, reason: expect.stringMatching(/not the Radxa ROCK 4D's 16\.0 MiB SPI NOR/) });
    expect(board.storages.get(1)!.read(0, MiB).every((b) => b === 0)).toBe(true);
  });
});

describe.skipIf(!haveWasm)('a board Windows lists and rkdeveloptool does not', () => {
  const job = (more: Partial<RegionJob> = {}): RegionJob => ({
    loader, readHead: false, spotCheck: false, resetAfter: false, reconnectTimeout: 1500,
    plan: async () => ({ summary: null, regions: [{ lba: 64, source: bytesSource(fill(MiB, 0x22)), label: 'data' }] }),
    confirm: async () => true, ...more,
  });
  const opts = { storages: { 1: 64 * MiB }, defaultStorage: 1 };
  const withProbe = (board: FakeBoard, log: string[], driver?: () => Promise<string | null>): RegionHooks => ({
    ...hooks([]), log: (l) => log.push(l), probe: () => probeBoard(board.usb() as never), ...(driver ? { driver } : {}),
  });

  it('names a board that cannot be read, with the failing step in the log', async () => {
    const board = new FakeBoard({ ...opts, silent: Infinity });
    const log: string[] = [];
    const res = await writeRegions(await setup(board), job(), withProbe(board, log));
    expect(res).toMatchObject({ ok: false, reason: SILENT, written: 0 });
    expect(log.join('\n')).toMatch(/reading the device descriptor failed after \d+ ms \(NetworkError/);
    expect(board.loaderBytes).toBe(0);
  });
  it('is not stuck on one open() that failed', async () => {
    const board = new FakeBoard({ ...opts, openFails: 1 });
    expect(await writeRegions(await setup(board), job(), withProbe(board, []))).toMatchObject({ ok: true, written: MiB });
  });
  it('names another program', async () => {
    const board = new FakeBoard({ ...opts, silent: Infinity, taken: true });
    expect(await writeRegions(await setup(board), job(), withProbe(board, []))).toMatchObject({ ok: false, reason: BUSY });
  });
  it('looks again when the first read fails, and goes on', async () => {
    const board = new FakeBoard({ ...opts, silent: 1 });
    expect(await writeRegions(await setup(board), job(), withProbe(board, []))).toMatchObject({ ok: true, written: MiB });
  });
  it('names the driver when the board is not on WebUSB at all, and nothing when Windows has no board', async () => {
    const board = new FakeBoard(opts);
    board.devices = [];
    const run = async (d: string | null) => (await writeRegions(await setup(board), job(), withProbe(board, [], async () => d)) as { reason: string }).reason;
    expect(await run('rockusb')).toBe(`The board is connected, but Windows uses the rockusb driver for it. ${NOT_WINUSB}`);
    expect(await run('')).toBe(`The board is connected, but Windows has no driver for it. ${NOT_WINUSB}`);
    expect(await run(null)).toBe('No board in MaskROM mode was found.');
  });

  it('stops at once when the board comes back on another driver; the next run goes on without the loader', async () => {
    const board = new FakeBoard({ ...opts, stayAway: true });
    const runner = await setup(board);
    const answers: Array<string | null> = [null, ''];
    let asked = 0;
    const res = await writeRegions(runner, job({ reconnectTimeout: 20000 }), withProbe(board, [], async () => (asked < answers.length ? answers[asked++] : (asked++, 'rockusb'))));
    expect(res).toMatchObject({ ok: false, reason: expect.stringContaining('uses the rockusb driver') });
    expect(asked).toBe(3);
    const sent = board.loaderBytes;
    board.comeBack();
    const stages: string[] = [];
    expect(await writeRegions(runner, job(), { ...withProbe(board, []), stage: (s) => stages.push(s) })).toMatchObject({ ok: true, written: MiB });
    expect(stages).not.toContain('loader');
    expect(board.loaderBytes).toBe(sent);
  });
  it('waits longer while Windows installs the driver, then says there is none', async () => {
    const board = new FakeBoard({ ...opts, stayAway: true });
    let asked = 0;
    const res = await writeRegions(await setup(board), job({ driverTimeout: 3000 }), withProbe(board, [], async () => { asked++; return ''; }));
    expect(res).toMatchObject({ ok: false, reason: expect.stringContaining('Windows has no driver for it') });
    expect(asked).toBe(6);
  });
  it('still says the board did not come back when nothing else is known', async () => {
    const board = new FakeBoard({ ...opts, stayAway: true });
    expect(await writeRegions(await setup(board), job(), withProbe(board, [], async () => null)))
      .toMatchObject({ ok: false, reason: expect.stringContaining('did not come back after the loader') });
  });
});
