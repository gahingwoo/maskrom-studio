// A board in Rockchip's Loader mode (maskrom/loader-mode.ts) and one in
// MaskROM mode, with the app's unchanged write flow, both ways: the WASM
// rkdeveloptool over a pretend WebUSB board (Linux, macOS; skipped without
// vendor/rkdeveloptool-wasm/) and src/rockusb over a simulated driver
// (Windows). Nothing here is a real board.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { FakeBoard } from './fake-rockchip';
import { FakeRockusb, type FakeRockusbOptions } from './fake-rockusb';
import { syntheticLoader } from './synthetic-loader';
import { checkedRunner } from '../src/maskrom/checked-runner';
import { LOADER_CLOSED, NOT_SWITCHED, parseCapability, parseChip, prepareLoaderMode } from '../src/maskrom/loader-mode';
import { createRunner } from '../src/maskrom/runner';
import { createRockusbRunner, inLoaderMode } from '../src/rockusb/runner';
import { HelperTransport, parseDevices } from '../src/rockusb/transport';
import { MESSAGE_PATTERNS } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import { loaderModeJob, outcome, type JobOutcome } from '../src/woa/before-write';
import { woaBoard, type BoardId } from '../src/woa/boards';
import { writeRegions, type RegionHooks, type RegionJob } from '../src/woa/maskrom-regions';
import { bytesSource } from '../src/woa/pieces';

const MiB = 1 << 20;
const EMMC = 62008590336;
const WASM_DIR = new URL('../vendor/rkdeveloptool-wasm/', import.meta.url);
const haveWasm = existsSync(new URL('rkdeveloptool.wasm', WASM_DIR));
const fill = (n: number, v: number) => new Uint8Array(n).fill(v);

/** What both pretend boards know. */
type Options = Pick<FakeRockusbOptions, 'chip' | 'capability' | 'lacks' | 'resetTo' | 'storages'> & { mode: 'maskrom' | 'loader'; current?: number };
interface Seen { result: JobOutcome; log: string; loaderBytes: number; writes: number; resets: number; toMaskrom: number; commands: number[]; first(code: number, n: number): Uint8Array }

async function run(way: 'webusb' | 'rockusb', id: BoardId, o: Options, more: { kind?: string; closed?: boolean; job?: Partial<RegionJob>; windows?: Partial<FakeRockusbOptions> } = {}): Promise<Seen> {
  const b = woaBoard(id)!;
  const storages = o.storages ?? { 1: EMMC };
  const current = o.current ?? Number(Object.keys(storages)[0]);
  const log: string[] = [];
  const hooks: RegionHooks = { stage: () => {}, progress: () => {}, log: (l) => log.push(l), sleep: (ms) => (way === 'webusb' ? new Promise((r) => setTimeout(r, Math.min(ms, 100))) : Promise.resolve()), cancelled: () => false };
  const go = async (runner: ReturnType<typeof checkedRunner>) => {
    const job = loaderModeJob(b, more.kind ?? 'whole', !!more.closed, way === 'rockusb');
    const ready = await prepareLoaderMode(runner, way === 'rockusb' ? job : { ...job, returnTimeout: 5000 }, hooks);
    const r = 'stop' in ready ? { ok: false as const, written: 0, reason: ready.stop, ...(ready.detail ? { detail: ready.detail } : {}) } : await writeRegions(runner, {
      loader: syntheticLoader(), readHead: true, spotCheck: true, resetAfter: true, reconnectTimeout: 5000, checkHeadBytes: 32 * MiB, afterLoaderMs: 100,
      ...(b.spi ? { storage: { code: 9, label: 'SPI NOR flash' } } : {}),
      plan: async () => ({ summary: null, regions: [{ lba: 64, source: bytesSource(fill(MiB, 0x5a)), label: 'The image' }] }), confirm: async () => true, ...more.job }, hooks);
    return outcome(r, 'eMMC', runner, way === 'rockusb');
  };
  if (way === 'rockusb') {
    const { mode, ...rest } = o;
    const board = new FakeRockusb({ ...rest, storages, current, pid: b.maskromPid, loaderMode: mode === 'loader', ...more.windows });
    const commands: number[] = [];
    const runner = createRockusbRunner(new HelperTransport(async (r) => { if (r[0] === 0x42) commands.push(r[9 + 15]); return board.exchange(r); }), { log: (l) => log.push(l), sleep: async () => {}, pid: b.maskromPid });
    const result = await go(runner);
    return { result, log: log.join('\n'), loaderBytes: board.received.reduce((n, x) => n + x[1], 0), writes: board.writes, resets: board.resets, toMaskrom: board.toMaskromResets, commands, first: (code, n) => board.stores.get(code)!.read(0, n) };
  }
  const { mode, ...rest } = o;
  const board = new FakeBoard({ ...rest, storages, defaultStorage: current, productId: b.maskromPid, loaderMode: mode === 'loader' });
  Object.defineProperty(globalThis.navigator, 'usb', { value: board.usb(), configurable: true });
  const mod = await import(new URL('rkdeveloptool.js', WASM_DIR).href);
  const runner = checkedRunner(await createRunner(mod.default, { log: (l) => log.push(l), wasmBinary: readFileSync(new URL('rkdeveloptool.wasm', WASM_DIR)) }), b.maskromPid);
  const result = await go(runner);
  const commands = board.log.flatMap((l) => (l.startsWith('cmd ') ? [Number(l.slice(4))] : []));
  return { result, log: log.join('\n'), loaderBytes: board.loaderBytes, writes: commands.filter((c) => c === 0x15).length, resets: board.resets, toMaskrom: board.toMaskromResets, commands, first: (code, n) => board.storages.get(code)!.read(0, n) };
}

const written = (s: Seen, code = 1) => s.first(code, 64 * 512 + MiB).subarray(64 * 512).every((x) => x === 0x5a);
const untouched = (s: Seen) => { expect([s.writes, s.loaderBytes]).toEqual([0, 0]); expect(s.result).not.toHaveProperty('partly'); expect(s.result).toMatchObject({ ok: false, written: 0, reason: expect.stringMatching(/Nothing was written\.$/) }); };

for (const way of ['webusb', 'rockusb'] as const) {
  describe.skipIf(way === 'webusb' && !haveWasm)(way === 'webusb' ? 'Linux and macOS (WASM rkdeveloptool)' : 'Windows (Rockusb driver)', () => {
    it('in MaskROM mode the loader is sent as before, and nothing is asked first', async () => {
      const s = await run(way, 'tspi3m', { mode: 'maskrom' });
      expect(s.result, s.log).toMatchObject({ ok: true, written: MiB, capacity: EMMC });
      expect(written(s)).toBe(true);
      expect(s.loaderBytes).toBeGreaterThan(0);
      expect([s.commands.includes(0x1b), s.commands.includes(0xaa), s.toMaskrom]).toEqual([false, false, 0]);
    });

    it.runIf(way === 'webusb')('in Loader mode no loader is sent; chip, capability and storage are asked before the first write', async () => {
      for (const id of ['tspi3m', 'tspi4m', 'tspi1m'] as const) {
        const size = id === 'tspi1m' ? 30535680 * 512 : EMMC;
        // The running U-Boot writes the SPI NOR flash until it is told otherwise.
        const s = await run(way, id, { mode: 'loader', storages: { 1: size, 9: 16 * MiB }, current: 9 });
        expect(s.result, s.log).toMatchObject({ ok: true, written: MiB, capacity: size });
        expect(written(s), id).toBe(true);
        expect([s.loaderBytes, s.toMaskrom, s.resets]).toEqual([0, 0, 1]);
        expect(s.commands.slice(0, 6)).toEqual([0x1b, 0xaa, 0x1a, 0x2a, 0x2b, 0x1a]);
        expect(s.first(9, 16 * MiB).every((x) => x === 0), 'the SPI NOR is untouched').toBe(true);
        expect(s.log).toMatch(new RegExp(`Loader mode: chip RK\\d{4}, eMMC of ${size} bytes, capability 15 07.*No loader is sent`));
      }
    });

    it('a ROCK 4D is asked for its SPI NOR flash', async () => {
      const s = await run(way, 'rock4d', { mode: 'loader', storages: { 1: 128 * MiB, 9: 16 * MiB } });
      expect(s.result, s.log).toMatchObject({ ok: true, capacity: 16 * MiB });
      expect([written(s, 9), written(s, 1), s.loaderBytes > 0]).toEqual([true, false, way === 'rockusb']);
    });

    it('another chip is refused, and not restarted either, also for a job that needs MaskROM mode', async () => {
      for (const kind of ['whole', 'factory']) {
        const s = await run(way, 'tspi3m', { mode: 'loader', chip: '3588' }, { kind });
        untouched(s);
        expect(s.result).toMatchObject({ reason: 'The loader on the connected board says its chip is RK3588, but the JLCLab (LCKFB) TaishanPi 3M has the RK3576. Connect the board you chose. Nothing was written.' });
        expect([s.commands, s.toMaskrom, s.resets]).toEqual([[0x1b], 0, 0]);
      }
    });

    it.runIf(way === 'webusb')('a storage that is not the board\'s is refused', async () => {
      const s = await run(way, 'tspi3m', { mode: 'loader', storages: { 1: 256 * MiB } });
      untouched(s);
      expect(s.result).toMatchObject({ reason: expect.stringMatching(/^The loader selected a storage of 268435456 bytes, not the size of the .*TaishanPi 3M's eMMC/) });
      expect([s.toMaskrom, s.resets]).toEqual([0, 0]);
    });

    it.runIf(way === 'webusb')('a loader that lacks a command, or cannot do the job, is left for MaskROM mode and this app\'s own loader', async () => {
      const cases: Array<[Partial<Options>, RegExp]> = [
        [{ lacks: [0x1b] }, /does not name its chip/], [{ chip: '' }, /does not name its chip/],
        [{ lacks: [0xaa] }, /does not say what it can do/], [{ capability: [0x14, 0x07] }, /does not write by sector/],
        [{ lacks: [0x1a, 0x2a, 0x2b] }, /does not report a storage size/], [{ lacks: [0x2a] }, /did not select the eMMC/],
      ];
      for (const [o, words] of cases) {
        // After the restart this app's loader runs, which has all of them; the pretend boards take `lacks` for both.
        const s = await run(way, 'tspi3m', { mode: 'loader', ...o }, { job: o.lacks?.includes(0x1a) ? { plan: async (p) => ({ stop: `capacity ${p.capacity}` }) } : {} });
        expect(s.log).toMatch(new RegExp(`sent to MaskROM mode: .*${words.source}`));
        expect(s.toMaskrom, String(words)).toBe(1);
        if (!o.lacks?.includes(0x1a)) {
          expect(s.result, s.log).toMatchObject({ ok: true, written: MiB });
          expect(written(s)).toBe(true);
        }
        expect(s.loaderBytes).toBeGreaterThan(0);
      }
    });

    it('a job that needs MaskROM mode is written there', async () => {
      const s = await run(way, 'tspi4m', { mode: 'loader' }, { kind: 'factory' });
      expect(s.result, s.log).toMatchObject({ ok: true, written: MiB });
      expect([written(s), s.toMaskrom, s.loaderBytes > 0]).toEqual([true, 1, true]);
    });

    it('a board that does not come back in MaskROM mode ends the job with nothing written', async () => {
      for (const [resetTo, words] of [['away', way === 'webusb' ? /no longer connected as a Rockchip device.*says? what it can do/ : /Windows has listed no board with the Rockusb driver since.*own loader/], ['loader', /still in Loader mode/]] as const) {
        const s = await run(way, 'tspi3m', { mode: 'loader', lacks: [0xaa], resetTo });
        untouched(s);
        expect(s.result).toMatchObject({ reason: `${NOT_SWITCHED} Put it into MaskROM mode yourself and try again. Nothing was written.`, detail: expect.stringMatching(words) });
      }
    }, 20000);

    it('where Loader mode is closed nothing is sent to the board; MaskROM mode is not touched by that', async () => {
      const s = await run(way, 'tspi3m', { mode: 'loader' }, { closed: true });
      untouched(s);
      expect(s.result).toMatchObject({ reason: `${LOADER_CLOSED} Put it into MaskROM mode. Nothing was written.` });
      expect([s.commands, s.toMaskrom]).toEqual([[], 0]);
      expect((await run(way, 'tspi3m', { mode: 'maskrom' }, { closed: true })).result).toMatchObject({ ok: true });
    });
  });
}

describe('Windows sends every board in Loader mode to MaskROM mode first', () => {
  /** What was sent: chip info, and the reset with subcode 3, before the app's own loader. */
  const over = (s: Seen) => { expect(s.result, s.log).toMatchObject({ ok: true, written: MiB, capacity: EMMC }); expect([written(s), s.toMaskrom, s.loaderBytes > 0]).toEqual([true, 1, true]); expect(s.commands.slice(0, 2)).toEqual([0x1b, 0xff]); };
  it('whatever the loader answers', async () => {
    for (const o of [{}, { lacks: [0x1b] }, { chip: '' }, { lacks: [0xaa] }] as Array<Partial<Options>>) over(await run('rockusb', 'tspi3m', { mode: 'loader', ...o }));
  });
  it('a board that comes back on another USB path', async () => { over(await run('rockusb', 'tspi3m', { mode: 'loader' }, { windows: { comesBack: { port: 7 } } })); });
  it('a board that comes back late, gets its driver later, and opens later still', async () => {
    over(await run('rockusb', 'tspi3m', { mode: 'loader' }, { windows: { comesBack: { after: 60 } } }));
    over(await run('rockusb', 'tspi3m', { mode: 'loader' }, { windows: { comesBack: { after: 4, noDriver: 40, noOpen: 1 } } }));
  });
  it('a board that comes back too late gets nothing', async () => {
    const s = await run('rockusb', 'tspi3m', { mode: 'loader' }, { windows: { comesBack: { after: 500 } } });
    untouched(s);
    expect(s.result).toMatchObject({ reason: expect.stringMatching(/^The board did not switch from Loader mode/) });
  });
  it('a board that refuses the command is not waited for a minute', async () => {
    const s = await run('rockusb', 'tspi3m', { mode: 'loader', lacks: [0xff] });
    untouched(s);
    expect(s.result).toMatchObject({ reason: `${NOT_SWITCHED} Put it into MaskROM mode yourself and try again. Nothing was written.`, detail: expect.stringMatching(/still in Loader mode/) });
    expect(s.toMaskrom).toBe(0);
  });
});

describe('Loader mode as Windows shows it', () => {
  const device = (instance: string, details: string) => parseDevices(`\\\\?\\usb#vid_2207&pid_350e#x\tRockusb\t${instance}\tPort_#0004.Hub_#0002\t${details}\n`)[0];
  it('is an odd USB version, whatever the serial number', () => {
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\C3D9', 'driver, descriptor bcdUSB 0201 bcdDevice 0100'))).toBe(true);
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\C3D9', 'driver, descriptor bcdUSB 0301 bcdDevice 0100'))).toBe(true);
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\5&1A60D403&0&1', 'driver, descriptor bcdUSB 0201 bcdDevice 0100'))).toBe(true);
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\ROCKCHIP', 'driver, descriptor bcdUSB 0200 bcdDevice 0100'))).toBe(false);
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\5&1A60D403&0&1', 'driver, descriptor bcdUSB 0200 bcdDevice 0100'))).toBe(false);
  });
  it('without a descriptor, any serial number but the one of the loader this app sends', () => {
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\C3D9', 'driver'))).toBe(true);
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\ROCKCHIP', 'driver'))).toBe(false);
    expect(inLoaderMode(device('USB\\VID_2207&PID_350E\\5&1A60D403&0&1', 'driver'))).toBe(false);
  });
  it('works without a serial number, and a board back in MaskROM mode under the same name gets the loader only', async () => {
    expect((await run('rockusb', 'tspi3m', { mode: 'loader' }, { windows: { noSerial: true } })).result).toMatchObject({ ok: true });
    const s = await run('rockusb', 'tspi3m', { mode: 'loader', lacks: [0xaa] }, { windows: { noSerial: true } });
    expect(s.result, s.log).toMatchObject({ ok: true });
    expect([s.toMaskrom, s.loaderBytes > 0]).toEqual([1, true]);
  });
  it('subcode 3 goes to a board in Loader mode only', async () => {
    for (const o of [{}, { loader: true }]) {
      const board = new FakeRockusb(o);
      const runner = createRockusbRunner(new HelperTransport(board.exchange), { log: () => {}, sleep: async () => {}, pid: 0x350e });
      expect(await runner.run(['rd', '3'])).toMatchObject({ code: 1, lines: ['rd failed: the board is not in Loader mode'] });
      expect(board.requests).not.toContain('bulk');
    }
  });
});

describe('the loader\'s answers', () => {
  it('names the chip with its last letter first', () => {
    expect(parseChip(['Chip Info:  36 37 35 33 0 0 0 0 0 0 0 0 0 0 0 0'])).toBe('3576');
    expect(parseChip(['Chip Info:  41 30 33 33 31 31 30 32'])).toBe('330A');
    for (const l of ['Chip Info:  0 0 0 0 0 0 0 0', 'Read Chip Info failed!', 'Chip Info:  36 37']) expect(parseChip([l]), l).toBeNull();
  });
  it('says what it can do', () => {
    expect(parseCapability(['Capability:15 07 00 00 00 00 00 00 ', 'Direct LBA:\tenabled'])).toEqual([0x15, 7, 0, 0, 0, 0, 0, 0]);
    expect(parseCapability(['Read capability Fail!'])).toBeNull();
  });
});

it('every reason is there in Chinese', () => {
  const said = ['The loader on the connected board says its chip is RK3588, but the X has the RK3576. Connect the board you chose. Nothing was written.',
    `${NOT_SWITCHED} Put it into MaskROM mode yourself and try again. Nothing was written.`, `${LOADER_CLOSED} Put it into MaskROM mode. Nothing was written.`, 'The board could not be asked in Loader mode. Nothing was written.'];
  for (const s of said) expect(translateMessage(s, MESSAGE_PATTERNS, 'zh-CN'), s).toMatch(/[\u4e00-\u9fff].*没有写入任何内容。$/);
});
