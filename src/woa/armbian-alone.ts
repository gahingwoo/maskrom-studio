// Armbian alone on the eMMC with the UEFI firmware kept: the hybrid
// (stage-layout.ts with `armbian`) without Windows. The firmware stays at
// sector 64 and starts Armbian through its one-shot "Armbian (U-Boot)"
// option; with "Default Boot Entry" set to Armbian it does so at every boot
// (edk2-rk3576 PlatformBm.c PlatformSyncArmbianOnceOption makes the option
// active and first in BootOrder). Setup, the boot menu and F4 (MaskROM)
// stay, so Windows or another firmware can come later without MaskROM pads.
//
// The eMMC after the write, by sector:
//
//   0..33          new protective MBR and primary GPT (written last)
//   64..131071     the firmware partition: kept, or written first (fresh-firmware.ts)
//     0x10000..0x17FFF  the ArmbianOnce slot: Armbian's U-Boot FIT
//   131072..end-34 Armbian: its root partition copied byte for byte (UUID
//                  unchanged), Linux root (arm64) type, legacy-bootable
//   end-33..end-1  backup GPT
//
// The partition runs to the last usable sector, so armbian-resize-filesystem
// leaves the table alone (resizeLeavesTableAlone) and resize2fs grows the
// file system over the whole eMMC. Pure: the worker runs it against the
// board, the tests against numbers. See docs/dev/hybrid-and-presets.md.

import { buildGpt, findFirmwarePartition, parsePrimaryGpt, randomGuid, SECTOR, FIRMWARE_FIRST_LBA, FIRMWARE_LAST_LBA, type GptPartition } from './gpt';
import { ATTR_LEGACY_BOOTABLE, resizeLeavesTableAlone, SLOT_LBA, SLOT_SECTORS, TYPE_LINUX_ROOT_ARM64, type ArmbianParts } from './armbian-hybrid';
import { bytesSource } from './pieces';
import { StageError, type Region } from './stage-layout';
import type { FreshFirmware } from './fresh-firmware';
import { ARMBIAN_RESTORE } from './armbian-restore';
import { emmcSizeProblem, hasUefi, type WoaBoard } from './boards';

/** Where Armbian's partition starts: right after the firmware partition, which holds the slot. */
export const ALONE_FIRST_LBA = FIRMWARE_LAST_LBA + 1;

/**
 * Armbian alone with the firmware kept is offered on this board: its firmware is on the eMMC and its
 * SPL there takes a request for the eMMC slot (boards.ts armbianSlot).
 */
export function armbianKeepsFirmware(b: WoaBoard): boolean {
  return b.armbianSlot && b.firmwareStorage === 'emmc' && !b.spi && !!b.emmc;
}

/**
 * Armbian on an SD card with the UEFI firmware kept and set to start it (ROCK 4D): the firmware and
 * its SPL are on the SPI NOR flash, the SPL takes the one-shot request on the card (hybrid
 * 'nvme-and-sd', edk2-rk3576 docs/ARMBIAN-CHAINLOAD.md "SPI NOR boards"), and the board has no eMMC.
 * The job is the ROCK 4D hybrid without Windows: the SPL checked over MaskROM, DefaultBootOs = 5
 * written into the board's settings, then Armbian's whole image onto the card on this computer.
 */
export function armbianKeepsFirmwareOnSd(b: WoaBoard): boolean {
  return b.firmwareStorage === 'spinor' && !!b.spi && !b.emmc && b.hybrid === 'nvme-and-sd';
}

/** Where the Armbian task writes: the board's eMMC over MaskROM, or an SD card or USB drive of this computer. */
export type ArmbianTarget = 'emmc' | 'drive';

/**
 * The Armbian task's targets on this board, the default first; none when Armbian publishes nothing for it.
 * A board whose BootROM starts a card only with an empty eMMC (TaishanPi 1M and 4M, sdBoot 'emmc-empty')
 * has the card too: for a board without an eMMC or with an erased one, and the page says so.
 */
export function armbianTargets(b: WoaBoard): ArmbianTarget[] {
  if (!ARMBIAN_RESTORE[b.id]) return [];
  if (!hasUefi(b) && !b.sdBoot) return b.emmc ? ['emmc'] : [];
  return b.emmc ? ['emmc', 'drive'] : ['drive'];
}

/** "How Armbian starts" (keep the UEFI firmware, or not) is offered for this target on this board. */
export function armbianKeepOffered(b: WoaBoard, to: ArmbianTarget): boolean {
  return to === 'emmc' ? armbianKeepsFirmware(b) : armbianKeepsFirmwareOnSd(b);
}

export interface AloneInput {
  board: WoaBoard;
  diskBytes: number;
  /** Sectors 0..33 of the eMMC as they are now. */
  head: Uint8Array;
  parts: ArmbianParts;
  rand: (n: number) => Uint8Array;
  /** The firmware written first in the same job, and its partition entry for the new table. */
  firmware?: FreshFirmware;
}

export interface AlonePlan {
  /** In the order they are written; the primary table last. */
  regions: Region[];
  diskGuid: string;
  armbian: { firstLba: number; lastLba: number; bytes: number; guid: string };
  /** What is on the eMMC now besides the firmware: it is removed. */
  removed: GptPartition[];
  totalBytes: number;
}

const FIX = 'Turn on "Erase the eMMC first" so the firmware is written too, or write the UEFI firmware first. Nothing was written.';

export function planArmbianAlone(o: AloneInput): AlonePlan {
  const { board } = o;
  if (!armbianKeepsFirmware(board)) throw new StageError(`Armbian with the UEFI firmware kept is not offered on the ${board.name}. Nothing was written.`);
  const size = emmcSizeProblem(board, o.diskBytes);
  if (size) throw new StageError(`The eMMC is ${o.diskBytes} bytes, ${size}. Nothing was written.`);
  const diskSectors = Math.floor(o.diskBytes / SECTOR);
  let fw: GptPartition;
  let mbr: Uint8Array | undefined;
  let removed: GptPartition[] = [];
  if (o.firmware) {
    fw = o.firmware.partition;
    mbr = o.firmware.mbr;
    try { removed = parsePrimaryGpt(o.head).partitions.filter((p) => p.firstLba !== FIRMWARE_FIRST_LBA); } catch { /* no table: nothing to list */ }
  } else {
    let table;
    try { table = parsePrimaryGpt(o.head); } catch (e) { throw new StageError(`${(e as Error).message} ${FIX}`); }
    const found = findFirmwarePartition(table);
    if (typeof found === 'string') throw new StageError(`${found} ${FIX}`);
    fw = found;
    mbr = table.mbr;
    removed = table.partitions.filter((p) => p !== fw);
  }
  // The slot is inside the firmware partition; Armbian starts after both.
  if (fw.lastLba + 1 !== ALONE_FIRST_LBA || SLOT_LBA + SLOT_SECTORS > ALONE_FIRST_LBA) {
    throw new StageError(`The firmware partition ends at sector ${fw.lastLba}, not ${ALONE_FIRST_LBA - 1}; it is not the edk2-rk3576 layout. Nothing was written.`);
  }
  const firstLba = ALONE_FIRST_LBA;
  const lastLba = diskSectors - 34;
  const bytes = (lastLba - firstLba + 1) * SECTOR;
  const root = o.parts.root.size;
  if (bytes < root) {
    throw new StageError(`Armbian's root file system (${(root / 1e9).toFixed(1)} GB) does not fit the eMMC after the firmware (${(bytes / 1e9).toFixed(1)} GB). Nothing was written.`);
  }
  if (!resizeLeavesTableAlone(lastLba, diskSectors)) throw new StageError('The Armbian partition would not end at the end of the eMMC.');
  if (o.parts.fit.size > SLOT_SECTORS * SECTOR) throw new StageError('Armbian\'s U-Boot is larger than the firmware\'s slot.');

  const diskGuid = randomGuid(o.rand);
  const guid = randomGuid(o.rand);
  const gpt = buildGpt({
    diskSectors, diskGuid, keep: fw, ...(mbr ? { mbr } : {}),
    parts: [{ type: TYPE_LINUX_ROOT_ARM64, guid, firstLba, lastLba, name: 'Armbian', attributes: ATTR_LEGACY_BOOTABLE }],
  });
  // The firmware first: everything after it needs a board that starts.
  const regions: Region[] = [
    ...(o.firmware ? [o.firmware.region] : []),
    { lba: firstLba, source: o.parts.root, label: 'Armbian root file system' },
    { lba: SLOT_LBA, source: o.parts.fit, label: 'Armbian U-Boot (firmware slot)' },
    { lba: gpt.backupStart, source: bytesSource(gpt.backup), label: 'backup partition table' },
    { lba: 0, source: bytesSource(gpt.primary), label: 'partition table' },
  ];
  for (const r of regions) {
    const end = r.lba + r.source.size / SECTOR;
    if (r.source.size % SECTOR) throw new StageError(`${r.label} is not a whole number of sectors`);
    if (r === o.firmware?.region) {
      if (r.lba !== FIRMWARE_FIRST_LBA || end > SLOT_LBA) throw new StageError('The firmware does not fit the firmware partition before its slot.');
      continue;
    }
    const inSlot = r.lba === SLOT_LBA && end <= SLOT_LBA + SLOT_SECTORS;
    if (r.lba !== 0 && r.lba < ALONE_FIRST_LBA && !inSlot) throw new StageError(`${r.label} would overwrite the firmware`);
    if (end > diskSectors) throw new StageError(`${r.label} runs past the end of the eMMC`);
  }
  return {
    regions, diskGuid, removed,
    armbian: { firstLba, lastLba, bytes, guid },
    totalBytes: regions.reduce((s, r) => s + r.source.size, 0),
  };
}
