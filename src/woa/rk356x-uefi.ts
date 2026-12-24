// The UEFI firmware of an RK356x board edk2-rk3576 does not build: the
// TaishanPi 1M image of quartz64_uefi (gahingwoo/quartz64_uefi, release asset
// TAISHANPI-1M_EFI.img.gz, a raw 16 MiB image gzipped). Its Makefile (target
// sdcard) makes a GPT with two partitions and writes into them:
//   "loader"  sectors 64 to 20479: the idblock (DDR init and SPL), read by the BootROM at sector 64;
//   "uboot"   sectors 20480 to 30719: the FIT (ATF, OP-TEE, the UEFI firmware volume, a DTB).
// The SPL finds the FIT through the "uboot" partition, so the table at sector
// 0 must keep naming it. The FIT image "uboot" is the UEFI firmware volume,
// placed at data-position 0x100000; its last 128 KiB, from 0x1e0000, are the
// UEFI settings (Rk356x.fdf: variable store, event log, FTW working and spare
// blocks), which the firmware writes back to the boot device at
// PcdNvStorageVariableBase + PcdFdStorageOffset = 0xCE0000, sector 26368.
//
// "Whole image" writes all 16 MiB from sector 0: a new table and empty
// settings. "Keep the partitions" writes only sectors 64 to 30719 (the two
// partitions), and only on an eMMC whose table already has them at those
// sectors; the saved settings (sectors 26368 to 26623) are left as they are
// when the board holds a settings store there, so the write is two regions
// around them. Every sector is taken from the image's own table and FIT and
// checked against the board's, never assumed. All of it lies in the first
// 16 MiB, where MaskROM reads are trusted.

import type { WoaBoard } from './boards';
import { parseFit, SECTOR } from './edk2-image';
import { parsePrimaryGpt, type GptPartition } from './gpt';
import { sliceSource, type ByteSource } from './pieces';
import type { Region } from './stage-layout';
import { safeFirmwareRegions } from './safe-regions';

/** Reads over MaskROM are trusted in the first 32 MiB (maskrom-regions.ts); this firmware lies in the first 16. */
const TRUSTED_SECTORS = 65536;

/** The idblock, where the BootROM reads it. */
export const RK356X_FIRST_LBA = 64;
/** The end of the "uboot" partition in the released image (15 MiB); the writes take it from the image's table. */
export const RK356X_LAST_LBA = 30719;
/** Where the firmware writes its UEFI settings back (0xCE0000), and their size (0x20000). */
export const RK356X_VARS_LBA = 26368;
export const RK356X_VARS_SECTORS = 256;
/** The settings' offset in the UEFI firmware volume (FIT image "uboot"). */
const VARS_IN_FD = 0x1e0000;
/** gEfiSystemNvDataFvGuid, as it lies at byte 16 of the settings' firmware volume header. */
const NV_FV_GUID = [0x8d, 0x2b, 0xf1, 0xff, 0x96, 0x76, 0x8b, 0x4c, 0xa9, 0x85, 0x27, 0x47, 0x07, 0x5b, 0x4f, 0x50];

type Read = (lba: number, sectors: number) => Promise<Uint8Array | null> | Uint8Array | null;

export interface Rk356xLayout {
  /** The firmware: sectors firstLba (64) to lastLba (the end of the "uboot" partition). */
  firstLba: number;
  lastLba: number;
  /** The FIT, at the start of the "uboot" partition. */
  fitLba: number;
  /** The UEFI settings, inside the firmware volume. */
  vars: { lba: number; sectors: number };
  /** A settings store (a firmware volume with gEfiSystemNvDataFvGuid) is there. */
  store: boolean;
}

/** The sector holds the header of a UEFI settings firmware volume ("_FVH", gEfiSystemNvDataFvGuid) of `bytes` (rk3588-uefi.ts too). */
export function isNvStoreHeader(b: Uint8Array, bytes: number): boolean {
  if (b.length < 0x30) return false;
  if (!NV_FV_GUID.every((x, i) => b[16 + i] === x)) return false;
  const len = b[32] | (b[33] << 8) | (b[34] << 16) | (b[35] << 24);
  return len === bytes && b[0x28] === 0x5f && b[0x29] === 0x46 && b[0x2a] === 0x56 && b[0x2b] === 0x48;
}

/** The sector holds the header of the UEFI settings' firmware volume ("_FVH", gEfiSystemNvDataFvGuid, 128 KiB). */
export function isRk356xStore(b: Uint8Array): boolean {
  return isNvStoreHeader(b, RK356X_VARS_SECTORS * SECTOR);
}

const part = (ps: GptPartition[], name: string) => ps.find((p) => p.name === name);

/**
 * The firmware layout of an image or of the board's eMMC, read through `read`
 * (sectors), or a sentence saying why it is not there.
 */
export async function readRk356xLayout(read: Read): Promise<Rk356xLayout | string> {
  const head = await read(0, 34);
  if (!head) return 'The partition table could not be read.';
  let parts: GptPartition[];
  try { parts = parsePrimaryGpt(head).partitions; } catch (e) { return `There is no GPT partition table (${(e as Error).message}).`; }
  const loader = part(parts, 'loader');
  const uboot = part(parts, 'uboot');
  if (!loader || !uboot) return 'The partition table has no "loader" and "uboot" partitions.';
  if (loader.firstLba !== RK356X_FIRST_LBA || uboot.firstLba !== loader.lastLba + 1) {
    return `The "loader" and "uboot" partitions are at sectors ${loader.firstLba} and ${uboot.firstLba}, not at 64 and right after it.`;
  }
  const fitHead = await read(uboot.firstLba, 16);
  if (!fitHead) return `The FIT at sector ${uboot.firstLba} could not be read.`;
  const fit = parseFit(fitHead, uboot.firstLba);
  if (typeof fit === 'string') return fit;
  const fd = fit.images.uboot;
  if (!fd) return 'The FIT has no "uboot" image (the UEFI firmware volume).';
  const fdByte = uboot.firstLba * SECTOR + ((fit.totalsize + 3) & ~3) + fd.offset;
  const varsByte = fdByte + VARS_IN_FD;
  if (fd.size !== VARS_IN_FD + RK356X_VARS_SECTORS * SECTOR || varsByte !== RK356X_VARS_LBA * SECTOR) {
    return `The UEFI settings would be at byte ${varsByte}, not at ${RK356X_VARS_LBA * SECTOR} where the firmware keeps them.`;
  }
  if (RK356X_VARS_LBA + RK356X_VARS_SECTORS - 1 > uboot.lastLba) return 'The UEFI settings lie past the "uboot" partition.';
  const first = await read(RK356X_VARS_LBA, 1);
  return {
    firstLba: loader.firstLba, lastLba: uboot.lastLba, fitLba: uboot.firstLba,
    vars: { lba: RK356X_VARS_LBA, sectors: RK356X_VARS_SECTORS }, store: !!first && isRk356xStore(first),
  };
}

export interface Rk356xPlan {
  regions: Region[];
  /** Sectors written from the image: [first, last] pairs. */
  ranges: Array<[number, number]>;
  bytes: number;
  /** keep: the board's settings are not written; reset: the image's empty ones are. */
  settings: 'kept' | 'reset';
  /** Partitions of the board's table the whole image drops. */
  dropped: Array<{ name: string; bytes: number }>;
}

/**
 * The regions of a firmware write: "uefi" (the whole image from sector 0) or
 * "uefi-keep" (the two partitions, around the saved settings), or a sentence
 * saying why not. `probe.read` reads the board's eMMC.
 */
export async function planRk356xFirmware(board: WoaBoard, targetId: string, image: ByteSource,
  probe: { capacity: number | null; head: Uint8Array | null; read?: (lba: number, sectors: number) => Promise<Uint8Array | null> }): Promise<Rk356xPlan | { stop: string }> {
  const img = await readRk356xLayout((lba, n) => ((lba + n) * SECTOR <= image.size ? image.read(lba * SECTOR, n * SECTOR) : null));
  if (typeof img === 'string') return { stop: `This is not the ${board.name} UEFI image: ${img} Nothing was written.` };
  if (!img.store) return { stop: `The image holds no UEFI settings store at sector ${RK356X_VARS_LBA}. Nothing was written.` };
  if (image.size % SECTOR || (img.lastLba + 1) * SECTOR > image.size) return { stop: 'The image is shorter than its own partition table says. Nothing was written.' };
  if (probe.capacity !== null && image.size > probe.capacity) return { stop: `The image does not fit the eMMC (${probe.capacity} bytes). Nothing was written.` };
  let existing: GptPartition[] = [];
  if (probe.head) { try { existing = parsePrimaryGpt(probe.head).partitions; } catch { existing = []; } }
  if (targetId === 'uefi') {
    return {
      regions: [{ lba: 0, source: image, label: 'UEFI firmware, whole image' }],
      ranges: [[0, image.size / SECTOR - 1]], bytes: image.size, settings: 'reset',
      // Every partition but the firmware's own two, where the image has them.
      dropped: existing.filter((p) => !(p.firstLba === img.firstLba && p.lastLba === img.fitLba - 1) && !(p.firstLba === img.fitLba && p.lastLba === img.lastLba)).map((p) => ({ name: p.name || '(no name)', bytes: (p.lastLba - p.firstLba + 1) * SECTOR })),
    };
  }
  if (targetId !== 'uefi-keep') return { stop: `Unknown firmware choice ${targetId}. Nothing was written.` };
  if (!probe.head || !probe.read) return { stop: 'The partition table could not be read, so "keep the partitions" cannot be checked. Nothing was written.' };
  const read = probe.read;
  let now = await readRk356xLayout((lba, n) => (lba === 0 && n === 34 ? probe.head : read(lba, n)));
  if (typeof now === 'string') {
    // The power went while the firmware was written: the table and the settings are the board's, the rest is written again.
    const again = await readRk356xLayout((lba, n) => (lba === 0 && n === 34 ? probe.head : lba === RK356X_VARS_LBA ? read(lba, n) : image.read(lba * SECTOR, n * SECTOR)));
    if (typeof again !== 'string' && again.store) now = again;
  }
  if (typeof now === 'string' || now.firstLba !== img.firstLba || now.lastLba !== img.lastLba || now.fitLba !== img.fitLba) {
    return { stop: `This eMMC does not have this firmware's partitions (${typeof now === 'string' ? now : `firmware at sectors ${now.firstLba} to ${now.lastLba}`}), so writing only the firmware would leave the board unable to start. Choose "UEFI firmware, whole image". Nothing was written.` };
  }
  const ranges: Array<[number, number]> = now.store
    ? [[img.firstLba, img.vars.lba - 1], [img.vars.lba + img.vars.sectors, img.lastLba]]
    : [[img.firstLba, img.lastLba]];
  // Within those sectors, the order of safe-regions.ts: the boot loader at sector 1088, then at 64,
  // then the FIT with its first sector last, only what differs; the kept settings, which lie inside
  // the FIT's last image, are stepped over, and the zeros between the parts are not written.
  const regions: Region[] = await safeFirmwareRegions({
    image, read, trustedSectors: TRUSTED_SECTORS, fit: { lba: img.fitLba, endLba: img.vars.lba + img.vars.sectors },
    keep: now.store ? [[img.vars.lba, img.vars.sectors]] : [], secondIdblock: true,
    labels: { loader: 'UEFI firmware, boot loader', firmware: 'UEFI firmware' },
  });
  return { regions, ranges, bytes: ranges.reduce((s, [a, b]) => s + (b - a + 1) * SECTOR, 0), settings: now.store ? 'kept' : 'reset', dropped: [] };
}
