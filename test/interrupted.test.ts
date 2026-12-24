// What an interrupted job leaves, and whether "Try again" gets the board right from there: a pretend board whose
// cable or power goes at any place, and the app's own plans and write flow.
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { codeOf } from '../src/ai/codes';
import { endsWithApp, stopRule } from '../src/helper/write-helper';
import { driveLeft } from '../src/main/drive-ids';
import { checkedRunner, sayWhoHolds } from '../src/maskrom/checked-runner';
import { createRunner } from '../src/maskrom/runner';
import type { ByteSink, ByteSource } from '../src/maskrom/rkcore';
import type { Runner } from '../src/maskrom/sequence';
import { MESSAGE_PATTERNS } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import { outcome } from '../src/woa/before-write';
import { firmwareTargets, woaBoard, type BoardId } from '../src/woa/boards';
import { FIT_LBA } from '../src/woa/edk2-image';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { planFreshFirmware } from '../src/woa/fresh-firmware';
import { checkInstalled } from '../src/woa/install-or-update';
import { writeRegions, type RegionHooks, type RegionJob } from '../src/woa/maskrom-regions';
import { bytesSource } from '../src/woa/pieces';
import { planUpgrade } from '../src/woa/upgrade-plan';
import { edk2Image, spiImage, store } from './edk2-fixture';
import { FakeBoard, type FakeOptions } from './fake-rockchip';
import { rk356xImage, rk356xStore } from './rk356x-fixture';
import { rk3588Image, rk3588Store } from './rk3588-fixture';
import { syntheticLoader } from './synthetic-loader';

const S = 512;
const MiB = 1 << 20;
const loader = syntheticLoader();
const hooks: RegionHooks = { stage: () => {}, progress: () => {}, log: () => {}, sleep: async () => {}, cancelled: () => false };

/** The eMMC (or flash) in memory. `cutAt`: the power goes in the 64 KiB block that has this sector, which is then filler. */
class Disk implements Runner {
  cutAt: number | null = null;
  private loaded = false;
  private gone = false;
  private sources = new Map<string, ByteSource>();
  private sinks = new Map<string, ByteSink>();
  constructor(public data: Uint8Array, private pid: number) {}
  pull() { this.gone = true; }
  /** Power again, and into MaskROM mode. */
  again() { this.gone = false; this.loaded = false; this.cutAt = null; }
  async run(a: string[]) {
    const no = { code: 1, lines: ['no device'] };
    if (this.gone) return a[0] === 'ld' ? { code: 0, lines: ['not found any devices!'] } : no;
    if (a[0] === 'ld') return { code: 0, lines: [`DevNo=1\tVid=0x2207,Pid=0x${this.pid.toString(16)},LocationID=101\tMaskrom`] };
    if (a[0] === 'db') { this.loaded = true; return { code: 0, lines: [] }; }
    if (!this.loaded) return no;
    if (a[0] === 'rfi') return { code: 0, lines: [`Flash Size: ${this.data.length / S} Sectors`] };
    if (a[0] === 'rl') { this.sinks.get(a[3])!.write(this.data.slice(Number(a[1]) * S, (Number(a[1]) + Number(a[2])) * S)); return { code: 0, lines: [] }; }
    if (a[0] === 'wl') {
      const src = this.sources.get(a[2])!;
      for (let off = 0; off < src.size; off += 128 * S) {
        const lba = Number(a[1]) + off / S;
        const d = src.read(off, Math.min(128 * S, src.size - off));
        if (this.cutAt !== null && this.cutAt >= lba && this.cutAt < lba + 128) {
          this.data.fill(0xff, lba * S, lba * S + d.length);
          this.gone = true;
          return no;
        }
        this.data.set(d, lba * S);
      }
    }
    return { code: 0, lines: [] };
  }
  mountSource(s: ByteSource) { const p = `src-${this.sources.size}`; this.sources.set(p, s); return p; }
  mountSink(s: ByteSink) { const p = `sink-${this.sinks.size}`; this.sinks.set(p, s); return p; }
  writeFile(n: string) { return n; }
}

interface Case { id: BoardId; before: Uint8Array; next: Uint8Array; plan(next: ByteSource): RegionJob['plan']; readHead: boolean; settings: { lba: number; bytes: Uint8Array }; cuts: number[] }

const disk = (img: Uint8Array, size: number) => { const d = new Uint8Array(size); d.set(img); return d; };
const keep = (id: BoardId) => (image: ByteSource): RegionJob['plan'] => async (p) => {
  const b = woaBoard(id)!;
  return firmwareRegions(b, firmwareTargets(b).find((t) => t.id === 'uefi-keep')!, image, p);
};
const upgrade = (image: ByteSource): RegionJob['plan'] => (p) => planUpgrade({ boardId: 'tspi3m', image, probe: p, keepSettings: true, log: () => {}, saveBackup: async () => ({ path: '/b.bin' }) });

const own1m = rk356xStore(0x5a);
const own4m = rk3588Store(0x5a);
const with4m = () => { const d = disk(rk3588Image({ seed: 1 }), 16 * MiB); d.set(own4m, 15872 * S); return d; };
const with1m = () => { const d = rk356xImage({ seed: 1 }); d.set(own1m, 26368 * S); return d; };
const cases: Record<string, Case> = {
  'TaishanPi 3M, firmware update': { id: 'tspi3m', before: disk(edk2Image({ version: '0.4.1', nvdata: store(), boot: true }), 64 * MiB), next: edk2Image({ version: '0.4.2', boot: true }), plan: upgrade, readHead: true, settings: { lba: 43648, bytes: store() }, cuts: [64, 9000, FIT_LBA, 20000, 43000, 50000, 65000] },
  'ROCK 4D, SPI NOR flash with the settings kept': { id: 'rock4d', before: spiImage({ version: '0.4.1', settings: store() }), next: spiImage(), plan: keep('rock4d'), readHead: false, settings: { lba: 32256, bytes: store() }, cuts: [0, 64, 768, 1000, 32000] },
  'TaishanPi 1M, partitions kept': { id: 'tspi1m', before: disk(with1m(), 32 * MiB), next: rk356xImage({ seed: 2 }), plan: keep('tspi1m'), readHead: true, settings: { lba: 26368, bytes: own1m }, cuts: [64, 15000, 20480, 26300, 28000] },
  'TaishanPi 4M, partition table kept': { id: 'tspi4m', before: with4m(), next: rk3588Image({ seed: 2 }), plan: keep('tspi4m'), readHead: true, settings: { lba: 15872, bytes: own4m }, cuts: [64, 1000, 2048, 9000, 13000] },
};

describe('a firmware write that keeps the partitions, interrupted', () => {
  for (const [name, c] of Object.entries(cases)) {
    it(`${name}: the same write again ends as if nothing had happened`, async () => {
      const b = woaBoard(c.id)!;
      const go = async (d: Disk) => {
        const run = checkedRunner(d, b.maskromPid);
        const j: RegionJob = { loader, readHead: c.readHead, spotCheck: true, resetAfter: true, checkHeadBytes: 32 * MiB, plan: c.plan(bytesSource(c.next)), confirm: async () => true };
        return outcome(await writeRegions(run, j, hooks), 'x', run);
      };
      const good = new Disk(c.before.slice(), b.maskromPid);
      expect(await go(good)).toMatchObject({ ok: true });
      for (const at of c.cuts) {
        const d = new Disk(c.before.slice(), b.maskromPid);
        d.cutAt = at;
        expect(await go(d), `cut at ${at}`).toMatchObject({ ok: false, partly: 'x', reason: expect.stringMatching(/^The board was disconnected\./) });
        d.again();
        expect(await go(d), `again after ${at}`).toMatchObject({ ok: true });
        expect(Buffer.compare(d.data, good.data), `contents after ${at}`).toBe(0);
        expect(Buffer.compare(d.data.subarray(c.settings.lba * S, c.settings.lba * S + c.settings.bytes.length), c.settings.bytes)).toBe(0);
      }
    });
  }

  it('Simple mode updates such a board too, in place of offering to erase it', async () => {
    const e = edk2Image({ version: '0.4.1', nvdata: store(), boot: true });
    e.fill(0xff, FIT_LBA * S, FIT_LBA * S + 65536);
    const probe = (d: Uint8Array) => ({ capacity: 64 * MiB, head: d.slice(0, 34 * S), read: async (lba: number, n: number) => d.slice(lba * S, (lba + n) * S) });
    const next = bytesSource(edk2Image({ boot: true }));
    expect(await checkInstalled(woaBoard('tspi3m')!, probe(e), next)).toMatchObject({ state: 'ours' });
    // No settings store behind it: that was never this firmware.
    expect(await checkInstalled(woaBoard('tspi3m')!, probe(e.slice().fill(0xff, FIT_LBA * S)), next)).toMatchObject({ state: 'absent' });
    const s = spiImage({ settings: store() });
    s.fill(0xff, 768 * S, 896 * S);
    expect(await checkInstalled(woaBoard('rock4d')!, probe(s))).toMatchObject({ state: 'ours' });
    // A new install that writes the firmware keeps the settings as well.
    const f = await planFreshFirmware({ board: woaBoard('tspi3m')!, image: next, read: probe(e).read, keepSettings: true, log: () => {} });
    expect(f).toMatchObject({ summary: { settings: 'kept' } });
  });
});

describe('the cable is pulled in the first region', () => {
  const image = new Uint8Array(MiB).fill(0x5a);
  const go = async (d: Disk, confirm = async () => true, storage?: RegionJob['storage']) => {
    const run = checkedRunner(d, 0x350e);
    return outcome(await writeRegions(run, { loader, readHead: true, spotCheck: false, resetAfter: false, confirm, ...(storage ? { storage } : {}),
      plan: async () => ({ summary: null, regions: [{ lba: 2048, source: bytesSource(image), label: 'The image' }] }) }, hooks), 'eMMC', run);
  };
  it('after some of it was sent: the storage is only partly written, for the person and for an assistant', async () => {
    for (const at of [2048, 3000]) {
      const d = new Disk(new Uint8Array(8 * MiB), 0x350e);
      d.cutAt = at;
      const r = await go(d);
      expect(r).toMatchObject({ ok: false, written: 0, partly: 'eMMC', reason: 'The board was disconnected. The eMMC is only partly written: run the same write again.' });
      expect(!r.ok && codeOf(r.reason, r.detail)).toBe('BOARD_GONE_PARTLY_WRITTEN');
      expect(!r.ok && translateMessage(r.reason, MESSAGE_PATTERNS, 'zh-CN')).toMatch(/eMMC 只写入了一部分/);
    }
    const d = new Disk(new Uint8Array(8 * MiB), 0x350e);
    d.cutAt = 3000;
    const r = await go(d, undefined, { code: 9, label: 'SPI NOR flash' });
    expect(!r.ok && translateMessage(r.reason, MESSAGE_PATTERNS, 'zh-CN')).toMatch(/SPI NOR flash 只写入了一部分/);
  });
  it('before the first block went out: nothing says that something was written', async () => {
    const d = new Disk(new Uint8Array(8 * MiB), 0x350e);
    const r = await go(d, async () => { d.pull(); return true; });
    expect(r).toMatchObject({ ok: false, written: 0, reason: 'The board was disconnected.' });
    expect(r).not.toHaveProperty('partly');
    expect(!r.ok && codeOf(r.reason, r.detail)).toBe('BOARD_GONE');
  });
});

describe('a write to a card or drive', () => {
  it('says that the drive was pulled out, and leaves every other reason as it is', () => {
    const io = { ok: false as const, reason: 'Writing failed.', detail: 'EIO' };
    expect(driveLeft(io, null)).toMatchObject({ reason: expect.stringMatching(/^The drive was disconnected while it was written/), detail: 'Writing failed. EIO' });
    expect(driveLeft(io, 8e9)).toEqual(io);
    const none = { ok: false as const, reason: '/dev/sdb is no longer connected. Nothing was written.' };
    expect(driveLeft(none, null)).toEqual(none);
  });

  it('the writer with administrator rights ends when the app is gone, but not after its last word', () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      const a = new EventEmitter();
      endsWithApp(a as never);
      a.emit('close');
      expect(exit).toHaveBeenCalledTimes(1);
      const b = new EventEmitter();
      endsWithApp(b as never)();
      b.emit('close');
      expect(exit).toHaveBeenCalledTimes(1);
    } finally { exit.mockRestore(); }
  });
  it('Stop ends it, but not once the board\'s own firmware is being written', () => {
    const write = { type: 'progress', stage: 'write', percent: 0, bytes: 0, speed: 0 } as const;
    for (const kind of ['firmware', 'spinor', 'stage', 'stage-disk', 'factory-card'] as const) {
      const r = stopRule(kind);
      r.sent({ type: 'hello', token: 'x' });
      expect(r.mayStop(), kind).toBe(true);
      r.sent(write);
      expect(r.mayStop(), kind).toBe(kind !== 'firmware' && kind !== 'spinor');
    }
  });
});

const WASM_DIR = new URL('../vendor/rkdeveloptool-wasm/', import.meta.url);
describe.skipIf(!existsSync(new URL('rkdeveloptool.wasm', WASM_DIR)))('the real rkdeveloptool on a board that goes away or hangs', () => {
  const size = 256 * MiB;
  const image = new Uint8Array(3 * MiB).fill(0x5a);
  async function start(o: Partial<FakeOptions> = {}) {
    const board = new FakeBoard({ storages: { 1: size }, defaultStorage: 1, ...o });
    Object.defineProperty(globalThis.navigator, 'usb', { value: board.usb(), configurable: true });
    const go = async (more: Partial<RegionJob> = {}, noAnswerMs = 60_000) => {
      const mod = await import(pathToFileURL(new URL('rkdeveloptool.js', WASM_DIR).pathname).href);
      const run = checkedRunner(await createRunner(mod.default, { log: () => {}, wasmBinary: readFileSync(new URL('rkdeveloptool.wasm', WASM_DIR)) }), 0x350e, noAnswerMs);
      return outcome(await writeRegions(run, {
        loader, readHead: true, spotCheck: true, resetAfter: true, reconnectTimeout: 3000,
        plan: async () => ({ summary: null, regions: [{ lba: 2048, source: bytesSource(image), label: 'The image' }] }), confirm: async () => true, ...more,
      }, { ...hooks, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 200))) }), 'eMMC', run);
    };
    return { board, go };
  }

  it('the cable is pulled while writing, and the same write again is whole', async () => {
    const { board, go } = await start({ pullAfterWritten: MiB });
    expect(await go()).toMatchObject({ ok: false, partly: 'eMMC', reason: expect.stringMatching(/^The board was disconnected\./) });
    board.plugIn();
    expect(await go()).toMatchObject({ ok: true });
    expect(Buffer.compare(board.storages.get(1)!.read(MiB, image.length), image)).toBe(0);
  });

  it('the cable is pulled while checking: neither a bad write nor a good one', async () => {
    for (const how of [{ spotCheck: true }, { spotCheck: false, checkHeadBytes: 32 * MiB }]) {
      const { go } = await start({ pullAfterRead: 100_000 });
      expect(await go(how)).toMatchObject({ ok: false, reason: expect.stringMatching(/^The board was disconnected\. Everything was written, but not all of it was checked/) });
    }
    // Far behind, where a wrong sample is not a failure: a board that has left is one.
    const { go } = await start({ pullAfterRead: 100_000 });
    expect(await go({ plan: async () => ({ summary: null, regions: [{ lba: 200 * 2048, source: bytesSource(image), label: 'The image' }] }) })).toMatchObject({ ok: false });
  });

  it('the cable is pulled before the write, while the board is read', async () => {
    const { go } = await start({ pullAfterRead: 20_000 });
    const plan: RegionJob['plan'] = async (p) => (await p.read!(4096, 64) ? { summary: null, regions: [] } : { stop: 'Reading the eMMC failed at sector 4096. Nothing was written.' });
    expect(await go({ plan })).toMatchObject({ ok: false, written: 0, reason: 'The board was disconnected. Nothing was written.' });
  });

  it('a loader that stops answering ends the job, in place of waiting for ever', async () => {
    for (const [silentOn, partly] of [[0x1a, undefined], [0x15, 'eMMC']] as const) {
      const { go } = await start({ silentOn });
      const r = await go({}, 1500);
      expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/^The board does not answer over USB any more\. .*no answer in 2 s/) });
      expect((r as { partly?: string }).partly).toBe(partly);
    }
  });

  it('another program holds the device', async () => {
    const { board, go } = await start({ busy: true });
    const r = await sayWhoHolds(await go(), 0x350e);
    expect(r).toMatchObject({ ok: false, written: 0, reason: 'The board is connected, but another program or a virtual machine is using it. Close that program and try again. Nothing was written.' });
    board.opts.busy = false;
    board.plugIn();
    expect(await sayWhoHolds(await go(), 0x350e)).toMatchObject({ ok: true });
    // Really not there.
    board.devices = [];
    expect(await sayWhoHolds(await go(), 0x350e)).toMatchObject({ reason: 'No board in MaskROM mode was found.' });
  });
});
