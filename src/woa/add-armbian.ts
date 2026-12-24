// Add Armbian to a board on which Windows is already installed: into free
// space of the eMMC, without touching Windows, its files or the UEFI settings.
//
// Pure: the table read from the board goes in, a list of writes in a fixed
// order comes out. Nothing here talks to a board.
//
// What is written, in this order, and nothing else:
//   1. Armbian's root file system into the free range (no table names it yet)
//   2. Armbian's U-Boot FIT into the firmware's slot at 0x10000, which lies
//      inside the firmware partition (entry 1, 64..131071), not in Windows
//   3. the backup GPT: its entries, then its header (the last sector)
//   4. the primary GPT: its entries (sectors 2..33), then its header (sector 1)
// Sector 0 (the protective MBR) is not written. The UEFI settings (inside the
// firmware partition, before the slot) and the one-shot request sector 0x3FFF
// are not written: the firmware writes the request itself.
//
// A power cut: after 1 and 2 both tables are the old ones. During 3 the
// primary is the old one and valid. During 4 the entries are written before
// the header, so the primary fails its CRC until the header is there, and the
// backup, complete by then, is the table every reader falls back to. Either
// table holds every old entry byte for byte in its old place: Windows is found
// at each point. The new entry goes into the first empty entry after the last
// used one, so no partition changes its number.
//
// Armbian's first start (armbian-resize-filesystem): the partition ends at the
// last usable sector when the free range does, so the resize leaves the table
// alone (armbian-hybrid.ts resizeLeavesTableAlone). When another partition
// follows (a Recovery partition), growth is bounded by that partition.

import { armbianKeepsFirmware } from './armbian-alone';
import { ATTR_LEGACY_BOOTABLE, minArmbianBytes, resizeLeavesTableAlone, SLOT_LBA, SLOT_SECTORS, TYPE_LINUX_FS, TYPE_LINUX_ROOT_ARM64, type ArmbianParts } from './armbian-hybrid';
import type { WoaBoard } from './boards';
import { crc32, findFirmwarePartition, guidFromString, lastUsableLba, parsePrimaryGpt, PRIMARY_SECTORS, randomGuid, SECTOR, tableAround, TYPE_BASIC_DATA, TYPE_ESP, type GptPartition, type GptTable } from './gpt';
import { bytesSource, type ByteSource } from './pieces';

const MIB = 2048;
const ENTRIES_BYTES = 128 * 128;
const ENTRIES_SECTORS = 32;
/** The smallest NTFS partition taken for a Windows installation. */
const MIN_WINDOWS_SECTORS = (8 * 1024 ** 3) / SECTOR;

export type AddCode =
  | 'board' | 'table' | 'size' | 'backup' | 'firmware' | 'no-windows' | 'ntfs' | 'half-shrunk'
  | 'armbian-there' | 'no-room' | 'table-full' | 'resize';

/** A refusal: nothing was written. `en` and `zh` are whole sentences for the page. */
export class AddError extends Error {
  constructor(public code: AddCode, public en: string, public zh: string) { super(en); }
}

const gb = (bytes: number) => (bytes / 1e9).toFixed(1);

export interface AddInput {
  board: WoaBoard;
  diskSectors: number;
  /** Sectors 0..33 as read from the board. */
  head: Uint8Array;
  /** The last 33 sectors as read from the board, or null where they cannot be read (MaskROM past 32 MiB). */
  tail: Uint8Array | null;
  /** The first sector of each partition that may be Windows, by entry number: read by the caller, checked here. */
  firstSectors: Record<number, Uint8Array>;
  armbian: ArmbianParts;
  desktop?: boolean;
  rand: (n: number) => Uint8Array;
  /** The least room, for the tests; otherwise minArmbianBytes. */
  minBytes?: number;
}

export interface AddWrite { lba: number; source: ByteSource; label: string; step: 'root' | 'slot' | 'backup-entries' | 'backup-header' | 'primary-entries' | 'primary-header' }

export interface AddPlan {
  windows: GptPartition;
  /** The new entry. */
  partition: { index: number; firstLba: number; lastLba: number; guid: string; bytes: number };
  /** In the order they must be written. */
  writes: AddWrite[];
  /** Read back after the last write and compared. */
  verify: Array<{ lba: number; data: Uint8Array; label: string }>;
  /** Saved on the computer before the first write. */
  save: Array<{ name: string; data: Uint8Array }>;
  /** Puts the old table back: the old primary header last. */
  undo: AddWrite[];
  /** The tail could not be read: the backup table is written whole, not compared first. */
  backupUnread: boolean;
  confirm: { en: string[]; zh: string[] };
}

/** The backup table from the last 33 sectors, or a sentence saying why it is not one. */
export function parseBackupGpt(tail: Uint8Array, diskSectors: number): { entries: Uint8Array; header: Uint8Array } | string {
  if (tail.length !== (ENTRIES_SECTORS + 1) * SECTOR) return 'Fewer than 33 sectors were read from the end of the disk.';
  const header = tail.subarray(ENTRIES_SECTORS * SECTOR);
  const dv = new DataView(header.buffer, header.byteOffset, SECTOR);
  if (String.fromCharCode(...header.subarray(0, 8)) !== 'EFI PART') return 'The last sector holds no backup partition table.';
  const size = dv.getUint32(12, true);
  if (size < 92 || size > SECTOR) return 'The backup partition table header has an impossible size.';
  const copy = header.slice(0, size);
  new DataView(copy.buffer).setUint32(16, 0, true);
  if (crc32(copy) !== dv.getUint32(16, true)) return 'The backup partition table header is damaged.';
  if (dv.getBigUint64(24, true) !== BigInt(diskSectors - 1) || dv.getBigUint64(72, true) !== BigInt(diskSectors - 1 - ENTRIES_SECTORS)) return 'The backup partition table is not where it belongs on this disk.';
  const entries = tail.subarray(0, ENTRIES_BYTES);
  if (dv.getUint32(80, true) !== 128 || crc32(entries) !== dv.getUint32(88, true)) return 'The backup partition entries are damaged.';
  return { entries, header };
}

export interface Room {
  table: GptTable;
  windows: GptPartition;
  /** The free range Armbian would get, whole MiB, or null. */
  free: { firstLba: number; lastLba: number; bytes: number; atEnd: boolean } | null;
  /** The largest free range in bytes (0 when none). */
  freeBytes: number;
  needBytes: number;
  missingBytes: number;
}

/**
 * What the page shows before anything is chosen: is a Windows there, how much is free, what is missing.
 * Throws AddError when the task cannot be offered on this board as it is.
 */
export function lookForRoom(o: Omit<AddInput, 'rand'>): Room {
  const { board, diskSectors, head } = o;
  if (!armbianKeepsFirmware(board) || !board.emmc) {
    throw new AddError('board', `${board.name}: its firmware has no slot for Armbian's U-Boot on the eMMC, so Armbian cannot be added beside Windows there.`, `${board.name}：固件在 eMMC 上没有 Armbian U-Boot 的位置，无法在 Windows 旁加装 Armbian。`);
  }
  let table: GptTable;
  try { table = parsePrimaryGpt(head); } catch (e) {
    throw new AddError('table', `The partition table cannot be read: ${(e as Error).message} Nothing was written.`, `无法读取分区表：${(e as Error).message} 未写入任何内容。`);
  }
  const hdr = new DataView(head.buffer, head.byteOffset + SECTOR, SECTOR);
  if (table.backupLba !== diskSectors - 1 || table.firstUsable !== PRIMARY_SECTORS || table.lastUsable !== lastUsableLba(diskSectors) || hdr.getUint32(80, true) !== 128) {
    throw new AddError('size', 'The partition table was made for a disk of another size or has an unusual shape. Nothing was written.', '分区表是为另一种容量的磁盘建立的，或结构不常见。未写入任何内容。');
  }
  const entries = head.subarray(2 * SECTOR, 2 * SECTOR + ENTRIES_BYTES);
  if (o.tail) {
    const b = parseBackupGpt(o.tail, diskSectors);
    if (typeof b === 'string') throw new AddError('backup', `${b} Nothing was written.`, '磁盘末尾的备份分区表损坏或不在应有的位置。未写入任何内容。');
    if (!b.entries.every((x, i) => x === entries[i])) throw new AddError('backup', 'The two copies of the partition table differ. Nothing was written.', '两份分区表内容不一致。未写入任何内容。');
  }
  const fw = findFirmwarePartition(table);
  if (typeof fw === 'string') throw new AddError('firmware', `${fw} Nothing was written.`, '未找到 edk2-rk3576 固件分区（扇区 64 至 131071，第 1 项）。未写入任何内容。');
  // The slot lies inside the firmware partition by these numbers; say so in code, not in a comment.
  if (SLOT_LBA < fw.firstLba || SLOT_LBA + SLOT_SECTORS - 1 > fw.lastLba) throw new AddError('firmware', 'The firmware partition does not contain the slot for Armbian\'s U-Boot. Nothing was written.', '固件分区不包含 Armbian U-Boot 的位置。未写入任何内容。');

  const sorted = [...table.partitions].sort((a, b) => a.firstLba - b.firstLba);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].firstLba <= sorted[i - 1].lastLba) throw new AddError('table', 'Partitions in the table overlap. Nothing was written.', '分区表中有分区重叠。未写入任何内容。');
  }
  if (sorted.some((p) => p.lastLba > table.lastUsable || p.firstLba < PRIMARY_SECTORS)) throw new AddError('table', 'A partition lies outside the disk. Nothing was written.', '有分区超出磁盘范围。未写入任何内容。');
  if (table.partitions.some((p) => p.type === TYPE_LINUX_ROOT_ARM64 || p.type === TYPE_LINUX_FS)) {
    throw new AddError('armbian-there', 'The eMMC already has a Linux partition. Nothing was written.', 'eMMC 上已经有 Linux 分区。未写入任何内容。');
  }

  // A Windows: an EFI system partition, and an NTFS partition of 8 GB or more whose boot sector says NTFS.
  const esp = table.partitions.find((p) => p.type === TYPE_ESP);
  const candidates = table.partitions.filter((p) => p.type === TYPE_BASIC_DATA && p.lastLba - p.firstLba + 1 >= MIN_WINDOWS_SECTORS);
  if (!esp || candidates.length === 0) throw new AddError('no-windows', 'No Windows installation was found on the eMMC (no EFI system partition with a Windows partition). Nothing was written.', '在 eMMC 上没有找到已安装的 Windows（没有 EFI 系统分区和 Windows 分区）。未写入任何内容。');
  let windows: GptPartition | null = null;
  for (const p of candidates) {
    const s = o.firstSectors[p.index];
    if (!s || s.length < SECTOR || String.fromCharCode(...s.subarray(3, 11)) !== 'NTFS    ' || s[510] !== 0x55 || s[511] !== 0xaa) continue;
    // The file system must fit its partition: a shrink that stopped half way leaves it larger.
    const total = Number(new DataView(s.buffer, s.byteOffset, SECTOR).getBigUint64(0x28, true));
    if (total + 1 > p.lastLba - p.firstLba + 1) {
      throw new AddError('half-shrunk', `The Windows file system is larger than its partition (${p.name || `partition ${p.index}`}): a change of its size was not finished. Start Windows and let it check the disk. Nothing was written.`, 'Windows 文件系统比它的分区大：一次调整大小没有完成。请先启动 Windows 让它检查磁盘。未写入任何内容。');
    }
    windows = p;
    break;
  }
  if (!windows) throw new AddError('ntfs', 'The Windows partition does not hold an NTFS file system that can be read (it may be encrypted with BitLocker). Nothing was written.', 'Windows 分区上没有可读取的 NTFS 文件系统（可能已用 BitLocker 加密）。未写入任何内容。');

  // Free ranges behind the firmware partition, in whole MiB. The one that reaches the end of the disk keeps its end.
  let best: Room['free'] = null;
  for (let i = 0; i < sorted.length; i++) {
    const gapFirst = sorted[i].lastLba + 1;
    const gapLast = i + 1 < sorted.length ? sorted[i + 1].firstLba - 1 : table.lastUsable;
    const atEnd = i + 1 === sorted.length;
    const first = Math.ceil(gapFirst / MIB) * MIB;
    const last = atEnd ? gapLast : Math.floor((gapLast + 1) / MIB) * MIB - 1;
    if (first <= fw.lastLba || last < first) continue;
    const bytes = (last - first + 1) * SECTOR;
    if (!best || bytes > best.bytes) best = { firstLba: first, lastLba: last, bytes, atEnd };
  }
  const needBytes = o.minBytes ?? minArmbianBytes(o.armbian.root.size, !!o.desktop);
  const freeBytes = best ? best.bytes : 0;
  return { table, windows, free: best, freeBytes, needBytes, missingBytes: Math.max(0, needBytes - freeBytes) };
}

/** The writes that add Armbian. Throws AddError (nothing is to be written then). */
export function planAddArmbian(o: AddInput): AddPlan {
  const room = lookForRoom(o);
  const { diskSectors, head, armbian } = o;
  if (!room.free || room.missingBytes > 0) {
    throw new AddError('no-room',
      `The eMMC has ${gb(room.freeBytes)} GB of free space outside Windows; Armbian needs ${gb(room.needBytes)} GB, so ${gb(room.missingBytes)} GB are missing. Make Windows' partition smaller first. Nothing was written.`,
      `eMMC 上 Windows 之外的可用空间为 ${gb(room.freeBytes)} GB；Armbian 需要 ${gb(room.needBytes)} GB，还差 ${gb(room.missingBytes)} GB。请先缩小 Windows 分区。未写入任何内容。`);
  }
  const free = room.free;
  if (armbian.root.size > free.bytes || armbian.root.size % SECTOR) throw new AddError('no-room', 'Armbian\'s root file system does not fit the free space. Nothing was written.', 'Armbian 的根文件系统放不进可用空间。未写入任何内容。');
  if (armbian.fit.size > SLOT_SECTORS * SECTOR || armbian.fit.size % SECTOR) throw new AddError('firmware', 'Armbian\'s U-Boot is larger than the firmware\'s slot. Nothing was written.', 'Armbian 的 U-Boot 比固件预留的位置大。未写入任何内容。');
  if (free.atEnd && !resizeLeavesTableAlone(free.lastLba, diskSectors)) throw new AddError('resize', 'The Armbian partition would not end at the end of the eMMC. Nothing was written.', 'Armbian 分区不会结束在 eMMC 末尾。未写入任何内容。');

  // The new entry: the first empty one after the last used, so every old entry keeps its place and number.
  const oldEntries = head.slice(2 * SECTOR, 2 * SECTOR + ENTRIES_BYTES);
  const lastUsed = Math.max(...room.table.partitions.map((p) => p.index));
  if (lastUsed >= 128) throw new AddError('table-full', 'The partition table has no empty entry. Nothing was written.', '分区表没有空项。未写入任何内容。');
  const index = lastUsed + 1;
  const guid = randomGuid(o.rand);
  const entry = new Uint8Array(128);
  const dv = new DataView(entry.buffer);
  entry.set(guidFromString(TYPE_LINUX_ROOT_ARM64), 0);
  entry.set(guidFromString(guid), 16);
  dv.setBigUint64(32, BigInt(free.firstLba), true);
  dv.setBigUint64(40, BigInt(free.lastLba), true);
  dv.setBigUint64(48, ATTR_LEGACY_BOOTABLE, true);
  [...'Armbian'].forEach((c, i) => dv.setUint16(56 + i * 2, c.charCodeAt(0), true));
  const entries = oldEntries.slice();
  entries.set(entry, (index - 1) * 128);

  const built = tableAround({ diskSectors, diskGuid: room.table.diskGuid, entries });
  // Read the new primary as the firmware will, and hold it against the old one: every old entry as it was, one more.
  const after = parsePrimaryGpt(Uint8Array.from([...head.subarray(0, SECTOR), ...built.primary.subarray(SECTOR)]));
  const same = room.table.partitions.every((p) => { const q = after.partitions.find((x) => x.index === p.index); return !!q && q.raw.every((x, i) => x === p.raw[i]); });
  if (!same || after.partitions.length !== room.table.partitions.length + 1) throw new AddError('table', 'The new table does not read back as intended. Nothing was written.', '新分区表回读与预期不符。未写入任何内容。');

  const newHeader = built.primary.slice(SECTOR, 2 * SECTOR);
  const backupEntries = built.backup.slice(0, ENTRIES_BYTES);
  const backupHeader = built.backup.slice(ENTRIES_BYTES);
  const writes: AddWrite[] = [
    { step: 'root', lba: free.firstLba, source: armbian.root, label: 'Armbian root file system' },
    { step: 'slot', lba: SLOT_LBA, source: armbian.fit, label: 'Armbian U-Boot (firmware slot)' },
    { step: 'backup-entries', lba: built.backupStart, source: bytesSource(backupEntries), label: 'Backup partition table, entries' },
    { step: 'backup-header', lba: diskSectors - 1, source: bytesSource(backupHeader), label: 'Backup partition table, header' },
    { step: 'primary-entries', lba: 2, source: bytesSource(entries), label: 'Partition table, entries' },
    { step: 'primary-header', lba: 1, source: bytesSource(newHeader), label: 'Partition table, header' },
  ];
  const undo: AddWrite[] = [
    ...(o.tail ? [
      { step: 'backup-entries' as const, lba: built.backupStart, source: bytesSource(o.tail.slice(0, ENTRIES_BYTES)), label: 'Old backup partition table, entries' },
      { step: 'backup-header' as const, lba: diskSectors - 1, source: bytesSource(o.tail.slice(ENTRIES_BYTES)), label: 'Old backup partition table, header' },
    ] : []),
    { step: 'primary-entries', lba: 2, source: bytesSource(oldEntries), label: 'Old partition table, entries' },
    { step: 'primary-header', lba: 1, source: bytesSource(head.slice(SECTOR, 2 * SECTOR)), label: 'Old partition table, header' },
  ];
  const mib = (lba: number) => Math.floor(lba / MIB);
  const bytes = (free.lastLba - free.firstLba + 1) * SECTOR;
  const win = room.windows;
  return {
    windows: win,
    partition: { index, firstLba: free.firstLba, lastLba: free.lastLba, guid, bytes },
    writes, undo,
    verify: [
      { lba: 1, data: built.primary.slice(SECTOR), label: 'Partition table' },
      { lba: built.backupStart, data: built.backup, label: 'Backup partition table' },
      { lba: SLOT_LBA, data: armbian.fit.read(0, armbian.fit.size), label: 'Armbian U-Boot' },
    ],
    save: [
      { name: 'gpt-primary-sectors-0-33.bin', data: head.slice(0, PRIMARY_SECTORS * SECTOR) },
      ...(o.tail ? [{ name: `gpt-backup-sectors-${built.backupStart}-${diskSectors - 1}.bin`, data: o.tail.slice() }] : []),
    ],
    backupUnread: !o.tail,
    confirm: {
      en: [
        `Windows stays: its partition (${win.name || `partition ${win.index}`}, ${gb((win.lastLba - win.firstLba + 1) * SECTOR)} GB), its files and the UEFI settings are not written.`,
        `Armbian goes into the free ${gb(bytes)} GB from ${mib(free.firstLba)} MiB to ${mib(free.lastLba + 1)} MiB, as partition ${index}.`,
        'Armbian\'s U-Boot goes into the firmware\'s slot at 32 MiB, inside the firmware partition.',
        'The partition table gets one more entry. Both copies are written and read back; the old table is saved on this computer first.',
        'Nothing else is written.',
      ],
      zh: [
        `Windows 保留：它的分区（${win.name || `第 ${win.index} 分区`}，${gb((win.lastLba - win.firstLba + 1) * SECTOR)} GB）、文件和 UEFI 设置都不会被写入。`,
        `Armbian 写入 ${mib(free.firstLba)} MiB 到 ${mib(free.lastLba + 1)} MiB 的 ${gb(bytes)} GB 可用空间，成为第 ${index} 分区。`,
        'Armbian 的 U-Boot 写入固件分区内 32 MiB 处的预留位置。',
        '分区表增加一项。两份分区表都会写入并回读核对；旧分区表先保存到这台电脑。',
        '其他位置一概不写。',
      ],
    },
  };
}

// --- running it ---------------------------------------------------------------

/** The board as the run needs it: MaskROM (wl, rl) or the board's storage as a USB disk. */
export interface AddIo {
  read(lba: number, sectors: number): Promise<Uint8Array | null>;
  write(lba: number, source: ByteSource, label: string): Promise<boolean>;
  /** Keep a file on this computer; false when it could not be kept. */
  save(name: string, data: Uint8Array): Promise<boolean>;
}

export type AddResult =
  | { ok: true; unchecked: string[] }
  | { ok: false; code: 'changed' | 'save' | 'write' | 'verify'; step: string; written: boolean; en: string; zh: string };

/**
 * Run a plan: read the table again and hold it against the one the plan was made from, save the old table,
 * write in the plan's order, read back. Stops at the first thing that fails and says whether anything was written.
 * `trustedBytes`: reads past it are not taken as proof (MaskROM, maskrom-regions.ts TRUSTED_READ_BYTES).
 */
export async function runAddArmbian(io: AddIo, plan: AddPlan, o: { trustedBytes?: number } = {}): Promise<AddResult> {
  const stop = (code: 'changed' | 'save' | 'write' | 'verify', step: string, written: boolean, en: string, zh: string): AddResult => ({ ok: false, code, step, written, en, zh });
  const head = await io.read(0, PRIMARY_SECTORS);
  const was = plan.save[0].data;
  if (!head || head.length !== was.length || !head.every((x, i) => x === was[i])) {
    return stop('changed', 'table', false, 'The partition table on the board is not the one that was shown. Nothing was written.', '开发板上的分区表与刚才显示的不同。未写入任何内容。');
  }
  for (const f of plan.save) {
    if (!(await io.save(f.name, f.data))) return stop('save', f.name, false, 'The old partition table could not be saved on this computer. Nothing was written.', '无法把旧分区表保存到这台电脑。未写入任何内容。');
  }
  let written = false;
  for (const w of plan.writes) {
    if (!(await io.write(w.lba, w.source, w.label))) {
      const tables = w.step !== 'root' && w.step !== 'slot';
      return stop('write', w.step, written,
        tables ? 'Writing the partition table failed. Windows is still found: one valid table is always left. Run the task again, or put the saved table back.' : 'Writing failed before the partition table was changed. Windows is as it was. Run the task again.',
        tables ? '写入分区表失败。Windows 仍然可以找到：始终保留一份有效的分区表。请重新执行，或写回保存的旧分区表。' : '在修改分区表之前写入失败。Windows 保持原样。请重新执行。');
    }
    written = true;
  }
  const unchecked: string[] = [];
  for (const v of plan.verify) {
    const sectors = v.data.length / SECTOR;
    if (o.trustedBytes !== undefined && (v.lba + sectors) * SECTOR > o.trustedBytes) { unchecked.push(v.label); continue; }
    const got = await io.read(v.lba, sectors);
    if (!got || got.length !== v.data.length || !got.every((x, i) => x === v.data[i])) {
      return stop('verify', v.label, true, `${v.label}: what was read back is not what was written. Do not restart the board; run the task again, or put the saved table back.`, `${v.label}：回读内容与写入内容不一致。请不要重启开发板；重新执行，或写回保存的旧分区表。`);
    }
  }
  return { ok: true, unchecked };
}

// --- what the page shows --------------------------------------------------------

export interface AddView {
  /** The task can be chosen: a Windows is there and the room is enough. */
  on: boolean;
  /** The task is shown at all: the board has the slot. */
  shown: boolean;
  /** The table as read, in the order on the disk, the free ranges of 1 MiB and more between. */
  rows: Array<{ kind: 'partition' | 'free'; index: number | null; name: string; firstLba: number; bytes: number; role: 'firmware' | 'windows' | 'armbian-goes-here' | null }>;
  freeBytes: number;
  needBytes: number;
  missingBytes: number;
  /** One sentence under the task: what is there and what is missing. */
  en: string;
  zh: string;
  code: AddCode | 'ok';
}

/** The task as a page shows it before it is chosen. Never throws. */
export function addArmbianView(o: Omit<AddInput, 'rand'>): AddView {
  const none: AddView = { on: false, shown: true, rows: [], freeBytes: 0, needBytes: 0, missingBytes: 0, en: '', zh: '', code: 'ok' };
  let room: Room;
  try { room = lookForRoom(o); } catch (e) {
    if (!(e instanceof AddError)) throw e;
    return { ...none, shown: e.code !== 'board', en: e.en.replace(/ Nothing was written\.$/, ''), zh: e.zh.replace(/\s?未写入任何内容。$/, ''), code: e.code };
  }
  const sorted = [...room.table.partitions].sort((a, b) => a.firstLba - b.firstLba);
  const rows: AddView['rows'] = [];
  sorted.forEach((p, i) => {
    rows.push({ kind: 'partition', index: p.index, name: p.name, firstLba: p.firstLba, bytes: (p.lastLba - p.firstLba + 1) * SECTOR, role: p.index === 1 ? 'firmware' : p.index === room.windows.index ? 'windows' : null });
    const next = i + 1 < sorted.length ? sorted[i + 1].firstLba : room.table.lastUsable + 1;
    const gap = next - p.lastLba - 1;
    if (gap >= MIB) rows.push({ kind: 'free', index: null, name: '', firstLba: p.lastLba + 1, bytes: gap * SECTOR, role: room.free && room.free.firstLba >= p.lastLba + 1 && room.free.lastLba < next ? 'armbian-goes-here' : null });
  });
  const on = room.missingBytes === 0;
  return {
    on, shown: true, rows, freeBytes: room.freeBytes, needBytes: room.needBytes, missingBytes: room.missingBytes, code: on ? 'ok' : 'no-room',
    en: on ? `Windows is installed. ${gb(room.freeBytes)} GB are free outside it; Armbian gets all of it (it needs ${gb(room.needBytes)} GB).`
      : `Windows is installed. ${gb(room.freeBytes)} GB are free outside it; Armbian needs ${gb(room.needBytes)} GB, so ${gb(room.missingBytes)} GB are missing. Make Windows' partition smaller first.`,
    zh: on ? `已安装 Windows。它之外有 ${gb(room.freeBytes)} GB 可用空间，全部给 Armbian（至少需要 ${gb(room.needBytes)} GB）。`
      : `已安装 Windows。它之外有 ${gb(room.freeBytes)} GB 可用空间；Armbian 需要 ${gb(room.needBytes)} GB，还差 ${gb(room.missingBytes)} GB。请先缩小 Windows 分区。`,
  };
}
