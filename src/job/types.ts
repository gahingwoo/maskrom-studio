// The job as a person or an assistant chooses it, and what the app knows
// while it is chosen. Everything src/job answers comes from these two and
// nothing else: no React, no window, no network.

import type { ArmbianChoice, BoardHereInfo, DriverFolder, FactoryChoice, FirmwareChoice, Releases, UpgradeImage, WindowsChoice } from '../shared/ipc';
import type { TestMode } from '../shared/maskrom-host';
import type { Target } from '../shared/targets';
import type { ArmbianOffer } from '../woa/armbian-restore';
import type { ArmbianTarget } from '../woa/armbian-alone';
import type { BoardId, WindowsTarget } from '../woa/boards';
import type { HybridDefault } from '../woa/boot-choice';
import type { Account } from '../woa/setup-files';
import type { TrimOptions } from '../woa/trim';
import type { SettingOption } from '../woa/uefi-settings';
import type { RestUse } from '../woa/windows-layout';

export type Task = 'windows' | 'uefi' | 'uefi-keep' | 'upgrade' | 'uefi-sd' | 'stick' | 'armbian' | 'factory' | 'factory-card' | 'settings' | 'partitions' | 'usb-drive' | 'add-armbian';
/** How much the steps show: Simple mode, or Advanced mode. The steps and their rules are the same. */
export type Mode = 'simple' | 'advanced';
export type StepId = 'board' | 'task' | 'file' | 'storage' | 'options' | 'connect' | 'confirm' | 'progress';

export interface Choices {
  mode: Mode;
  board: BoardId | null;
  /** The app runs on the board itself, or the board is on the USB cable. */
  via: 'maskrom' | 'here';
  task: Task | null;

  // The file.
  windows: WindowsChoice | null;
  /** The edition's index in it. */
  edition: number | null;
  factory: FactoryChoice | null;
  upgrade: UpgradeImage | null;
  upgradeFrom: 'release' | 'file';
  /** The UEFI image from a file, for a board whose image no release has yet (boards.ts otherUefi.fromFile). */
  firmwareFile: FirmwareChoice | null;
  /** Armbian alone: the image, and whether the UEFI firmware is kept to start it. */
  armbian: string | null;
  /** The image (its id) of which the person said that it is for this board, though its name says another. */
  otherBoardOk: string | null;
  armbianBoot: 'keep' | 'replace';

  // The storage.
  dest: WindowsTarget;
  armbianTo: ArmbianTarget;
  /** The drive Windows goes onto, the card for Armbian beside it, and the one drive every other task writes. */
  disk: string | null;
  sdDrive: string | null;
  drive: string | null;

  // Armbian beside Windows.
  withArmbian: boolean;
  hybridImage: string | null;
  hybridDefault: HybridDefault | null;
  /** As typed: Armbian's share of a shared eMMC in GB, and the seconds the firmware's list of systems shows. */
  armbianGb: string;
  pickerSecs: string;

  // The options of a Windows install.
  method: 'stage' | 'host';
  skipSetup: boolean;
  account: Account;
  password2: string;
  ssh: boolean;
  sshKey: string;
  layout: 'whole' | 'custom';
  winGb: string;
  rest: RestUse;
  dataLabel: string;
  linuxGb: string;
  trim: TrimOptions;
  /** Windows' first setup does not look for updates (oobe-updates.ts): a switch in Advanced mode, always so in Simple mode. */
  skipUpdates: boolean;
  tools: boolean;
  charsiu: boolean;
  ehci: boolean;
  /** A folder of extra drivers, the release the driver package comes from (null: the default), optional drivers of it. */
  drivers: DriverFolder | null;
  driverRelease: string | null;
  optionalDrivers: string[];

  // The firmware.
  freshFirmware: boolean;
  freshKeepSettings: boolean;
  keepSettings: boolean;
  /** UEFI settings written with it: option id to value. */
  settings: Record<string, number>;

  /** The task "usb-drive": the person may change what is on the storage. */
  driveChanges: boolean;
  /** How a board's eMMC is written: through the firmware's USB disk mode where there is one, or only over MaskROM. For this run of the app: each start begins with "auto". */
  writeWay: 'auto' | 'maskrom';
  /** The board shows its storage as a USB disk already. */
  usbShown: boolean;
  /** Only the first 32 MiB of what is written are read back, for this one job (the command line's --no-check); the setting is World.checkWrites. */
  skipCheck: boolean;
  /** The box at the end: what is erased was read. */
  understood: boolean;
}

export interface World {
  platform: string;
  /** Windows: the way to a board there; null where there is none (elsewhere, and on Windows on Arm). */
  rockusb: { test: TestMode } | null;
  usbDiskTest: boolean;
  releases: Releases | null;
  here: BoardHereInfo | null;
  /** The release's settings list for the board; null until it was read. */
  settings: { options: SettingOption[] | null; why: string | null; tag: string | null; firmwareVersion: string | null } | null;
  /** What Armbian publishes for the board, and what is known of its images by their id. */
  offers: ArmbianOffer[];
  images: Record<string, ArmbianChoice>;
  drives: Target[];
  /** The setting "Check what was written"; left out: on. */
  checkWrites?: boolean;
}

/** Before any list was read. Where the MaskROM part works (Linux, macOS) says nothing about this computer. */
export const NOTHING_KNOWN: World = {
  platform: 'linux', rockusb: null, usbDiskTest: false, releases: null, here: null, settings: null, offers: [], images: {}, drives: [],
};
