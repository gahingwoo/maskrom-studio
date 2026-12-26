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

const TYPE_MSR = 'e3c9e316-0b5c-4db8-817d-f92df00215ae';
const TYPE_RECOVERY = 'de94bba4-06d1-4d40-a16a-bfd50179d6ac';
const MIB = 2048;
const ENTRIES_BYTES = 128 * 128;
const ENTRIES_SECTORS = 32;
/** The smallest NTFS partition taken for a Windows installation. */
const MIN_WINDOWS_SECTORS = (8 * 1024 ** 3) / SECTOR;

export type AddCode =
  | 'board' | 'table' | 'size' | 'backup' | 'firmware' | 'no-windows' | 'ntfs' | 'half-shrunk'
  | 'bitlocker' | 'unknown' | 'dirty' | 'asleep' | 'armbian-there' | 'no-room' | 'not-at-end' | 'table-full' | 'resize';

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
  /** The last 33 sectors as read from the board. */
  tail: Uint8Array;
  /** The first sector of each partition, by entry number: read by the caller, checked here. */
  firstSectors: Record<number, Uint8Array>;
  armbian: ArmbianParts;
  /** What lies where Armbian's U-Boot goes now, as many bytes as it has: kept, and put back when the job fails. */
  slotBefore?: Uint8Array;
  desktop?: boolean;
  rand: (n: number) => Uint8Array;
  /** The least room, for the tests; otherwise minArmbianBytes. */
  minBytes?: number;
}

export type AddStep = 'root' | 'slot' | 'backup-entries' | 'backup-header' | 'primary-entries' | 'primary-header';
export interface AddWrite { lba: number; source: ByteSource; label: string; step: AddStep }

export interface AddPlan {
  windows: GptPartition;
  /** The new entry. */
  partition: { index: number; firstLba: number; lastLba: number; guid: string; bytes: number };
  /** In the order they are written; the tables only when the two before them read back as written. */
  root: AddWrite;
  slot: AddWrite;
  backup: AddWrite[];
  primary: AddWrite[];
  /** What was there: sectors 0 to 33, the last 33, and the slot as far as it is written. */
  old: { head: Uint8Array; tail: Uint8Array; slot: Uint8Array };
  /** Kept on the computer before the first write. */
  save: Array<{ name: string; data: Uint8Array }>;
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
  /** The free range at the end of the disk, or null. */
  free: { firstLba: number; lastLba: number; bytes: number } | null;
  freeBytes: number;
  /** The largest free range between two partitions: Armbian does not go there. */
  betweenBytes: number;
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
  const b = parseBackupGpt(o.tail, diskSectors);
  if (typeof b === 'string') throw new AddError('backup', `${b} Nothing was written.`, '磁盘末尾的备份分区表损坏或不在应有的位置。未写入任何内容。');
  if (!b.entries.every((x, i) => x === entries[i])) throw new AddError('backup', 'The two copies of the partition table differ. Nothing was written.', '两份分区表内容不一致。未写入任何内容。');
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

  // Every partition is one a Windows installation has, and where the table says it is.
  const mark = (p: GptPartition, at: number, n: number) => String.fromCharCode(...(o.firstSectors[p.index] ?? new Uint8Array()).subarray(at, at + n));
  for (const p of table.partitions) {
    if (p.index === 1) continue;
    const name = p.name || `partition ${p.index}`;
    if (![TYPE_ESP, TYPE_MSR, TYPE_BASIC_DATA, TYPE_RECOVERY].includes(p.type)) {
      throw new AddError('unknown', `The eMMC has a partition of an unknown kind (${name}). Nothing was written.`, `eMMC 上有未知类型的分区（${name}）。未写入任何内容。`);
    }
    if (p.type !== TYPE_MSR && mark(p, 3, 8) === '-FVE-FS-') {
      throw new AddError('bitlocker', `The partition ${name} is encrypted with BitLocker. Switch the encryption off in Windows and wait until it is finished. Nothing was written.`, `分区 ${name} 已用 BitLocker 加密。请在 Windows 里关闭加密并等待完成。未写入任何内容。`);
    }
    if (p.type === TYPE_ESP && mark(p, 82, 3) !== 'FAT' && mark(p, 54, 3) !== 'FAT') {
      throw new AddError('unknown', `The EFI system partition does not hold a FAT file system where the partition table says it is. Nothing was written.`, 'EFI 系统分区所在的位置没有 FAT 文件系统，与分区表不符。未写入任何内容。');
    }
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

  // Only the free range at the end of the disk, from a whole MiB on. One between two partitions is named, not used.
  const lastPart = sorted[sorted.length - 1];
  const first = Math.ceil((lastPart.lastLba + 1) / MIB) * MIB;
  const free: Room['free'] = first <= table.lastUsable ? { firstLba: first, lastLba: table.lastUsable, bytes: (table.lastUsable - first + 1) * SECTOR } : null;
  let between = 0;
  for (let i = 1; i < sorted.length; i++) between = Math.max(between, (sorted[i].firstLba - sorted[i - 1].lastLba - 1) * SECTOR);
  const needBytes = o.minBytes ?? minArmbianBytes(o.armbian.root.size, !!o.desktop);
  const freeBytes = free ? free.bytes : 0;
  return { table, windows, free, freeBytes, needBytes, missingBytes: Math.max(0, needBytes - freeBytes), betweenBytes: between };
}

/** The writes that add Armbian. Throws AddError (nothing is to be written then). */
export function planAddArmbian(o: AddInput): AddPlan {
  const room = lookForRoom(o);
  const { diskSectors, head, armbian } = o;
  if (!room.free || room.missingBytes > 0) {
    // The space is there, but a partition (Recovery, mostly) lies behind it.
    if (room.betweenBytes >= room.needBytes) throw new AddError('not-at-end',
      `The eMMC has ${gb(room.betweenBytes)} GB of free space, but another partition lies behind it. Armbian needs the free space at the end of the eMMC. Nothing was written.`,
      `eMMC 上有 ${gb(room.betweenBytes)} GB 可用空间，但它后面还有别的分区。Armbian 需要 eMMC 末尾的可用空间。未写入任何内容。`);
    throw new AddError('no-room',
      `The eMMC has ${gb(room.freeBytes)} GB of free space at its end; Armbian needs ${gb(room.needBytes)} GB, so ${gb(room.missingBytes)} GB are missing. Make drive C: smaller in Windows first. Nothing was written.`,
      `eMMC 末尾的可用空间为 ${gb(room.freeBytes)} GB；Armbian 需要 ${gb(room.needBytes)} GB，还差 ${gb(room.missingBytes)} GB。请先在 Windows 里缩小 C: 盘。未写入任何内容。`);
  }
  const free = room.free;
  if (armbian.root.size > free.bytes || armbian.root.size % SECTOR) throw new AddError('no-room', 'Armbian\'s root file system does not fit the free space. Nothing was written.', 'Armbian 的根文件系统放不进可用空间。未写入任何内容。');
  if (armbian.fit.size > SLOT_SECTORS * SECTOR || armbian.fit.size % SECTOR) throw new AddError('firmware', 'Armbian\'s U-Boot is larger than the firmware\'s slot. Nothing was written.', 'Armbian 的 U-Boot 比固件预留的位置大。未写入任何内容。');
  if (!resizeLeavesTableAlone(free.lastLba, diskSectors)) throw new AddError('resize', 'The Armbian partition would not end at the end of the eMMC. Nothing was written.', 'Armbian 分区不会结束在 eMMC 末尾。未写入任何内容。');

  const slotBefore = o.slotBefore ?? new Uint8Array(0);
  if (slotBefore.length !== armbian.fit.size) throw new AddError('firmware', 'What the firmware\'s slot holds now could not be read, so it cannot be kept. Nothing was written.', '无法读取固件预留位置的现有内容，因此无法保留。未写入任何内容。');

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

  const bytes = (free.lastLba - free.firstLba + 1) * SECTOR;
  return {
    windows: room.windows,
    partition: { index, firstLba: free.firstLba, lastLba: free.lastLba, guid, bytes },
    root: { step: 'root', lba: free.firstLba, source: armbian.root, label: 'Armbian\'s root file system' },
    slot: { step: 'slot', lba: SLOT_LBA, source: armbian.fit, label: 'Armbian\'s U-Boot' },
    backup: [
      { step: 'backup-entries', lba: built.backupStart, source: bytesSource(built.backup.slice(0, ENTRIES_BYTES)), label: 'The entries of the backup partition table' },
      { step: 'backup-header', lba: diskSectors - 1, source: bytesSource(built.backup.slice(ENTRIES_BYTES)), label: 'The header of the backup partition table' },
    ],
    primary: [
      { step: 'primary-entries', lba: 2, source: bytesSource(entries), label: 'The entries of the partition table' },
      { step: 'primary-header', lba: 1, source: bytesSource(built.primary.slice(SECTOR, 2 * SECTOR)), label: 'The header of the partition table' },
    ],
    old: { head: head.slice(0, PRIMARY_SECTORS * SECTOR), tail: o.tail.slice(), slot: slotBefore },
    save: [
      { name: 'gpt-primary-sectors-0-33.bin', data: head.slice(0, PRIMARY_SECTORS * SECTOR) },
      { name: `gpt-backup-sectors-${built.backupStart}-${diskSectors - 1}.bin`, data: o.tail.slice() },
      { name: `slot-sectors-${SLOT_LBA}-${SLOT_LBA + slotBefore.length / SECTOR - 1}.bin`, data: slotBefore },
    ],
  };
}
