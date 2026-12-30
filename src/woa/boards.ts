// The boards, built on edk2-webflash's board list (src/web/webflash/boards.js,
// copied unchanged): its firmware choices, sectors and wording are the ones
// proven on these boards through flash.gahingwoo.com. What is added here is
// what Windows needs and what the app needs to recognise a board it runs on.

import { BOARDS, type WebflashBoard, type WebflashTarget } from '../web/webflash/boards';
import { CHIPS, MORE_BOARD_LIST, type MoreBoard } from './more-boards';

/** edk2-webflash's boards, and the boards it has no firmware for (the TaishanPi 1M and 4M and the Orange Pi 5 Pro: another project's firmware). */
export type BoardId = WebflashBoard['id'] | 'tspi1m' | 'tspi4m' | 'opi5pro';

/**
 * Where Windows can be installed: the board's eMMC, an SD card, an NVMe drive (in a USB enclosure on the
 * PC), or the NVMe drive already in the board ('board-nvme'): an SD card written on the PC starts WinPE on
 * the board, and WinPE installs Windows onto the drive (stage-layout.ts, stage-scripts.ts).
 */
export type WindowsTarget = 'emmc' | 'sd' | 'nvme' | 'board-nvme';

/** The targets a drive of this computer is written for (everything but the eMMC over MaskROM). */
export type DriveTarget = Exclude<WindowsTarget, 'emmc'>;

/** The smallest SD card or NVMe drive a staged install is offered for. */
export const MIN_DISK_BYTES = 30e9;
/** The smallest SD card that carries WinPE and the image for 'board-nvme' (a 16 GB card). */
export const MIN_INSTALLER_BYTES = 14e9;

/** The smallest drive of this computer written for this target. */
export function minDiskBytes(target: WindowsTarget): number {
  return target === 'board-nvme' ? MIN_INSTALLER_BYTES : MIN_DISK_BYTES;
}

/** Windows ends up on an NVMe drive (written on the PC, or installed by WinPE from an SD card). */
export function windowsOnNvme(t: WindowsTarget): boolean {
  return t === 'nvme' || t === 'board-nvme';
}

/**
 * How the board starts an SD card:
 * - bootrom-emmc-first: the BootROM tries the eMMC first and the card only when the eMMC holds no bootloader;
 *   the UEFI firmware on the eMMC starts a card that holds a system (CM5-IO).
 * - spl-on-emmc: the BootROM never starts the card; the SPL on the eMMC loads the firmware from it first
 *   and falls back to the eMMC (TaishanPi 3M).
 * - spi-firmware: the firmware is on the SPI NOR flash and starts the card (ROCK 4D).
 * - emmc-empty: the BootROM tries the eMMC first and the card only when the eMMC holds no bootloader (or the
 *   board has no eMMC); the firmware this app writes there starts no card with Armbian. (The TaishanPi 4M's starts
 *   one with WinPE: it lists it as "Windows installer (SD)".) (TaishanPi 1M
 *   and 4M; the maker's wiki says the same: lckfb.com tspi-4-rk3588 "tf-card-launch", tspi-rk3566 "img-download").
 * - flash-empty: the same for a board that may have an SPI NOR flash, which the BootROM tries before the eMMC
 *   (MORE_BOARDS).
 */
export type SdBoot = 'bootrom-emmc-first' | 'spl-on-emmc' | 'spi-firmware' | 'emmc-empty' | 'flash-empty';

/** Where Windows and Armbian go when both are installed (WoaBoard.hybrid). */
export type HybridLayout = 'one-emmc' | 'nvme-and-sd' | 'windows-and-sd';

/** Armbian goes onto an SD card of its own (the layouts other than 'one-emmc'). */
export function hybridOnSd(h: HybridLayout | null): boolean {
  return h === 'nvme-and-sd' || h === 'windows-and-sd';
}

export interface WoaBoard {
  id: BoardId;
  name: string;
  /** The SoC, as the page names it ("RK3576"). */
  soc: 'RK3576' | 'RK3566' | 'RK3588';
  /**
   * The board's driver package has an NPU driver (woa-rockchip rknpu): what Charsiu Desktop runs on.
   * False on the TaishanPi 1M: the RK3566 has no NPU driver, so Charsiu Desktop is not offered there. On an RK3588 it
   * needs Windows 11 24H2 (job/facts.ts charsiuTooOld).
   */
  npu: boolean;
  /** The SoC's MaskROM USB product ID (vendor 0x2207). */
  maskromPid: number;
  /** The MaskROM loader sent with db: a name in maskrom/loaders.ts LOADERS. */
  loader: string;
  /** edk2-webflash's entry: the firmware choices and the MaskROM steps; null for a board it has no firmware for. */
  webflash: WebflashBoard | null;
  /** The MaskROM steps of a board without an edk2-webflash entry, in its words. */
  maskrom?: { steps: string[]; note?: string };
  /** Where the firmware goes: the eMMC, or the SPI NOR flash; null on a board edk2-rk3576 does not support. */
  firmwareStorage: 'emmc' | 'spinor' | null;
  /**
   * UEFI firmware from another project, for a board edk2-rk3576 does not build: the GitHub repository,
   * the release asset (its name, or a pattern with one `*` for a version in it), the project's name as
   * the page shows it, names the pattern must not take (assetExclude: text a name must not contain), and the
   * image's layout (other-uefi.ts):
   * - rk356x: quartz64_uefi (TaishanPi 1M), a raw eMMC image, gzipped, with the "loader" and "uboot"
   *   partitions and the UEFI settings inside the image (rk356x-uefi.ts);
   * - rk3588: edk2-rk3588 (TaishanPi 4M, Orange Pi 5 Pro), a raw image with a GPT, the idblock at 64 and the FIT at 2048;
   *   the UEFI settings at sector 15872, past the end of the image (rk3588-uefi.ts).
   * Only the firmware: no settings editor, upgrade or Armbian one-shot comes with it. Windows on such a
   * board is offered only once a release with the image exists (the install checks the firmware on the
   * eMMC, and the release is the one place the app sends users for it).
   * - device: the name the image's FIT gives its board (edk2-rk3588's build name). The project builds one image
   *   per board and every RK3588 answers with the same MaskROM ID, so an image, or an eMMC, that names another
   *   board is refused (rk3588-uefi.ts).
   * - fromFile: the user can also give the image as a file (firmware-file.ts), for a board whose image is in the
   *   project's CI builds before a release has it (GitHub hands those only to signed-in users). Windows then does
   *   not wait for a release: the install checks the firmware on the eMMC.
   * - listedAs: the release must name the image in its FEATURES.json for this board, with the SHA-256 that
   *   SHA256SUMS.txt has, or it is not taken (releases.ts otherUefiRelease).
   */
  otherUefi?: {
    project: string; repo: string; asset: string; layout: 'rk356x' | 'rk3588'; assetExclude?: string[];
    device?: string; fromFile?: boolean; listedAs?: string;
  };
  /**
   * The driver package's rows this board takes when the package does not name the board itself: another
   * board's, limited to these folders (driver-package.ts). `board` can also be the package's name for any other
   * board of a chip ("rk3588"), which has no `dirs`. Unset: only a package that names the board.
   */
  driversFrom?: { board: string; dirs?: string[] };
  /** The oldest Windows build for this board, where it is newer than its chip's (shared/windows-version.ts). */
  minBuild?: number;
  /** false: Rockchip Tools is not installed; its offline install is for the other boards of this list (gahingwoo/rockchip-tools docs/offline-install.md). */
  tools?: false;
  /**
   * The SPI NOR layout edk2-rk3576 builds (docs/dev/image-layout.md), on a board
   * whose firmware is there: the flash size, the FIT's sector and the first
   * sector of the UEFI settings (variable store, FTW working and spare blocks),
   * which run to the end of the flash. Writing sectors 0..nvdataLba-1 keeps them.
   */
  spi?: { bytes: number; fitLba: number; nvdataLba: number };
  /** The asset name prefix of the firmware in an edk2-rk3576 release ("TaishanPi3M-emmc-edk2-"); null without one. */
  firmwareAsset: string | null;
  /**
   * The board's eMMC, or null when the board has none:
   * - bytes: the size seen on the boards tried. Only for what is shown before the board is read
   *   (the layout preview) and the size of the virtual disk a Windows host build makes.
   * - sizesGB: the eMMC sizes the board (or its module) is sold with, in GB.
   * - minBytes: the smallest eMMC accepted (Windows needs about 28 GB).
   * Every eMMC between minBytes and the largest size sold is accepted (emmcSizeProblem).
   */
  emmc: { bytes: number; sizesGB: number[]; minBytes: number } | null;
  /**
   * Where Windows can go on this board, in the order offered. Which of them are open: shared/features.ts windowsPlaces,
   * and every text about it is made from that.
   */
  windowsTargets: WindowsTarget[];
  /**
   * With 'board-nvme': how WinPE knows the NVMe drive in the board's M.2 slot. Only a disk that diskpart
   * reports as Type NVMe, whose Location Path starts with `locationPrefix` (the PCIe root complex the
   * firmware's DSDT gives the slot) and holds no USB step, is taken; the SD card WinPE started from never
   * (it is the staged disk, found by its GUID, and its Type is SD).
   */
  boardNvme?: { locationPrefix: string; rootComplex: string };
  /** How the board starts an SD card; null on a board without the UEFI firmware. */
  sdBoot: SdBoot | null;
  /**
   * Windows on a small eMMC (the TaishanPi 1M's 16 GB), where the defaults do not fit:
   * - minBytes: the space Windows gets while the image is staged next to it (stage-layout.ts);
   * - pagefileMb: a fixed page file of this size, and Windows' reserved storage off.
   * Unset: 16 GiB, and Windows' own page file and reserved storage.
   */
  smallWindows?: { minBytes: number; pagefileMb: number };
  /**
   * Windows applied without /Compact (CompactOS) on every target: minBytes is the space Windows gets while
   * the image is staged next to it (stage-layout.ts). The TaishanPi 4M: Code Integrity re-reads every
   * catalog in CatRoot at boot for the test-signed drivers, and decompressing them adds seconds to the boot.
   * Unset: /Compact, except on an NVMe drive built on the PC.
   */
  uncompressedWindows?: { minBytes: number };
  /**
   * The _HID the board's firmware gives the eMMC controller when it is not RK3576's (RKCP0D40): the
   * WinPE release's dwcsdhc must bind it, or WinPE cannot see the staging volumes (stage-layout.ts).
   */
  emmcHid?: string;
  /**
   * The onboard USB 2.0 port is EHCI with _HID RKCP0D20, which only worproject's usbehci_nointerlocked
   * drives on builds below 26100 (third-party-drivers.ts). Never shipped by this app: downloaded at
   * install time when the user agrees.
   */
  ehciDownload?: boolean;
  /**
   * Armbian next to Windows, started by the firmware's one-shot boot option
   * "Armbian (U-Boot)" (edk2-rk3576 RK_ARMBIAN_ONCE_ENABLE,
   * docs/ARMBIAN-CHAINLOAD.md), or null when the board cannot have both:
   * - one-emmc: both on the eMMC; Armbian's U-Boot goes into the firmware's
   *   slot at eMMC sector 0x10000 (TaishanPi 3M; TaishanPi 4M with edk2-rk3588).
   * - nvme-and-sd: Windows on the NVMe drive, Armbian on the SD card (its
   *   U-Boot at sector 0x4000 of the card, the request at sector 0x3FFF of
   *   the card). The firmware's SPL must carry the one-shot
   *   (PcdArmbianOnceRequestOnSd, the SPL with CONFIG_SPL_ROCKCHIP_ARMBIAN_ONCE_SD_REQUEST),
   *   which the app checks over MaskROM before writing (armbian-once.ts).
   * - windows-and-sd: Windows on the eMMC or the NVMe drive, Armbian on the
   *   SD card (its U-Boot at sector 0x4000 of the card). The firmware stays on
   *   the eMMC and keeps the request there, at eMMC sector 0x3FFF (target 1,
   *   the SD card). The SPL on the eMMC must carry the one-shot ("ArmbianOnce/1"),
   *   which the app checks over MaskROM before writing (armbian-once.ts) (CM5-IO).
   */
  hybrid: HybridLayout | null;
  /**
   * Armbian alone on the eMMC with the UEFI firmware kept (armbian-alone.ts): Armbian's U-Boot FIT in
   * the firmware's slot at eMMC sector 0x10000, started by "Armbian (U-Boot)". Needs the SPL on the
   * eMMC to take a request for the slot (target 2 of edk2-rk3576 uboot/v2026.10/0001, built with
   * CONFIG_SPL_ROCKCHIP_ARMBIAN_ONCE and without the SD-card-only request), which the app checks
   * over MaskROM as for the hybrid (armbian-once.ts).
   */
  armbianSlot: boolean;
  /** How to get into MaskROM: a button, or two pads to short (with F4 in the firmware once it runs, where it runs). */
  maskromEntry: 'button' | 'pads';
  /**
   * Where the board maker publishes its update.img; with it the board has the task "Write an update.img" (over
   * MaskROM, onto the eMMC). `advancedOnly`: Simple mode does not offer the task on this board.
   */
  factoryPage?: { en: string; zh: string; advancedOnly?: true };
  /**
   * The factory system on an SD card (factory-card.ts): the boards whose BootROM starts a card when the eMMC
   * holds no bootloader. Not the TaishanPi 3M: with an erased eMMC its BootROM did not start a card that was
   * good elsewhere, although the maker's wiki describes it; it depends on a resistor of the board
   * (SARADC_IN0_BOOT). `page`: where the maker publishes the images; `android`: its Android starts from a card too.
   */
  factoryCard?: { page: { en: string; zh: string }; android: boolean };
  /** Device tree compatible strings; any one identifies the board. */
  compatible: string[];
  /** SMBIOS product names edk2-rk3576 reports (PcdPlatformName). */
  smbios: string[];
  /** Not a board but any board with this chip (OTHER_BOARDS): it has only what needs nothing else. */
  other?: true;
  /** One of the group "More boards" (MORE_BOARDS). */
  more?: MoreBoard;
}

const wf = (id: BoardId): WebflashBoard => {
  const b = BOARDS.find((x) => x.id === id);
  if (!b) throw new Error(`edk2-webflash has no board ${id}`);
  return b;
};

/** The RK3576's MaskROM product ID and loader (edk2-webflash's). */
const RK3576_MASKROM_PID = 0x350e;
const RK3576_LOADER = 'rk3576_spl_loader.bin';

const GB = 1e9;
/** The smallest eMMC accepted: a 32 GB part reports about 31 GB, and Windows needs about 28. */
const MIN_EMMC_BYTES = 28 * GB;

/**
 * Why a storage of `bytes` is not this board's eMMC ("not the size of ...", to follow "N bytes, "), or null when it can be. The lower bound is what
 * Windows needs; the upper bound is the largest eMMC the board is sold with (a 128 GB part reports a
 * little under 128e9 bytes), so a storage bigger than any of them is not taken for the eMMC.
 * The size alone does not tell the eMMC from an SD card of the same size: the callers check
 * the firmware partition or the disk's GPT GUID as well.
 */
export function emmcSizeProblem(b: WoaBoard, bytes: number): string | null {
  if (!b.emmc) return `not an eMMC: the ${b.name} has none`;
  const max = Math.max(...b.emmc.sizesGB) * GB;
  if (bytes >= b.emmc.minBytes && bytes <= max) return null;
  return `not the size of the ${b.name}'s eMMC (${emmcSizesText(b)}, at least ${b.emmc.minBytes / GB} GB)`;
}

/** "32, 64 or 128 GB". */
export function emmcSizesText(b: WoaBoard): string {
  const s = (b.emmc?.sizesGB ?? []).map(String);
  return `${s.length > 1 ? `${s.slice(0, -1).join(', ')} or ${s[s.length - 1]}` : s[0] ?? '?'} GB`;
}

// Board facts: edk2-rk3576 docs/HARDWARE.md and docs/FLASHING.md.
//   TaishanPi 3M: 32, 64 (58 GiB, the one tried) or 128 GB eMMC, microSD, a mini-PCIe slot (no M.2, so no NVMe). BootROM: eMMC, then USB, never SD.
//     No MaskROM button: the RECOVERY key with edk2-rk3576 0.6.3 or later, F4 with an older one, else the MSK pads.
//   CM5-IO: eMMC on the CM5 module (32, 64 or 128 GB), microSD, NVMe on M.2. The BootROM tries the eMMC before the SD card.
//     MaskROM button.
//   ROCK 4D: no eMMC (a UFS module connector; Radxa: "eMMC modules are not supported"), microSD, NVMe on
//     M.2 through the PCIe FPC connector. Firmware on the 16 MB SPI NOR flash. MaskROM button, with a USB-A to
//     USB-A cable on the upper USB 3.0 port (the USB-C port carries power only).
export const WOA_BOARDS: WoaBoard[] = [
  {
    id: 'tspi3m', name: 'JLCLab (LCKFB) TaishanPi 3M', webflash: wf('tspi3m'), firmwareStorage: 'emmc',
    soc: 'RK3576', npu: true, maskromPid: RK3576_MASKROM_PID, loader: RK3576_LOADER,
    firmwareAsset: 'TaishanPi3M-emmc-edk2-',
    // 62008590336 bytes on the 64 GB boards tried. Sold with 32, 64 or 128 GB (LCSC: 4G-64G and so on);
    // only the 64 GB one has run.
    emmc: { bytes: 62008590336, sizesGB: [32, 64, 128], minBytes: MIN_EMMC_BYTES },
    windowsTargets: ['emmc', 'sd'],
    sdBoot: 'spl-on-emmc',
    hybrid: 'one-emmc',
    armbianSlot: true,
    maskromEntry: 'pads',
    // Its own steps, not edk2-webflash's: the RECOVERY key came with edk2-rk3576 0.6.3 (its SPL reads the key).
    maskrom: {
      steps: [
        'With the power off, connect the USB-C port marked OTG+DP to this computer.',
        'Hold the RECOVERY key, power the board on, count to three, then let go.',
      ],
      note: 'The RECOVERY key needs edk2-rk3576 0.6.3 or later on the board. With an older version, press F4 during the boot countdown. Without this firmware, short the two pads marked MSK, under the RK3576 label, while you power on, count to three, then let go.',
    },
    factoryPage: {
      en: 'https://wiki.lckfb.com/en/tspi-3-rk3576/img-download/finished-image.html',
      zh: 'https://wiki.lckfb.com/zh-hans/tspi-3-rk3576/img-download/finished-image.html',
    },
    compatible: ['lckfb,tspi-3m-rk3576', 'lckfb,tspi-3m', 'lckfb,taishanpi-3m'],
    smbios: ['TaishanPi 3M'],
  },
  {
    id: 'cm5io', name: 'ArmSoM CM5-IO', webflash: wf('cm5io'), firmwareStorage: 'emmc',
    soc: 'RK3576', npu: true, maskromPid: RK3576_MASKROM_PID, loader: RK3576_LOADER,
    firmwareAsset: 'CM5IO-emmc-edk2-',
    // 31272730624 bytes on the 32 GB module tried. ArmSoM sells the CM5 with 32, 64 or 128 GB of eMMC
    // (docs.armsom.org/armsom-cm5); only the 32 GB one has run.
    emmc: { bytes: 31272730624, sizesGB: [32, 64, 128], minBytes: MIN_EMMC_BYTES },
    windowsTargets: ['emmc', 'sd', 'nvme'],
    sdBoot: 'bootrom-emmc-first',
    // The 32 GB eMMC has no room for both, so Armbian goes onto an SD card. edk2-rk3576 0.5.0 builds its SPL
    // (U-Boot v2026.10) with the one-shot, request on the eMMC; board-tested 2026-11-27 with the firmware on the eMMC.
    hybrid: 'windows-and-sd',
    // The same SPL patch and options as the TaishanPi 3M (uboot/v2026.10/cm5io/spl.config): the request on
    // the eMMC takes the slot too. Only the SD card target has run on this board.
    armbianSlot: true,
    maskromEntry: 'button',
    factoryPage: { en: 'https://docs.armsom.org/armsom-cm5-io', zh: 'https://docs.armsom.org/zh/armsom-cm5-io' },
    factoryCard: { page: { en: 'https://docs.armsom.org/armsom-cm5-io', zh: 'https://docs.armsom.org/zh/armsom-cm5-io' }, android: true },
    compatible: ['armsom,cm5-io'],
    smbios: ['CM5-IO'],
  },
  {
    id: 'rock4d', name: 'Radxa ROCK 4D', webflash: wf('rock4d'), firmwareStorage: 'spinor',
    soc: 'RK3576', npu: true, maskromPid: RK3576_MASKROM_PID, loader: RK3576_LOADER,
    // edk2-rk3576 docs/dev/image-layout.md and the board-session flash-keep-nv.sh: GPT at 0, SPL at sector 64,
    // FIT at sector 768, the UEFI settings from 0xFC0000 (sector 32256) to the end.
    spi: { bytes: 16 * 1024 * 1024, fitLba: 768, nvdataLba: 32256 },
    firmwareAsset: 'ROCK4D-spi-edk2-',
    emmc: null,
    // board-nvme first: no USB enclosure needed (an SD card starts WinPE, WinPE installs onto the board's NVMe).
    windowsTargets: ['board-nvme', 'nvme', 'sd'],
    // edk2-rk3576 Platform/Radxa/ROCK4D/AcpiTables/Dsdt.asl: the M.2 adapter's FPC connector is pcie0 on
    // combphy0, Device (PCI0) with _UID 0 and _SEG 0 (RK3576 Pcie.asl); pcie1 is not PCIe on this board.
    // Windows names a disk behind it PCIROOT(0)#PCI(....)#...#NVME(...). Not yet read on the board.
    boardNvme: { locationPrefix: 'PCIROOT(0)#', rootComplex: '\\_SB.PCI0 (pcie0, segment 0)' },
    sdBoot: 'spi-firmware',
    // The SPL and the firmware are on the SPI NOR flash and there is no eMMC: the one-shot request and
    // Armbian's U-Boot are on the SD card (docs/ARMBIAN-CHAINLOAD.md "SPI NOR boards"). Only firmware built
    // with the U-Boot v2026.10 SPL (edk2-rk3576 c81c13f, branch rock4d-parity) has it; the app checks.
    hybrid: 'nvme-and-sd',
    // No eMMC: the SPL on the SPI NOR flash takes the request on the SD card only (target 1).
    armbianSlot: false,
    maskromEntry: 'button',
    compatible: ['radxa,rock-4d'],
    smbios: ['ROCK 4D'],
  },
  {
    // RK3566: no edk2-rk3576 firmware. Its eMMC holds Armbian's own image (board lckfb-taishanpi, with its
    // U-Boot), or the UEFI firmware of quartz64_uefi (otherUefi), and with the firmware Windows. Armbian and
    // the firmware both start from sector 64, so the eMMC holds one or the other. Seen on the board 2026-12-10: MaskROM ID 2207:350a; rk356x_spl_loader
    // v1.21.113 (maskrom/loaders.ts) runs; a 16 GB Samsung eMMC of 30535680 sectors. The factory Android
    // image is GPT and Armbian's is MBR, so the old backup GPT at the end is cleared (restore-plan.ts planWhole).
    id: 'tspi1m', name: 'JLCLab (LCKFB) TaishanPi 1M', webflash: null, firmwareStorage: null,
    soc: 'RK3566', npu: false, maskromPid: 0x350a, loader: 'rk356x_spl_loader.bin',
    maskrom: {
      steps: [
        'This board has no MaskROM button. Unplug it from power and from this computer.',
        'Short the two pads marked GND and MSK, below the micro HDMI port, with tweezers or a wire.',
        'Keep them shorted while you connect the board\'s USB-C port to this computer, then let go.',
      ],
      note: 'With the factory system, holding REC while the board powers on also works: it starts the factory U-Boot\'s download mode, which needs no loader. Armbian\'s U-Boot has no such mode: use the pads. With the UEFI firmware, choose "Reset to MaskROM" in its Boot Manager instead of the pads.',
    },
    firmwareAsset: null,
    otherUefi: { project: 'quartz64_uefi', repo: 'gahingwoo/quartz64_uefi', asset: 'TAISHANPI-1M_EFI.img.gz', layout: 'rk356x' },
    // 15634268160 bytes (30535680 sectors) on the 16 GB unit tried. Other units may differ: the whole image
    // is planned on the size the board reports (rfi), and this size is only for the page before that.
    emmc: { bytes: 30535680 * 512, sizesGB: [16], minBytes: 4 * GB },
    // Windows on the eMMC behind the firmware's two partitions (stage-layout.ts), staged over MaskROM only,
    // in Simple and Advanced mode. Needs firmware whose ACPI names the RK3566 devices (RKCP6D40 eMMC,
    // RKCP0D20 EHCI) and the woa-rockchip package's 1M drivers (0.7.0 and its CI builds). Windows 11 22631
    // runs on the board since 2026-12-12 (quartz64_uefi v2.3-tspi1m.2, woa-rockchip's own deploy): Ethernet,
    // touch, Wi-Fi, Bluetooth, and the GPU on the DSI screen and HDMI at once (2026-12-13). This app's own
    // install has not been run on the board yet.
    windowsTargets: ['emmc'],
    sdBoot: 'emmc-empty',
    factoryPage: {
      en: 'https://wiki.lckfb.com/en/tspi-rk3566/system-usage/img-download.html',
      zh: 'https://wiki.lckfb.com/zh-hans/tspi-rk3566/img-download/img-download.html', advancedOnly: true,
    },
    // The maker sells a variant without an eMMC that runs from a card, with its Linux images; not with Android.
    factoryCard: { page: { en: 'https://wiki.lckfb.com/zh-hans/tspi-rk3566/img-download/img-download.html', zh: 'https://wiki.lckfb.com/zh-hans/tspi-rk3566/img-download/img-download.html' }, android: false },
    // About 14.5 GB: the staged image and WinPE leave about 11 GB for the applied Windows (/Compact).
    smallWindows: { minBytes: 10 * 1024 ** 3, pagefileMb: 2048 },
    emmcHid: 'RKCP6D40',
    ehciDownload: true,
    hybrid: null,
    armbianSlot: false,
    maskromEntry: 'pads',
    // Written over MaskROM only: the app does not offer to write the board it runs on.
    compatible: [],
    smbios: [],
  },
  {
    // RK3588 (Cortex-A76 and A55, ARMv8.2): no edk2-rk3576 firmware. Its UEFI firmware is edk2-rk3588
    // (gahingwoo/edk2-rk3588, platform TaishanPi4M, the build's asset tspi-4m_UEFI_Release_<version>.img;
    // rk3588-uefi.ts), or its eMMC holds Armbian's own image (board lckfb-taishanpi-4m, vendor kernel, with
    // its U-Boot). Both start from sector 64, so the eMMC holds one or the other.
    // Seen on the board (2026-12-15 to 2026-12-19): MaskROM ID 2207:350b; rk3588_spl_loader v1.16.113
    // (maskrom/loaders.ts) runs, v1.19 does not; a 64 GB eMMC of 121110528 sectors. The firmware written
    // from sector 34 keeps the partition table of an installed system; the UEFI settings at sector 15872
    // (0x7C0000) lie past the image's end and are never written.
    // Not yet run with this app: none of its tasks has been tried on the board. The firmware and Windows tasks
    // need a fork release with the image (App.tsx otherFw); the first, v1.1-tspi4m.1, is a pre-release, which
    // otherUefiRelease takes as it takes any release that is not a draft.
    id: 'tspi4m', name: 'JLCLab (LCKFB) TaishanPi 4M', webflash: null, firmwareStorage: null,
    // The NPU: rknpumcdm from 24H2, which Charsiu Desktop runs on; rknpu-kmdf before it.
    soc: 'RK3588', npu: true, maskromPid: 0x350b, loader: 'rk3588_spl_loader.bin',
    maskrom: {
      steps: [
        'Power the board and connect its USB-C port marked OTG to this computer.',
        'Hold down the MSK button, press the RST button once, then release MSK after about two seconds.',
      ],
      note: 'The buttons are on the bottom edge: RST, REC, MSK and PWR. REC with RST starts the factory U-Boot\'s Loader mode, which needs no loader; held too long it gives MaskROM too. The UEFI firmware and Armbian\'s U-Boot have no Loader mode: use MSK.',
    },
    firmwareAsset: null,
    // The release (a pre-release, v1.1-tspi4m.1 the first, 2026-12-19) also carries the image without its first 34
    // sectors (-from-lba34) for flashing by hand: the app takes the whole one and cuts it itself (rk3588-uefi.ts).
    otherUefi: { project: 'edk2-rk3588', repo: 'gahingwoo/edk2-rk3588', asset: 'tspi-4m_UEFI_Release_*.img', layout: 'rk3588', assetExclude: ['-from-lba34'], device: 'tspi-4m' },
    // 62008590336 bytes (121110528 sectors) on the 64 GB unit tried. The 0+0 variant takes the eMMC the
    // buyer fits, so any size from 32 GB up is taken; the whole-image writes plan on the size the board reports.
    emmc: { bytes: 121110528 * 512, sizesGB: [32, 64, 128], minBytes: MIN_EMMC_BYTES },
    // Windows on the eMMC behind the firmware's "uboot" partition (stage-layout.ts), staged over MaskROM,
    // in Simple and Advanced mode. Needs the woa-rockchip package that names tspi4m (its WinPE has the RK3588
    // eMMC in dwcsdhc, woa-rockchip 1f569ae).
    // A drive in the M.2 slot: hidden until the catalog opens it (shared/features.ts windows-drive). Microsoft's stornvme
    // freezes this board, so both take the RK3588's WinPE (winpe-image.ts) and rk3xnvme11 in Windows. The firmware
    // starts the card or the drive from its list of systems; Windows on the eMMC stays, and stays in that list.
    windowsTargets: ['emmc', 'board-nvme', 'nvme'],
    // edk2-rk3588 TaishanPi4M: the M-key slot is PCIE_SEGMENT_PCIE30X4, segment 0, ACPI PCI0 with _UID 0. The E-key
    // and mini PCIe slots are other root complexes.
    boardNvme: { locationPrefix: 'PCIROOT(0)#', rootComplex: '\\_SB.PCI0 (pcie30x4, segment 0)' },
    sdBoot: 'emmc-empty',
    factoryPage: {
      en: 'https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/finished-image.html',
      zh: 'https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/finished-image.html', advancedOnly: true,
    },
    factoryCard: { page: { en: 'https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/tf-card-launch.html', zh: 'https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/tf-card-launch.html' }, android: true },
    // No /Compact (user decision 2026-12-19): 20 GiB while staged. A 28 GB eMMC, less the 16 MiB before
    // Windows and a 6 GB image with WinPE, leaves about 21.9 GB; after the install Windows takes the rest.
    uncompressedWindows: { minBytes: 20 * 1024 ** 3 },
    // Armbian next to Windows: the firmware's slot at 0x10000 lies past the image's "uboot" partition
    // (2048 to 18431), so with both "uboot" is made longer and Windows starts behind it (other-uefi.ts
    // dualFirmwareParts). Not for everybody until the catalog opens it (shared/features.ts).
    hybrid: 'one-emmc',
    // Armbian alone with this firmware kept is not built: that table and that settings step are edk2-rk3576's. Nor
    // is adding Armbian to an installed Windows: that one starts at 32768 and lies over the firmware's slot.
    armbianSlot: false,
    maskromEntry: 'button',
    compatible: [],
    smbios: [],
  },
  {
    // RK3588S (the RK3588's MaskROM ID, loader and Windows rules): the UEFI firmware is edk2-rk3588's platform
    // OrangePi5Pro (contributed as gahingwoo/edk2-rk3588 PR 1), with the TaishanPi 4M's image layout, or the eMMC
    // holds Armbian's own image (board orangepi5pro). Both start from sector 64, so it holds one or the other.
    // Hardware facts from the "Orange Pi 5 Pro User Manual" (Xunlong):
    // - LPDDR5, which rk3588_spl_loader v1.16.113's DDR init covers (its lp4 and lp5 build);
    // - an eMMC socket for modules, a TF card slot, and an M.2 M-key slot (PCIe 2.0 x1);
    // - no SPI NOR from the factory: an empty footprint on the eMMC's pins, never used together with an eMMC
    //   module, so the SPI NOR flash is not a target here;
    // - MaskROM: the button next to the HDMI 2.0 port, and a USB-A to USB-A cable in the upper (blue) USB 3.0
    //   port next to the Ethernet port; the USB-C port only takes power.
    // The BootROM does not start an NVMe drive, and the firmware keeps the M.2 slot off by default (it shares a
    // PHY with a USB 3.0 port), so the NVMe drive is not a target.
    id: 'opi5pro', name: 'Orange Pi 5 Pro', webflash: null, firmwareStorage: null,
    soc: 'RK3588', npu: true, maskromPid: 0x350b, loader: 'rk3588_spl_loader.bin',
    maskrom: {
      steps: [
        'Take the TF card out and unplug the board from power. The eMMC module stays in its socket.',
        'Connect the upper (blue) USB 3.0 port next to the Ethernet port to this computer with a USB-A to USB-A cable. The USB-C port only takes power.',
        'Hold down the MaskROM button, next to the HDMI 2.0 port, and plug the power into the USB-C port.',
        'Release the button.',
      ],
    },
    firmwareAsset: null,
    otherUefi: {
      project: 'edk2-rk3588', repo: 'gahingwoo/edk2-rk3588', asset: 'orangepi-5pro_UEFI_Release_*.img', layout: 'rk3588', assetExclude: ['-from-lba34'],
      device: 'orangepi-5pro', fromFile: true,
    },
    // Modules of 32 to 256 GB are sold for the socket (a 16 GB one is too small for Windows). `bytes` is only the
    // layout preview's size before the board is read; the writes plan on the size the board reports.
    emmc: { bytes: 64 * GB, sizesGB: [32, 64, 128, 256], minBytes: MIN_EMMC_BYTES },
    windowsTargets: ['emmc'],
    // woa-rockchip's package has no row for this board. Its RK3588 rows (the TaishanPi 4M's), limited to the
    // devices this firmware's DSDT publishes: RKCP0D40 eMMC, RKCPFE2C SD card with its GPIO bank (RKCP3002),
    // ARMH0330 DMA and RKCP3003 I2S with the HDMI audio codec, RKCP0D21 USB 1.1, RKCP7410 GPU, and since
    // v1.1-woa.1 RKCP0381 and RKCP0981 video decoder, RKCP0D20 USB 2.0 and RKCP3588 NPU. The package's own build
    // ranges choose among them: rkcp0d20-ehci and rknpumcdm from 26100, rknpu-kmdf before.
    // Left out: rk3xi2c (no device sits on the buses, and the firmware itself uses the RTC's bus at runtime).
    driversFrom: { board: 'tspi4m', dirs: ['dwcsdhc', 'wp-dwcmshc', 'rk3xgpio', 'pl330dma', 'wp-rk3xi2sbus', 'wp-csaudiork3x', 'rkohci', 'maliwddm', 'vdpu383', 'rkcp0d20-ehci', 'rknpumcdm', 'rknpu-kmdf'] },
    tools: false,
    sdBoot: null,
    uncompressedWindows: { minBytes: 20 * 1024 ** 3 },
    hybrid: null,
    armbianSlot: false,
    maskromEntry: 'button',
    // Written over MaskROM only, as the other edk2-rk3588 board.
    compatible: [],
    smbios: [],
  },
];

/**
 * Any board with a chip whose loader the app has, for what needs to know no more than that: the Partitions page and an
 * update.img (shared/features.ts). Not in WOA_BOARDS, so nothing else meets them; woaBoard() finds them by their id.
 * The id is no BoardId in the lists by board: those have nothing for them, which is what every reader takes for "no".
 */
const anyBoard = (id: string, name: string, soc: WoaBoard['soc'], maskromPid: number, loader: string): WoaBoard => ({
  id: id as BoardId, name, soc, maskromPid, loader, other: true, npu: false, webflash: null, firmwareStorage: null, firmwareAsset: null,
  maskrom: {
    steps: [
      'With the power off, connect the USB port the board is flashed through to this computer. The maker\'s page says which one it is.',
      'Hold the MaskROM button, or short the board\'s MaskROM pads, and power it on. Let go after about three seconds.',
    ],
    note: 'The app knows the chip only, not which board it is. Connect only the one you want to write. If the board does not answer, unplug the power and try again: nothing has been written at that point.',
  },
  // Only for what is shown before the board is read; the size the board reports counts.
  emmc: { bytes: 64 * GB, sizesGB: [16, 32, 64, 128, 256, 512], minBytes: 1 * GB },
  windowsTargets: [], sdBoot: null, hybrid: null, armbianSlot: false, maskromEntry: 'button', compatible: [], smbios: [],
});
export const OTHER_BOARDS: WoaBoard[] = [
  anyBoard('other-rk3576', 'Other RK3576 board', 'RK3576', RK3576_MASKROM_PID, RK3576_LOADER),
  anyBoard('other-rk3588', 'Other RK3588 board', 'RK3588', 0x350b, 'rk3588_spl_loader.bin'),
  anyBoard('other-rk356x', 'Other RK3566 or RK3568 board', 'RK3566', 0x350a, 'rk356x_spl_loader.bin'),
];

/**
 * The boards of the group "More boards" (more-boards.ts, shared/features.ts more-boards), for their UEFI firmware, and for
 * Windows once the catalog opens it (windows-emmc and windows-drive by board). Not in
 * WOA_BOARDS, so nothing else meets them; woaBoard() finds them by their id, as OTHER_BOARDS. There is no picture and
 * no step of their own: which port and which button it is, the maker's page says.
 */
const moreBoard = (x: MoreBoard): WoaBoard => {
  const c = CHIPS[x.chip];
  return {
    id: x.id as BoardId, name: x.name, soc: c.soc, maskromPid: c.maskromPid, loader: c.loader, more: x, npu: x.npu, webflash: null, firmwareStorage: null, firmwareAsset: null,
    maskrom: {
      steps: [
        'With the power off, take the SD card out and connect the USB port the board is flashed through to this computer. The maker\'s page says which one it is.',
        'Hold the MaskROM button, or short the board\'s MaskROM pads, and power it on. Let go after about three seconds.',
      ],
      note: 'Connect only this board: the computer sees the chip, not which board it is. If the board does not answer, unplug the power and try again: nothing has been written at that point.',
    },
    otherUefi: { project: c.project, repo: c.repo, asset: `${x.id}_UEFI_Release_*.img`, layout: c.layout, assetExclude: ['-from-lba34'], device: x.id, listedAs: x.id },
    // `bytes` is only for what is shown before the board is read. The smallest size tells the eMMC from an SPI NOR
    // flash (16 or 32 MB), which the loader selects on a board without an eMMC.
    emmc: x.media.includes('emmc') ? { bytes: 64 * GB, sizesGB: [8, 16, 32, 64, 128, 256, 512], minBytes: 3 * GB } : null,
    // Windows as on the TaishanPi 4M: on the eMMC behind the firmware's partition, which "UEFI firmware, whole image"
    // writes (a board that starts the same firmware from its SPI flash needs it too: that is what the install checks), or
    // on the NVMe drive from an SD card, started by the firmware wherever that is.
    windowsTargets: [...(x.media.includes('emmc') ? ['emmc' as const] : []), ...(x.media.includes('sd') ? ['board-nvme' as const] : [])],
    // Which PCIe root complex the slot is on is not known: the one NVMe drive WinPE sees, and with two it stops.
    ...(x.media.includes('sd') ? { boardNvme: { locationPrefix: 'PCIROOT(', rootComplex: 'any' } } : {}),
    driversFrom: { board: c.drivers }, minBuild: c.minBuild, tools: false, uncompressedWindows: { minBytes: 20 * 1024 ** 3 },
    sdBoot: x.media.includes('sd') ? 'flash-empty' : null, hybrid: null, armbianSlot: false, maskromEntry: 'button', compatible: [], smbios: [],
  };
};
export const MORE_BOARDS: WoaBoard[] = MORE_BOARD_LIST.map(moreBoard);

/** A board nobody knows may have no eMMC at all: then the loader selects a small SPI flash, or nothing. */
export function otherStorageProblem(b: WoaBoard, bytes: number | null): string | null {
  if (!b.other || (bytes !== null && bytes >= b.emmc!.minBytes)) return null;
  return `The board has no eMMC the loader can use${bytes === null ? '' : ` (it reports a storage of ${bytes} bytes)`}. Nothing was written.`;
}

/** The MaskROM steps of a board: edk2-webflash's, or the board's own. */
export function maskromSteps(b: WoaBoard): { steps: string[]; note?: string } {
  if (b.maskrom) return b.maskrom;
  if (b.webflash) return { steps: b.webflash.maskrom, ...(b.webflash.maskromNote ? { note: b.webflash.maskromNote } : {}) };
  return { steps: [] };
}

/** Windows can be installed on this board (boards.ts windowsTargets). */
export function hasWindows(b: WoaBoard): boolean {
  return b.windowsTargets.length > 0;
}

/** The board has edk2-rk3576 UEFI firmware, and with it the firmware tasks and the UEFI settings. */
export function hasUefi(b: WoaBoard): boolean {
  return b.firmwareStorage !== null;
}

/** The app writes UEFI firmware for this board: edk2-rk3576's, or another project's (otherUefi). */
export function writesUefi(b: WoaBoard): boolean {
  return hasUefi(b) || !!b.otherUefi;
}

export function woaBoard(id: string): WoaBoard | undefined {
  return [WOA_BOARDS, OTHER_BOARDS, MORE_BOARDS].flat().find((b) => b.id === id);
}

/**
 * On an SPI NOR board, the firmware without the saved UEFI settings: the same
 * image file as "UEFI firmware", sectors 0..nvdataLba-1 of it, written from
 * sector 0. edk2-webflash has no such choice (it rewrites the whole flash);
 * the sectors are those of flash-keep-nv.sh "rock4d" used on the board.
 */
function spiKeepTarget(b: WoaBoard): WebflashTarget | null {
  const whole = b.webflash?.targets.find((t) => t.id === 'uefi');
  if (!b.spi || !whole) return null;
  const end = b.spi.nvdataLba * 512;
  return {
    id: 'uefi-keep', label: 'UEFI firmware, keep the settings', image: whole.image, file: whole.file, lba: 0, slice: [0, end],
    note: 'For a board that already runs this firmware. Only the firmware is written; the saved UEFI settings stay.',
    erases: `Sectors 0 to ${b.spi.nvdataLba - 1} of the SPI NOR flash (partition table, SPL and firmware) are rewritten. `
      + `The saved UEFI settings, from sector ${b.spi.nvdataLba} (0x${end.toString(16).toUpperCase()}) to the end, are not written. Disks are not touched.`,
    done: 'The board restarts into the new firmware, with its settings.',
  };
}

/**
 * The firmware choices of a board with UEFI firmware from another project (otherUefi): the whole image,
 * or its two partitions only (rk356x-uefi.ts, which takes the sectors from the image and the board).
 */
function otherUefiTargets(b: WoaBoard): WebflashTarget[] {
  if (!b.otherUefi || (b.more && !b.emmc)) return [];
  // edk2-rk3588 (TaishanPi 4M, Orange Pi 5 Pro): the whole image from sector 0, or everything but its partition table from
  // sector 34 (rk3588-uefi.ts, which takes the sectors from the image and checks the board's table).
  if (b.otherUefi.layout === 'rk3588') {
    return [
      {
        id: 'uefi', label: 'UEFI firmware, whole image', lba: 0,
        note: `For the first installation, or an eMMC you want to start again.${b.more ? ' If the board has a boot loader in an SPI flash, that one starts before the eMMC.' : ''}`,
        erases: `The partition table and the firmware, up to about the first 7 MiB of the eMMC, are replaced. The system on the eMMC is lost, including the factory system, Armbian or Windows. The saved UEFI settings, past the image, are not written.${b.more ? ' The first 16 MiB are saved on this computer before.' : ''}`,
        done: 'The board restarts into UEFI from the eMMC.',
      },
      {
        id: 'uefi-keep', label: 'UEFI firmware, keep the partition table', lba: 34,
        note: 'For an eMMC that already has this firmware, with or without a system. Only the firmware is written.',
        erases: 'The firmware is rewritten from sector 34 to the end of the image. The partition table, the systems on the eMMC and the saved UEFI settings stay. Only on an eMMC set up with the whole image before.',
        done: 'The board restarts into the new firmware.',
      },
    ];
  }
  return [
    {
      id: 'uefi', label: 'UEFI firmware, whole image', lba: 0,
      note: 'For the first installation, or an eMMC you want to start again.',
      erases: 'The partition table and the first 16 MiB of the eMMC are replaced, and the saved UEFI settings are reset. The system on the eMMC is lost, including the factory system or Armbian.',
      done: 'The board restarts into UEFI from the eMMC.',
    },
    {
      id: 'uefi-keep', label: 'UEFI firmware, keep the partitions', lba: 64,
      note: 'For an eMMC that already has this firmware. Only the firmware is written.',
      erases: 'The firmware\'s two partitions (sectors 64 to 30719) are rewritten. The partition table, the other partitions and the saved UEFI settings stay. Only on an eMMC set up with the whole image before.',
      done: 'The board restarts into the new firmware.',
    },
  ];
}

/** The firmware choices of a board, from edk2-webflash, without U-Boot (Windows needs UEFI). */
export function firmwareTargets(b: WoaBoard): WebflashTarget[] {
  if (b.otherUefi) return otherUefiTargets(b);
  const out = (b.webflash?.targets ?? []).filter((t) => t.id === 'uefi' || t.id === 'uefi-keep');
  const keep = out.some((t) => t.id === 'uefi-keep') ? null : spiKeepTarget(b);
  return keep ? [...out, keep] : out;
}

/** The board a device tree compatible list or an SMBIOS product name names, if any. */
export function boardFromIds(compatible: string[], smbiosProduct: string | null): WoaBoard | null {
  for (const b of WOA_BOARDS) {
    if (compatible.some((c) => b.compatible.includes(c))) return b;
  }
  if (smbiosProduct) {
    const p = smbiosProduct.trim().toLowerCase();
    for (const b of WOA_BOARDS) if (b.smbios.some((s) => s.toLowerCase() === p)) return b;
  }
  return null;
}
