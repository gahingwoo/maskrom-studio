// What a staged install writes to the eMMC, as a list of regions.
//
// The eMMC after the write, by sector:
//
//   0..33             new protective MBR and primary GPT (written last)
//   64..131071        the edk2-rk3576 firmware partition, not written
//                     (TaishanPi 1M: quartz64_uefi's "loader" 64..20479 and
//                     "uboot" 20480..30719, with the UEFI settings inside it;
//                     both entries kept, Windows from sector 32768.
//                     TaishanPi 4M: edk2-rk3588's idblock at 64 and "uboot"
//                     from 2048, the UEFI settings at 15872..16255 inside it;
//                     the entry kept, Windows from sector 32768 or after it;
//                     with Armbian "uboot" is made longer, to 131071, and
//                     Windows starts at 131072 as on the TaishanPi 3M)
//   131072..          free: Windows goes here (ESP, MSR, NTFS)
//   bootFirst..       WOA-STAGE-BOOT: woa-rk3576's WinPE volume, copied with
//                     its collect.cmd replaced by the launcher
//   dataFirst..       WOA-STAGE-DATA: exFAT with the Windows image and the
//                     install script
//   linuxFirst..      Armbian, when asked for: its root partition, which the
//                     install keeps (armbian-hybrid.ts); its U-Boot FIT goes
//                     into the firmware's slot at 0x10000
//   end-33..end-1     backup GPT
//
// The firmware boots \EFI\Boot\bootaa64.efi from the first FAT volume on
// the eMMC that has it, which is WOA-STAGE-BOOT, because the new table has
// no other. WinPE runs the install, and the install deletes both staging
// partitions and extends Windows over them. See docs/dev/design.md.

import { FatVolume } from './fat32';
import { maxBuild, releaseLabel, versionIni, windowsVersion } from '../shared/windows-version';
import {
  buildGpt, findFirmwarePartition, parsePrimaryGpt, randomGuid, SECTOR, TYPE_BASIC_DATA,
  FIRMWARE_FIRST_LBA, FIRMWARE_LAST_LBA, type GptPartition, type GptTable,
} from './gpt';
import { dualFirmwareParts, OTHER_UEFI_WINDOWS_FIRST_LBA, otherUefiFirmwareParts, otherUefiWindowsFirst, rk356xParts } from './other-uefi';
import { buildExfat } from './exfat';
import { bytesSource, concatSource, patchedSource, sliceSource, type ByteSource } from './pieces';
import { crlf, INSTALL, LAUNCHER } from './stage-scripts';
import { WINPE_NVME, WINPE_SCRIPT, winpeKind, type WinpeKind } from './winpe-image';
import { emmcSizeProblem, minDiskBytes, type WindowsTarget, type WoaBoard } from './boards';
export { MIN_DISK_BYTES, MIN_INSTALLER_BYTES, minDiskBytes, windowsOnNvme } from './boards';
import { certsCmd, trustedCerts } from './certs';
import { answerFile, AUTOLOGON_FILE, autoLogonScript, setupComplete, type SetupOptions } from './setup-files';
import { BOOTNEXT_FILE, bootNextScript, NEXT_START_FILE, nextStartExe } from './boot-next';
import { FIRSTBOOT_FILE, firstBootScript } from './firstboot';
import { anyTrim, CHROME_MSI, trimCmd } from './trim';
import { CHARSIU_SETUP_PATH, charsiuGenerated } from './charsiu-desktop';
import { SELFTEST_FILE, selfTestScript } from './selftest';
import { desktopScripts } from './desktop-tools';
import { BROWSER_GPU_FILE, browserGpuScript } from './browser-gpu';
import { OOBE_UPDATES_FILE, oobeUpdatesCmd } from './oobe-updates';
import { ESP_MIB, GiB, layoutIni, MiB, MIN_WINDOWS_CHOSEN, MSR_MIB, planLayout, WHOLE_DISK, type Layout, type LayoutChoice } from './windows-layout';
import { ATTR_LEGACY_BOOTABLE, minArmbianBytes, resizeLeavesTableAlone, SLOT_LBA, SLOT_SECTORS, TYPE_LINUX_ROOT_ARM64, type ArmbianParts } from './armbian-hybrid';
import type { FreshFirmware } from './fresh-firmware';

const ALIGN = 2048; // 1 MiB
/** Free on the staging volume: the boot files are made there (stage-scripts.ts, step 5), about 40 MB. */
const BOOT_FILES_ROOM = 96 << 20;
/** Windows 11 23H2 applied with /Compact takes about 10 GB; leave room for updates and a page file (boards.ts uncompressedWindows: more). */
export const MIN_WINDOWS_BYTES = 16 * 1024 ** 3;
/** Where the Windows partitions start: right after the firmware partition. */
export const WINDOWS_FIRST_LBA = FIRMWARE_LAST_LBA + 1;
/**
 * Where they start behind another project's firmware (TaishanPi 1M and 4M, other-uefi.ts): 16 MiB, past the
 * end of its image, whose own backup table lies in the last sectors before it.
 */
export const RK356X_WINDOWS_FIRST_LBA = OTHER_UEFI_WINDOWS_FIRST_LBA;

/** The TaishanPi 1M's two firmware partitions (other-uefi.ts rk356xParts). */
export const rk356xFirmwareParts: (t: GptTable) => GptPartition[] | string = rk356xParts;

/** A text file of the WinPE volume (an INF), as UTF-16 when it starts with a byte order mark, else as Latin-1. */
function infText(b: Uint8Array): string {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  return new TextDecoder('latin1').decode(b);
}

export interface Region {
  /** First sector on the eMMC. */
  lba: number;
  source: ByteSource;
  label: string;
}

export interface StageImage {
  source: ByteSource;
  /** install.wim or install.esd: the name it gets on the staging volume. */
  name: 'install.wim' | 'install.esd';
  sha256: string | null;
  index: number;
  edition: string;
  build: number;
}

/**
 * Where Windows goes. The eMMC keeps the edk2-rk3576 firmware partition; an
 * SD card or an NVMe drive gets a fresh GPT with Windows from 1 MiB on.
 * 'board-nvme': the disk written is an SD card that only carries WinPE and
 * the image (a fresh GPT, the staging partitions alone); WinPE on the board
 * erases the board's NVMe drive and installs Windows there (stage-scripts.ts).
 */
export type DiskTarget = WindowsTarget;


export interface StageInput {
  board: WoaBoard;
  /** Default 'emmc'. */
  target?: DiskTarget;
  diskBytes: number;
  /** Sectors 0..33 of the disk as they are now (the eMMC's partition table; ignored for SD and NVMe). */
  head: Uint8Array;
  /** woa-rk3576's WinPE release image, decompressed (winpe.img). */
  winpe: ByteSource;
  image: StageImage;
  rand: (n: number) => Uint8Array;
  appVersion: string;
  now?: Date;
  /** First start and SSH; defaults to Windows' own setup and no SSH. */
  setup?: SetupOptions;
  /**
   * More files for the staging volume: "openssh/..." (the release files, when
   * SSH is on) and "extra-drivers/..." (driver packages the user added).
   */
  extras?: Array<{ path: string; data: Uint8Array }>;
  /** How the disk is shared after the install; default: Windows takes all of it. */
  layout?: LayoutChoice;
  /**
   * Armbian next to Windows (eMMC only): its root partition goes into a
   * partition of `partitionBytes` at the end of the disk, its U-Boot FIT
   * into the firmware's slot. The layout is then planned on the space before it.
   */
  armbian?: { parts: ArmbianParts; partitionBytes: number };
  /**
   * A fresh install (eMMC only): the firmware written first (fresh-firmware.ts), and its partition
   * entry used for the new table, so the eMMC's own table need not be edk2-rk3576's (or readable).
   */
  firmware?: FreshFirmware;
}

export interface StagePlan {
  /** In the order they are written; the primary table last. */
  regions: Region[];
  diskGuid: string;
  bootFirst: number;
  dataFirst: number;
  /** Bytes the Windows partitions get before the staging space is added back. */
  windowsBytes: number;
  /** Bytes sent to the board. */
  totalBytes: number;
  /** What is on the eMMC now besides the firmware: it is removed. */
  removed: GptPartition[];
  ini: string;
  /** The disk after the install: Windows, a data partition, free space. */
  layout: Layout;
  /** Thumbprints of the certificates the installed Windows will trust. */
  certificates: string[];
  /** The Armbian partition, when there is one. */
  armbian: { firstLba: number; bytes: number; guid: string } | null;
}

export class StageError extends Error {}

const alignDown = (x: number) => Math.floor(x / ALIGN) * ALIGN;
const alignUp = (x: number) => Math.ceil(x / ALIGN) * ALIGN;

/** The WINPE partition of woa-rockchip's image, the only one or (the RK3588's, winpe-image.ts) the first. */
export function winpeVolume(winpe: ByteSource): ByteSource {
  if (winpe.size < 34 * SECTOR) throw new StageError('The WinPE image is too small.');
  const t = parsePrimaryGpt(winpe.read(0, 34 * SECTOR));
  const p = t.partitions[0];
  if (!p || (t.partitions.length !== 1 && p.name !== 'WINPE')) throw new StageError('The WinPE image does not have the one partition woa-rk3576 builds.');
  const len = (p.lastLba - p.firstLba + 1) * SECTOR;
  if (p.firstLba * SECTOR + len > winpe.size) throw new StageError('The WinPE image is shorter than its partition table says.');
  return sliceSource(winpe, p.firstLba * SECTOR, len);
}

export function stageIni(f: Record<string, string | number>): string {
  const lines = ['# Maskrom Studio staged install. Read by woa-stage.cmd on the board.'];
  for (const [k, v] of Object.entries(f)) {
    const s = String(v);
    if (/[\r\n=%!^&|<>"]/.test(s)) throw new StageError(`a value for ${k} has a character the install script cannot take`);
    lines.push(`${k}=${s}`);
  }
  return `${lines.join('\r\n')}\r\n`;
}

const TARGET_WORDS: Record<DiskTarget, string> = { emmc: 'the eMMC', sd: 'an SD card', nvme: 'an NVMe drive', 'board-nvme': 'the NVMe drive in the board from an SD card' };

/** Why Windows cannot go to this target on this board (boards.ts windowsTargets). */
export function targetRefusal(board: WoaBoard, target: DiskTarget): string {
  const why = target === 'emmc' && !board.emmc ? ` The ${board.name} has no eMMC.` : '';
  return `Windows is not installed to ${TARGET_WORDS[target]} on the ${board.name}.${why} Nothing was written.`;
}

export function planStage(o: StageInput): StagePlan {
  const target = o.target ?? 'emmc';
  const diskSectors = Math.floor(o.diskBytes / SECTOR);
  let fw: GptPartition[] = [];
  let removed: GptPartition[] = [];
  let table: ReturnType<typeof parsePrimaryGpt> | null = null;
  if (!o.board.windowsTargets.includes(target)) throw new StageError(targetRefusal(o.board, target));
  // The page refuses such an image when it is chosen; here nothing gets past it, whatever the page thought it was for.
  if (!windowsVersion(o.image.build, o.board.soc)) throw new StageError(`${releaseLabel(o.image.build)} is not installed on the ${o.board.name} (${o.board.soc}). Choose the Windows file for this board again. Nothing was written.`);
  if (o.board.minBuild && o.image.build < o.board.minBuild) throw new StageError(`${releaseLabel(o.image.build)} is not installed on the ${o.board.name}: it needs ${releaseLabel(o.board.minBuild)} or later. Nothing was written.`);
  // Windows onto the board's NVMe drive: the disk written here is the SD card WinPE starts from.
  const viaSd = target === 'board-nvme';
  if (viaSd && !o.board.boardNvme) throw new StageError(`The app does not know the NVMe slot of the ${o.board.name}. Nothing was written.`);
  const asked = o.layout ?? o.setup?.layout;
  if (viaSd && asked && (asked.windowsBytes !== null || asked.linuxReserveBytes > 0)) {
    throw new StageError('Installed from an SD card, Windows takes the whole NVMe drive; no other layout can be chosen. Nothing was written.');
  }
  if (target === 'emmc') {
    const size = emmcSizeProblem(o.board, o.diskBytes);
    if (size) throw new StageError(`The eMMC is ${o.diskBytes} bytes, ${size}. Nothing was written.`);
    if (o.board.otherUefi) {
      // Another project's firmware (TaishanPi 1M and 4M): kept as it is, never written with the install.
      if (o.firmware) throw new StageError(`The firmware is not written with a Windows install on the ${o.board.name}. Nothing was written.`);
      try { table = parsePrimaryGpt(o.head); } catch (e) {
        throw new StageError(`${(e as Error).message} Write the firmware with "UEFI firmware, whole image" first. Nothing was written.`);
      }
      const found = otherUefiFirmwareParts(o.board, table);
      if (typeof found === 'string') throw new StageError(`${found} Write the firmware with "UEFI firmware, whole image" first. Nothing was written.`);
      fw = found;
      removed = table.partitions.filter((p) => !found.includes(p));
      if (o.armbian) {
        const longer = dualFirmwareParts(o.board, found);
        if (typeof longer === 'string') throw new StageError(`${longer} Nothing was written.`);
        fw = longer;
      }
    } else if (o.firmware) {
      fw = [o.firmware.partition];
      try { removed = parsePrimaryGpt(o.head).partitions.filter((p) => p.firstLba !== FIRMWARE_FIRST_LBA); } catch { /* no table: nothing to list */ }
    } else {
      try {
        table = parsePrimaryGpt(o.head);
      } catch (e) {
        throw new StageError(`${(e as Error).message} Turn on "Erase the eMMC first" (or write the firmware with "UEFI firmware, whole image" first).`);
      }
      const found = findFirmwarePartition(table);
      if (typeof found === 'string') throw new StageError(`${found} Turn on "Erase the eMMC first" (or write the firmware with "UEFI firmware, whole image" first).`);
      fw = [found];
      removed = table.partitions.filter((p) => p !== found);
    }
  } else {
    if (o.firmware) throw new StageError('The firmware is written with a Windows install on the eMMC only. Nothing was written.');
    if (o.diskBytes < minDiskBytes(target)) {
      throw new StageError(`The ${target === 'nvme' ? 'NVMe drive' : 'SD card'} is ${(o.diskBytes / 1e9).toFixed(1)} GB; at least ${minDiskBytes(target) / 1e9} GB are needed. Nothing was written.`);
    }
    try { table = parsePrimaryGpt(o.head); removed = table.partitions; } catch { /* no GPT: nothing to list */ }
  }
  const windowsFirst = target !== 'emmc' ? ALIGN : o.board.otherUefi ? otherUefiWindowsFirst(fw) : WINDOWS_FIRST_LBA;
  // With viaSd nothing is installed onto the card: the staging partitions alone (the drive's size is checked on the board).
  const minWindows = viaSd ? 0
    : o.board.uncompressedWindows ? Math.max(o.board.uncompressedWindows.minBytes, MIN_WINDOWS_BYTES)
    : target === 'emmc' && o.board.smallWindows ? o.board.smallWindows.minBytes : MIN_WINDOWS_BYTES;

  // The WinPE volume, with the launcher in place of collect.cmd, as the parts of it that hold something.
  const peVol = winpeVolume(o.winpe);
  const fat = new FatVolume(peVol);
  const pe: WinpeKind = fat.find(WINPE_SCRIPT.rk3588) ? 'rk3588' : 'own';
  for (const need of ['EFI/Boot/bootaa64.efi', 'sources/boot.wim', ...(pe === 'own' ? ['woa-drivers/dwcsdhc'] : []), WINPE_SCRIPT[pe]]) {
    if (!fat.find(need)) throw new StageError(`The WinPE image has no ${need}. Use woa-rockchip release 0.1.1 or later.`);
  }
  if (winpeKind(o.board, target) === 'rk3588' && !fat.find(WINPE_NVME[pe])) {
    throw new StageError(`This WinPE has no NVMe driver for the ${o.board.soc} (rk3xnvme11): with a drive in the board it would stop. Use a woa-rockchip release with the RK3588 installer. Nothing was written.`);
  }
  // A board whose eMMC controller has another _HID (TaishanPi 1M): WinPE's dwcsdhc must bind it, or WinPE never sees the staging volumes.
  if (target === 'emmc' && o.board.emmcHid) {
    const hid = o.board.emmcHid.toUpperCase();
    const infs = fat.listFiles('woa-drivers/dwcsdhc').filter((p) => /\.inf$/i.test(p));
    if (!infs.some((p) => infText(fat.readFile(p)).toUpperCase().includes(hid))) {
      throw new StageError(`This WinPE release's eMMC driver (dwcsdhc) does not drive the ${o.board.soc} eMMC (${hid}), so WinPE could not install Windows on the ${o.board.name}. Use a woa-rockchip release with ${o.board.soc} drivers. Nothing was written.`);
    }
  }
  const launcher = fat.replaceFile(WINPE_SCRIPT[pe], crlf(LAUNCHER));
  const bootSectors = alignUp(Math.ceil(peVol.size / SECTOR));

  const diskGuid = randomGuid(o.rand);
  const bootGuid = randomGuid(o.rand);
  const dataGuid = randomGuid(o.rand);
  const serial = new DataView(o.rand(4).buffer).getUint32(0, true);
  const lastUsable = diskSectors - 34;

  // The staging data volume. Its size does not depend on where it goes, and
  // the script's numbers do not change its cluster count, so two passes settle it.
  // The drivers' test certificates: WinPE's driver catalogs, the driver package's and those of the extra drivers.
  const setup0: SetupOptions = o.setup ?? { skipSetup: null, ssh: false, sshKey: '' };
  // On every install: the board's default system may be Armbian, from an install before this one or set by hand,
  // and the app cannot see that for a drive. Without os-setup-pending on the new ESP (stage-scripts.ts 4e)
  // Armbian would take the restarts of Windows setup.
  const setup: SetupOptions = { ...setup0, osSetupPending: true };
  const extras = (o.extras ?? []).filter((e) => e.data.length > 0);
  for (const e of extras) {
    if (!/^(openssh|extra-drivers|rk3576-drivers|third-party|chrome|rk3576-tools|charsiu)\/[^\\:*?"<>|]+$/.test(e.path) || e.path.split('/').some((p) => p === '..' || p === '')) {
      throw new StageError(`${e.path} cannot go on the staging volume.`);
    }
  }
  if (pe === 'rk3588' && !extras.some((e) => e.path.startsWith('rk3576-drivers/'))) throw new StageError('This install needs the Windows driver package, and it is missing. Nothing was written.');
  if (setup.ssh && !extras.some((e) => e.path === 'openssh/sshd.exe')) throw new StageError('SSH is on, but the OpenSSH files are missing.');
  if (setup.trim?.chrome && !extras.some((e) => e.path === CHROME_MSI.path)) throw new StageError('Chrome is chosen, but its installer is missing.');
  if (setup.rkTools && !extras.some((e) => e.path === 'rk3576-tools/offline-install.cmd')) throw new StageError('The Rockchip Tools are chosen, but the bundle is missing.');
  if (setup.charsiuDesktop && !extras.some((e) => e.path === CHARSIU_SETUP_PATH)) throw new StageError('Charsiu Desktop is chosen, but its installer is missing.');
  if (setup.charsiuDesktop && !o.board.npu) throw new StageError(`Charsiu Desktop runs on the NPU, and the ${o.board.name} (${o.board.soc}) has no NPU driver. Turn it off. Nothing was written.`);
  const catalogs = [
    ...fat.listFiles('woa-drivers').filter((p) => /\.cat$/i.test(p)).map((p) => fat.readFile(p)),
    ...fat.listFiles('woa-audio').filter((p) => /\.cat$/i.test(p)).map((p) => fat.readFile(p)),
    ...extras.filter((e) => /^(extra-drivers|rk3576-drivers|third-party)\/.*\.cat$/i.test(e.path)).map((e) => e.data),
  ];
  const certs = trustedCerts(catalogs);
  const generated = [
    ...(certs.length ? [{ name: 'woa-certs.cmd', source: bytesSource(crlf(certsCmd(certs))) }] : []),
    ...(setup.skipOobeUpdates !== false ? [{ name: OOBE_UPDATES_FILE, source: bytesSource(crlf(oobeUpdatesCmd())) }] : []),
    { name: 'SetupComplete.cmd', source: bytesSource(crlf(setupComplete(setup))) },
    { name: FIRSTBOOT_FILE, source: bytesSource(crlf(firstBootScript())) },
    { name: BOOTNEXT_FILE, source: bytesSource(crlf(bootNextScript())) },
    { name: NEXT_START_FILE, source: bytesSource(nextStartExe()) },
    { name: SELFTEST_FILE, source: bytesSource(crlf(selfTestScript({ appVersion: o.appVersion }))) },
    ...desktopScripts().map((f) => ({ name: f.name, source: bytesSource(crlf(f.text)) })),
    ...(setup.browserGpu !== false ? [{ name: BROWSER_GPU_FILE, source: bytesSource(crlf(browserGpuScript())) }] : []),
    ...(setup.charsiuDesktop ? charsiuGenerated(extras).map((f) => ({ name: f.name, source: bytesSource(crlf(f.text)) })) : []),
    { name: 'unattend.xml', source: bytesSource(crlf(answerFile(setup))) },
    ...(setup.skipSetup?.autoLogonAlways ? [{ name: AUTOLOGON_FILE, source: bytesSource(crlf(autoLogonScript(setup.skipSetup))) }] : []),
    ...(anyTrim(setup.trim) ? [{ name: 'woa-trim.cmd', source: bytesSource(crlf(trimCmd(setup.trim!))) }] : []),
    ...(setup.ssh && setup.sshKey.trim() ? [{ name: 'ssh-key/administrators_authorized_keys', source: bytesSource(crlf(`${setup.sshKey.trim()}\n`)) }] : []),
  ];
  const files = (ini: string) => [
    { name: o.image.name, source: o.image.source },
    { name: 'woa-stage.ini', source: bytesSource(new TextEncoder().encode(ini)) },
    { name: 'woa-stage.cmd', source: bytesSource(crlf(INSTALL)) },
    ...generated,
    ...extras.filter((e) => setup.ssh || !e.path.startsWith('openssh/')).map((e) => ({ name: e.path, source: bytesSource(e.data) })),
  ];
  const choice = o.layout ?? setup.layout ?? WHOLE_DISK;
  // Armbian's partition: at the very end, so Windows and the staging space come before it.
  let linuxFirst = lastUsable + 1;
  let linuxSectors = 0;
  const linuxGuid = o.armbian ? randomGuid(o.rand) : '';
  if (o.armbian) {
    if (target !== 'emmc') throw new StageError('Armbian next to Windows goes on the eMMC only. Nothing was written.');
    if (choice.linuxReserveBytes > 0) throw new StageError('Space kept for Linux and an Armbian install cannot both be chosen. Nothing was written.');
    const root = o.armbian.parts.root.size;
    if (o.armbian.partitionBytes < root) {
      throw new StageError(`The Armbian partition (${(o.armbian.partitionBytes / 1e9).toFixed(1)} GB) is smaller than Armbian's root file system (${(root / 1e9).toFixed(1)} GB). Nothing was written.`);
    }
    // The page asks before the board is there and takes it for a 64 GB one; here its real size counts, as the page counts it.
    const most = Math.floor(((lastUsable + 1 - windowsFirst) * SECTOR - (ESP_MIB + MSR_MIB + 2) * MiB - MIN_WINDOWS_CHOSEN) / GiB);
    const has = `The eMMC on this board has ${(o.diskBytes / 1e9).toFixed(1)} GB (${o.diskBytes} bytes)`;
    if (most * GiB < minArmbianBytes(root, false)) {
      throw new StageError(`${has}, which is too small for Windows and Armbian together: Windows alone needs ${MIN_WINDOWS_CHOSEN / GiB} GB. Use a board with 64 GB or more, or install only one of the two. Nothing was written.`);
    }
    if (o.armbian.partitionBytes > most * GiB) {
      throw new StageError(`${has}, which leaves at most ${most} GB for Armbian, because Windows needs ${MIN_WINDOWS_CHOSEN / GiB} GB. Choose a smaller share for Armbian. Nothing was written.`);
    }
    linuxSectors = alignUp(Math.ceil(o.armbian.partitionBytes / SECTOR));
    linuxFirst = alignDown(lastUsable + 1 - linuxSectors);
    if (!resizeLeavesTableAlone(linuxFirst + linuxSectors - 1, diskSectors)) throw new StageError('The Armbian partition would not end at the end of the eMMC.');
  }
  const freeBytes = (linuxFirst - windowsFirst) * SECTOR;
  const layout = planLayout(freeBytes, choice);
  if ('problem' in layout) throw new StageError(`${layout.problem} Nothing was written.`);
  const iniFor = (bootFirst: number, dataFirst: number) => stageIni({
    tool: `Maskrom Studio ${o.appVersion}`,
    board: o.board.id,
    disk_guid: diskGuid,
    disk_bytes: o.diskBytes,
    // As diskpart counts them, for a WinPE without wmic.
    disk_gib: Math.round(o.diskBytes / GiB),
    // What the configure steps see: Windows on an NVMe drive. stage_disk=sd: the staged disk is the SD card, and
    // WinPE finds the NVMe drive by its PCIe location (boards.ts boardNvme), shows it and asks for ERASE.
    target: viaSd ? 'nvme' : target,
    ...(viaSd ? {
      stage_disk: 'sd',
      nvme_location: o.board.boardNvme!.locationPrefix,
      nvme_location_len: o.board.boardNvme!.locationPrefix.length,
    } : {}),
    fw_offset: fw.length ? fw[0].firstLba * SECTOR : 'none',
    fw_size: fw.length ? (fw[0].lastLba - fw[0].firstLba + 1) * SECTOR : 'none',
    // The second firmware partition (TaishanPi 1M "uboot"), kept and checked like the first.
    ...(fw.length > 1 ? { fw2_offset: fw[1].firstLba * SECTOR, fw2_size: (fw[1].lastLba - fw[1].firstLba + 1) * SECTOR } : {}),
    // A SoC with ARMv8.1 takes 24H2 and later; the script refuses above 22631 otherwise.
    ...(maxBuild(o.board.soc) === null ? { max_build: 'none' } : {}),
    // A small eMMC: a fixed page file, and no reserved storage.
    ...(target === 'emmc' && o.board.smallWindows ? { pagefile_mb: o.board.smallWindows.pagefileMb } : {}),
    // Applied without /Compact (boards.ts uncompressedWindows).
    ...(o.board.uncompressedWindows ? { compact: 0 } : {}),
    ...(o.board.more ? { sata_off: 1 } : {}),
    windows_offset_kb: (windowsFirst * SECTOR) / 1024,
    boot_offset: bootFirst * SECTOR,
    data_offset: dataFirst * SECTOR,
    image: o.image.name,
    image_sha256: o.image.sha256 ?? '',
    index: o.image.index,
    edition: o.image.edition.replace(/[^\x20-\x7e]/g, '?'),
    build: o.image.build,
    ...versionIni(o.image.build),
    skip_setup: setup.skipSetup ? 1 : 0,
    ssh: setup.ssh ? 1 : 0,
    certificates: certs.map((c) => c.thumbprint).join(' ') || 'none',
    linux_offset: o.armbian ? linuxFirst * SECTOR : 'none',
    ...(setup.armbianOnSd ? { armbian_sd: 1 } : {}),
    os_setup_pending: 'auto',
    ...layoutIni((bootFirst - windowsFirst) * SECTOR, layout, choice.windowsBytes === null),
  });
  const when = o.now ?? new Date();
  const first = buildExfat({ files: files(iniFor(0, 0)), label: 'WOASTAGE', slack: BOOT_FILES_ROOM, partitionOffset: 0, serial, when });
  const dataSectors = first.volumeSectors;
  const dataFirst = alignDown(linuxFirst - dataSectors);
  const bootFirst = dataFirst - bootSectors;
  const windowsBytes = (bootFirst - windowsFirst) * SECTOR;
  if (viaSd && bootFirst < windowsFirst) {
    throw new StageError(`WinPE and the Windows image take ${Math.ceil(((dataSectors + bootSectors) * SECTOR) / 1e9)} GB; the SD card is ${(o.diskBytes / 1e9).toFixed(1)} GB. Use a larger card. Nothing was written.`);
  }
  if (windowsBytes < minWindows) {
    throw new StageError(`The Windows image and WinPE take ${Math.round(((dataSectors + bootSectors) * SECTOR) / 1e9)} GB of the eMMC while they are staged, which leaves ${(windowsBytes / 1e9).toFixed(1)} GB to install into; at least ${(minWindows / 1e9).toFixed(1)} GB are needed. ${o.armbian ? 'Give Armbian a smaller share of the eMMC, or use' : 'Use'} an image with only the edition you want (wimlib-imagex export, or DISM /Export-Image).`);
  }
  const ini = iniFor(bootFirst, dataFirst);
  const data = buildExfat({ files: files(ini), label: 'WOASTAGE', slack: BOOT_FILES_ROOM, partitionOffset: dataFirst, serial, when });
  if (data.volumeSectors !== dataSectors) throw new StageError('the staging volume changed size between passes');

  // The volume's "hidden sectors" (where it starts on the disk), in the boot
  // sector and its backup, as mkfs.vfat would have written them here.
  const bs = peVol.read(0, SECTOR);
  const hidden = new Uint8Array(4);
  new DataView(hidden.buffer).setUint32(0, bootFirst, true);
  const backupBoot = bs[50] | (bs[51] << 8);
  const peFiles = patchedSource(peVol, [
    ...launcher,
    { offset: 28, data: hidden },
    ...(backupBoot > 0 && backupBoot < 32 ? [{ offset: backupBoot * SECTOR + 28, data: hidden }] : []),
  ]);

  const gpt = buildGpt({
    diskSectors, diskGuid, keep: fw, ...(o.firmware ? { mbr: o.firmware.mbr } : table && fw.length ? { mbr: table.mbr } : {}),
    parts: [
      { type: TYPE_BASIC_DATA, guid: bootGuid, firstLba: bootFirst, lastLba: bootFirst + bootSectors - 1, name: 'WOA-STAGE-BOOT' },
      { type: TYPE_BASIC_DATA, guid: dataGuid, firstLba: dataFirst, lastLba: dataFirst + dataSectors - 1, name: 'WOA-STAGE-DATA' },
      ...(o.armbian ? [{ type: TYPE_LINUX_ROOT_ARM64, guid: linuxGuid, firstLba: linuxFirst, lastLba: linuxFirst + linuxSectors - 1, name: 'Armbian', attributes: ATTR_LEGACY_BOOTABLE }] : []),
    ],
  });

  // The firmware first: everything after it needs a board that starts.
  const regions: Region[] = o.firmware ? [o.firmware.region] : [];
  for (const [a, b] of fat.usedRanges()) {
    regions.push({ lba: bootFirst + a / SECTOR, source: sliceSource(peFiles, a, b - a), label: 'WinPE' });
  }
  regions.push({ lba: dataFirst, source: concatSource(data.pieces), label: 'Windows image' });
  if (o.armbian) {
    regions.push({ lba: linuxFirst, source: o.armbian.parts.root, label: 'Armbian root file system' });
    if (o.armbian.parts.fit.size > SLOT_SECTORS * SECTOR) throw new StageError('Armbian\'s U-Boot is larger than the firmware\'s slot.');
    regions.push({ lba: SLOT_LBA, source: o.armbian.parts.fit, label: 'Armbian U-Boot (firmware slot)' });
  }
  regions.push({ lba: gpt.backupStart, source: bytesSource(gpt.backup), label: 'backup partition table' });
  regions.push({ lba: 0, source: bytesSource(gpt.primary), label: 'partition table' });
  for (const r of regions) {
    if (r.source.size % SECTOR) throw new StageError(`${r.label} is not a whole number of sectors`);
    const inSlot = !!o.armbian && r.lba === SLOT_LBA && r.lba + r.source.size / SECTOR <= SLOT_LBA + SLOT_SECTORS;
    if (r === o.firmware?.region) {
      if (r.lba !== FIRMWARE_FIRST_LBA || r.lba + r.source.size / SECTOR > SLOT_LBA) throw new StageError('The firmware does not fit the firmware partition before its slot.');
      continue;
    }
    if (r.lba !== 0 && r.lba < windowsFirst && !inSlot) throw new StageError(`${r.label} would overwrite the firmware`);
  }
  return {
    regions, diskGuid, bootFirst, dataFirst, windowsBytes, removed, ini, layout, certificates: certs.map((c) => c.thumbprint),
    armbian: o.armbian ? { firstLba: linuxFirst, bytes: linuxSectors * SECTOR, guid: linuxGuid } : null,
    totalBytes: regions.reduce((s, r) => s + r.source.size, 0),
  };
}
