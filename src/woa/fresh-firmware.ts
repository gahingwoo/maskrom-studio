// The firmware around a Windows install on the eMMC.
//
// A fresh install (the default, "Erase the eMMC first") writes the chosen
// edk2-rk3576 eMMC image from sector 64 (SPL at 64, FIT at 16384, the UEFI
// settings slot) before Windows, and takes the image's own firmware
// partition entry for the new table, so a board whose boot area was wiped
// starts again. The saved UEFI settings are kept when the board has a valid
// store at the same sectors (and the user did not ask to reset them);
// otherwise the image's empty slot goes on. The install's own settings (the
// default system, the boot list's timeout) are set on top of either.
//
// An install that keeps the board's firmware first checks it is there:
// an idblock ("RKNS") at sector 64 and this board's edk2-rk3576 FIT (at
// sector 16384 on the eMMC, at the board's SPI FIT sector on the ROCK 4D).
// Without it the board comes back in MaskROM at every power-on.

import { checkNewImage, interrupted } from './upgrade-plan';
import { FIRST_LBA, isVariableStore, readFirmware, SECTOR, type FirmwareInfo } from './edk2-image';
import { readSpiFirmware } from './spi-image';
import { findFirmwarePartition, parsePrimaryGpt, type GptPartition } from './gpt';
import { patchedSource, sliceSource, type ByteSource } from './pieces';
import { tryPlan } from './settings-board';
import { sameFirmware } from './uefi-settings';
import type { BootChoice } from './boot-choice';
import type { Region } from './stage-layout';
import type { WoaBoard } from './boards';

type Read = (lba: number, sectors: number) => Promise<Uint8Array | null>;

/** Where the idblock (DDR init and SPL) starts, on the eMMC and on the SPI NOR flash. */
export const SPL_LBA = 64;
/** The idblock v2 header's magic, at the start of sector 64. */
export const SPL_MAGIC = [0x52, 0x4b, 0x4e, 0x53]; // "RKNS"

export const isSplHeader = (b: Uint8Array | null): boolean => !!b && b.length >= 4 && SPL_MAGIC.every((x, i) => b[i] === x);

export type FirmwareCheck = { ok: true; version: string | null; dt: string } | { ok: false; reason: string };

/**
 * Is the board's own firmware there and this board's? Read over MaskROM: the
 * SPL header at sector 64 and the FIT (with the build stamp on the eMMC).
 * `fix` ends the sentence when it is not: what to do instead.
 */
export async function checkBoardFirmware(board: WoaBoard, read: Read | undefined, fix: string): Promise<FirmwareCheck> {
  const where = board.spi ? 'SPI NOR flash' : 'eMMC';
  if (!read) return { ok: false, reason: `The ${where} cannot be read over MaskROM, so the firmware on it cannot be checked. ${fix}` };
  const spl = await read(SPL_LBA, 1);
  if (!spl) return { ok: false, reason: `Sector ${SPL_LBA} of the ${where} could not be read, so the firmware on it cannot be checked. ${fix}` };
  if (!isSplHeader(spl)) {
    return { ok: false, reason: `The ${board.name}'s ${where} has no boot loader at sector ${SPL_LBA} (no RKNS header), so the board would start in MaskROM at every power-on. ${fix}` };
  }
  const bytes = async (o: number, n: number) => read(o / SECTOR, Math.ceil(n / SECTOR));
  const fw = board.spi ? await readSpiFirmware(bytes, board.spi.fitLba, false) : await readFirmware(bytes);
  if (typeof fw === 'string') return { ok: false, reason: `The ${where} does not hold edk2-rk3576 firmware: ${fw} ${fix}` };
  if (fw.board !== board.id) return { ok: false, reason: `The firmware on the ${where} is for ${fw.dt || fw.stampBoard || 'another board'}, not the ${board.name}. ${fix}` };
  return { ok: true, version: fw.version, dt: fw.dt };
}

/** What a fresh install writes as firmware: the region from sector 64 and the image's partition entry and sector 0. */
export interface FreshFirmware {
  region: Region;
  partition: GptPartition;
  mbr: Uint8Array;
}

export interface FreshSummary {
  /** The version the image carries, and what the board had (null: none, or not ours). */
  next: string | null;
  installed: string | null;
  /** kept: the board's saved settings go back; default: the image's empty slot (the firmware's defaults). */
  settings: 'kept' | 'default';
  /** Why the board's settings were not kept although asked for, or null. */
  why: string | null;
  /** The install's settings set in what is written, or why they were not. */
  applied: string[];
  skipped: string | null;
  bytes: number;
}

export async function planFreshFirmware(o: {
  board: WoaBoard; image: ByteSource; read: Read | undefined; keepSettings: boolean; boot?: BootChoice; log: (line: string) => void;
}): Promise<{ firmware: FreshFirmware; summary: FreshSummary } | { stop: string }> {
  const { board, image, log } = o;
  if (board.spi || board.firmwareStorage !== 'emmc') return { stop: `The ${board.name} keeps its firmware on the SPI NOR flash, not on the eMMC. Nothing was written.` };
  const next = await checkNewImage(image, board.id);
  if (typeof next === 'string') return { stop: `${next} Nothing was written.` };
  if (!isSplHeader(image.read(SPL_LBA * SECTOR, SECTOR))) return { stop: `The firmware image has no boot loader at sector ${SPL_LBA} (no RKNS header). Nothing was written.` };
  let partition: GptPartition;
  let mbr: Uint8Array;
  try {
    const t = parsePrimaryGpt(image.read(0, 34 * SECTOR));
    const p = findFirmwarePartition(t);
    if (typeof p === 'string') throw new Error(p);
    partition = p;
    mbr = t.mbr;
  } catch (e) {
    return { stop: `The firmware image's partition table is not the edk2-rk3576 layout: ${(e as Error).message} Nothing was written.` };
  }
  let source: ByteSource = sliceSource(image, FIRST_LBA * SECTOR, image.size - FIRST_LBA * SECTOR);
  const slotAt = (next.nvdata.lba - FIRST_LBA) * SECTOR;
  const slotBytes = next.nvdata.sectors * SECTOR;

  // What the board has now: only read for its settings, never a reason to stop.
  let installed: FirmwareInfo | string = 'The eMMC cannot be read.';
  if (o.read) {
    const read = o.read;
    installed = await readFirmware(async (off, n) => read(off / SECTOR, Math.ceil(n / SECTOR)));
    // An install that was interrupted in the firmware: the settings behind it are still the board's.
    if (typeof installed === 'string' && await interrupted(read, next.nvdata)) installed = { ...next, version: null, stampBoard: null };
  }
  const ours = typeof installed !== 'string' && installed.board === board.id ? installed : null;
  log(`Firmware on the eMMC now: ${ours ? `${ours.version ?? 'version not found'} (${ours.dt})` : typeof installed === 'string' ? `none (${installed})` : `not this board's (${installed.dt})`}; written: ${next.version ?? 'version not found'}.`);

  let settings: FreshSummary['settings'] = 'default';
  let why: string | null = null;
  if (o.keepSettings) {
    if (!ours) why = 'the eMMC holds no edk2-rk3576 firmware for this board, so it has no saved settings';
    else if (ours.nvdata.lba !== next.nvdata.lba || ours.nvdata.sectors !== next.nvdata.sectors) why = `the settings are at sector ${ours.nvdata.lba} on the board but at ${next.nvdata.lba} in the new firmware`;
    else {
      const nv = await o.read!(next.nvdata.lba, next.nvdata.sectors);
      if (!nv || nv.length !== slotBytes) why = `the settings could not be read (sector ${next.nvdata.lba})`;
      else if (!isVariableStore(nv)) why = 'the board has no saved settings (the slot is empty or not a variable store)';
      else { source = patchedSource(source, [{ offset: slotAt, data: nv }]); settings = 'kept'; }
    }
    log(settings === 'kept' ? 'The board\'s saved UEFI settings are kept.' : `The UEFI settings start from the firmware's defaults: ${why}.`);
  } else log('The UEFI settings start from the firmware\'s defaults (asked for).');

  let applied: string[] = [];
  let skipped: string | null = null;
  if (o.boot) {
    // The settings list is the release's; the firmware that will read them is the one written here.
    const stamp = next.stampBoard && next.version ? `rk3576-${next.stampBoard}-${next.version}` : null;
    const p = tryPlan(source.read(slotAt, slotBytes), { kind: 'edit', edits: o.boot.edits }, o.boot.options, sameFirmware(stamp, o.boot.firmwareVersion));
    if ('stop' in p) {
      skipped = p.stop.replace(/ Nothing was written\.$/, '');
      log(`The default system was not set in the UEFI settings: ${skipped} Set it in the firmware's Setup (RK3576 Platform Configuration > Boot).`);
    } else {
      applied = p.variables;
      if (p.bytes) {
        source = patchedSource(source, [{ offset: slotAt, data: p.bytes }]);
        log(`UEFI settings set with the firmware: ${p.variables.join(', ')}${p.reclaimed ? ' (the store was compacted to make room)' : ''}.`);
      }
    }
  }
  return {
    firmware: { region: { lba: FIRST_LBA, source, label: 'The firmware' }, partition, mbr },
    summary: { next: next.version, installed: ours?.version ?? null, settings, why, applied, skipped, bytes: source.size },
  };
}
