// Simple mode's recommended choices per board: where Windows goes, which
// firmware update is offered, whether Armbian alone or Armbian next to
// Windows is offered, the Armbian kernel branches and Armbian's share of a
// shared eMMC. App.tsx reads these; Advanced mode offers everything else.
//
// Board facts behind them (boards.ts):
// - TaishanPi 3M, CM5-IO: Windows, Armbian and the firmware update go to the eMMC.
// - TaishanPi 1M (RK3566): no Windows; Armbian alone onto the eMMC is its only task here (its UEFI
//   firmware, quartz64_uefi, is in Advanced mode only).
// - ROCK 4D: no eMMC, the firmware is on the SPI NOR flash. Windows 11 23H2
//   on an NVMe drive reached the desktop on 2026-11-26; Windows from an SD
//   card was never tried there and Windows 10 from NVMe is untested
//   (UNTESTED_WIN10_NVME), so Simple mode installs Windows to the NVMe drive
//   and refuses Windows 10 there. Windows alone goes to the NVMe drive in
//   the board through an SD card that starts WinPE ('board-nvme', no USB
//   enclosure; not run on the board yet); "Windows and Armbian" needs the SD
//   card for Armbian, so there Windows goes to the drive in an enclosure. The firmware update is the SPI image
//   without the saved UEFI settings ("uefi-keep"). Armbian has no place of
//   its own on the board: an SD card is started only by the firmware's
//   one-shot "Armbian (U-Boot)", so Armbian comes as the SD card half of
//   "Windows and Armbian" (hybrid nvme-and-sd).

import { armbianKeepsFirmwareOnSd } from './armbian-alone';
import { ARMBIAN_RESTORE, type ArmbianOffer } from './armbian-restore';
import { firmwareTargets, WOA_BOARDS, type BoardId, type HybridLayout, type WindowsTarget, type WoaBoard } from './boards';

/** The tasks Simple mode has: Windows, Armbian alone, the firmware update (eMMC "upgrade" or SPI "uefi-keep"). */
export type SimpleTask = 'windows' | 'armbian' | 'upgrade' | 'uefi-keep';

/**
 * Where Simple mode installs Windows on the board: the eMMC, else the NVMe drive (the board's own through an
 * SD card when it has that target and no Armbian card is wanted, else in an enclosure); null when neither has run.
 */
export function simpleWindowsTarget(b: WoaBoard, withArmbian = false): WindowsTarget | null {
  // Behind another project's firmware (TaishanPi 1M), not started on a board yet: Advanced mode only.
  if (b.otherUefi) return null;
  if (b.emmc && b.windowsTargets.includes('emmc')) return 'emmc';
  if (b.windowsBooted && !withArmbian && b.windowsTargets.includes('board-nvme')) return 'board-nvme';
  if (b.windowsBooted && b.windowsTargets.includes('nvme')) return 'nvme';
  return null;
}

/** The boards Simple mode offers: every board with a task it has (a recommended Windows target, or Armbian alone). */
export const SIMPLE_BOARDS: BoardId[] = WOA_BOARDS.filter((b) => simpleTasks(b).length > 0).map((b) => b.id);

/** Simple mode's firmware update: the eMMC upgrade, or on an SPI NOR board the image that keeps the saved settings. */
export function simpleFirmwareTask(b: WoaBoard): 'upgrade' | 'uefi-keep' | null {
  // Another project's firmware (TaishanPi 1M): Advanced mode only.
  if (b.otherUefi) return null;
  if (b.firmwareStorage === 'emmc') return 'upgrade';
  return firmwareTargets(b).some((t) => t.id === 'uefi-keep') ? 'uefi-keep' : null;
}

/**
 * Armbian alone: onto the board's eMMC, or on a board without one (ROCK 4D) onto an SD card that the
 * UEFI firmware on the SPI NOR flash starts (armbian-alone.ts armbianKeepsFirmwareOnSd).
 */
export function simpleArmbianAlone(b: WoaBoard): boolean {
  return !!ARMBIAN_RESTORE[b.id] && (!!b.emmc || armbianKeepsFirmwareOnSd(b));
}

/** The tasks Simple mode offers on the board. */
export function simpleTasks(b: WoaBoard): SimpleTask[] {
  const out: SimpleTask[] = [];
  if (simpleWindowsTarget(b)) out.push('windows');
  if (simpleArmbianAlone(b)) out.push('armbian');
  const fw = simpleFirmwareTask(b);
  if (fw) out.push(fw);
  return out;
}

/** Windows on `target` can have Armbian beside it in this layout (as Advanced mode's hybridPossible, staged). */
export function hybridFits(h: HybridLayout, target: WindowsTarget): boolean {
  return h === 'one-emmc' ? target === 'emmc' : h === 'windows-and-sd' ? target === 'emmc' || target === 'nvme' : target === 'nvme';
}

/** "Windows and Armbian" in Simple mode: the board has a hybrid layout that fits Simple mode's Windows target. */
export function simpleHybrid(b: WoaBoard): boolean {
  const target = simpleWindowsTarget(b, true);
  return !!b.hybrid && !!ARMBIAN_RESTORE[b.id] && !!target && hybridFits(b.hybrid, target);
}

/** The Armbian kernel branches Simple mode offers: the board maker's kernel (recommended), and the newest mainline. */
export type SimpleBranch = 'vendor' | 'edge';
export const SIMPLE_BRANCHES: SimpleBranch[] = ['vendor', 'edge'];
export const RECOMMENDED_BRANCH: SimpleBranch = 'vendor';

/** The branches Armbian publishes images of for the board, of the two Simple mode offers. */
export function simpleBranches(offers: ArmbianOffer[]): SimpleBranch[] {
  return SIMPLE_BRANCHES.filter((br) => offers.some((o) => o.branch === br));
}

/** The branch of an offer when it is one Simple mode offers. */
export function branchOf(offers: ArmbianOffer[], id: string | null): SimpleBranch | null {
  const br = offers.find((o) => o.id === id)?.branch;
  return br === 'vendor' || br === 'edge' ? br : null;
}

/**
 * The image to take on switching to `branch`: the same desktop (or none) on
 * that branch when Armbian builds it, else that branch's recommended image.
 * `pick` is simpleOffers for that branch.
 */
export function switchBranch(offers: ArmbianOffer[], currentId: string | null, branch: SimpleBranch,
  pick: { desktops: ArmbianOffer[]; cli: ArmbianOffer | null; recommended: string | null }): string | null {
  const cur = offers.find((o) => o.id === currentId);
  const cards = [...pick.desktops, ...(pick.cli ? [pick.cli] : [])];
  const same = cur ? cards.find((o) => o.branch === branch && (cur.desktop ? o.variant === cur.variant : !o.desktop)) : undefined;
  return same?.id ?? pick.recommended;
}

const GiB = 1024 ** 3;
/** Armbian's share of a shared eMMC in Simple mode: Advanced mode's default 24 GB, or the image's minimum when larger. */
export const SIMPLE_ARMBIAN_GB = 24;
export function simpleArmbianShare(minBytes: number): number {
  return Math.max(SIMPLE_ARMBIAN_GB * GiB, Math.ceil(minBytes / GiB) * GiB);
}
