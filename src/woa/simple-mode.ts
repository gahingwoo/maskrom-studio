// Simple mode's recommended choices per board: where Windows goes, which
// firmware write is offered, whether Armbian alone or Armbian next to
// Windows is offered, the Armbian kernel branches and Armbian's share of a
// shared eMMC. App.tsx reads these. Simple and Advanced mode offer the same
// tasks on every board (decided 2026-12-13); Advanced mode adds other
// targets, channels, optional drivers and skip options.
//
// Board facts behind them (boards.ts):
// - TaishanPi 3M, CM5-IO: Windows, Armbian and the firmware update go to the eMMC.
// - TaishanPi 1M (RK3566): Windows and Armbian go to the eMMC; its UEFI firmware is
//   quartz64_uefi, written whole (first install) or as its two partitions (update).
// - ROCK 4D: no eMMC, the firmware is on the SPI NOR flash. Windows alone goes
//   to the NVMe drive in the board through an SD card that starts WinPE
//   ('board-nvme', no USB enclosure); "Windows and Armbian" needs the SD card
//   for Armbian, so there Windows goes to the drive in an enclosure. The
//   firmware update is the SPI image
//   without the saved UEFI settings ("uefi-keep"). Where this board's
//   edk2-rk3576 firmware is not there, both updates offer a fresh install
//   instead (install-or-update.ts). Armbian alone goes onto
//   an SD card that the firmware starts.
// - Writing an update.img: on the TaishanPi 3M and the CM5-IO; Advanced mode has it on the TaishanPi 1M and 4M too.

import { armbianKeepsFirmwareOnSd } from './armbian-alone';
import { ARMBIAN_RESTORE, KERNEL_BRANCHES, recommendedBranch, simpleOffers, simplePool, type ArmbianBranch, type ArmbianOffer } from './armbian-restore';
import { driveBoard } from '../usbdisk/drive';
import { firmwareTargets, WOA_BOARDS, type BoardId, type HybridLayout, type WindowsTarget, type WoaBoard } from './boards';

/**
 * The tasks Simple mode has: Windows, Armbian alone, an update.img and the firmware writes (eMMC
 * "upgrade", SPI "uefi-keep", the eMMC as a USB drive ("usb-drive"), or another project's firmware whole "uefi" or as its partitions "uefi-keep").
 */
export type SimpleTask = 'windows' | 'armbian' | 'factory' | 'factory-card' | 'upgrade' | 'uefi' | 'uefi-keep' | 'usb-drive'
  /** Only on the boards of the group "More boards" (more-boards.ts). */
  | 'uefi-sd';
export type SimpleFirmwareTask = 'upgrade' | 'uefi' | 'uefi-keep';

/**
 * Where Simple mode installs Windows on the board: the eMMC, else the NVMe drive (the board's own through an
 * SD card when it has that target and no Armbian card is wanted, else in an enclosure), else the board's first
 * target; null only on a board without Windows. Advanced mode offers the other targets.
 */
export function simpleWindowsTarget(b: WoaBoard, withArmbian = false, places: readonly WindowsTarget[] = b.windowsTargets): WindowsTarget | null {
  if (b.emmc && places.includes('emmc')) return 'emmc';
  if (!withArmbian && places.includes('board-nvme')) return 'board-nvme';
  if (places.includes('nvme')) return 'nvme';
  return places[0] ?? null;
}

/**
 * The boards Simple mode always offers: every board with a task it has (a recommended Windows target, or Armbian
 * alone), without those whose firmware may have to come from a file.
 */
export const SIMPLE_BOARDS: BoardId[] = WOA_BOARDS.filter((b) => simpleTasks(b).length > 0 && !b.otherUefi?.fromFile).map((b) => b.id);
/** With the boards whose firmware a release has by now. */
export const simpleBoards = (releases: { boardUefi?: Partial<Record<BoardId, unknown>> } | null | undefined): BoardId[] =>
  WOA_BOARDS.filter((b) => SIMPLE_BOARDS.includes(b.id) || (!!b.otherUefi?.fromFile && !!releases?.boardUefi?.[b.id])).map((b) => b.id);

/**
 * Simple mode's firmware writes: the eMMC upgrade, or on an SPI NOR board the image that keeps the saved
 * settings, or for another project's firmware (TaishanPi 1M) both of Advanced mode's choices: the whole image
 * (needed once before Windows) and its two partitions (an update that keeps the system).
 */
export function simpleFirmwareTasks(b: WoaBoard): SimpleFirmwareTask[] {
  if (b.otherUefi) return firmwareTargets(b).map((t) => t.id).filter((id): id is 'uefi' | 'uefi-keep' => id === 'uefi' || id === 'uefi-keep');
  if (b.firmwareStorage === 'emmc') return ['upgrade'];
  return firmwareTargets(b).some((t) => t.id === 'uefi-keep') ? ['uefi-keep'] : [];
}

/** An update.img onto the eMMC, where Simple mode has it too (boards.ts factoryPage). */
export function simpleFactory(b: WoaBoard): boolean {
  return !!b.emmc && !!b.factoryPage && !b.factoryPage.advancedOnly;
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
  out.push(...simpleFirmwareTasks(b));
  if (b.more?.media.includes('sd')) out.push('uefi-sd');
  if (simpleFactory(b)) out.push('factory');
  if (b.factoryCard) out.push('factory-card');
  if (driveBoard(b.id)) out.push('usb-drive');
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

/** The kernel branches Simple mode offers of those the board has images for, the recommended one first. */
export function simpleBranches(offers: ArmbianOffer[]): ArmbianBranch[] {
  const pool = simplePool(offers), some = KERNEL_BRANCHES.filter((br) => pool.some((o) => o.branch === br));
  return some.length || !pool.length ? some : [recommendedBranch(offers)];
}

/** What only another kernel has: its desktops (or the image without one, null) that are not among those of `branch`. */
export function onlyWith(offers: ArmbianOffer[], branch: ArmbianBranch): Array<{ branch: ArmbianBranch; variants: Array<string | null> }> {
  const has = (br: ArmbianBranch) => { const s = simpleOffers(offers, br); return [...s.desktops.map((o) => o.variant), ...(s.cli ? [null] : [])]; };
  const here = has(branch);
  return simpleBranches(offers).filter((br) => br !== branch).map((br) => ({ branch: br, variants: has(br).filter((v) => !here.includes(v)) })).filter((x) => x.variants.length > 0);
}

/** The branch of an offer when it is one Simple mode offers. */
export function branchOf(offers: ArmbianOffer[], id: string | null): ArmbianBranch | null {
  const br = simplePool(offers).find((o) => o.id === id)?.branch;
  return br && simpleBranches(offers).includes(br) ? br : null;
}

/**
 * The image to take on switching to `branch`: the same desktop (or none) on
 * that branch when Armbian builds it, else that branch's recommended image.
 * `pick` is simpleOffers for that branch.
 */
export function switchBranch(offers: ArmbianOffer[], currentId: string | null, branch: ArmbianBranch,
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
