// The Partitions page's engine (src/partitions): tables, contents, named
// areas, and whole jobs against the pretend boards, through the WASM
// rkdeveloptool (skipped without vendor/rkdeveloptool-wasm/) and through the
// simulated Rockusb driver. After every write the whole pretend eMMC is
// compared with what it should hold, not only the chosen sectors.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FakeBoard, type FakeOptions } from './fake-rockchip';
import { FakeRockusb } from './fake-rockusb';
import { edk2Image, spiImage, store } from './edk2-fixture';
import { ext4, factorySystem, factoryTable, FACTORY } from './parts-fixture';
import { syntheticLoader } from './synthetic-loader';
import { synthSparse } from './update-fixture';
import { rkcrc32 } from '../src/maskrom/loader-merge';
import { checkedRunner, type WatchedRunner } from '../src/maskrom/checked-runner';
import { createRunner } from '../src/maskrom/runner';
import { createRockusbRunner } from '../src/rockusb/runner';
import { HelperTransport } from '../src/rockusb/transport';
import { parsePrimaryGpt, tableAround } from '../src/woa/gpt';
import { bytesSource } from '../src/woa/pieces';
import { woaBoard } from '../src/woa/boards';
import { hitZones, rangeProblem, sectorNumber } from '../src/partitions/areas';
import { fileProblem, fileWarnings, recognise } from '../src/partitions/content';
import { runPartsJob, type Answer, type PartsJob, type PartsPlan, type PartsResult, type Shown } from '../src/partitions/job';
import { matchFiles, partitionFor } from '../src/partitions/match';
import { isBackupHeader, parameterProblem, planTable, readTable, toParameter } from '../src/partitions/table';

const MiB = 1 << 20;
const SIZE = 112 * MiB;
const SECTORS = SIZE / 512;
const enc = (t: string) => new TextEncoder().encode(t);
const rand = (n: number) => new Uint8Array(n).fill(7);
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const part = (name: string) => { const i = FACTORY.findIndex((x) => x[0] === name); const [, firstLba, n] = FACTORY[i]; return { name, index: i + 1, firstLba, sectors: n ?? SECTORS - 33 - firstLba }; };

describe('tables', () => {
  const g = factoryTable(SECTORS);
  it('reads a GPT, MBR partitions, a damaged GPT and an empty storage', () => {
    expect(readTable(g.primary, SECTORS)).toEqual({ kind: 'gpt', parts: FACTORY.map(([name]) => part(name)) });
    const bad = g.primary.slice(); bad[1100] ^= 1;
    expect(readTable(bad, SECTORS).kind).toBe('damaged');
    expect(readTable(new Uint8Array(34 * 512), SECTORS)).toEqual({ kind: 'none', parts: [] });
    const mbr = new Uint8Array(34 * 512); mbr[510] = 0x55; mbr[511] = 0xaa; mbr[450] = 0x83;
    new DataView(mbr.buffer).setUint32(454, 32768, true); new DataView(mbr.buffer).setUint32(458, 4096, true);
    expect(readTable(mbr, SECTORS)).toEqual({ kind: 'mbr', parts: [{ index: 1, name: '', firstLba: 32768, sectors: 4096 }] });
  });

  it('reads the old parameter block with its addresses put right, and only with a good checksum', () => {
    const text = enc('FIRMWARE_VER:4.4\nCMDLINE: console=ttyS2 mtdparts=rk29xxnand:0x00002000@0x00002000(uboot),0x00008000@0x00004000(boot),-@0x00010000(rootfs)\n');
    const block = new Uint8Array(65536); block.set(enc('PARM')); block.set(text, 8);
    new DataView(block.buffer).setUint32(4, text.length, true);
    new DataView(block.buffer).setUint32(8 + text.length, rkcrc32(text), true);
    const t = readTable(new Uint8Array(34 * 512), SECTORS, block);
    expect(t).toMatchObject({ kind: 'parameter', parts: [{ name: 'uboot', firstLba: 0x4000, sectors: 0x2000 }, { name: 'boot', firstLba: 0x6000 }, { name: 'rootfs', firstLba: 0x12000, sectors: SECTORS - 0x12000 }] });
    block[20] ^= 1;
    expect(readTable(new Uint8Array(34 * 512), SECTORS, block).kind).toBe('none');
  });

  it('goes to parameter.txt and back without a change', () => {
    const text = toParameter(g.primary, SECTORS, 'RK3576');
    expect(text).toContain('TYPE: GPT');
    expect(text).toContain('0x00002000@0x00004000(uboot),');
    expect(text).toContain('-@0x00030000(userdata:grow)');
    const back = planTable(enc(text), g.primary, SECTORS, rand);
    expect(back.changes).toEqual([]);
    expect(back.same).toBe(true);
    // On a board without a table the GUIDs still come from the file; onto a larger one the last partition grows.
    const other = planTable(enc(text), new Uint8Array(34 * 512), SECTORS * 2, rand);
    expect(parsePrimaryGpt(other.gpt.primary).partitions.map((p) => p.guid)).toEqual(parsePrimaryGpt(g.primary).partitions.map((p) => p.guid));
    expect(other.parts.at(-1)!.sectors).toBe(SECTORS * 2 - 33 - 0x30000);
    expect(parameterProblem([{ index: 1, name: 'Basic data partition', firstLba: 64, sectors: 1 }])).toBe('names');
  });

  it('takes a saved GPT with its numbers and types, moved to this storage\'s size', () => {
    // Partition 2 is gone: number 3 must stay 3.
    const entries = g.primary.slice(1024); entries.fill(0, 128, 256);
    const gap = tableAround({ diskSectors: SECTORS, diskGuid: parsePrimaryGpt(g.primary).diskGuid, entries });
    const n = planTable(gap.primary, g.primary, SECTORS, rand);
    expect(n.parts.map((p) => p.index)).toEqual([1, 3, 4, 5, 6]);
    expect(n.changes).toEqual([{ name: 'misc', what: 'removed', firstLba: 0x6000, sectors: 0x800 }]);
    const small = factoryTable(SECTORS, FACTORY.slice(0, 5));
    const big = planTable(small.primary, new Uint8Array(34 * 512), SECTORS * 4, rand);
    const last = big.gpt.backup.subarray(32 * 512);
    expect(isBackupHeader(last, SECTORS * 4 - 1)).toBe(true);
    expect(isBackupHeader(last, SECTORS - 1)).toBe(false);
    expect(big.changes.every((c) => c.what === 'added')).toBe(true);
  });

  it('refuses tables that do not fit or cannot be right, with the reason', () => {
    const p = (list: string, type = 'TYPE: GPT\n') => () => planTable(enc(`${type}CMDLINE: mtdparts=:${list}\n`), g.primary, SECTORS, rand);
    expect(p('0x2000@0x4000(uboot)', '')).toThrow(/no "TYPE: GPT" line/);
    expect(p('0x2000@0x10(uboot)')).toThrow(/uboot .* inside the partition table/);
    expect(p('0x2000@0x4000(a),0x2000@0x5000(b)')).toThrow(/a and b in the file overlap/);
    expect(p('0x2000@0x4000(a),0x2000@0x8000(A)')).toThrow(/twice/);
    expect(p('-@0x4000(a),0x2000@0x8000(b)')).toThrow(/Only the last/);
    expect(p(`0x${SECTORS.toString(16)}@0x4000(a)`)).toThrow(/must end by sector/);
    expect(p('nonsense')).toThrow(/cannot be read/);
    expect(() => planTable(factoryTable(SECTORS).primary, g.primary, 0x20000, rand)).toThrow(/must end by sector/);
    expect(() => planTable(enc('hello'), g.primary, SECTORS, rand)).toThrow(/neither a copy of a GPT nor/);
    const bad = g.primary.slice(); bad[1100] ^= 1;
    expect(() => planTable(bad, g.primary, SECTORS, rand)).toThrow(/CRC mismatch/);
  });
});

describe('contents, files and named areas', () => {
  it('recognises what partitions hold', () => {
    const at = (o: number, t: string, n = 70000) => { const b = new Uint8Array(n).fill(1); b.set(enc(t), o); return b; };
    const kinds: Array<[Uint8Array, string]> = [[new Uint8Array(512), 'zero'], [new Uint8Array(512).fill(255), 'erased'], [at(0, 'RKNS'), 'idblock'], [at(0, 'ANDROID!'), 'android'],
      [at(3, 'NTFS    '), 'ntfs'], [at(3, 'EXFAT   '), 'exfat'], [at(82, 'FAT32   '), 'fat'], [at(0x10040, '_BHRfS_M'), 'btrfs'], [at(4086, 'SWAPSPACE2'), 'swap'], [at(512, 'EFI PART'), 'disk'],
      [at(0, 'RKFW'), 'update'], [synthSparse(1), 'sparse'], [at(0, 'hsqs'), 'squashfs'], [at(0x4000, 'boot-recovery'), 'misc'], [store(), 'settings'], [at(9, 'x'), 'unknown'], [new Uint8Array(0), 'unknown']];
    for (const [b, k] of kinds) expect(recognise(b).kind).toBe(k);
    expect(recognise(ext4('rootfs'))).toEqual({ kind: 'ext', label: 'rootfs' });
  });
  it('refuses files that cannot be meant, and warns about others', () => {
    expect(fileProblem({ kind: 'packed', size: 9, bytes: 9 }, 99)).toBe('packed');
    expect(fileProblem({ kind: 'ext', size: 100, bytes: 100 }, 99)).toBe('large');
    expect(fileProblem({ kind: 'sparse', size: 9, bytes: 100 }, 99)).toBe('large');
    expect(fileProblem({ kind: 'ext', size: 99, bytes: 99 }, 99)).toBeNull();
    expect(fileWarnings({ kind: 'android', name: 'boot.img' }, 'fit', 'uboot', ['boot', 'misc'])).toEqual(['content', 'name']);
    expect(fileWarnings({ kind: 'android', name: 'boot_new.img' }, 'android', 'boot', ['uboot'])).toEqual([]);
    expect(fileWarnings({ kind: 'android', name: 'boot.img' }, 'zero', 'boot_a', ['boot_b'])).toEqual([]);
    expect(fileWarnings({ kind: 'disk', name: 'Armbian.img' }, 'ext', 'rootfs', [])).toEqual(['disk']);
  });
  it('finds the partition of a file by its name, and leaves what is not certain to the person', () => {
    const list = ['uboot', 'misc', 'boot', 'vendor_boot', 'boot_a', 'boot_b', 'rootfs', '', 'Basic data partition'].map((name, i) => ({ name, index: i + 1 }));
    const to = (f: string) => { const i = partitionFor(f, list); return i === null ? null : list[i - 1].name; };
    expect([to('boot.img'), to('BOOT.IMG'), to('uboot.img'), to('vendor_boot.img'), to('boot_a.img'), to('rk3588-rootfs-v2.ext4'), to('tspi3m-boot-20261225-101500.img')])
      .toEqual(['boot', 'boot', 'uboot', 'vendor_boot', 'boot_a', 'rootfs', 'boot']);
    expect([to('parameter.txt'), to('MiniLoaderAll.bin'), to('reboot.img'), to('update.img'), to('boot-misc.img')]).toEqual([null, null, null, null, null]);
    expect(matchFiles(['boot.img', 'rootfs.img', 'x.img'], list)).toEqual([3, 7, null]);
    expect(matchFiles(['boot.img', 'my-boot.img', 'misc.img'], list)).toEqual([null, null, 2]);
  });
  it('reads sector numbers and checks ranges', () => {
    expect([sectorNumber('0x2000'), sectorNumber(' 8192 '), sectorNumber('8k'), sectorNumber('-1'), sectorNumber('')]).toEqual([8192, 8192, null, null, null]);
    expect([rangeProblem(0, 10, 10), rangeProblem(1, 10, 10), rangeProblem(1, 0, 10), rangeProblem(null, 1, 10)]).toEqual([null, 'end', 'none', 'number']);
    const z = [{ id: 'loader' as const, firstLba: 64, lastLba: 99 }];
    expect([hitZones({ firstLba: 0, sectors: 64 }, z), hitZones({ firstLba: 99, sectors: 1 }, z), hitZones({ firstLba: 100, sectors: 5 }, z)].map((x) => x.length)).toEqual([0, 1, 0]);
  });
});

/** A pretend board: its contents, and a fresh runner for each job, as each job has its own worker. */
interface Rig { read(at: number, n: number): Uint8Array; write(at: number, d: Uint8Array): void; runner(pid?: number): Promise<WatchedRunner>; writes(): number; resets(): number }
const WASM_DIR = new URL('../vendor/rkdeveloptool-wasm/', import.meta.url);
type Options = Pick<FakeOptions, 'fillerFrom' | 'corruptReadAt' | 'badRead' | 'productId' | 'storages' | 'defaultStorage'>;
const viaWasm = (o: Partial<Options> = {}): Rig => {
  const b = new FakeBoard({ storages: { 1: SIZE }, defaultStorage: 1, loaderLooksLikeMaskrom: true, ...o });
  const s = b.storages.get(b.opts.defaultStorage)!;
  return {
    read: (at, n) => s.read(at, n), write: (at, d) => s.write(at, d), writes: () => b.log.filter((l) => l === 'cmd 0x15').length, resets: () => b.resets,
    async runner(pid = 0x350e) {
      Object.defineProperty(globalThis.navigator, 'usb', { value: b.usb(), configurable: true });
      const mod = await import(pathToFileURL(new URL('rkdeveloptool.js', WASM_DIR).pathname).href);
      return checkedRunner(await createRunner(mod.default, { log: () => {}, wasmBinary: readFileSync(new URL('rkdeveloptool.wasm', WASM_DIR)) }), pid);
    },
  };
};
const viaRockusb = (o: Partial<Options> = {}): Rig => {
  const usb = new FakeRockusb({ pid: o.productId ?? 0x350e, storages: o.storages ?? { 1: SIZE }, current: o.defaultStorage ?? 1, ...(o.fillerFrom !== undefined ? { fillerFrom: o.fillerFrom } : {}),
    ...(o.corruptReadAt !== undefined ? { wrongFrom: o.corruptReadAt } : {}), ...(o.badRead ? { badRead: o.badRead } : {}) });
  return {
    read: (at, n) => usb.store.read(at, n), write: (at, d) => usb.store.write(at, d), writes: () => usb.writes, resets: () => usb.resets,
    runner: async (pid = 0x350e) => createRockusbRunner(new HelperTransport(usb.exchange), { log: () => {}, pid, sleep: async () => {}, blockSectors: 2048 }),
  };
};

const YES: Answer = { ok: true, zones: true, backup: false };
interface Ran { r: PartsResult; plan: PartsPlan | null; saved: Uint8Array; kept: string[]; stages: string[] }
async function run(rig: Rig, job: PartsJob, o: { file?: Uint8Array; files?: Uint8Array[]; answer?: Answer | ((p: PartsPlan) => Answer); keep?: string; diskFull?: boolean; pid?: number } = {}): Promise<Ran> {
  let plan: PartsPlan | null = null;
  const saved: Uint8Array[] = [];
  const kept: string[] = [];
  const stages: string[] = [];
  const r = await runPartsJob(await rig.runner(o.pid), job, {
    loader: syntheticLoader(), random: rand, reconnectTimeout: 8000, afterLoaderMs: 400,
    ...(o.file ? { sources: [bytesSource(o.file)] } : o.files ? { sources: o.files.map((f) => bytesSource(f)) } : {}),
    keep: async (files) => { kept.push(...files.map((f) => f.name)); return o.keep ? { path: null, error: o.keep } : { path: '/kept' }; },
    confirm: async (p) => { plan = p; return typeof o.answer === 'function' ? o.answer(p) : o.answer ?? YES; },
    save: async (d) => { if (o.diskFull) return 'no space left.'; saved.push(d.slice()); return null; },
    saveEnd: async () => { stages.push('saved'); return null; },
  }, { stage: (s) => stages.push(s), progress: () => {}, log: () => {}, sleep: (ms) => new Promise((done) => setTimeout(done, Math.min(ms, 400))) });
  return { r, plan, saved: Buffer.concat(saved), kept, stages };
}
const shownOf = async (rig: Rig, boardId = 'tspi3m'): Promise<{ shown: Shown; read: NonNullable<Extract<PartsResult, { ok: true }>['read']> }> => {
  const { r } = await run(rig, { kind: 'read', boardId });
  if (!r.ok || !r.read) throw new Error(JSON.stringify(r));
  return { shown: r.read.shown, read: r.read };
};
const factory = (rig: Rig, copy = true): Rig => { for (const w of factorySystem(SECTORS, copy)) rig.write(w.at, w.data); return rig; };
/** Everything on the storage, and how it should look after `change`. */
const image = (rig: Rig) => rig.read(0, SIZE);
const expectOnly = (rig: Rig, before: Uint8Array, at: number, data: Uint8Array) => {
  const want = before.slice(); want.set(data, at);
  expect(sha(image(rig))).toBe(sha(want));
};

const WAYS: Array<[string, (o?: Partial<Options>) => Rig]> = [['the Rockusb helper', viaRockusb]];
if (existsSync(new URL('rkdeveloptool.wasm', WASM_DIR))) WAYS.unshift(['the WASM rkdeveloptool', viaWasm]);

describe.each(WAYS)('jobs through %s', (_way, make) => {
  it('shows the table, what is in the partitions and the named areas, and writes nothing', async () => {
    const rig = factory(make());
    const { read } = await shownOf(rig);
    expect(read.table.kind).toBe('gpt');
    expect(read.contents.map((c) => c.label ?? c.kind)).toEqual(['fit', 'misc', 'android', 'oem', 'rootfs', 'userdata']);
    expect(read.readable).toBe(SIZE);
    expect(read.zones.map((z) => z.name ?? z.id)).toEqual(['table', 'loader', 'uboot', 'table-copy']);
    expect(rig.writes()).toBe(0);
  });

  it('a loader that stops at 32 MiB: far partitions are unreadable, not shown as something else', async () => {
    const { read } = await shownOf(factory(make({ fillerFrom: 32 * MiB })));
    expect(read.readable).toBe(32 * MiB);
    expect(read.contents.map((c) => c.kind)).toEqual(['fit', 'misc', 'android', 'ext', 'unreadable', 'unreadable']);
    // Without a copy of the table at the end nothing proves that the loader reads that far.
    expect((await shownOf(factory(make(), false))).read.readable).toBe(32 * MiB);
  });

  it('backs a partition and a range up, byte for byte', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const boot = await run(rig, { kind: 'backup', boardId: 'tspi3m', shown, area: part('boot') });
    expect(boot.r).toMatchObject({ ok: true, written: 0 });
    expect(sha(boot.saved)).toBe(sha(rig.read(0x6800 * 512, 0x2000 * 512)));
    // Three MiB and a half, over the 32 MiB border: this loader reads it.
    const range = await run(rig, { kind: 'backup', boardId: 'tspi3m', shown, area: { firstLba: 0xfff0, sectors: 7168, name: null } });
    expect(sha(range.saved)).toBe(sha(rig.read(0xfff0 * 512, 7168 * 512)));
    expect(rig.writes()).toBe(0);
  });

  it('never saves filler', async () => {
    const rig = factory(make({ fillerFrom: 32 * MiB }));
    const { shown } = await shownOf(rig);
    const r = await run(rig, { kind: 'backup', boardId: 'tspi3m', shown, area: part('rootfs') });
    expect(r.r).toMatchObject({ ok: false, reason: expect.stringMatching(/past the first 32 MiB.*Nothing was written\.$/) });
    expect(r.saved.length).toBe(0);
    // A loader that reads the end but has a hole in the middle.
    const holed = factory(make());
    const s = await shownOf(holed);
    holed.write(0x10000 * 512 + 3 * MiB, new Uint8Array(MiB).fill(0xcc));
    expect((await run(holed, { kind: 'backup', boardId: 'tspi3m', shown: s.shown, area: part('rootfs') })).r).toMatchObject({ ok: false, reason: expect.stringMatching(/filler/) });
    expect((await run(rig, { kind: 'backup', boardId: 'tspi3m', shown, area: part('oem') }, { diskFull: true })).r).toMatchObject({ ok: false, reason: expect.stringMatching(/no space left/) });
  });

  it('writes a file to one partition, reads it back, and touches nothing else', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const before = image(rig);
    const file = Uint8Array.from({ length: 2 * MiB + 700 }, (_, i) => (i * 13) & 0xff);
    const w = await run(rig, { kind: 'write', boardId: 'tspi3m', shown, area: part('oem'), fileName: 'oem.img' }, { file: file.subarray(0, 1.5 * MiB + 700), answer: { ...YES, backup: true } });
    expect(w.r).toMatchObject({ ok: true, written: 1.5 * MiB + 1024, compared: 1.5 * MiB + 1024 });
    expect(w.plan).toMatchObject({ kind: 'write', zones: [], backup: 1.5 * MiB + 1024, now: { kind: 'ext', label: 'oem' } });
    const padded = new Uint8Array(1.5 * MiB + 1024); padded.set(file.subarray(0, 1.5 * MiB + 700));
    expectOnly(rig, before, 0x8800 * 512, padded);
    // The backup taken first holds the old bytes of exactly the sectors written.
    expect(sha(w.saved)).toBe(sha(before.subarray(0x8800 * 512, 0x8800 * 512 + 1.5 * MiB + 1024)));
    expect(w.kept).toEqual(['gpt-sectors-0-33.bin']);
    // The backup is closed and checked before the first write.
    expect(w.stages.filter((x) => ['backup', 'saved', 'write'].includes(x))).toEqual(['backup', 'saved', 'write']);
  });

  it('says how much could not be read back', async () => {
    const rig = factory(make({ fillerFrom: 32 * MiB }));
    const { shown } = await shownOf(rig);
    const before = rig.read(0, SIZE);
    const file = new Uint8Array(MiB).fill(0x42);
    const w = await run(rig, { kind: 'write', boardId: 'tspi3m', shown, area: part('rootfs'), fileName: 'rootfs.img' }, { file });
    expect(w.r).toMatchObject({ ok: true, written: MiB, compared: 0 });
    expect(w.plan).toMatchObject({ backup: null, compared: 0 });
    expectOnly(rig, before, 0x10000 * 512, file);
  });

  it('unpacks a sparse image, and refuses one that is too large unpacked', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const file = synthSparse(0xdd);
    const w = await run(rig, { kind: 'write', boardId: 'tspi3m', shown, area: part('userdata'), fileName: 'userdata.img' }, { file });
    expect(w.r).toMatchObject({ ok: true });
    expect(w.plan!.file).toMatchObject({ sparse: true, content: { kind: 'sparse' } });
    expect(rig.read(0x30000 * 512, 4)).not.toEqual(file.subarray(0, 4));
    const large = synthSparse(0xdd); new DataView(large.buffer, large.byteOffset).setUint32(16, 0x7fffffff, true);
    const n = rig.writes();
    expect((await run(rig, { kind: 'write', boardId: 'tspi3m', shown, area: part('misc'), fileName: 'x' }, { file: large })).r.ok).toBe(false);
    expect(rig.writes()).toBe(n);
  });

  it('refuses before anything is written: too large, the table, no such partition, another board, no confirmation', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const file = new Uint8Array(MiB).fill(3);
    const w = (area: { firstLba: number; sectors: number; name: string | null; index?: number }, data = file, o = {}) => run(rig, { kind: 'write', boardId: 'tspi3m', shown, area, fileName: 'a.img' }, { file: data, ...o });
    const cases: Array<[Promise<Ran>, RegExp]> = [];
    const add = async (p: () => Promise<Ran>, why: RegExp) => { const x = p(); await x; cases.push([x, why]); };
    await add(() => w(part('oem'), new Uint8Array(2 * MiB + 1).fill(1)), /needs 2097664 bytes, and the partition oem has 2097152/);
    await add(() => w({ firstLba: 0, sectors: 4096, name: null }), /hold the partition table/);
    await add(() => w({ firstLba: SECTORS - 2048, sectors: 2048, name: null }), /hold the partition table/);
    await add(() => w({ firstLba: SECTORS - 10, sectors: 2048, name: null }), /not all on this storage/);
    await add(() => w({ ...part('oem'), firstLba: 0x8000 }), /no such partition/);
    await add(() => w(part('oem'), enc('RKFW not a partition image at all')), /cannot be written as it is/);
    await add(() => w(part('oem'), file, { answer: { ...YES, ok: false } }), /^Stopped before writing/);
    await add(() => w(part('uboot'), file, { answer: { ...YES, zones: false } }), /areas named were not confirmed/);
    await add(() => w(part('oem'), file, { keep: 'disk full' }), /could not be saved on this computer: disk full/);
    await add(() => run(rig, { kind: 'write', boardId: 'tspi3m', shown: { ...shown, capacity: SIZE + 512 }, area: part('oem'), fileName: 'a' }, { file }), /is not the one shown/);
    const other = shown.head.slice(); other[100] ^= 1;
    await add(() => run(rig, { kind: 'erase', boardId: 'tspi3m', shown: { ...shown, head: other }, area: part('oem'), quick: false }), /is not the one shown/);
    await add(() => run(rig, { kind: 'write', boardId: 'tspi4m', shown, area: part('oem'), fileName: 'a' }, { file, pid: 0x350b }), /USB ID 2207:350e, the chosen one 2207:350b/);
    for (const [p, why] of cases) { const x = await p; expect(x.r, String(why)).toMatchObject({ ok: false, reason: expect.stringMatching(why) }); expect(x.r).not.toHaveProperty('partly'); }
    expect(rig.writes()).toBe(0);
  });

  it('writes several files to their partitions in one run, the boot loader last, and touches nothing else', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const want = image(rig).slice();
    const uboot = new Uint8Array(4096).fill(0x11), boot = new Uint8Array(MiB).fill(0x22), oem = new Uint8Array(1000).fill(0x33);
    // In the order the person chose them; the plan has the order of the storage.
    const items = [{ area: part('oem'), fileName: 'oem.img' }, { area: part('uboot'), fileName: 'uboot.img' }, { area: part('boot'), fileName: 'kernel.img' }];
    const w = await run(rig, { kind: 'files', boardId: 'tspi3m', shown, items }, { files: [oem, uboot, boot] });
    expect(w.r).toMatchObject({ ok: true, written: 4096 + MiB + 1024, compared: 4096 + MiB + 1024 });
    expect(w.plan!.items.map((x) => [x.area.name, x.file.name, x.bytes, x.compared])).toEqual([['uboot', 'uboot.img', 4096, 4096], ['boot', 'kernel.img', MiB, MiB], ['oem', 'oem.img', 1024, 1024]]);
    expect(w.plan).toMatchObject({ kind: 'files', area: null, backup: null, bytes: 4096 + MiB + 1024 });
    expect(w.plan!.zones.map((z) => z.name)).toEqual(['uboot']);
    expect(w.kept).toEqual(['gpt-sectors-0-33.bin']);
    want.set(uboot, 0x4000 * 512); want.set(boot, 0x6800 * 512); want.fill(0, 0x8800 * 512, 0x8800 * 512 + 1024); want.set(oem, 0x8800 * 512);
    expect(sha(image(rig))).toBe(sha(want));
  });
  it('several files: one that is wrong stops all of them before anything is written', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const ok = new Uint8Array(4096).fill(1), both = [{ area: part('boot'), fileName: 'boot.img' }, { area: part('oem'), fileName: 'oem.img' }];
    const go = (items: typeof both, files: Uint8Array[], answer: Answer = YES) => run(rig, { kind: 'files', boardId: 'tspi3m', shown, items }, { files, answer });
    const why = async (r: Promise<Ran>) => { const x = (await r).r; return x.ok ? '' : x.reason; };
    expect(await why(go(both, [ok, new Uint8Array(2 * MiB + 1).fill(1)]))).toMatch(/partition oem has 2097152/);
    expect(await why(go(both, [ok, enc('RKFW a whole package')]))).toMatch(/oem\.img cannot be written/);
    expect(await why(go(both, [ok]))).toMatch(/Choose the file again/);
    expect(await why(go([], []))).toMatch(/Choose the file again/);
    expect(await why(go([both[0], { ...both[0], fileName: 'other.img' }], [ok, ok]))).toMatch(/Two of the files go to the same place/);
    expect(await why(go([both[0], { area: { ...part('oem'), firstLba: 0x8000 }, fileName: 'oem.img' }], [ok, ok]))).toMatch(/no such partition/);
    expect(await why(go([both[0], { area: { firstLba: 0, sectors: 100, name: null } as never, fileName: 'x' }], [ok, ok]))).toMatch(/hold the partition table/);
    expect(await why(go([both[0], { area: part('uboot'), fileName: 'uboot.img' }], [ok, ok], { ...YES, zones: false }))).toMatch(/areas named were not confirmed/);
    expect(await why(go(both, [ok, ok], { ...YES, ok: false }))).toMatch(/^Stopped before writing/);
    expect(await why(go(both, [ok, ok], { ...YES, backup: true }))).toMatch(/cannot be backed up/);
    expect(rig.writes()).toBe(0);
  });

  it('stops when the board is changed while the confirmation is open', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    for (const backup of [false, true]) {
      const swap = (): Answer => { rig.write(0, factoryTable(SECTORS, FACTORY.slice(0, 4)).primary); return { ...YES, backup }; };
      const x = await run(rig, { kind: 'erase', boardId: 'tspi3m', shown, area: part('oem'), quick: false }, { answer: swap });
      expect(x.r).toMatchObject({ ok: false, reason: expect.stringMatching(backup ? /is not the one shown/ : /another partition table/) });
      rig.write(0, shown.head);
    }
    expect(rig.writes()).toBe(0);
  });

  it('erases one partition, whole or its start only, and names the boot loader', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    let before = image(rig);
    const w = await run(rig, { kind: 'erase', boardId: 'tspi3m', shown, area: part('uboot'), quick: false });
    expect(w.plan!.zones.map((z) => z.name ?? z.id)).toEqual(['uboot']);
    expect(w.r).toMatchObject({ ok: true, written: 4 * MiB, compared: 4 * MiB });
    expectOnly(rig, before, 0x4000 * 512, new Uint8Array(4 * MiB));
    before = image(rig);
    expect((await run(rig, { kind: 'erase', boardId: 'tspi3m', shown, area: part('rootfs'), quick: true })).r).toMatchObject({ ok: true, written: 16 * MiB });
    expectOnly(rig, before, 0x10000 * 512, new Uint8Array(16 * MiB));
  });

  it('a range names the partitions and the loader it runs into', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const x = await run(rig, { kind: 'write', boardId: 'tspi3m', shown, area: { firstLba: 64, sectors: 0x7000, name: null }, fileName: 'a.bin' }, { file: new Uint8Array(0x6800 * 512).fill(1), answer: { ...YES, ok: false } });
    expect(x.plan).toMatchObject({ touched: ['uboot', 'misc', 'boot'], now: null });
    expect(x.plan!.zones.map((z) => z.name ?? z.id)).toEqual(['loader', 'uboot']);
  });

  it('imports a table, the copy at the end with it, and nothing else', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    const before = image(rig);
    const next = factoryTable(SECTORS, [...FACTORY.slice(0, 4), ['rootfs', 0x10000, null]]);
    const x = await run(rig, { kind: 'import', boardId: 'tspi3m', shown, fileName: 'gpt.bin', file: next.primary });
    expect(x.r).toMatchObject({ ok: true, written: 67 * 512, compared: 67 * 512 });
    expect(x.plan!.changes).toEqual([{ name: 'rootfs', what: 'moved', firstLba: 0x10000, sectors: SECTORS - 33 - 0x10000 }, { name: 'userdata', what: 'removed', firstLba: 0x30000, sectors: SECTORS - 33 - 0x30000 }]);
    expect(x.plan!.zones.map((z) => z.id)).toEqual(['table']);
    const want = before.slice(); want.set(next.primary, 0); want.set(next.backup, next.backupStart * 512);
    expect(sha(image(rig))).toBe(sha(want));
    // The same again: nothing to do. The old page no longer fits.
    const now = await shownOf(rig);
    expect((await run(rig, { kind: 'import', boardId: 'tspi3m', shown: now.shown, fileName: 'gpt.bin', file: next.primary })).r).toMatchObject({ ok: false, reason: expect.stringMatching(/already/) });
    expect((await run(rig, { kind: 'import', boardId: 'tspi3m', shown, fileName: 'gpt.bin', file: factoryTable(SECTORS).primary })).r).toMatchObject({ ok: false, reason: expect.stringMatching(/not the one shown/) });
    // Without the boot loader's partition: named.
    const y = await run(rig, { kind: 'import', boardId: 'tspi3m', shown: now.shown, fileName: 'gpt.bin', file: factoryTable(SECTORS, FACTORY.slice(1)).primary }, { answer: { ...YES, ok: false } });
    expect(y.plan!.zones.map((z) => z.name ?? z.id)).toEqual(['table', 'uboot']);
  });

  it('a wrong read-back is a failure that says what it leaves', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    // The same storage behind a board that reads wrong from the oem partition on.
    const wrong = factory(make({ corruptReadAt: 0x8800 * 512 }));
    const x = await run(wrong, { kind: 'write', boardId: 'tspi3m', shown, area: part('oem'), fileName: 'oem.img' }, { file: new Uint8Array(MiB).fill(9) });
    expect(x.r).toMatchObject({ ok: false, partly: 'eMMC', reason: expect.stringMatching(/partition oem does not read back as written \(sector 34816\)/) });
  });

  it('restarts the board on request only', async () => {
    const rig = factory(make());
    const { shown } = await shownOf(rig);
    await run(rig, { kind: 'erase', boardId: 'tspi3m', shown, area: part('misc'), quick: false });
    expect(rig.resets()).toBe(0);
    expect((await run(rig, { kind: 'restart', boardId: 'tspi3m' })).r).toMatchObject({ ok: true });
    expect(rig.resets()).toBe(1);
  });

  it('names the UEFI firmware and its settings of an edk2-rk3576 board, and keeps a copy of the settings', async () => {
    const rig = make();
    rig.write(0, edk2Image({ version: '0.6.2', nvdata: store(), boot: true }));
    const { shown, read } = await shownOf(rig);
    expect(read.zones.map((z) => [z.id, z.firstLba, z.lastLba])).toEqual(expect.arrayContaining([['loader', 64, 16383], ['firmware', 16384, 65535], ['settings', 43640 + 8, 43640 + 391]]));
    const x = await run(rig, { kind: 'erase', boardId: 'tspi3m', shown, area: { firstLba: 43700, sectors: 10, name: null }, quick: false }, { answer: { ...YES, zones: false } });
    expect(x.plan!.zones.map((z) => z.id)).toEqual(expect.arrayContaining(['firmware', 'settings', 'boot-part']));
    expect(x.kept).toEqual(['gpt-sectors-0-33.bin', 'nvdata-sector-43648-384.bin']);
    expect(rig.writes()).toBe(0);
  });
});

describe('boot loaders without a partition of their own', () => {
  it('Armbian\'s U-Boot between the idblock and its first partition is named', async () => {
    const rig = viaRockusb({ productId: 0x350a });
    const mbr = new Uint8Array(512); mbr[510] = 0x55; mbr[511] = 0xaa; mbr[450] = 0x83;
    new DataView(mbr.buffer).setUint32(454, 32768, true); new DataView(mbr.buffer).setUint32(458, 100000, true);
    rig.write(0, mbr); rig.write(64 * 512, enc('RKNS')); rig.write(16384 * 512, Uint8Array.of(0xd0, 0x0d, 0xfe, 0xed)); rig.write(32768 * 512, ext4('armbi_root'));
    const { r } = await run(rig, { kind: 'read', boardId: 'tspi1m' }, { pid: 0x350a });
    if (!r.ok || !r.read) throw new Error(JSON.stringify(r));
    expect(r.read).toMatchObject({ table: { kind: 'mbr' }, contents: [{ kind: 'ext', label: 'armbi_root' }], zones: [{ id: 'table' }, { id: 'loader', firstLba: 64, lastLba: 32767 }] });
  });
  it('the old parameter block cannot be written over, and its partitions are only backed up', async () => {
    const rig = viaRockusb();
    const text = enc('CMDLINE: mtdparts=rk29xxnand:0x00002000@0x00002000(uboot),-@0x00010000(rootfs)\n');
    const block = new Uint8Array(8 + text.length + 4); block.set(enc('PARM')); block.set(text, 8);
    new DataView(block.buffer).setUint32(4, text.length, true); new DataView(block.buffer).setUint32(8 + text.length, rkcrc32(text), true);
    rig.write(0x2000 * 512, block); rig.write(0x4000 * 512, enc('LOADER  '));
    const { shown, read } = await shownOf(rig);
    expect(read.table).toMatchObject({ kind: 'parameter', parts: [{ name: 'uboot', firstLba: 0x4000 }, { name: 'rootfs', firstLba: 0x12000 }] });
    const uboot = { name: 'uboot', index: 1, firstLba: 0x4000, sectors: 0x2000 };
    expect((await run(rig, { kind: 'backup', boardId: 'tspi3m', shown, area: uboot })).saved.length).toBe(4 * MiB);
    expect((await run(rig, { kind: 'erase', boardId: 'tspi3m', shown, area: uboot, quick: false })).r).toMatchObject({ ok: false, reason: expect.stringMatching(/only read here/) });
    expect((await run(rig, { kind: 'erase', boardId: 'tspi3m', shown, area: { name: null, firstLba: 0x2010, sectors: 1 }, quick: false })).r).toMatchObject({ ok: false, reason: expect.stringMatching(/hold the partition table/) });
    expect(rig.writes()).toBe(0);
  });
});

describe('the SPI NOR flash of the ROCK 4D', () => {
  it('is selected, its settings area named, and its table not replaced', async () => {
    const spi = woaBoard('rock4d')!.spi!;
    const rig = viaRockusb({ storages: { 1: SIZE, 9: spi.bytes }, defaultStorage: 9 });
    rig.write(0, spiImage({ settings: store() }));
    const { shown, read } = await shownOf(rig, 'rock4d');
    expect(shown.capacity).toBe(spi.bytes);
    expect(read.readable).toBe(spi.bytes);
    expect(read.zones.map((z) => z.id)).toEqual(['table', 'loader', 'firmware', 'settings']);
    const x = await run(rig, { kind: 'import', boardId: 'rock4d', shown, fileName: 'x', file: factoryTable(SECTORS).primary });
    expect(x.r).toMatchObject({ ok: false, reason: expect.stringMatching(/fixed table/) });
    expect(rig.writes()).toBe(0);
  });
});
