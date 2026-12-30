// What follows from the choices: which place is written, whether the board is
// needed over MaskROM, whether the firmware is written first, what a shared
// eMMC looks like. Every rule about it is here once; steps.ts, missing.ts,
// erased.ts, summary.ts and downloads.ts ask.

import { defaultDriverRelease, optionalFor, releasesForBoard, win10Notice } from '../shared/driver-releases';
import { feature, shown, windowsPlaces, type FeatureId, type Here } from '../shared/features';
import { maskromFunction } from '../shared/maskrom-host';
import type { ListState } from '../shared/ipc';
import { usbMayWrite } from '../usbdisk/contract';
import { driveOffered } from '../usbdisk/drive';
import { minArmbianBytes, MIN_ARMBIAN_BYTES } from '../woa/armbian-hybrid';
import { armbianKeepOffered, armbianTargets, type ArmbianTarget } from '../woa/armbian-alone';
import { ARMBIAN_RESTORE } from '../woa/armbian-restore';
import { hasUefi, hybridOnSd, minDiskBytes, windowsOnNvme, woaBoard } from '../woa/boards';
import { bootEdits, bootSupport, parseTimeout } from '../woa/boot-choice';
import { hasFeature, type FeatureKey } from '../woa/firmware-features';
import { largestImage } from '../woa/image-room';
import { sdioWifiEdits } from '../woa/sdio-wifi';
import { accountProblem, sshKeyProblem } from '../woa/setup-files';
import { SIMPLE_ARMBIAN_GB, simpleArmbianShare, simpleHybrid } from '../woa/simple-mode';
import { ehciNeeded } from '../woa/third-party-drivers';
import { winpeKind } from '../woa/winpe-image';
import { ESP_MIB, freeBytesOf, GiB, MIN_WINDOWS_CHOSEN, MiB, MSR_MIB, planLayout, type LayoutChoice } from '../woa/windows-layout';
import type { Choices, World } from './types';

/** The smallest card or drive a whole image goes onto, when the image does not say. */
export const MIN_CARD_BYTES = 4e9;
/** WinPE, or the firmware for a card. */
export const MIN_STICK_BYTES = 600e6;

/** "24" or "1.5" GB as typed, in bytes; NaN for anything else. */
export const typedBytes = (v: string): number => (/^\d+(\.\d+)?$/.test(v.trim()) ? Math.round(Number(v) * 1024) * MiB : NaN);

export type Facts = ReturnType<typeof facts>;

/** This computer and the catalog, for shared/features.ts feature(). */
export const here = (w: World): Here => ({ platform: w.platform, rockusb: w.rockusb, gate: w.releases?.gate });

export function facts(c: Choices, w: World) {
  const advanced = c.mode === 'advanced';
  const { task, dest } = c;
  const board = c.board ? woaBoard(c.board)! : null;
  const releases = w.releases;
  /** The app runs on this board. Simple mode's pages speak of a board on the cable only. */
  const onBoard = advanced && c.via === 'here' && !!w.here?.boardId && w.here.boardId === c.board;
  const method = dest === 'board-nvme' ? 'stage' : c.method;
  const staged = method === 'stage';

  // The firmware and its release.
  const has = (k: FeatureKey): boolean | null => (board ? hasFeature(releases?.firmware?.features, board.id, k) : null);
  const firmware = board ? releases?.firmware?.boards[board.id] : undefined;
  const firmwareTag = releases?.firmware?.tier.label ?? '';
  /** "Not loaded" is not "not supported": what depends on the list waits for it. */
  const firmwareUnknown = !!board && hasUefi(board) && (!releases?.firmware || !!releases.firmware.features.failed);
  /** The board's firmware release can show the storage as a USB drive for the person. */
  const driveOpen = !!board && driveOffered(board.id, releases?.firmware?.features, w.usbDiskTest);
  const noWindows = has('windows') === false;
  const other = board ? releases?.boardUefi?.[board.id] : undefined;
  /** The firmware for a card: an image of its own, or (more-boards.ts) the one image for every place. */
  const cardFirmware = board?.more ? (board.more.media.includes('sd') && other ? { file: other.file, size: other.size } : undefined) : board ? releases?.firmware?.sdcard?.[board.id] : undefined;
  /** No release has the board's image, and the person can give it as a file. */
  const fileAsked = !!board?.otherUefi?.fromFile && !!releases && !other;
  const firmwareFile = fileAsked ? c.firmwareFile : null;
  const otherUnknown = !!board?.otherUefi && !other && !fileAsked && (!releases || !!releases.lists.uefi[board.id]?.failed);
  const otherMissing = !!board?.otherUefi && !!releases && !other && !otherUnknown && !fileAsked;
  const options = w.settings?.options ?? null;
  /** The firmware can start Armbian from the eMMC or a card: as its own release says. */
  const startsArmbian = board?.otherUefi ? other?.armbianOnce ?? null : has('armbianOnce');

  // Where it goes.
  const armbianTo: ArmbianTarget = board ? (armbianTargets(board).includes(c.armbianTo) ? c.armbianTo : armbianTargets(board)[0] ?? c.armbianTo) : c.armbianTo;
  const factoryTask = task === 'factory' || task === 'factory-card';
  /** Armbian into free space behind an installed Windows (woa/add-armbian-job.ts), over the board's own USB disk mode. */
  const adds = task === 'add-armbian';
  const restoreTask = task === 'armbian' || adds || factoryTask;
  /** A card or drive of this computer is written with one image; the board is not, or its settings only. */
  const driveTask = (task === 'armbian' && armbianTo === 'drive') || task === 'uefi-sd' || task === 'factory-card';
  /** Windows goes onto a drive of this computer. */
  const windowsToDrive = task === 'windows' && dest !== 'emmc';
  const places = board ? windowsPlaces(board, here(w)) : [];
  /** The WinPE that installs it; the RK3588's own (winpe-image.ts) is not in every release. */
  const winpeOf = board && task === 'windows' ? winpeKind(board, dest) : 'own';
  const winpe = winpeOf === 'own' ? releases?.winpe ?? null : releases?.winpe?.rk3588 ?? null;

  /** The release lists the board needs. */
  const lists: ListState[] = board && releases ? [hasUefi(board) ? releases.lists.firmware : null, releases.lists.uefi[board.id] ?? null, places.length ? releases.lists.winpe : null].filter((x) => x !== null) : [];

  // The Windows image.
  // Only for the chip the file was checked for: what a TaishanPi 4M starts, a 3M may not.
  const edition = (c.windows?.soc === (board?.soc ?? 'RK3576') ? c.windows.editions.find((e) => e.index === c.edition) : null) ?? null;
  const tooOld = !!edition?.build && !!board?.minBuild && edition.build < board.minBuild;
  const win10 = edition?.build != null && edition.build < 22000;
  const imageLimit = board && task === 'windows' && staged ? largestImage(board, dest) : null;
  const imageTooBig = c.windows && imageLimit && c.windows.imageSize > imageLimit.bytes ? imageLimit : null;

  // Armbian beside Windows.
  const kind = board?.hybrid ?? null;
  const onCard = hybridOnSd(kind);
  const hybridAsked = !!board && shown(feature('windows-armbian', board.id, here(w))) && task === 'windows' && !onBoard && (advanced || simpleHybrid(board));
  const hybridFits = kind === 'one-emmc' ? staged && dest === 'emmc'
    : kind === 'windows-and-sd' ? (staged && dest === 'emmc') || dest === 'nvme'
      // Simple mode on the ROCK 4D: choosing both moves Windows from the board's drive to one in an enclosure.
      : dest === 'nvme' || (!advanced && dest === 'board-nvme');
  const hybridPossible = hybridAsked && startsArmbian !== false && hybridFits;
  const hybrid = hybridPossible && c.withArmbian;
  const hybridEmmc = hybrid && kind === 'one-emmc';
  const hybridSd = hybrid && onCard;
  const hybridSdEmmc = hybridSd && dest === 'emmc';
  const hybridImage = hybrid && c.hybridImage ? w.images[c.hybridImage] ?? null : null;

  // Armbian alone, the UEFI firmware kept to start it.
  const boot = bootSupport(options);
  const pickerTimeout = parseTimeout(c.pickerSecs, boot);
  const keepOffered = task === 'armbian' && !!board && armbianKeepOffered(board, armbianTo) && !onBoard;
  const keepUnknown = firmwareUnknown || !!other?.unread || w.settings === null;
  const keepPossible = keepUnknown || (has('armbianOnce') !== false && !!boot?.armbian);
  const keep = keepOffered && keepPossible && c.armbianBoot === 'keep';
  const keepSd = keep && armbianTo === 'drive';
  const keepEmmc = keep && armbianTo === 'emmc';
  const armbian = c.armbian ? w.images[c.armbian] ?? null : null;
  const armbianTooBig = !!armbian?.minBytes && armbianTo === 'emmc' && !!board?.emmc && board.emmc.bytes < armbian.minBytes;

  // What is written into the board's UEFI settings on the way.
  /** The image that is used is a file of this computer; and why the way it is to go does not work with it. */
  const usedImage = hybrid ? hybridImage : task === 'armbian' || adds ? armbian : null;
  const localImage = usedImage?.local ? usedImage : null;
  const armbianPartsProblem = keepEmmc || hybridEmmc || adds ? localImage?.local?.faults.parts ?? null : keepSd || hybridSd ? localImage?.local?.faults.card ?? null : null;
  const bootValues = hybrid && c.hybridDefault ? bootEdits(c.hybridDefault, pickerTimeout, boot) : keep ? bootEdits('armbian', null, boot) : null;
  const wifiValues = task === 'windows' ? sdioWifiEdits(board?.id, options) : null;
  const settingsWritten = options && (bootValues || wifiValues) ? { ...(wifiValues ?? {}), ...(bootValues ?? {}) } : null;
  const flashPossible = !!board && !onBoard && !board.otherUefi && !!options?.length
    && (task === 'uefi' || task === 'uefi-keep' || (task === 'upgrade' && c.upgradeFrom === 'release'));
  const flash = flashPossible && Object.keys(c.settings).length > 0;
  /** The firmware goes first, in the same job. */
  const freshPossible = ((task === 'windows' && dest === 'emmc') || keepEmmc) && !onBoard && board?.firmwareStorage === 'emmc';
  const fresh = freshPossible && (!advanced || c.freshFirmware);
  const freshKeep = !advanced || c.freshKeepSettings;
  /** Simple mode's one firmware choice updates, or offers a fresh install when there is nothing to update. */
  const installsOrUpdates = !advanced && !board?.otherUefi && (task === 'upgrade' || task === 'uefi-keep');

  // The disk after the install.
  const oneDrive = driveTask || task === 'stick';
  const custom = staged && c.layout === 'custom' && !hybridEmmc && dest !== 'board-nvme';
  const layout: LayoutChoice | null = custom
    ? { windowsBytes: typedBytes(c.winGb), rest: c.rest, dataLabel: c.dataLabel, linuxReserveBytes: c.linuxGb.trim() === '' ? 0 : typedBytes(c.linuxGb) } : null;
  // The drive in the board has a size only the board knows; the one chosen here is the card.
  const diskBytes = dest === 'emmc' ? board?.emmc?.bytes ?? null : dest === 'board-nvme' ? null : w.drives.find((x) => x.device === c.disk)?.size ?? null;
  const freeBytes = diskBytes ? freeBytesOf(diskBytes, dest === 'emmc') : null;
  const layoutNaN = !!layout && (Number.isNaN(layout.windowsBytes!) || Number.isNaN(layout.linuxReserveBytes));
  const layoutPlan = layout && !layoutNaN && freeBytes ? planLayout(freeBytes, layout) : null;
  const layoutWrong = layoutNaN || (!!layoutPlan && 'problem' in layoutPlan);
  const armbianMin = hybridImage ? minArmbianBytes(hybridImage.imageBytes ?? 0, hybridImage.desktop) : MIN_ARMBIAN_BYTES;
  // Untouched, Simple mode's 24 GB grow to what the image needs.
  const armbianBytes = !advanced && c.armbianGb === String(SIMPLE_ARMBIAN_GB) ? simpleArmbianShare(armbianMin) : typedBytes(c.armbianGb);
  const armbianMax = freeBytes ? Math.floor((freeBytes - (ESP_MIB + MSR_MIB + 2) * MiB - MIN_WINDOWS_CHOSEN) / GiB) * GiB : null;
  /** The most Windows can get, and whether a second size makes sense at all. */
  const windowsMax = freeBytes ? Math.floor((freeBytes - (ESP_MIB + MSR_MIB + 2) * MiB) / MiB) * MiB : null;
  const customPossible = dest !== 'board-nvme' && (windowsMax === null || windowsMax >= MIN_WINDOWS_CHOSEN);
  const armbianSizeWrong = hybridEmmc && !(armbianBytes >= armbianMin && (armbianMax === null || armbianBytes <= armbianMax));

  // Drivers, tools and the first start.
  const driverList = releasesForBoard(releases?.driverReleases ?? [], c.board, board?.driversFrom?.board);
  const driverAuto = defaultDriverRelease(driverList, releases?.winpe?.tag ?? null, edition?.build, c.board);
  const driverTag = advanced && c.driverRelease && driverList.some((r) => r.tag === c.driverRelease) ? c.driverRelease : driverAuto.tag;
  const driverRelease = driverList.find((r) => r.tag === driverTag) ?? null;
  // A board of the group takes the chip's rows: the package of a release without them is none.
  const packageThere = driverList.length ? !!driverRelease : !!releases?.winpe?.drivers && !(board?.more && releases.driverReleases?.length);
  const noPackage = !!releases?.driversNeeded && !packageThere;
  const driversOffered = advanced && task === 'windows' && packageThere ? optionalFor(driverRelease, c.board, edition?.build) : [];
  const toolsThere = !!releases?.winpe?.tools && (releases.winpe.tools.everyBoard || board?.soc === 'RK3576');
  const tools = c.tools && toolsThere;
  /** On the RK3588 it runs on the NPU driver for 24H2 and later. */
  const charsiuTooOld = board?.soc === 'RK3588' && board.npu && !!edition?.build && edition.build < 26100;
  const charsiuThere = !!releases?.charsiu && !!board?.npu && !charsiuTooOld;
  /** Windows gets our own NVMe driver in place of its own, and starts from it: said, not asked. */
  const ownNvme = task === 'windows' && board?.soc === 'RK3588' && windowsOnNvme(dest);
  const skipSetup = c.skipSetup && advanced;
  const ehciAsked = task === 'windows' && ehciNeeded(board, edition?.build);

  // The board over MaskROM.
  const fn = board && task ? maskromFunction({ task, onBoard, toDrive: driveTask, windowsToDrive,
    boardFirst: (driveTask && keepSd) || (windowsToDrive && hybridSd), hybrid, built: method === 'host', keep }) : null;
  // The job as shared/features.ts knows it. On the board itself nothing goes over a cable, so its system decides nothing.
  const what: FeatureId | null = fn ?? (!board || !task || onBoard ? null : task === 'stick' ? 'winpe-stick' : task === 'uefi-sd' ? 'firmware-card' : task === 'factory-card' ? 'factory-card' : windowsToDrive ? 'windows-drive' : 'armbian-card');
  const may = board && what ? feature(what, board.id, here(w)) : null;
  const off = !!may && may.state !== 'open';
  const usbDisk = !!board && !onBoard && fn !== null && !off && !windowsToDrive && !driveTask && (task === 'windows' || task === 'armbian') && feature('usb-write', board.id, here(w)).state !== 'closed'
    && usbMayWrite(board.id, task === 'armbian' && !keep, has('usbDiskWrite'), w.usbDiskTest);
  /** It can also start from a board that shows its storage as a USB disk already: only what leaves the firmware alone. */
  const usbShownOffered = usbDisk && task === 'windows' && !hybrid;

  /** The person may skip the check behind the first 32 MiB (shared/verify.ts); `skipRest`: it is skipped from the start. */
  const maySkip = feature('skip-check', null, here(w)).state === 'open';
  const readsAll = usbDisk || adds || driveTask || task === 'stick' || windowsToDrive || hybridSd || (onBoard && task === 'windows');
  const skipRest = maySkip && readsAll && (c.skipCheck || w.checkWrites === false);

  return {
    maySkip, skipRest,
    advanced, board, task, dest, releases, onBoard, method, staged,
    has, firmware, firmwareTag, cardFirmware, firmwareUnknown, driveOpen, noWindows, other, fileAsked, firmwareFile, otherUnknown, otherMissing, options,
    armbianTo, factoryTask, adds, restoreTask, driveTask, windowsToDrive,
    places, winpeOf, winpe, lists, edition, win10, tooOld, imageTooBig,
    kind, onCard, hybridPossible, hybridNoFirmware: hybridAsked && startsArmbian === false ? { project: other?.project ?? 'edk2-rk3576', tag: other?.tag ?? firmwareTag } : null, hybrid, hybridEmmc, hybridSd, hybridSdEmmc, hybridImage,
    boot, pickerTimeout, keepOffered, keepUnknown, keepPossible, keep, keepSd, keepEmmc, armbian, armbianTooBig, localImage, armbianPartsProblem,
    bootValues, wifiValues, settingsWritten, flashPossible, flash, freshPossible, fresh, freshKeep, installsOrUpdates,
    oneDrive, windowsMax, customPossible, layout, diskBytes, freeBytes, layoutNaN, layoutPlan, layoutWrong, armbianMin, armbianBytes, armbianMax, armbianSizeWrong,
    trim: win10 ? { ...c.trim, classicMenu: false } : c.trim,
    driverList, driverAuto, driverTag, driverRelease, packageThere, noPackage,
    driverNotice: win10Notice(driverRelease, edition?.build, c.board),
    driversOffered, optionalDrivers: c.optionalDrivers.filter((d) => driversOffered.some((x) => x.dir === d)),
    toolsThere, ownNvme, tools, charsiuThere, charsiuTooOld,
    /** It runs models with charsiu, which comes with Rockchip Tools: never without them. */
    charsiu: c.charsiu && charsiuThere && tools,
    ehciAsked, ehci: ehciAsked && c.ehci,
    skipSetup, accountWrong: skipSetup ? accountProblem(c.account) : null, passwordsDiffer: skipSetup && c.account.password !== c.password2, sshKeyWrong: c.ssh ? sshKeyProblem(c.sshKey) : null,
    /** The MaskROM function of the job, in part or whole; null: the board is not needed. */
    fn,
    /** The job by its name in shared/features.ts, and whether it can be done here. */
    what, may, off, usbDisk, usbShownOffered,
    /** The smallest drive the job takes, null when it writes none; what the chosen image says goes first. */
    driveMin: windowsToDrive ? minDiskBytes(dest)
      : task === 'armbian' && driveTask ? armbian?.minBytes ?? MIN_CARD_BYTES
        : task === 'factory-card' ? c.factory?.cardBytes ?? MIN_CARD_BYTES
          : oneDrive ? MIN_STICK_BYTES : null,
    /** From which size on drives are listed; one that is too small for the image is shown, but cannot be chosen. */
    listFrom: oneDrive ? (task === 'stick' || task === 'uefi-sd' ? MIN_STICK_BYTES : MIN_CARD_BYTES) : hybridSd ? MIN_CARD_BYTES : windowsToDrive ? minDiskBytes(dest) : null,
    /** Something is erased that a person has to say yes to on the last page. */
    erases: !!task && task !== 'upgrade' && task !== 'settings' && task !== 'partitions' && task !== 'usb-drive' && !adds,
    skipUpdates: !advanced || c.skipUpdates,
  };
}
