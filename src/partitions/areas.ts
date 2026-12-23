// The areas of a board's storage that must not be written by accident: the
// partition table, the boot loader, the UEFI firmware and its settings.
// Where the firmware and its settings are is read from the board, by the
// same readers the firmware upgrade uses, never assumed.

import type { WoaBoard } from '../woa/boards';
import { FIT_LBA, readFirmware, SECTOR } from '../woa/edk2-image';
import { PRIMARY_SECTORS } from '../woa/gpt';
import { TRUSTED_READ_BYTES } from '../woa/maskrom-regions';
import { readOtherUefiLayout } from '../woa/other-uefi';
import { LOOK_SECTORS, recognise } from './content';
import { PARAMETER_LBA, PARAMETER_SECTORS, type BoardTable } from './table';

export interface Area { firstLba: number; sectors: number; /** The partition this is, or null for a range of sectors. */ name: string | null; index?: number }

export type ZoneId =
  /** Sectors 0 to 33 (and the old parameter block), and the copy in the last 33. */
  | 'table' | 'table-copy'
  /** What the chip starts: from sector 64 to U-Boot or the UEFI firmware. */
  | 'loader'
  /** A partition that holds a part of the maker's boot loader (`name`). */
  | 'boot-part'
  | 'firmware' | 'settings';
export interface Zone { id: ZoneId; firstLba: number; lastLba: number; name?: string }

type Read = (lba: number, sectors: number) => Promise<Uint8Array | null>;

/** Partitions the board needs before any system starts, by the names Rockchip's and Armbian's tables use. */
const BOOT_PART = /^(u-?boot|loader\d?|idb(loader|lock)?|spl|trust|tee|optee|atf|bl3[12]|firmware|security|vbmeta|dtbo)(_[ab])?$/i;

/** 16 MiB, where Armbian's first partition starts. */
const UBOOT_END = 32768;

export async function zonesOf(board: WoaBoard, table: BoardTable, sectors: number, read: Read): Promise<Zone[]> {
  const zones: Zone[] = [{ id: 'table', firstLba: 0, lastLba: PRIMARY_SECTORS - 1 }];
  if (table.kind === 'parameter') zones.push({ id: 'table', firstLba: PARAMETER_LBA, lastLba: PARAMETER_LBA + PARAMETER_SECTORS - 1 });
  let firmwareAt = board.spi ? board.spi.fitLba : FIT_LBA;
  if (board.spi) {
    zones.push({ id: 'firmware', firstLba: board.spi.fitLba, lastLba: board.spi.nvdataLba - 1 }, { id: 'settings', firstLba: board.spi.nvdataLba, lastLba: sectors - 1 });
  } else {
    if (table.kind === 'gpt' || table.kind === 'damaged') zones.push({ id: 'table-copy', firstLba: sectors - 33, lastLba: sectors - 1 });
    if (board.otherUefi) {
      const l = await readOtherUefiLayout(board, read);
      if (typeof l !== 'string') {
        const first = Math.max(64, l.firstLba);
        zones.push({ id: 'firmware', firstLba: first, lastLba: l.lastLba });
        if (l.store) zones.push({ id: 'settings', firstLba: l.vars.lba, lastLba: l.vars.lba + l.vars.sectors - 1 });
        firmwareAt = Math.min(firmwareAt, l.lastLba + 1);
      }
    } else {
      const f = await readFirmware((o, n) => read(o / SECTOR, Math.ceil(n / SECTOR)));
      if (typeof f !== 'string') {
        zones.push({ id: 'firmware', firstLba: FIT_LBA, lastLba: TRUSTED_READ_BYTES / SECTOR - 1 },
          { id: 'settings', firstLba: f.nvdata.lba, lastLba: f.nvdata.lba + f.nvdata.sectors - 1 });
      }
    }
  }
  // U-Boot at its usual place in a system without a partition for it (Armbian's own image).
  if (!zones.some((z) => z.id === 'firmware') && FIT_LBA + LOOK_SECTORS <= sectors) {
    const there = recognise((await read(FIT_LBA, LOOK_SECTORS)) ?? new Uint8Array(0)).kind;
    const own = table.parts.find((p) => p.firstLba <= FIT_LBA && p.firstLba + p.sectors > FIT_LBA);
    if (there === 'fit' || there === 'uboot') {
      if (!own) firmwareAt = Math.min(UBOOT_END, ...table.parts.map((p) => p.firstLba).filter((x) => x > FIT_LBA));
      else if (!BOOT_PART.test(own.name)) zones.push({ id: 'boot-part', firstLba: own.firstLba, lastLba: own.firstLba + own.sectors - 1, name: own.name || `#${own.index}` });
    }
  }
  zones.push({ id: 'loader', firstLba: 64, lastLba: firmwareAt - 1 });
  for (const p of table.parts) {
    if (BOOT_PART.test(p.name)) zones.push({ id: 'boot-part', firstLba: p.firstLba, lastLba: p.firstLba + p.sectors - 1, name: p.name });
  }
  return zones.filter((z) => z.lastLba < sectors).sort((a, b) => a.firstLba - b.firstLba);
}

export const touches = (a: { firstLba: number; sectors: number }, z: { firstLba: number; lastLba: number }): boolean =>
  a.sectors > 0 && a.firstLba <= z.lastLba && a.firstLba + a.sectors - 1 >= z.firstLba;

/** The named areas a write to `a` would change. */
export const hitZones = (a: { firstLba: number; sectors: number }, zones: Zone[]): Zone[] => zones.filter((z) => touches(a, z));

/** "0x2000" or "8192"; null when it is neither. */
export function sectorNumber(s: string): number | null {
  const t = s.trim();
  if (!/^(0x[0-9a-f]+|\d+)$/i.test(t)) return null;
  const n = Number(t);
  return Number.isSafeInteger(n) ? n : null;
}

/** Why sectors cannot be used as a range, or null. */
export function rangeProblem(first: number | null, sectors: number | null, total: number): 'number' | 'none' | 'end' | null {
  if (first === null || sectors === null) return 'number';
  if (sectors < 1) return 'none';
  return first + sectors > total ? 'end' : null;
}
