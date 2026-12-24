import { describe, expect, it } from 'vitest';
import { addArmbianView, AddError, lookForRoom, parseBackupGpt, planAddArmbian, runAddArmbian, type AddInput } from '../src/woa/add-armbian';
import { readArmbianImage, SLOT_LBA, SLOT_SECTORS, TYPE_LINUX_ROOT_ARM64 } from '../src/woa/armbian-hybrid';
import { woaBoard } from '../src/woa/boards';
import { buildGpt, lastUsableLba, parsePrimaryGpt, SECTOR, TYPE_BASIC_DATA, TYPE_ESP, TYPE_RK_FIRMWARE, type GptPartition, type NewPartition } from '../src/woa/gpt';
import { bytesSource } from '../src/woa/pieces';
import { fakeArmbian } from './armbian-fixture';

const DISK = 121110528; // TaishanPi 3M, 64 GB
const END = lastUsableLba(DISK);
const TYPE_MSR = 'e3c9e316-0b5c-4db8-817d-f92df00215ae';
const TYPE_RECOVERY = 'de94bba4-06d1-4d40-a16a-bfd50179d6ac';
const GIB = (1024 ** 3) / SECTOR;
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

const g = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const FW: NewPartition = { type: TYPE_RK_FIRMWARE, guid: g(1), firstLba: 64, lastLba: 131071, name: 'firmware' };
const ESP: NewPartition = { type: TYPE_ESP, guid: g(2), firstLba: 131072, lastLba: 131072 + 204800 - 1, name: 'EFI system partition' };
const MSR: NewPartition = { type: TYPE_MSR, guid: g(3), firstLba: 335872, lastLba: 335872 + 32768 - 1, name: 'Microsoft reserved partition' };
const WIN_FIRST = 368640;
const win = (lastLba: number): NewPartition => ({ type: TYPE_BASIC_DATA, guid: g(4), firstLba: WIN_FIRST, lastLba, name: 'Basic data partition' });

function disk(parts: NewPartition[], o: { ntfsSectors?: number } = {}): { d: Disk; input: () => AddInput } {
  const d = new Disk();
  const t = buildGpt({ diskSectors: DISK, diskGuid: g(99), keep: null, parts });
  d.write(0, t.primary);
  d.write(t.backupStart, t.backup);
  const w = parts.find((p) => p.type === TYPE_BASIC_DATA);
  if (w) d.write(w.firstLba, ntfsBoot(o.ntfsSectors ?? w.lastLba - w.firstLba + 1));
  const input = (): AddInput => {
    const head = d.read(0, 34);
    const firstSectors: Record<number, Uint8Array> = {};
    try { for (const p of parsePrimaryGpt(head).partitions) firstSectors[p.index] = d.read(p.firstLba, 1); } catch { /* the plan says so */ }
    return { board: tspi, diskSectors: DISK, head, tail: d.read(DISK - 33, 33), firstSectors, armbian, rand: rand() };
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
    expect(plan.writes.map((w) => w.step)).toEqual(['root', 'slot', 'backup-entries', 'backup-header', 'primary-entries', 'primary-header']);
    expect(plan.save.map((s) => s.name)).toEqual(['gpt-primary-sectors-0-33.bin', `gpt-backup-sectors-${DISK - 33}-${DISK - 1}.bin`]);
    expect(plan.save[0].data).toEqual(i.head);
    for (const w of plan.writes) d.write(w.lba, w.source.read(0, w.source.size));
    for (const v of plan.verify) expect(d.read(v.lba, v.data.length / SECTOR)).toEqual(v.data);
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
    expect(plan.confirm.en[0]).toMatch(/^Windows stays/);
    expect(plan.confirm.zh[0]).toMatch(/^Windows 保留/);
    // A second time: refused, a Linux partition is there.
    expect(code(() => planAddArmbian(input()))).toBe('armbian-there');
  });

  it('writes only the free range, the slot and the two tables', () => {
    const { input } = disk([FW, ESP, MSR, win(FREE_FROM - 1)]);
    const plan = planAddArmbian(input());
    const allowed: Array<[number, number]> = [[FREE_FROM, END], [SLOT_LBA, SLOT_LBA + SLOT_SECTORS - 1], [1, 33], [DISK - 33, DISK - 1]];
    for (const w of [...plan.writes, ...plan.undo]) {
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
      expect((e as AddError).en).toMatch(/has 0\.0 GB of free space.*needs 4\.3 GB.*4\.3 GB are missing.*Nothing was written/);
      expect((e as AddError).zh).toMatch(/还差 4\.3 GB/);
    }
    // Too little: 1 GiB free.
    const small = disk([FW, ESP, MSR, win(END - GIB)]);
    expect(lookForRoom(small.input()).freeBytes).toBeLessThanOrEqual(GIB * SECTOR);
    expect(code(() => planAddArmbian(small.input()))).toBe('no-room');
  });

  it('a Recovery partition last: Armbian goes before it, in whole MiB, and the Recovery entry stays', () => {
    const recFirst = Math.floor((END - 2 * GIB) / 2048) * 2048;
    const rec: NewPartition = { type: TYPE_RECOVERY, guid: g(5), firstLba: recFirst, lastLba: recFirst + GIB - 1, name: 'Recovery' };
    const { d, input } = disk([FW, ESP, MSR, win(FREE_FROM - 1), rec]);
    const plan = planAddArmbian(input());
    expect(plan.partition).toMatchObject({ index: 6, firstLba: FREE_FROM, lastLba: recFirst - 1 });
    for (const w of plan.writes) d.write(w.lba, w.source.read(0, w.source.size));
    expect(parsePrimaryGpt(d.read(0, 34)).partitions.find((p) => p.index === 5)).toMatchObject({ type: TYPE_RECOVERY, firstLba: recFirst });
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
    // Boards without the slot.
    for (const id of ['tspi1m', 'tspi4m', 'rock4d']) expect(code(() => planAddArmbian({ ...disk(ok).input(), board: woaBoard(id)! })), id).toBe('board');
  });

  it('over MaskROM the end cannot be read: planned all the same, and it says so', () => {
    const { input } = disk([FW, ESP, MSR, win(FREE_FROM - 1)]);
    const plan = planAddArmbian({ ...input(), tail: null });
    expect(plan.backupUnread).toBe(true);
    expect(plan.save).toHaveLength(1);
    expect(plan.undo.map((w) => w.step)).toEqual(['primary-entries', 'primary-header']);
  });

  it('a cut at every write, and at every sector of the tables: a valid table with every old entry is always found', () => {
    const { d, input } = disk([FW, ESP, MSR, win(FREE_FROM - 1)]);
    const i = input();
    const old = parsePrimaryGpt(i.head).partitions;
    const plan = planAddArmbian(i);
    const done = d.copy();
    let checked = 0;
    for (const w of plan.writes) {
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
    // And back: the undo writes leave the table that was read.
    for (const w of plan.undo) done.write(w.lba, w.source.read(0, w.source.size));
    expect(done.read(0, 34)).toEqual(i.head);
    expect(done.read(DISK - 33, 33)).toEqual(i.tail);
  });
});

describe('running the plan', () => {
  const setup = () => {
    const { d, input } = disk([FW, ESP, MSR, win(WIN_FIRST + 40 * GIB - 1)]);
    const plan = planAddArmbian(input());
    const log: string[] = [];
    const io = {
      read: async (lba: number, n: number) => d.read(lba, n),
      write: async (lba: number, s: { read(o: number, n: number): Uint8Array; size: number }, label: string) => { log.push(label); d.write(lba, s.read(0, s.size)); return true; },
      save: async (name: string) => { log.push(`save ${name}`); return true; },
    };
    return { d, plan, log, io };
  };

  it('saves the old table before the first write, writes in order, reads back', async () => {
    const { plan, log, io } = setup();
    const r = await runAddArmbian(io, plan);
    expect(r).toEqual({ ok: true, unchecked: [] });
    expect(log.slice(0, 3)).toEqual(['save gpt-primary-sectors-0-33.bin', `save gpt-backup-sectors-${DISK - 33}-${DISK - 1}.bin`, 'Armbian root file system']);
    expect(log[log.length - 1]).toBe('Partition table, header');
    // Over MaskROM the backup table is past what a read proves.
    const m = setup();
    expect(await runAddArmbian(m.io, m.plan, { trustedBytes: 32 * 1024 * 1024 })).toEqual({ ok: true, unchecked: ['Backup partition table', 'Armbian U-Boot'] }); // the slot starts at 32 MiB; the SPL checks its hashes
  });

  it('writes nothing when the table changed since it was shown, or the copy cannot be saved', async () => {
    const a = setup();
    a.d.write(40, new Uint8Array(SECTOR)); // not the table: still the same
    a.d.write(33, new Uint8Array(SECTOR).fill(1));
    expect(await runAddArmbian(a.io, a.plan)).toMatchObject({ ok: false, code: 'changed', written: false });
    const b = setup();
    expect(await runAddArmbian({ ...b.io, save: async () => false }, b.plan)).toMatchObject({ ok: false, code: 'save', written: false });
    expect(a.log.concat(b.log).filter((x) => !x.startsWith('save'))).toEqual([]);
  });

  it('stops at a failed write and at a read back that differs', async () => {
    const a = setup();
    let n = 0;
    const r = await runAddArmbian({ ...a.io, write: async (lba, s, label) => (++n === 3 ? false : a.io.write(lba, s, label)) }, a.plan);
    expect(r).toMatchObject({ ok: false, code: 'write', step: 'backup-entries', written: true });
    expect(parsePrimaryGpt(a.d.read(0, 34)).partitions).toHaveLength(4);
    const b = setup();
    const v = await runAddArmbian({ ...b.io, read: async (lba, k) => (lba === 1 ? new Uint8Array(k * SECTOR) : b.d.read(lba, k)) }, b.plan);
    expect(v).toMatchObject({ ok: false, code: 'verify', written: true });
  });
});

describe('the task as the page shows it', () => {
  it('shows the table, where Armbian goes, and is on only with a Windows and enough room', () => {
    const ok = addArmbianView(disk([FW, ESP, MSR, win(WIN_FIRST + 40 * GIB - 1)]).input());
    expect(ok).toMatchObject({ on: true, shown: true, code: 'ok', missingBytes: 0 });
    expect(ok.rows.map((r) => r.role ?? r.kind)).toEqual(['firmware', 'partition', 'partition', 'windows', 'armbian-goes-here']);
    expect(ok.en).toMatch(/^Windows is installed\. 18\.9 GB are free/);
    const full = addArmbianView(disk([FW, ESP, MSR, win(END)]).input());
    expect(full).toMatchObject({ on: false, shown: true, code: 'no-room' });
    expect(full.en).toMatch(/4\.3 GB are missing\. Make Windows' partition smaller first\.$/);
    expect(full.zh).toMatch(/还差 4\.3 GB。请先缩小 Windows 分区。$/);
    const noWin = addArmbianView(disk([FW]).input());
    expect(noWin).toMatchObject({ on: false, shown: true, code: 'no-windows' });
    expect(noWin.en).not.toMatch(/Nothing was written/);
    expect(noWin.zh).not.toMatch(/未写入/);
    expect(addArmbianView({ ...disk([FW]).input(), board: woaBoard('tspi4m')! })).toMatchObject({ on: false, shown: false, code: 'board' });
  });
});
