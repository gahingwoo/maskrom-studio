// The UEFI firmware of an RK3588 board edk2-rk3576 does not build: the
// TaishanPi 4M and Orange Pi 5 Pro images of edk2-rk3588
// (gahingwoo/edk2-rk3588, platforms TaishanPi4M and OrangePi5Pro; its
// build.yml names the files tspi-4m_UEFI_Release_<version>.img and
// orangepi-5pro_UEFI_Release_<version>.img). Its build.sh lays the image out as
// the SPI NOR one, a raw file of about 7 MiB:
//   sectors 0..33     a GPT made for a 16 MiB flash (misc/rk3588_spi_nor_gpt.img):
//                     one partition, "uboot", sectors 2048 to 18431;
//   sector 64         the idblock (DDR init and SPL, "RKNS"), read by the BootROM;
//   sector 2048       the FIT (ATF, OP-TEE, the UEFI firmware as image "edk2").
// The UEFI settings (RK3588.fdf: variable store, FTW working and spare
// blocks, 0x30000 bytes) are written back by the firmware to the boot device
// at 0x7C0000, sector 15872, inside "uboot" and past the end of the image;
// the FIT names them as image "nvdata" with that data-position.
//
// "Whole image" writes the file from sector 0: a new table (only "uboot";
// a system on the eMMC is lost). "Keep the partition table" writes sectors 34
// to the end of the image, so the table of an installed system stays (a head
// with an old GPT wiped the Windows partitions on the board once, 2026-12-15),
// and only on an eMMC whose table already has "uboot" at sector 2048 holding
// the settings, with nothing else before the image's end. Neither writes the
// settings: an image that reached them would be written around them. Every
// sector is taken from the image's table and FIT and checked against the
// board's, never assumed. All of it lies in the first 16 MiB, where MaskROM
// reads are trusted.

import { emmcSizeProblem, type WoaBoard } from './boards';
import { parseFit, SECTOR } from './edk2-image';
import { parsePrimaryGpt, type GptPartition } from './gpt';
import { sliceSource, type ByteSource } from './pieces';
import { isNvStoreHeader } from './rk356x-uefi';
import type { Region } from './stage-layout';

/** The idblock, where the BootROM reads it. */
export const RK3588_IDB_LBA = 64;
/** The FIT, at the start of the "uboot" partition. */
export const RK3588_FIT_LBA = 2048;
/** "Keep the partition table" writes from here: the sector after the primary GPT. */
export const RK3588_KEEP_LBA = 34;
/** Where the firmware writes its UEFI settings back (0x7C0000), and their size (0x30000). */
export const RK3588_VARS_LBA = 15872;
export const RK3588_VARS_SECTORS = 384;
/** The last sector of the settings. */
export const RK3588_VARS_END = RK3588_VARS_LBA + RK3588_VARS_SECTORS - 1;

type Read = (lba: number, sectors: number) => Promise<Uint8Array | null> | Uint8Array | null;

export interface Rk3588Layout {
  /** The firmware: from the idblock (64) to the end of the "uboot" partition. */
  firstLba: number;
  lastLba: number;
  fitLba: number;
  /** The first sector past the FIT and the images it carries. */
  fitEndLba: number;
  /** The UEFI settings. */
  vars: { lba: number; sectors: number };
  /** A settings store (a firmware volume with gEfiSystemNvDataFvGuid, 0x30000 bytes) is there. */
  store: boolean;
  /** The "uboot" partition entry. */
  uboot: GptPartition;
  /** The table's partitions. */
  partitions: GptPartition[];
  /** The board the FIT's configuration names (edk2-rk3588's build name), '' when it names none. */
  device: string;
}

const u8 = (b: Uint8Array, s: string, at: number) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));

/**
 * The firmware layout of an image or of the board's eMMC, read through `read`
 * (sectors; null past the end of an image), or a sentence saying why it is not there.
 */
export async function readRk3588Layout(read: Read): Promise<Rk3588Layout | string> {
  const head = await read(0, 34);
  if (!head) return 'The partition table could not be read.';
  let parts: GptPartition[];
  try { parts = parsePrimaryGpt(head).partitions; } catch (e) { return `There is no GPT partition table (${(e as Error).message}).`; }
  const uboot = parts.find((p) => p.name === 'uboot');
  if (!uboot) return 'The partition table has no "uboot" partition.';
  if (uboot.firstLba !== RK3588_FIT_LBA) return `The "uboot" partition starts at sector ${uboot.firstLba}, not at ${RK3588_FIT_LBA}.`;
  if (uboot.lastLba < RK3588_VARS_END) return `The "uboot" partition ends at sector ${uboot.lastLba}, before the UEFI settings (sectors ${RK3588_VARS_LBA} to ${RK3588_VARS_END}).`;
  const idb = await read(RK3588_IDB_LBA, 1);
  if (!idb || !u8(idb, 'RKNS', 0)) return `There is no idblock (RKNS) at sector ${RK3588_IDB_LBA}.`;
  let fitHead = await read(RK3588_FIT_LBA, 16);
  if (!fitHead) return `The FIT at sector ${RK3588_FIT_LBA} could not be read.`;
  // A FIT header longer than 8 KiB: read it whole (up to 64 KiB).
  const total = (fitHead[4] << 24 | fitHead[5] << 16 | fitHead[6] << 8 | fitHead[7]) >>> 0;
  if (total > fitHead.length && total <= 64 * 1024) fitHead = await read(RK3588_FIT_LBA, Math.ceil(total / SECTOR)) ?? fitHead;
  const fit = parseFit(fitHead, RK3588_FIT_LBA);
  if (typeof fit === 'string') return fit;
  if (!fit.images.edk2) return 'The FIT has no "edk2" image (the UEFI firmware).';
  const dataStart = RK3588_FIT_LBA * SECTOR + ((fit.totalsize + 3) & ~3);
  // The FIT's "nvdata" image is the settings themselves, placed by data-position where the firmware keeps them.
  const nv = fit.images.nvdata;
  if (nv && (dataStart + nv.offset !== RK3588_VARS_LBA * SECTOR || nv.size !== RK3588_VARS_SECTORS * SECTOR)) {
    return `The FIT puts the UEFI settings at byte ${dataStart + nv.offset} (${nv.size} bytes), not at ${RK3588_VARS_LBA * SECTOR} (${RK3588_VARS_SECTORS * SECTOR} bytes) where the firmware keeps them.`;
  }
  const end = Math.max(...Object.entries(fit.images).filter(([k]) => k !== 'nvdata').map(([, i]) => dataStart + i.offset + i.size));
  const fitEndLba = Math.ceil(end / SECTOR);
  if (fitEndLba > RK3588_VARS_LBA) return `The FIT runs to sector ${fitEndLba}, into the UEFI settings at sector ${RK3588_VARS_LBA}.`;
  const first = await read(RK3588_VARS_LBA, 1);
  return {
    firstLba: RK3588_IDB_LBA, lastLba: uboot.lastLba, fitLba: RK3588_FIT_LBA, fitEndLba,
    vars: { lba: RK3588_VARS_LBA, sectors: RK3588_VARS_SECTORS },
    store: !!first && isNvStoreHeader(first, RK3588_VARS_SECTORS * SECTOR), uboot, partitions: parts, device: fit.config,
  };
}

/**
 * Why this firmware is not the board's (WoaBoard.otherUefi.device), or null. The images of all RK3588 boards
 * have one layout and the boards one MaskROM ID, so the FIT's name is what tells them apart.
 */
export function rk3588DeviceProblem(board: WoaBoard, l: Pick<Rk3588Layout, 'device'>): string | null {
  const want = board.otherUefi?.device;
  if (!want || l.device === want) return null;
  return l.device ? `the firmware is built for "${l.device}", not for "${want}"` : `the firmware does not say it is built for "${want}"`;
}

export interface Rk3588Plan {
  regions: Region[];
  /** Sectors written from the image: [first, last] pairs. */
  ranges: Array<[number, number]>;
  bytes: number;
  /** The saved settings: not written (kept), or written from the image (reset). */
  settings: { kept: true; first: number; last: number } | { kept: false };
  /** Partitions of the board's table the whole image drops. */
  dropped: Array<{ name: string; bytes: number }>;
}

/** [first, last] split around the UEFI settings: the parts of it that are not them. */
function aroundVars(first: number, last: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (first < RK3588_VARS_LBA) out.push([first, Math.min(last, RK3588_VARS_LBA - 1)]);
  if (last > RK3588_VARS_END) out.push([Math.max(first, RK3588_VARS_END + 1), last]);
  return out;
}

/**
 * The regions of a firmware write: "uefi" (the whole image from sector 0) or
 * "uefi-keep" (from sector 34, the board's table kept), or a sentence saying
 * why not. `probe.read` reads the board's eMMC.
 */
export async function planRk3588Firmware(board: WoaBoard, targetId: string, image: ByteSource,
  probe: { capacity: number | null; head: Uint8Array | null; read?: (lba: number, sectors: number) => Promise<Uint8Array | null> }): Promise<Rk3588Plan | { stop: string }> {
  if (image.size % SECTOR) return { stop: 'The image is not a whole number of sectors. Nothing was written.' };
  const img = await readRk3588Layout((lba, n) => ((lba + n) * SECTOR <= image.size ? image.read(lba * SECTOR, n * SECTOR) : null));
  if (typeof img === 'string') return { stop: `This is not the ${board.name} UEFI image: ${img} Nothing was written.` };
  const other = rk3588DeviceProblem(board, img);
  if (other) return { stop: `This is not the ${board.name} UEFI image: ${other}. Nothing was written.` };
  const lastLba = image.size / SECTOR - 1;
  if (img.fitEndLba - 1 > lastLba) return { stop: 'The image is shorter than its own FIT says. Nothing was written.' };
  if (board.more) {
    // Some of these boards have an SPI NOR flash and no eMMC, and the loader then selects the flash.
    if (probe.capacity === null) return { stop: 'The storage the loader selected did not report its size, so it cannot be confirmed to be the eMMC. Nothing was written.' };
    const size = emmcSizeProblem(board, probe.capacity);
    if (size) return { stop: `The loader selected a storage of ${probe.capacity} bytes, ${size}. Nothing was written.` };
  }
  if (probe.capacity !== null && image.size > probe.capacity) return { stop: `The image does not fit the eMMC (${probe.capacity} bytes). Nothing was written.` };
  const settings = (ranges: Array<[number, number]>): Rk3588Plan['settings'] => (ranges.some(([a, b]) => a <= RK3588_VARS_END && b >= RK3588_VARS_LBA)
    ? { kept: false } : { kept: true, first: RK3588_VARS_LBA, last: RK3588_VARS_END });
  let existing: GptPartition[] = [];
  if (probe.head) { try { existing = parsePrimaryGpt(probe.head).partitions; } catch { existing = []; } }
  if (targetId === 'uefi') {
    // The whole file, the settings included if it reaches them (then they are the image's: reset).
    const ranges: Array<[number, number]> = [[0, lastLba]];
    return {
      regions: [{ lba: 0, source: image, label: 'UEFI firmware, whole image' }],
      ranges, bytes: image.size, settings: settings(ranges),
      // Every partition but the image's own "uboot", where the board has it.
      dropped: existing.filter((p) => !(p.firstLba === img.uboot.firstLba && p.lastLba === img.uboot.lastLba))
        .map((p) => ({ name: p.name || '(no name)', bytes: (p.lastLba - p.firstLba + 1) * SECTOR })),
    };
  }
  if (targetId !== 'uefi-keep') return { stop: `Unknown firmware choice ${targetId}. Nothing was written.` };
  if (!probe.head || !probe.read) return { stop: 'The partition table could not be read, so "keep the partition table" cannot be checked. Nothing was written.' };
  const read = probe.read;
  let now = await readRk3588Layout((lba, n) => (lba === 0 && n === 34 ? probe.head : read(lba, n)));
  if (typeof now === 'string') {
    // The power went while the firmware was written: the table and the settings are the board's, the rest is written again.
    const again = await readRk3588Layout((lba, n) => (lba === 0 && n === 34 ? probe.head : lba === RK3588_VARS_LBA ? read(lba, n) : image.read(lba * SECTOR, n * SECTOR)));
    if (typeof again !== 'string' && again.store) now = again;
  }
  if (typeof now === 'string') {
    return { stop: `This eMMC does not have this firmware's partition table (${now}), so writing only the firmware could leave the board unable to start. Choose "UEFI firmware, whole image". Nothing was written.` };
  }
  const wrong = rk3588DeviceProblem(board, now);
  if (wrong) return { stop: `This eMMC holds another board's firmware (${wrong}). Check which board is connected. If it is the ${board.name}, choose "UEFI firmware, whole image". Nothing was written.` };
  if (now.uboot.lastLba < lastLba) return { stop: `The eMMC's "uboot" partition ends at sector ${now.uboot.lastLba}, before the end of the image (sector ${lastLba}). Choose "UEFI firmware, whole image". Nothing was written.` };
  const inWay = now.partitions.filter((p) => p !== now.uboot && p.firstLba <= lastLba && p.lastLba >= RK3588_KEEP_LBA);
  if (inWay.length) return { stop: `The eMMC's partition ${inWay[0].name || inWay[0].index} (sectors ${inWay[0].firstLba} to ${inWay[0].lastLba}) lies where the firmware goes. Nothing was written.` };
  const ranges = aroundVars(RK3588_KEEP_LBA, lastLba);
  const regions: Region[] = ranges.map(([a, b], i) => ({
    lba: a, source: sliceSource(image, a * SECTOR, (b - a + 1) * SECTOR),
    label: ranges.length > 1 ? `UEFI firmware, part ${i + 1} of ${ranges.length}` : 'UEFI firmware',
  }));
  return { regions, ranges, bytes: ranges.reduce((s, [a, b]) => s + (b - a + 1) * SECTOR, 0), settings: settings(ranges), dropped: [] };
}
