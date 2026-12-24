// Upgrading the edk2-rk3576 firmware on an eMMC that already runs it, with
// Windows (or another system) installed behind it. The procedure used by
// hand on both boards, as a plan the worker runs once the board answers:
//
// 1. The eMMC's partition table must have the firmware partition at sector
//    64 (the layout the whole image or a Windows install leaves). Sectors
//    0..63 are never written: that table belongs to the installed system.
// 2. The new image must be an edk2-rk3576 eMMC image for this board: 32 MiB,
//    a FIT at sector 16384 with edk2 and nvdata images.
// 3. The firmware on the board is read the same way (its FIT and build
//    stamp), so the page can show "installed X, new Y"; another board's
//    firmware, or none, stops here.
// 4. Keeping the settings: the nvdata slot must be at the same sectors in
//    both; it is read (rl, retried), must hold a variable store ("_FVH" at
//    0x28) and is saved on the computer before anything is written.
// 5. The writes, in an order a power cut cannot break (safe-regions.ts): the
//    boot loader at sector 1088, then at sector 64, then the FIT, each with
//    its first sector taken away first and written last, and only sectors
//    that differ. Kept settings are not written; the zeros between the
//    image's parts are not written. All of it lies below 32 MiB, so the
//    read-back compares every byte.

import { findFirmwarePartition, parsePrimaryGpt } from './gpt';
import { bytesSource, patchedSource, sliceSource, type ByteSource } from './pieces';
import { FIRST_LBA, FIT_LBA, IMAGE_BYTES, isEmptySlot, isVariableStore, readFirmware, SECTOR, type FirmwareInfo } from './edk2-image';
import { safeFirmwareRegions } from './safe-regions';
import type { Probe } from './maskrom-regions';
import type { Region } from './stage-layout';
import { tryPlan, type FlashSettings } from './settings-board';

export interface UpgradeSummary {
  kind: 'upgrade';
  manufacturer: string | null;
  capacity: number | null;
  installed: string | null;
  next: string | null;
  /** kept: the board's settings go back; reset: the image's empty slot is written; none: the board had none saved. */
  settings: 'kept' | 'reset' | 'none';
  backup: string | null;
  /** Settings variables written with the new firmware (FlashSettings), none when not asked for. */
  applied?: string[];
  nvdataLba: number;
  nvdataSectors: number;
  lba: number;
  bytes: number;
}

export interface UpgradeInput {
  boardId: string;
  image: ByteSource;
  probe: Probe;
  keepSettings: boolean;
  log: (line: string) => void;
  /** Save the settings copy on the computer; resolves with its path. */
  saveBackup: (data: Uint8Array) => Promise<{ path: string | null; error?: string }>;
  /** Settings to set in what is written: the board's kept settings, or the new image's empty slot. */
  settings?: FlashSettings;
}

/** Reads over MaskROM are trusted in the first 32 MiB (maskrom-regions.ts TRUSTED_READ_BYTES); the firmware lies below. */
const TRUSTED_SECTORS = 65536;
/** Where the header of a second FIT lies on a board whose firmware has one (edk2-rk3576, SPL_ROCKCHIP_FIT_FALLBACK). */
const SECOND_FIT_LBA = 0x3000;

const sameSlot = (a: FirmwareInfo, b: FirmwareInfo) => a.nvdata.lba === b.nvdata.lba && a.nvdata.sectors === b.nvdata.sectors;

/** Check the new image on its own (also done on the computer before the board is connected). */
export async function checkNewImage(image: ByteSource, boardId: string): Promise<FirmwareInfo | string> {
  if (image.size !== IMAGE_BYTES) return `The image is ${image.size} bytes; an edk2-rk3576 eMMC image is ${IMAGE_BYTES}.`;
  const info = await readFirmware((o, n) => (o + n <= image.size ? image.read(o, n) : null));
  if (typeof info === 'string') return `This is not an edk2-rk3576 eMMC image: ${info}`;
  if (info.board !== boardId) return `This firmware is for ${info.dt || info.stampBoard || 'another board'}, not this board.`;
  return info;
}

/**
 * The power went while the FIT was written: it cannot be read any more, but the settings behind it are still a
 * variable store. Without this the only way left would be the whole image, which drops the installed systems.
 */
export async function interrupted(read: NonNullable<Probe['read']>, slot: FirmwareInfo['nvdata']): Promise<boolean> {
  const b = await read(slot.lba, 1);
  return !!b && isVariableStore(b);
}

export async function planUpgrade(u: UpgradeInput): Promise<{ regions: Region[]; summary: UpgradeSummary } | { stop: string }> {
  const { probe } = u;
  if (!probe.head) return { stop: 'The partition table could not be read from the eMMC. Nothing was written.' };
  try {
    const fw = findFirmwarePartition(parsePrimaryGpt(probe.head));
    if (typeof fw === 'string') throw new Error(fw);
  } catch {
    return { stop: 'This eMMC does not have the edk2-rk3576 partition layout (the firmware partition from sector 64), so an upgrade could overwrite a partition. Write "UEFI firmware, whole image" instead. Nothing was written.' };
  }
  const next = await checkNewImage(u.image, u.boardId);
  if (typeof next === 'string') return { stop: `${next} Nothing was written.` };
  if (!probe.read) return { stop: 'The board cannot be read. Nothing was written.' };
  const read = probe.read;
  let installed = await readFirmware(async (o, n) => read(o / SECTOR, Math.ceil(n / SECTOR)));
  if (typeof installed === 'string' && await interrupted(read, next.nvdata)) {
    u.log(`The firmware on the eMMC is damaged (${installed}), but its UEFI settings are there: an earlier write was interrupted, and this one repairs it.`);
    installed = { ...next, version: null, stampBoard: null };
  }
  if (typeof installed === 'string') {
    return { stop: `The eMMC does not hold edk2-rk3576 firmware that can be read (${installed}) Write "UEFI firmware, whole image" instead. Nothing was written.` };
  }
  if (installed.board && installed.board !== u.boardId) {
    return { stop: `The firmware on the eMMC is for ${installed.dt || installed.stampBoard}, not this board. Nothing was written.` };
  }
  u.log(`Installed firmware: ${installed.version ?? 'version not found'} (${installed.dt}); new: ${next.version ?? 'version not found'}.`);

  let settings: UpgradeSummary['settings'] = 'reset';
  let backup: string | null = null;
  let source = sliceSource(u.image, FIRST_LBA * SECTOR, u.image.size - FIRST_LBA * SECTOR);
  if (u.keepSettings) {
    if (!sameSlot(installed, next)) {
      return { stop: `The UEFI settings are at sector ${installed.nvdata.lba} on the board but at ${next.nvdata.lba} in the new image, so they cannot be carried over. Choose "Reset the settings", or use an image with the same layout. Nothing was written.` };
    }
    const nv = await read(next.nvdata.lba, next.nvdata.sectors);
    if (!nv) return { stop: `The UEFI settings could not be read from the board (sector ${next.nvdata.lba}, tried three times). Nothing was written.` };
    if (isEmptySlot(nv)) {
      settings = 'none';
      u.log('The board has no saved UEFI settings (the slot is empty); the image\'s empty slot is written.');
    } else if (!isVariableStore(nv)) {
      return { stop: `What was read from the UEFI settings slot (sector ${next.nvdata.lba}) is not a variable store (no _FVH), so it is not written back. Nothing was written.` };
    } else {
      const s = await u.saveBackup(nv);
      if (!s.path) return { stop: `The copy of the UEFI settings could not be saved on this computer${s.error ? `: ${s.error}` : ''}. Nothing was written.` };
      backup = s.path;
      settings = 'kept';
      source = patchedSource(source, [{ offset: (next.nvdata.lba - FIRST_LBA) * SECTOR, data: nv }]);
    }
  }
  let applied: string[] | undefined;
  if (u.settings) {
    // What the slot will hold: the board's settings when they are kept, else the image's erased slot.
    const at = (next.nvdata.lba - FIRST_LBA) * SECTOR;
    const p = tryPlan(source.read(at, next.nvdata.sectors * SECTOR), { kind: 'edit', edits: u.settings.edits }, u.settings.options, true);
    if ('stop' in p) return p;
    applied = p.variables;
    if (p.bytes) {
      source = patchedSource(source, [{ offset: at, data: p.bytes }]);
      u.log(`UEFI settings set with the new firmware: ${p.variables.join(', ')}${p.reclaimed ? ' (the store was compacted to make room)' : ''}.`);
    }
  }
  // What is written, in the order of safe-regions.ts: the boot loader at its second place, then at
  // its first, then the FIT with its first sector last, and of each only the sectors that differ.
  // The zeros the image carries between its parts are not written.
  if (next.edk2.lba + next.edk2.sectors > next.nvdata.lba || next.nvdata.lba <= FIT_LBA) {
    return { stop: 'The UEFI settings are not behind the firmware in this image, a layout this app does not know. Nothing was written.' };
  }
  const regions = await safeFirmwareRegions({
    image: u.image, read, trustedSectors: TRUSTED_SECTORS, fit: { lba: FIT_LBA, endLba: next.nvdata.lba },
    keep: [[next.nvdata.lba, next.nvdata.sectors]], secondIdblock: true, staleFitLba: SECOND_FIT_LBA,
  });
  // The settings are written only when they change: reset to the image's empty slot, or values set
  // with this firmware. Kept settings are not written at all.
  const slotAt = (next.nvdata.lba - FIRST_LBA) * SECTOR;
  const slot = source.read(slotAt, next.nvdata.sectors * SECTOR);
  const now = await read(next.nvdata.lba, next.nvdata.sectors);
  if (!now || now.length !== slot.length || now.some((x, i) => x !== slot[i])) {
    regions.push({ lba: next.nvdata.lba, source: bytesSource(slot), label: 'The UEFI settings' });
  }
  return {
    regions,
    summary: {
      kind: 'upgrade', manufacturer: probe.manufacturer ?? null, capacity: probe.capacity, installed: installed.version, next: next.version,
      settings, backup, ...(applied ? { applied } : {}), nvdataLba: next.nvdata.lba, nvdataSectors: next.nvdata.sectors, lba: FIRST_LBA,
      bytes: regions.reduce((a, g) => a + g.source.size, 0),
    },
  };
}

