import { describe, expect, it } from 'vitest';
import { AddError, lookForRoom, parseBackupGpt, planAddArmbian, type AddInput, type AddPlan } from '../src/woa/add-armbian';
import { addArmbian, writePlan, type AddResult, type AddSummary } from '../src/woa/add-armbian-job';
import { readArmbianImage, SLOT_LBA, SLOT_SECTORS, TYPE_LINUX_ROOT_ARM64 } from '../src/woa/armbian-hybrid';
import { woaBoard } from '../src/woa/boards';
import { buildGpt, lastUsableLba, parsePrimaryGpt, SECTOR, TYPE_BASIC_DATA, TYPE_ESP, TYPE_RK_FIRMWARE, type GptPartition, type NewPartition } from '../src/woa/gpt';
import { bytesSource } from '../src/woa/pieces';
import { backupFileProblem } from '../src/woa/pre-write-backup';
import { parseInfo, type End } from '../src/usbdisk/contract';
import type { Disk as UsbDisk } from '../src/usbdisk/frames';
import { fakeArmbian } from './armbian-fixture';
import { infoBlock } from './fake-usb-disk';
import { DISK, ESP, FW, fatBoot, g, GIB, MSR, ntfsVolume, win, WIN_FIRST, windowsEmmc } from './windows-emmc-fixture';

const END = lastUsableLba(DISK);
const TYPE_RECOVERY = 'de94bba4-06d1-4d40-a16a-bfd50179d6ac';
const rand = () => { let x = 7; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); };
const armbian = readArmbianImage(bytesSource(fakeArmbian()));
const tspi = woaBoard('tspi3m')!;

/** A disk that keeps only the sectors written to it. */
class Disk {
  s = new Map<number, Uint8Array>();
  read(lba: number, n: number): Uint8Array {
    const out = new Uint8Array(n * SECTOR);
    for (let i = 0; i < n; i++) { const x = this.s.get(lba + i); if (x) out.set(x, i * SECTOR); }
    return out;
  }
  /** Write, or only the first `cut` sectors of it. */
  write(lba: number, data: Uint8Array, cut = Infinity): void {
    for (let i = 0; i * SECTOR < data.length && i < cut; i++) this.s.set(lba + i, data.slice(i * SECTOR, (i + 1) * SECTOR));
  }
  copy(): Disk { const d = new Disk(); d.s = new Map(this.s); return d; }
}

function ntfsBoot(sectors: number): Uint8Array {
  const b = new Uint8Array(SECTOR);
  b.set(new TextEncoder().encode('NTFS    '), 3);
  new DataView(b.buffer).setBigUint64(0x28, BigInt(sectors - 1), true);
  b[510] = 0x55; b[511] = 0xaa;
  return b;
}

const writesOf = (p: AddPlan) => [p.root, p.slot, ...p.backup, ...p.primary];

function disk(parts: NewPartition[], o: { ntfsSectors?: number } = {}): { d: Disk; input: () => AddInput } {
  const d = new Disk();
  const t = buildGpt({ diskSectors: DISK, diskGuid: g(99), keep: null, parts });
  d.write(0, t.primary);
  d.write(t.backupStart, t.backup);
  const esp = parts.find((p) => p.type === TYPE_ESP);
  if (esp) d.write(esp.firstLba, fatBoot());
  const w = parts.find((p) => p.type === TYPE_BASIC_DATA);
  if (w) d.write(w.firstLba, ntfsBoot(o.ntfsSectors ?? w.lastLba - w.firstLba + 1));
  const input = (): AddInput => {
    const head = d.read(0, 34);
    const firstSectors: Record<number, Uint8Array> = {};
    try { for (const p of parsePrimaryGpt(head).partitions) firstSectors[p.index] = d.read(p.firstLba, 1); } catch { /* the plan says so */ }
    return { board: tspi, diskSectors: DISK, head, tail: d.read(DISK - 33, 33), firstSectors, armbian, slotBefore: d.read(SLOT_LBA, armbian.fit.size / SECTOR), rand: rand() };
  };
  return { d, input };
}

const code = (f: () => unknown): string => { try { f(); } catch (e) { if (e instanceof AddError) { expect(e.zh).toMatch(/[\u4e00-\u9fff]/); expect(e.en + e.zh).not.toMatch(/[\u2013\u2014]/); return e.code; } throw e; } return 'ok'; };

/** The table a reader finds: the primary, or the backup when the primary is not valid. */
function found(d: Disk): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  try {
    for (const p of parsePrimaryGpt(d.read(0, 34)).partitions) out.set(p.index, p.raw);
    return out;
  } catch { /* the backup */ }
  const b = parseBackupGpt(d.read(DISK - 33, 33), DISK);
  if (typeof b === 'string') throw new Error(`no valid table at all: ${b}`);
  for (let i = 0; i < 128; i++) { const e = b.entries.slice(i * 128, (i + 1) * 128); if (e.some((x) => x)) out.set(i + 1, e); }
  return out;
}

describe('Armbian added beside an installed Windows', () => {
  const FREE_FROM = WIN_FIRST + 40 * GIB;

  it('free space at the end: one more entry, every old one as it was, the partition ends at the last usable sector', () => {
    const { d, input } = disk([FW, ESP, MSR, win(FREE_FROM - 1)]);
    const i = input();
    const before = parsePrimaryGpt(i.head).partitions;
    const plan = planAddArmbian(i);
    expect(plan.partition).toMatchObject({ index: 5, firstLba: FREE_FROM, lastLba: END });
    expect(plan.windows.index).toBe(4);
    expect(writesOf(plan).map((w) => w.step)).toEqual(['root', 'slot', 'backup-entries', 'backup-header', 'primary-entries', 'primary-header']);
    expect(plan.save.map((s) => s.name)).toEqual(['gpt-primary-sectors-0-33.bin', `gpt-backup-sectors-${DISK - 33}-${DISK - 1}.bin`, `slot-sectors-${SLOT_LBA}-${SLOT_LBA + armbian.fit.size / SECTOR - 1}.bin`]);
    expect(plan.save[0].data).toEqual(i.head);
    // The main process takes them as they are.
    for (const f of plan.save) expect(backupFileProblem(f), f.name).toBeNull();
    expect(backupFileProblem({ name: plan.save[2].name, data: new Uint8Array(SLOT_SECTORS * SECTOR) })).toBeNull();
    for (const w of writesOf(plan)) d.write(w.lba, w.source.read(0, w.source.size));
    const after = parsePrimaryGpt(d.read(0, 34));
    expect(after.diskGuid).toBe(g(99));
    for (const p of before) expect(after.partitions.find((x) => x.index === p.index)!.raw).toEqual(p.raw);
    const a = after.partitions.find((x) => x.index === 5) as GptPartition;
    expect(a).toMatchObject({ type: TYPE_LINUX_ROOT_ARM64, name: 'Armbian', attributes: 4n });
    const b = parseBackupGpt(d.read(DISK - 33, 33), DISK);
    expect(typeof b).not.toBe('string');
    expect((b as { entries: Uint8Array }).entries).toEqual(d.read(2, 32));
    // Sector 0, the request sector and Windows were never written.
    expect(d.read(0, 1)).toEqual(i.head.slice(0, SECTOR));
    expect(d.s.has(0x3fff)).toBe(false);
    // A second time: refused, a Linux partition is there.
    expect(code(() => planAddArmbian(input()))).toBe('armbian-there');
  });

  it('writes only the free range, the slot and the two tables', () => {
    const { input } = disk([FW, ESP, MSR, win(FREE_FROM - 1)]);
    const plan = planAddArmbian(input());
    const allowed: Array<[number, number]> = [[FREE_FROM, END], [SLOT_LBA, SLOT_LBA + SLOT_SECTORS - 1], [1, 33], [DISK - 33, DISK - 1]];
    for (const w of writesOf(plan)) {
      const last = w.lba + w.source.size / SECTOR - 1;
      expect(allowed.some(([a, b]) => w.lba >= a && last <= b), w.label).toBe(true);
    }
  });

  it('no free space: says how much is there and how much is missing', () => {
    const { input } = disk([FW, ESP, MSR, win(END)]);
    const room = lookForRoom(input());
    expect(room.freeBytes).toBe(0);
    expect(room.missingBytes).toBe(room.needBytes);
    try { planAddArmbian(input()); expect.unreachable(); } catch (e) {
      expect((e as AddError).code).toBe('no-room');
      expect((e as AddError).en).toMatch(/has 0\.0 GB of free space.*needs 4\.3 GB.*4\.3 GB are missing.*smaller in Windows first.*Nothing was written/);
      expect((e as AddError).zh).toMatch(/还差 4\.3 GB/);
    }
    // Too little: 1 GiB free.
    const small = disk([FW, ESP, MSR, win(END - GIB)]);
    expect(lookForRoom(small.input()).freeBytes).toBeLessThanOrEqual(GIB * SECTOR);
    expect(code(() => planAddArmbian(small.input()))).toBe('no-room');
  });

  it('free space in front of a Recovery partition is not used, and is told apart from no space', () => {
    const recFirst = Math.floor((END - 2 * GIB) / 2048) * 2048;
    const rec = (lastLba: number): NewPartition => ({ type: TYPE_RECOVERY, guid: g(5), firstLba: recFirst, lastLba, name: 'Recovery' });
    const x = disk([FW, ESP, MSR, win(FREE_FROM - 1), rec(END)]);
    expect(lookForRoom(x.input())).toMatchObject({ freeBytes: 0, betweenBytes: (recFirst - FREE_FROM) * SECTOR });
    expect(code(() => planAddArmbian(x.input()))).toBe('not-at-end');
    // Room behind the Recovery partition is at the end: used, and the Recovery entry stays as it is.
    const early = { ...rec(0), firstLba: FREE_FROM, lastLba: FREE_FROM + GIB - 1 };
    const { d, input } = disk([FW, ESP, MSR, win(FREE_FROM - 1), early]);
    const plan = planAddArmbian(input());
    expect(plan.partition).toMatchObject({ index: 6, firstLba: FREE_FROM + GIB, lastLba: END });
    for (const w of writesOf(plan)) d.write(w.lba, w.source.read(0, w.source.size));
    expect(parsePrimaryGpt(d.read(0, 34)).partitions.find((p) => p.index === 5)).toMatchObject({ type: TYPE_RECOVERY, firstLba: FREE_FROM });
  });

  it('refuses what does not look as expected', () => {
    const ok = [FW, ESP, MSR, win(FREE_FROM - 1)];
    // No table, a damaged one.
    const blank = disk(ok); blank.d.s.delete(1);
    expect(code(() => planAddArmbian(blank.input()))).toBe('table');
    // A table made for a smaller disk.
    const other = new Disk();
    const t = buildGpt({ diskSectors: DISK - 2048, diskGuid: g(99), keep: null, parts: ok });
    other.write(0, t.primary);
    expect(code(() => planAddArmbian({ ...disk(ok).input(), head: other.read(0, 34) }))).toBe('size');
    // The two copies differ.
    const differ = disk(ok);
    const b = buildGpt({ diskSectors: DISK, diskGuid: g(99), keep: null, parts: ok.slice(0, 3) });
    differ.d.write(b.backupStart, b.backup);
    expect(code(() => planAddArmbian(differ.input()))).toBe('backup');
    // No backup at all.
    const none = disk(ok); none.d.s.delete(DISK - 1);
    expect(code(() => planAddArmbian(none.input()))).toBe('backup');
    // No firmware partition (another project's firmware, Windows from 16 MiB).
    expect(code(() => planAddArmbian(disk([{ ...ESP, firstLba: 32768 }, MSR, win(FREE_FROM - 1)]).input()))).toBe('firmware');
    // No Windows: firmware only, or Armbian alone.
    expect(code(() => planAddArmbian(disk([FW]).input()))).toBe('no-windows');
    expect(code(() => planAddArmbian(disk([FW, { type: TYPE_LINUX_ROOT_ARM64, guid: g(7), firstLba: 131072, lastLba: END, name: 'Armbian' }]).input()))).toBe('armbian-there');
    // A partition where NTFS should be, without NTFS in it (BitLocker, or something else).
    const raw = disk(ok); raw.d.s.delete(WIN_FIRST);
    expect(code(() => planAddArmbian(raw.input()))).toBe('ntfs');
    // The file system larger than its partition: a shrink stopped half way.
    expect(code(() => planAddArmbian(disk(ok, { ntfsSectors: END - WIN_FIRST }).input()))).toBe('half-shrunk');
    // Encrypted, on Windows' partition or another one.
    const locked = disk(ok); const fve = ntfsBoot(1); fve.set(new TextEncoder().encode('-FVE-FS-'), 3); locked.d.write(WIN_FIRST, fve);
    expect(code(() => planAddArmbian(locked.input()))).toBe('bitlocker');
    // The EFI partition is not where the table says, and a partition nobody knows.
    const moved = disk(ok); moved.d.s.delete(ESP.firstLba);
    expect(code(() => planAddArmbian(moved.input()))).toBe('unknown');
    expect(code(() => planAddArmbian(disk([FW, ESP, MSR, win(FREE_FROM - 1), { type: g(1234), guid: g(8), firstLba: FREE_FROM, lastLba: FREE_FROM + 2047, name: 'other' }]).input()))).toBe('unknown');
    // What lies in the slot could not be read.
    expect(code(() => planAddArmbian({ ...disk(ok).input(), slotBefore: new Uint8Array(SECTOR) }))).toBe('firmware');
    // Boards without the slot.
    for (const id of ['tspi1m', 'tspi4m', 'rock4d']) expect(code(() => planAddArmbian({ ...disk(ok).input(), board: woaBoard(id)! })), id).toBe('board');
  });

  it('a cut at every write, and at every sector of the tables: a valid table with every old entry is always found', () => {
    const { d, input } = disk([FW, ESP, MSR, win(FREE_FROM - 1)]);
    const i = input();
    const old = parsePrimaryGpt(i.head).partitions;
    const plan = planAddArmbian(i);
    const done = d.copy();
    let checked = 0;
    for (const w of writesOf(plan)) {
      const data = w.source.read(0, w.source.size);
      const n = data.length / SECTOR;
      const cuts = n <= 33 ? Array.from({ length: n + 1 }, (_, k) => k) : [0, 1, Math.floor(n / 2), n];
      for (const cut of cuts) {
        const x = done.copy();
        x.write(w.lba, data, cut);
        const t = found(x);
        for (const p of old) expect(t.get(p.index), `${w.step} cut at ${cut}, entry ${p.index}`).toEqual(p.raw);
        // Nothing but the new entry besides the old ones.
        expect(t.size === old.length || t.size === old.length + 1).toBe(true);
        expect(x.read(WIN_FIRST, 1)).toEqual(d.read(WIN_FIRST, 1));
        checked++;
        // Until the backup table is whole, the old primary is the valid one.
        if (w.step === 'root' || w.step === 'slot' || w.step === 'backup-entries') expect(parsePrimaryGpt(x.read(0, 34)).partitions).toHaveLength(old.length);
      }
      done.write(w.lba, data);
    }
    expect(checked).toBeGreaterThan(70);
  });
});

/** The board's eMMC as the USB disk of one session, with a fault at the n-th write or read back. */
function session(d: Disk, o: { failAt?: number; failFrom?: number; wrongAt?: number; gone?: boolean } = {}) {
  let n = 0;
  const s = { ended: null as End | null, log: [] as string[], writes: [] as number[] };
  const disk_: UsbDisk = {
    write: async (at, data) => {
      n++;
      if (o.gone && n >= (o.failAt ?? Infinity)) throw new Error('the device is gone');
      if (n === o.failAt || n >= (o.failFrom ?? Infinity)) { d.write(at / SECTOR, data, Math.floor(data.length / SECTOR / 2)); throw new Error('pulled'); }
      s.writes.push(at / SECTOR);
      d.write(at / SECTOR, data);
      if (n === o.wrongAt) d.write(at / SECTOR, Uint8Array.from(data.subarray(0, SECTOR), (x) => x ^ 0xff));
    },
    read: async (at, length) => d.read(at / SECTOR, length / SECTOR),
    flush: async () => { if (o.gone && n >= (o.failAt ?? Infinity)) throw new Error('the device is gone'); },
    end: async (how) => { s.ended = how; },
  };
  return { ...s, state: s, disk: disk_, count: () => n };
}
const quiet = { stage: () => {}, progress: () => {} };

describe('writing the plan', () => {
  const setup = () => {
    const { d, input } = disk([FW, ESP, MSR, win(WIN_FIRST + 40 * GIB - 1)]);
    d.write(SLOT_LBA, new Uint8Array(SECTOR).fill(0x42));
    const i = input();
    return { d, i, plan: planAddArmbian(i) };
  };
  it('writes the tables only after the two before them read back, each step on the storage before the next', async () => {
    const { d, plan } = setup(), s = session(d);
    const r = await writePlan(s.disk, plan, quiet, () => {});
    expect(r).toEqual({ ok: true, skipped: false, written: writesOf(plan).reduce((n, w) => n + w.source.size, 0) });
    const first = s.state.writes.findIndex((x) => x === DISK - 33);
    expect(s.state.writes.slice(first)).toEqual([DISK - 33, DISK - 1, 2, 1]);
    expect(parsePrimaryGpt(d.read(0, 34)).partitions).toHaveLength(5);
  });
  it('a fault at any write: the old tables and the slot are back, and Windows was never written', async () => {
    const all = setup(), ok = session(all.d);
    await writePlan(ok.disk, all.plan, quiet, () => {});
    let tables = 0;
    for (let at = 1; at <= ok.count(); at++) for (const o of [{ failAt: at }, { wrongAt: at }]) {
      const x = setup(), windows = x.d.read(WIN_FIRST, 1);
      const r = await writePlan(session(x.d, o).disk, x.plan, quiet, () => {});
      expect(r, JSON.stringify(o)).toMatchObject({ ok: false });
      if (r.ok) continue;
      expect(r.partly, JSON.stringify(o)).toBeUndefined();
      expect(r.reason).toMatch(/Windows (is|and the partition table are) as (it was|they were)/);
      expect(x.d.read(0, 34)).toEqual(x.i.head);
      expect(x.d.read(DISK - 33, 33)).toEqual(x.i.tail);
      if (!/Only free space/.test(r.reason)) { tables++; expect(x.d.read(SLOT_LBA, armbian.fit.size / SECTOR)).toEqual(x.plan.old.slot); }
      expect(x.d.read(WIN_FIRST, 1)).toEqual(windows);
    }
    expect(tables).toBeGreaterThan(8);
  });
  it('a cable that is pulled for good: Windows is found, and the result says what to do', async () => {
    const all = setup(), ok = session(all.d);
    await writePlan(ok.disk, all.plan, quiet, () => {});
    let partly = 0;
    for (let at = 1; at <= ok.count(); at++) for (const o of [{ failAt: at, gone: true }, { failFrom: at }]) {
      const x = setup(), old = parsePrimaryGpt(x.i.head).partitions;
      const r = await writePlan(session(x.d, o).disk, x.plan, quiet, () => {});
      const t = found(x.d);
      for (const p of old) expect(t.get(p.index), `${JSON.stringify(o)}, entry ${p.index}`).toEqual(p.raw);
      if (!r.ok && r.partly) { partly++; expect(r.reason).toMatch(/One complete copy of the table is still on the eMMC.*"Import a table"/); }
    }
    expect(partly).toBeGreaterThan(5);
  });
});

const VOLUME = ntfsVolume(new URL('./fixtures/ntfs/windows.ntfs.gz', import.meta.url));
function installed(o: Parameters<typeof windowsEmmc>[1] = {}): Disk {
  const d = new Disk();
  for (const w of windowsEmmc(VOLUME, o)) d.write(w.lba, w.data);
  return d;
}
async function add(d: Disk, o: { code?: boolean; keep?: string | null; confirm?: (s: AddSummary) => boolean; info?: Parameters<typeof infoBlock>[0]; fault?: Parameters<typeof session>[1] } = {}) {
  const s = session(d, o.fault), info = { ...parseInfo(infoBlock(o.info ?? { board: 'tspi3m', bytes: DISK * SECTOR, flags: 1 | 2, protect: [] }))!, code: '123456' };
  const seen = { kept: [] as string[], asked: null as AddSummary | null, stages: [] as string[], closed: false };
  const usb = { look: async () => info, open: async () => ({ disk: s.disk, info, close: () => { seen.closed = true; } }), tell: () => {}, sameCode: async () => o.code ?? true, ...quiet };
  const r: AddResult = await addArmbian({ board: tspi, armbian, label: 'Armbian.img', desktop: false, usb, random: rand(),
    hooks: { stage: (x) => seen.stages.push(x), log: () => {}, keep: async (f) => { seen.kept.push(...f.map((x) => x.name)); return o.keep ?? null; }, confirm: async (x) => { seen.asked = x; return o.confirm ? o.confirm(x) : true; } } });
  return { r, seen, ended: s.state.ended, writes: s.state.writes };
}

describe('the job on a pretend board', () => {
  it('checks, keeps the old tables, asks, writes and restarts the board', async () => {
    const d = installed(), before = d.copy();
    const { r, seen, ended } = await add(d);
    expect(r).toMatchObject({ ok: true, capacity: DISK * SECTOR });
    expect(seen).toMatchObject({ closed: true, stages: ['detect', 'probe', 'confirm'] });
    expect(seen.kept).toHaveLength(3);
    expect(seen.asked).toMatchObject({ kind: 'add-armbian', windows: { name: 'Basic data partition', bytes: 40 * GIB * SECTOR }, armbian: { index: 5, label: 'Armbian.img' } });
    expect(ended).toBe('restart');
    expect(parsePrimaryGpt(d.read(0, 34)).partitions).toHaveLength(5);
    // Every sector outside the new partition, the slot and the two tables is as it was.
    const from = WIN_FIRST + 40 * GIB, slotEnd = SLOT_LBA + armbian.fit.size / SECTOR;
    // Compared as bytes: 130 000 calls of expect() take longer than the test may.
    const none = new Uint8Array(SECTOR), touched = [...d.s].filter(([lba, x]) => !(lba >= from || (lba >= SLOT_LBA && lba < slotEnd) || (lba >= 1 && lba < 34)) && Buffer.compare(before.s.get(lba) ?? none, x) !== 0);
    expect(touched.map(([lba]) => lba)).toEqual([]);
    // Once more: an Armbian is there now.
    expect((await add(d)).r).toMatchObject({ ok: false, reason: expect.stringMatching(/already has a Linux partition/) });
  });
  it('writes nothing when anything is not as it should be', async () => {
    const v = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
    const marked = installed(), rec = Number(v(VOLUME).getBigUint64(48, true)) * 4096 + 3 * 1024;
    let at = rec + v(VOLUME).getUint16(rec + 20, true);
    while (v(VOLUME).getUint32(at, true) !== 0x70) at += v(VOLUME).getUint32(at + 4, true);
    const flag = at + v(VOLUME).getUint16(at + 20, true) + 10, sector = VOLUME.slice(Math.floor(flag / SECTOR) * SECTOR, Math.floor(flag / SECTOR) * SECTOR + SECTOR);
    sector[flag % SECTOR] |= 1;
    marked.write(WIN_FIRST + Math.floor(flag / SECTOR), sector);
    const cases: Array<[Disk, Parameters<typeof add>[1], RegExp]> = [
      [marked, {}, /Windows wants to check its disk/],
      [installed({ spl: false }), {}, /cannot start Armbian/],
      [disk([FW, ESP, MSR, win(WIN_FIRST + 40 * GIB - 1)]).d, {}, /no boot loader at sector 64/],
      [installed({ parts: [FW, ESP, MSR, win(END)] }), {}, /4\.3 GB are missing/],
      [installed(), { code: false }, /number on the board's screen is another one/],
      [installed(), { info: { board: 'tspi3m', bytes: DISK * SECTOR, flags: 1, protect: [] } }, /read only/],
      [installed(), { info: { board: 'tspi3m', bytes: DISK * SECTOR, flags: 3, protect: [], storage: 2 } }, /another storage/],
      [installed(), { info: { board: 'tspi3m', bytes: DISK * SECTOR, flags: 3, protect: [{ start: 0, end: 34 * SECTOR }] } }, /protects a place/],
      [installed(), { keep: 'disk full' }, /could not be saved on this computer/],
      [installed(), { confirm: () => false }, /^Stopped before writing/],
    ];
    for (const [d, o, why] of cases) {
      const before = d.copy(), x = await add(d, o);
      expect(x.r, String(why)).toMatchObject({ ok: false, written: 0, reason: expect.stringMatching(why) });
      expect(!x.r.ok && x.r.reason, String(why)).toMatch(/Nothing was written\.$/);
      expect(x.writes, String(why)).toEqual([]);
      // The board starts its Windows again, unless its disk was never opened.
      expect(x.ended, String(why)).toBe(/number on|read only|another storage/.test(String(why)) ? null : 'restart');
      expect(d.s.size).toBe(before.s.size);
    }
    expect((await add(installed({ parts: [FW, ESP, MSR, win(END)] }))).r).toMatchObject({ room: true, zh: expect.stringMatching(/缩小 C: 盘/) });
    // The table changed while the question was open.
    const d = installed();
    const x = await add(d, { confirm: () => { d.write(33, new Uint8Array(SECTOR).fill(1)); return true; } });
    expect(x.r).toMatchObject({ ok: false, reason: expect.stringMatching(/not the one shown any more/) });
    expect(x.writes).toEqual([]);
  });
  it('a fault while writing: the old table is back and the board restarts; with a cable that is gone it is left as it is', async () => {
    const back = await add(installed(), { fault: { failAt: 5 } });
    expect(back.r).toMatchObject({ ok: false, reason: expect.stringMatching(/Windows/) });
    expect(back.ended).toBe('restart');
    const all = (await add(installed())).writes.length;
    const gone = await add(installed(), { fault: { failFrom: all } });
    expect(gone.r).toMatchObject({ ok: false, partly: 'eMMC' });
    expect(gone.ended).toBeNull();
  });
  it('the sleeping Windows is told to shut down', async () => {
    const d = installed();
    const { Ntfs } = await import('../src/repair/ntfs');
    const read = async (a: number, n: number) => d.read(a / SECTOR, n / SECTOR);
    const vol = await Ntfs.open(read, WIN_FIRST * SECTOR, VOLUME.length), f = (await vol.file('hiberfil.sys'))!;
    const p = vol.places(f, 0, 4)[0], s = d.read(p.at / SECTOR, 1);
    s.set(new TextEncoder().encode('HIBR'), p.at % SECTOR);
    d.write(Math.floor(p.at / SECTOR), s);
    expect((await add(d)).r).toMatchObject({ ok: false, written: 0, reason: expect.stringMatching(/asleep.*hold Shift/), zh: expect.stringMatching(/休眠/) });
  });
});
