// The partition table of a board as the Partitions page shows it, and the
// ways to take it along: GPT, the old Rockchip parameter block, and MBR
// (Armbian's own image on the TaishanPi 1M).
//
// The parameter format is Rockchip's public "Introduction Partition"
// document (V1.5.1). With "TYPE: GPT" a parameter.txt describes a GPT and is
// not stored on the board. Without it, it is the old form: the text itself is
// at sector 0x2000 ("PARM", its length, the text, a checksum), and every
// address in it is 0x2000 sectors lower than the real one. The old form is
// read, never written.

import { rkcrc32 } from '../maskrom/loader-merge';
import { parameterParts } from '../rockusb/factory';
import { crc32, guidFromString, lastUsableLba, parsePrimaryGpt, PRIMARY_SECTORS, randomGuid, SECTOR, tableAround, type BuiltGpt, type GptTable } from '../woa/gpt';

export interface Part {
  /** Its number in the table, from 1. */
  index: number;
  /** '' without one (MBR, or a GPT entry without a name). */
  name: string;
  firstLba: number;
  sectors: number;
}

export type BoardTable =
  | { kind: 'gpt'; parts: Part[] }
  | { kind: 'mbr'; parts: Part[] }
  /** The old parameter block; `text` is what it holds. */
  | { kind: 'parameter'; parts: Part[]; text: string }
  /** `damaged`: a GPT whose checksums do not match. */
  | { kind: 'damaged' | 'none'; parts: Part[] };

/** Where the old parameter block is, and how far its addresses are off. */
export const PARAMETER_LBA = 0x2000;
/** Read this much there: the document allows 64 KiB for the block. */
export const PARAMETER_SECTORS = 128;

const TYPE_LINUX = '0fc63daf-8483-4772-8e79-3d69d8477de4';
const BOOTABLE = 4n;
const ENTRY = 128;
const ENTRIES = 128;

/** A sentence for the user; nothing was written. */
export class TableError extends Error {}

const u32 = (b: Uint8Array, o: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(o, true);

/** The text of an old parameter block, or null when `b` does not start with a whole one. */
export function parameterBlock(b: Uint8Array): string | null {
  if (b.length < 12 || String.fromCharCode(...b.subarray(0, 4)) !== 'PARM') return null;
  const n = u32(b, 4);
  if (n === 0 || n > b.length - 12) return null;
  const text = b.subarray(8, 8 + n);
  if (rkcrc32(text) !== u32(b, 8 + n)) return null;
  return new TextDecoder('latin1').decode(text).replace(/\0+$/, '');
}

const typeOf = (text: string) => /^\s*TYPE\s*:\s*(\S+)/im.exec(text)?.[1]?.toUpperCase() ?? null;

/**
 * What the first 34 sectors say. `parameter` is the 64 KiB at sector 0x2000, asked for only when they hold
 * no table; `sectors` is the size of the storage.
 */
export function readTable(head: Uint8Array, sectors: number, parameter: Uint8Array | null = null): BoardTable {
  try {
    return { kind: 'gpt', parts: parsePrimaryGpt(head).partitions.map((p) => ({ index: p.index, name: p.name, firstLba: p.firstLba, sectors: p.lastLba - p.firstLba + 1 })) };
  } catch { /* not a valid GPT */ }
  if (String.fromCharCode(...head.subarray(SECTOR, SECTOR + 8)) === 'EFI PART') return { kind: 'damaged', parts: [] };
  const text = parameter && parameterBlock(parameter);
  if (text) {
    try {
      const parts = parameterParts(text).map((p, i) => {
        const firstLba = p.lba + PARAMETER_LBA;
        return { index: i + 1, name: p.name, firstLba, sectors: p.sectors === null || p.grow ? sectors - firstLba : p.sectors };
      });
      if (parts.every((p) => p.sectors > 0 && p.firstLba + p.sectors <= sectors)) return { kind: 'parameter', parts, text };
    } catch { /* not a list of partitions */ }
  }
  if (head[510] === 0x55 && head[511] === 0xaa) {
    const parts = [0, 1, 2, 3].map((i) => ({ i, at: 446 + i * 16 }))
      .filter(({ at }) => head[at + 4] !== 0 && head[at + 4] !== 0xee && u32(head, at + 12) > 0)
      .map(({ i, at }) => ({ index: i + 1, name: '', firstLba: u32(head, at + 8), sectors: u32(head, at + 12) }));
    if (parts.length) return { kind: 'mbr', parts };
  }
  return { kind: 'none', parts: [] };
}

// --- taking it along ---------------------------------------------------------

/** Why a GPT cannot be written as a parameter.txt that rkdeveloptool and RKDevTool read, or null. */
export function parameterProblem(parts: Part[]): 'empty' | 'names' | null {
  if (!parts.length) return 'empty';
  const names = parts.map((p) => p.name.toLowerCase());
  return parts.some((p) => !p.name || !/^[\x21-\x7e]+$/.test(p.name) || /[,():@]/.test(p.name)) || new Set(names).size !== names.length ? 'names' : null;
}

/** A GPT as parameter.txt ("TYPE: GPT"): names, places, partition GUIDs and the boot flag. The partition types are not in the format. */
export function toParameter(head: Uint8Array, sectors: number, model: string): string {
  const t = parsePrimaryGpt(head);
  const parts = [...t.partitions].sort((a, b) => a.firstLba - b.firstLba);
  if (parameterProblem(parts.map((p) => ({ ...p, sectors: 1 }))) !== null) throw new TableError('These partition names cannot be written into a parameter.txt.');
  const hex = (n: number) => `0x${n.toString(16).padStart(8, '0')}`;
  const last = lastUsableLba(sectors);
  const list = parts.map((p) => {
    const flags = `${p.attributes & BOOTABLE ? ':bootable' : ''}${p.lastLba === last ? ':grow' : ''}`;
    return `${p.lastLba === last ? '-' : hex(p.lastLba - p.firstLba + 1)}@${hex(p.firstLba)}(${p.name}${flags})`;
  });
  return ['FIRMWARE_VER: 1.0', `MACHINE_MODEL: ${model}`, 'MACHINE_ID: 007', 'MANUFACTURER: Maskrom Studio', 'TYPE: GPT', 'GROW_ALIGN: 0',
    `CMDLINE: mtdparts=:${list.join(',')}`, ...parts.map((p) => `uuid:${p.name}=${p.guid}`), ''].join('\n');
}

export interface TableChange { name: string; what: 'added' | 'removed' | 'moved'; firstLba: number; sectors: number }
export interface NewTable { gpt: BuiltGpt; parts: Part[]; changes: TableChange[]; /** The board has this table already. */ same: boolean }

const names = (p: { name: string; index: number }) => p.name || `#${p.index}`;

/** What becomes of each partition. Its data stays where it is; only the table changes. */
function compare(before: Part[], after: Part[]): TableChange[] {
  const out: TableChange[] = [];
  const at = (list: Part[], p: Part) => list.find((x) => x.firstLba === p.firstLba && x.name === p.name);
  for (const p of before) {
    const n = at(after, p) ?? after.find((x) => x.name === p.name && p.name !== '');
    if (!n) out.push({ name: names(p), what: 'removed', firstLba: p.firstLba, sectors: p.sectors });
    else if (n.firstLba !== p.firstLba || n.sectors !== p.sectors) out.push({ name: names(n), what: 'moved', firstLba: n.firstLba, sectors: n.sectors });
  }
  for (const p of after) if (!at(before, p) && !before.some((x) => x.name === p.name && p.name !== '')) out.push({ name: names(p), what: 'added', firstLba: p.firstLba, sectors: p.sectors });
  return out;
}

function checkPlaces(parts: Array<{ name: string; index: number; firstLba: number; lastLba: number }>, sectors: number): void {
  if (!parts.length) throw new TableError('The file holds a table without partitions. Nothing was written.');
  const last = lastUsableLba(sectors);
  const sorted = [...parts].sort((a, b) => a.firstLba - b.firstLba);
  sorted.forEach((p, i) => {
    if (p.lastLba < p.firstLba) throw new TableError(`The partition ${names(p)} in the file has no valid size. Nothing was written.`);
    if (p.firstLba < PRIMARY_SECTORS) throw new TableError(`The partition ${names(p)} in the file starts at sector ${p.firstLba}, inside the partition table. Nothing was written.`);
    if (p.lastLba > last) throw new TableError(`The partition ${names(p)} in the file ends at sector ${p.lastLba}, but partitions on this storage must end by sector ${last}. Nothing was written.`);
    if (i > 0 && p.firstLba <= sorted[i - 1].lastLba) throw new TableError(`The partitions ${names(sorted[i - 1])} and ${names(p)} in the file overlap. Nothing was written.`);
  });
}

/**
 * The table in a file for this storage: a copy of sectors 0 to 33 as saved here, or a parameter.txt with
 * "TYPE: GPT". Partition numbers, types and GUIDs come from the file; a parameter.txt has no types, so a
 * partition the board has already keeps its own, and a new one is a Linux partition.
 */
export function planTable(file: Uint8Array, head: Uint8Array, sectors: number, rand: (n: number) => Uint8Array): NewTable {
  const now = readTable(head, sectors);
  let old: GptTable | null = null;
  try { old = parsePrimaryGpt(head); } catch { /* a board without one */ }
  const entries = new Uint8Array(ENTRIES * ENTRY);
  let diskGuid: string;
  if (file.length >= PRIMARY_SECTORS * SECTOR && String.fromCharCode(...file.subarray(SECTOR, SECTOR + 8)) === 'EFI PART') {
    let t: GptTable;
    try { t = parsePrimaryGpt(file); } catch (e) { throw new TableError(`The table in the file cannot be used: ${(e as Error).message} Nothing was written.`); }
    checkPlaces(t.partitions, sectors);
    for (const p of t.partitions) entries.set(p.raw, (p.index - 1) * ENTRY);
    diskGuid = t.diskGuid;
  } else {
    const text = parameterBlock(file) ?? new TextDecoder('latin1').decode(file);
    if (!/mtdparts/.test(text)) throw new TableError('The file is neither a copy of a GPT nor a parameter.txt. Nothing was written.');
    if (typeOf(text) !== 'GPT') {
      throw new TableError('This parameter.txt has no "TYPE: GPT" line: it is the old form, whose addresses mean other sectors. Nothing was written.');
    }
    let listed: ReturnType<typeof parameterParts>;
    try { listed = parameterParts(text); } catch (e) { throw new TableError(`The parameter.txt cannot be read: ${(e as Error).message}. Nothing was written.`); }
    if (listed.length > ENTRIES) throw new TableError(`The parameter.txt has ${listed.length} partitions; a table holds ${ENTRIES}. Nothing was written.`);
    const twice = listed.find((p, i) => listed.findIndex((x) => x.name.toLowerCase() === p.name.toLowerCase()) !== i);
    if (twice) throw new TableError(`The parameter.txt names the partition ${twice.name} twice. Nothing was written.`);
    const open = listed.findIndex((p) => p.sectors === null || p.grow);
    if (open >= 0 && open !== listed.length - 1) throw new TableError(`Only the last partition may take the rest of the storage, not ${listed[open].name}. Nothing was written.`);
    const last = lastUsableLba(sectors);
    const placed = listed.map((p, i) => ({ ...p, index: i + 1, firstLba: p.lba, lastLba: p.sectors === null || p.grow ? last : p.lba + p.sectors - 1 }));
    checkPlaces(placed, sectors);
    for (const p of placed) {
      const had = old?.partitions.find((x) => x.name === p.name);
      const e = entries.subarray((p.index - 1) * ENTRY, p.index * ENTRY);
      const v = new DataView(e.buffer, e.byteOffset, ENTRY);
      e.set(guidFromString(had?.type ?? TYPE_LINUX), 0);
      e.set(guidFromString(p.uuid ?? had?.guid ?? randomGuid(rand)), 16);
      v.setBigUint64(32, BigInt(p.firstLba), true);
      v.setBigUint64(40, BigInt(p.lastLba), true);
      v.setBigUint64(48, ((had?.attributes ?? 0n) & ~BOOTABLE) | (p.bootable ? BOOTABLE : 0n), true);
      for (let c = 0; c < p.name.length; c++) v.setUint16(56 + 2 * c, p.name.charCodeAt(c), true);
    }
    diskGuid = old?.diskGuid ?? randomGuid(rand);
  }
  const gpt = tableAround({ diskSectors: sectors, diskGuid, entries, mbr: head.subarray(0, SECTOR) });
  const after = readTable(gpt.primary, sectors);
  if (after.kind !== 'gpt') throw new TableError('The new table does not read back as intended. Nothing was written.');
  return { gpt, parts: after.parts, changes: compare(now.parts, after.parts), same: gpt.primary.every((x, i) => x === head[i]) };
}

/**
 * The last sector of the storage holds the backup header of a GPT, with its own number in it: the loader
 * reads this far. Most answer 0xCC for everything past 32 MiB, and report success.
 */
export function isBackupHeader(sector: Uint8Array, lba: number): boolean {
  if (sector.length < SECTOR || String.fromCharCode(...sector.subarray(0, 8)) !== 'EFI PART') return false;
  const v = new DataView(sector.buffer, sector.byteOffset, SECTOR);
  const size = v.getUint32(12, true);
  if (size < 92 || size > SECTOR || v.getBigUint64(24, true) !== BigInt(lba)) return false;
  const copy = sector.slice(0, size);
  new DataView(copy.buffer).setUint32(16, 0, true);
  return crc32(copy) === v.getUint32(16, true);
}

