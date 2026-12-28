// UEFI firmware from another project (boards.ts otherUefi), by its layout:
// quartz64_uefi on the TaishanPi 1M (rk356x-uefi.ts) and edk2-rk3588 on the
// TaishanPi 4M and Orange Pi 5 Pro (rk3588-uefi.ts). What the firmware writes, the Windows
// staging, the install's firmware check and the pre-write backup need of it,
// in one shape.

import type { WoaBoard } from './boards';
import type { GptPartition, GptTable } from './gpt';
import type { ByteSource } from './pieces';
import { planRk356xFirmware, readRk356xLayout, RK356X_FIRST_LBA, RK356X_VARS_LBA, RK356X_VARS_SECTORS } from './rk356x-uefi';
import { planRk3588Firmware, readRk3588Layout, rk3588DeviceProblem, RK3588_FIT_LBA, RK3588_VARS_END } from './rk3588-uefi';
import type { Region } from './stage-layout';

type Read = (lba: number, sectors: number) => Promise<Uint8Array | null> | Uint8Array | null;
type Probe = { capacity: number | null; head: Uint8Array | null; read?: (lba: number, sectors: number) => Promise<Uint8Array | null> };

/** Where the firmware is on the eMMC (or in the image), and its UEFI settings. */
export interface OtherUefiLayout {
  firstLba: number;
  lastLba: number;
  vars: { lba: number; sectors: number };
  /** A settings store is there. */
  store: boolean;
  /** Why it is another board's firmware (rk3588DeviceProblem), or null. */
  wrongBoard?: string | null;
}

export interface OtherUefiPlan {
  regions: Region[];
  /** Sectors written from the image: [first, last] pairs. */
  ranges: Array<[number, number]>;
  bytes: number;
  /** The saved settings: not written (sectors first..last), or written from the image. */
  settings: { kept: true; first: number; last: number } | { kept: false };
  /** Partitions of the board's table the whole image drops. */
  dropped: Array<{ name: string; bytes: number }>;
}

/**
 * Where Windows starts behind the firmware: 16 MiB, past the end of both projects' images and of the
 * 16 MiB flash table they carry, whose backup half lies in the last sectors before it.
 */
export const OTHER_UEFI_WINDOWS_FIRST_LBA = 32768;

/** The firmware's layout on the eMMC or in an image of this board, or a sentence saying why it is not there. */
export async function readOtherUefiLayout(board: WoaBoard, read: Read): Promise<OtherUefiLayout | string> {
  if (board.otherUefi?.layout === 'rk3588') {
    const l = await readRk3588Layout(read);
    return typeof l === 'string' ? l : { ...l, wrongBoard: rk3588DeviceProblem(board, l) };
  }
  return readRk356xLayout(read);
}

/** The regions of a firmware write ("uefi" or "uefi-keep", boards.ts firmwareTargets), or a sentence saying why not. */
export async function planOtherUefiFirmware(board: WoaBoard, targetId: string, image: ByteSource, probe: Probe): Promise<OtherUefiPlan | { stop: string }> {
  if (board.otherUefi?.layout === 'rk3588') return planRk3588Firmware(board, targetId, image, probe);
  const r = await planRk356xFirmware(board, targetId, image, probe);
  if ('stop' in r) return r;
  return {
    regions: r.regions, ranges: r.ranges, bytes: r.bytes, dropped: r.dropped,
    settings: r.settings === 'kept' ? { kept: true, first: r.ranges[0][1] + 1, last: r.ranges[1][0] - 1 } : { kept: false },
  };
}

/**
 * The firmware's partitions a Windows install keeps (the first named first), as the whole image writes
 * them, or a sentence saying why they are not there:
 * - rk356x: "loader" at sector 64 as entry 1, "uboot" right after it as entry 2, ending before sector
 *   32768 and holding the UEFI settings;
 * - rk3588: "uboot" at sector 2048 as entry 1, holding the UEFI settings; it may run past 32768 (a
 *   table made by woa-rockchip's own deploy gives it 64 MiB), and then Windows starts after it.
 */
export function otherUefiFirmwareParts(board: WoaBoard, t: GptTable): GptPartition[] | string {
  return board.otherUefi?.layout === 'rk3588' ? rk3588Parts(t) : rk356xParts(t);
}

/** edk2-rk3588's partition (otherUefiFirmwareParts). */
export function rk3588Parts(t: GptTable): GptPartition[] | string {
  const uboot = t.partitions.find((p) => p.name === 'uboot');
  if (!uboot) return 'The partition table has no "uboot" partition, which the UEFI firmware\'s whole image writes.';
  if (uboot.index !== 1) return `The firmware's partition is entry ${uboot.index}, not 1.`;
  if (uboot.firstLba !== RK3588_FIT_LBA) return `The "uboot" partition starts at sector ${uboot.firstLba}, not at ${RK3588_FIT_LBA}.`;
  if (uboot.lastLba < RK3588_VARS_END) return `The "uboot" partition ends at sector ${uboot.lastLba}, before the end of the UEFI settings (sector ${RK3588_VARS_END}).`;
  const before = t.partitions.find((p) => p !== uboot && p.firstLba < uboot.firstLba);
  if (before) return `The partition ${before.name || before.index} lies before the firmware's partition.`;
  return [uboot];
}

/** quartz64_uefi's two partitions (otherUefiFirmwareParts). */
export function rk356xParts(t: GptTable): GptPartition[] | string {
  const loader = t.partitions.find((p) => p.name === 'loader');
  const uboot = t.partitions.find((p) => p.name === 'uboot');
  if (!loader || !uboot) return 'The partition table has no "loader" and "uboot" partitions, which the UEFI firmware\'s whole image writes.';
  if (loader.index !== 1 || uboot.index !== 2) return `The firmware's partitions are entries ${loader.index} and ${uboot.index}, not 1 and 2.`;
  if (loader.firstLba !== RK356X_FIRST_LBA || uboot.firstLba !== loader.lastLba + 1) {
    return `The "loader" and "uboot" partitions are at sectors ${loader.firstLba} and ${uboot.firstLba}, not at 64 and right after it.`;
  }
  if (uboot.lastLba >= OTHER_UEFI_WINDOWS_FIRST_LBA || uboot.lastLba < RK356X_VARS_LBA + RK356X_VARS_SECTORS - 1) {
    return `The "uboot" partition ends at sector ${uboot.lastLba}, not between the UEFI settings and sector ${OTHER_UEFI_WINDOWS_FIRST_LBA}.`;
  }
  return [loader, uboot];
}

/** With Armbian beside Windows the firmware's partition runs to here, as on the TaishanPi 3M: the first 64 MiB of the eMMC. */
export const DUAL_FIRMWARE_LAST_LBA = 131071;

/**
 * The firmware's partition for a table with Armbian beside Windows, or a sentence saying why not. The firmware
 * starts Armbian from a copy of its U-Boot at sectors 0x10000 to 0x17FFF, and only while no partition but its own
 * lies there: the one that starts at sector 2048 (edk2-rk3588 ArmbianOnceLib.c ArmbianOnceSlotIsFree). The whole
 * image's "uboot" ends at 18431, so it is made longer. Its start, number, name and GUID stay, and with them all
 * that the firmware and "keep the partition table" look for.
 */
export function dualFirmwareParts(board: WoaBoard, parts: GptPartition[]): GptPartition[] | string {
  if (board.otherUefi?.layout !== 'rk3588' || parts.length !== 1) return `The firmware of the ${board.name} has no place for Armbian's U-Boot on the eMMC.`;
  const p = parts[0];
  if (p.lastLba >= DUAL_FIRMWARE_LAST_LBA) return parts;
  const raw = p.raw.slice();
  new DataView(raw.buffer).setBigUint64(40, BigInt(DUAL_FIRMWARE_LAST_LBA), true);
  return [{ ...p, lastLba: DUAL_FIRMWARE_LAST_LBA, raw }];
}

/** Where Windows starts behind the kept partitions: sector 32768, or the next MiB after a longer one. */
export function otherUefiWindowsFirst(parts: GptPartition[]): number {
  const end = Math.max(0, ...parts.map((p) => p.lastLba + 1));
  return Math.max(OTHER_UEFI_WINDOWS_FIRST_LBA, Math.ceil(end / 2048) * 2048);
}
