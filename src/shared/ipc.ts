// What the preload script exposes to the page as window.imager.
import type { DriveNow, Ejected } from '../main/usb-drive';
import type { InstallAudit } from '../woa/install-audit';
import type { FeatureGate } from './features';
import type { MaskromFunction, TestMode } from './maskrom-host';
import type { ListFault } from '../woa/release-source';
import type { DriveId } from './drive-id';
import type { HiddenDrive, Target } from './targets';
import type { UpdateCheck, UpdateResult } from './update';
import type { BoardId, DriveTarget, WindowsTarget } from '../woa/boards';
import type { WinpeKind } from '../woa/winpe-image';
import type { HybridFault } from '../woa/armbian-hybrid';
import type { ArmbianOffer } from '../woa/armbian-restore';
import type { Extent } from '../woa/udf';
import type { SetupOptions } from '../woa/setup-files';
import type { CacheInfo, ClearResult } from '../main/cache';
import type { ReleaseFeatures } from '../woa/firmware-features';
import type { Soc, WindowsVersion } from './windows-version';
import type { DriverRelease } from './driver-releases';
import type { AiState, PageAnswer, PageRequest } from '../main/ai-server';
import type { LauncherInfo } from '../main/ai-install';
import type { ClientEntry, ClientId } from '../main/ai-clients';
import type { Lines, Port, SerialState } from './serial';
import type { KeyName } from './serial-send';
import type { Held } from '../main/resources';

export type JobProgress = {
  stage: 'download' | 'check' | 'decompress' | 'write' | 'verify';
  bytes: number;
  total: number;
  speed?: number;
  /** A line of text instead of a byte count (the Windows host build's steps). */
  note?: string;
  /** Read back: the first 32 MiB are compared, the rest may be skipped (skipCheck). */
  skippable?: true;
};

/** `audit`: a Windows install, what goes in and what is left out (woa/install-audit.ts). */
export type JobResult = { ok: true; sha256: string; audit?: InstallAudit; /** Only the first 32 MiB were read back. */ skipped?: true } | { ok: false; reason: string; detail?: string };

/** A release's settings section for one board, as FEATURES.json has it; section undefined when it has none. */
export interface SettingsSchema { tag: string | null; firmwareVersion: string | null; section?: unknown }

/** The latest edk2-rk3576 and woa-rk3576 releases, as far as they could be read. */
/** What the page knows of main/settings.ts. */
export interface AppSettings {
  updateCheck: boolean; appChannel: 'stable' | 'prerelease' | 'ci'; firmwareChannel: 'stable' | 'prerelease' | 'ci'; resetAfterMaskrom: boolean; /** What was written is read back whole; false: only the first 32 MiB. */ checkWrites: boolean; uiMode: 'simple' | 'advanced';
  /** When the last check for a new version was made, ms since the epoch; 0: never. */
  lastUpdateCheck: number;
}

export interface Releases {
  firmware: { tag: string; url: string | null; boards: Partial<Record<BoardId, { file: string; size: number }>>; sdcard: Partial<Record<BoardId, { file: string; size: number }>>;
    /** What each board's image supports (firmware-features.ts), without the settings section. */
    features: ReleaseFeatures; tier: ReleaseTier } | null;
  winpe: { tag: string; url: string | null; file: string; size: number; tier: ReleaseTier; tools: { file: string; size: number; everyBoard: boolean } | null;
    /** The WinPE that installs on an RK3588 with an NVMe drive in it (woa/winpe-image.ts); null: the release has none. */
    rk3588?: { file: string; size: number } | null;
    /** The RK3576 Windows driver package of the release; null: the release has none, the WinPE's drivers are installed. */
    drivers?: { file: string; size: number } | null } | null;
  /** Charsiu Desktop's Windows installer (charsiu-desktop.ts: its stable release's, else the pin); null: not offered. */
  charsiu?: { tag: string; file: string; size: number } | null;
  /** The woa-rk3576 releases with a driver package, newest first (driver-releases.ts); empty when they could not be listed. */
  driverReleases?: DriverRelease[];
  /** UEFI firmware from other projects (WoaBoard.otherUefi), by board: the newest release with the board's image. */
  boardUefi?: Partial<Record<BoardId, { project: string; tag: string; url: string | null; file: string; size: number;
    /** It can start Armbian from the eMMC once (its FEATURES.json); null or left out: it does not say. */
    armbianOnce?: boolean | null;
    /** There is a FEATURES.json, and it could not be read. */
    unread?: true }>>;
  /** A Windows install needs a driver package (always, but for the made-up releases of the tests). */
  driversNeeded?: boolean;
  problems: string[];
  /** What the catalog switches on and off, for shared/features.ts feature(). */
  gate: FeatureGate;
  /** Whether each list is GitHub's, a saved copy, or missing: "not loaded" is never "not supported". */
  lists: { firmware: ListState; winpe: ListState;
    /** UEFI firmware from other projects, by board. */
    uefi: Partial<Record<BoardId, ListState>> };
}

/** `saved`: when the copy in use was made; null: GitHub answered. `failed`: there is nothing to use. */
export interface ListState { failed: boolean; saved: string | null; fault: ListFault | null }

export interface ExtraFile { path: string; url: string; size: number }

/** What goes onto the staging volume besides the image (prepareExtras). */
/**
 * boardId: the driver package's list for that board; build: which Windows it is for (Windows 10 lists below 22000);
 * driverTag: the woa-rk3576 release whose package is used (default: the WinPE release's).
 */
export interface ExtrasWanted {
  /** Only downloaded and checked: no files in the answer. */
  check?: boolean;
  ssh: boolean; drivers: string | null; chrome?: boolean; rkTools?: boolean; charsiu?: boolean; boardId?: BoardId; build?: number; driverTag?: string;
  /** Optional drivers of the package to add (Advanced mode only; driver-package.ts selectPackage). */
  optional?: string[];
  /** Download worproject's usbehci_nointerlocked for this board and build, and add it (third-party-drivers.ts); only taken where ehciNeeded. */
  ehci?: { boardId: BoardId; build: number };
  /** Where Windows goes: Windows 10 on an NVMe drive needs rk3xnvme in the package. */
  target?: WindowsTarget;
  /** This job turns SDIO Wi-Fi on in the board's UEFI settings (sdio-wifi.ts). */
  wifiSetting?: boolean;
}

/** Which tier a release came from: asked for, used (CI falls back to Prerelease where there is no CI release), its label and commit. */
export interface ReleaseTier { asked: 'stable' | 'prerelease' | 'ci'; used: 'stable' | 'prerelease' | 'ci'; label: string; commit: string | null }

/** A file the main process serves to the Maskrom worker (app://local/file/<token>). */
export interface Served {
  token: string;
  url: string;
  size: number;
  name: string;
}

export interface EditionInfo {
  index: number;
  name: string;
  /** The image's EDITIONID ("Professional"), the same in every language; absent or '' when the image does not say. */
  editionId?: string;
  /** The build it is once installed; `sure` is false when it could be another release of the same base (main/windows-image.ts). */
  build: number | null;
  sure: boolean;
  spBuild: number | null;
  /** "ARM64", "x64", "x86". */
  archName: string;
  /** "Windows 11 23H2", or null for a preview build. */
  release: string | null;
  /** The release, when this app installs it (shared/windows-version.ts): which family, KMDF, WiFiCx; null when refused. */
  version: WindowsVersion | null;
  languages: string[];
  refuse: string | null;
  /** The check behind refuse, for the page's own language (wim.ts checkEdition). */
  check: { level: 'ok' | 'refuse'; code: string; vars: Record<string, string> };
  totalBytes: number;
}

/** A UEFI image chosen from a file (firmware-file.ts). */
export interface FirmwareChoice { file: string; size: number; sha256: string }

/** The Windows image the user chose, as read on this computer. */
export interface WindowsChoice {
  token: string;
  fileName: string;
  container: 'iso' | 'wim' | 'esd';
  imageName: 'install.wim' | 'install.esd';
  imageSize: number;
  fileSize: number;
  extents: Extent[] | null;
  /** What an ISO's efi\boot folder holds; null for a .wim or .esd, or an ISO without one. */
  boot: { arm64: boolean; x64: boolean; x86: boolean } | null;
  /** Why the whole image is refused (an x64 ISO), or null. */
  refuse: string | null;
  editions: EditionInfo[];
  /** The SoC the editions were checked for (the chosen board's): 24H2 and later only on one with ARMv8.1. */
  soc: Soc;
  /** Named by an assistant or the command line and not picked by the person: `asked` as it was named, `path` the file it leads to. */
  named?: { asked: string; path: string; by: string };
}

/** One Armbian image of the board (an offer of the index), as its .sha, .asc, file name and .xz index say. */
export interface ArmbianChoice {
  /** The offer: "Resolute_vendor_gnome". */
  id: string;
  branch: string;
  file: string;
  /** Compressed (.img.xz) size. */
  size: number;
  version: string;
  kernel: string;
  distro: string;
  variant: string;
  /** Date of Armbian's signature. */
  signed: string | null;
  desktop: boolean;
  /** The decompressed image; null when the download server would not say (then checked after the download). */
  imageBytes: number | null;
  /** The smallest disk it is written to. */
  minBytes: number | null;
  /** A file of this computer, not one of the list. What its name does not tell (version, kernel, distro, variant) is empty then. */
  local?: LocalImage;
  /** From a pre-release of Armbian (woa/armbian-prerelease.ts); `signed`: it has Armbian's signature. Without one it is checked with GitHub's SHA-256 only. */
  prerelease?: { signed: boolean };
}

/** What is known of an Armbian image the person has (main/local-armbian.ts). */
export interface LocalImage {
  /** How it was checked: Armbian's own SHA-256 and signature, the .asc or the .sha beside it, or nothing to check it with. */
  checked: 'armbian' | 'signature' | 'sum' | null;
  /** Another board its name clearly names, or null. */
  otherBoard: string | null;
  /** What it lacks to go beside Windows on one eMMC or to be started by a UEFI firmware that stays there, and to be started by it from a card. */
  faults: { parts: HybridFault | null; card: HybridFault | null };
  /** Named by an assistant or the command line: `asked` as it was named, `path` the file it leads to. */
  named?: { asked: string; path: string; by: string };
}
/** An image id that stands for a file of this computer. */
export const isLocalImage = (id: string | null | undefined): boolean => !!id?.startsWith('local:');

/** Writing to an SD card or USB drive of this computer instead of the board's eMMC. `drive`, here and below: which one the page showed (Target.id). */
export type DriveWriteRequest =
  | { kind: 'armbian'; board: BoardId; id: string; device: string; drive: DriveId | null }
  | { kind: 'uefi-sd'; board: BoardId; device: string; drive: DriveId | null }
  /** A chosen update.img (pickFactory's token) as a card that starts the maker's system. */
  | { kind: 'factory-card'; board: BoardId; token: string; device: string; drive: DriveId | null };

/** A factory update.img the user chose, as read on this computer. */
export interface FactoryChoice {
  token: string;
  fileName: string;
  size: number;
  chip: string;
  loaderChip: string | null;
  model: string;
  manufacturer: string;
  version: string;
  released: string;
  hasMd5: boolean;
  partitions: Array<{ name: string; lba: number | null; bytes: number; sparse: boolean }>;
  /** Why it cannot be written to this board (or to a card for it), or null. */
  refuse: string | null;
  /** The smallest SD card it fits on. */
  cardBytes: number;
}

/** A firmware image ready for an upgrade: served to the worker, with what it says it is. */
export interface UpgradeImage {
  served: Served;
  /** Where it came from: "edk2-rk3576 0.4.1" or the file name. */
  origin: string;
  version: string | null;
  dt: string;
  nvdataLba: number;
  nvdataSectors: number;
}

/** A file chosen to be written to a partition (main/partition-files.ts). */
export interface PartitionFile {
  token: string;
  name: string;
  size: number;
  /** Its first 68 KiB, for what the page says about it. */
  head: Uint8Array;
  /** It matches the .sha256 file beside it; false: there is none. */
  checked: boolean;
}

/** One of several files for the Partitions page that could not be taken, and why. */
export interface PartitionFileFault { name: string; error: string }
/** A file written with others the last time, offered again: its name, the partition it went to, and whether it is still there. */
export interface LastPartitionFile { name: string; part: string; there: boolean }

export interface DriverFolder { token: string; name: string; files: number; bytes: number; infs: number }

export interface BoardHereInfo {
  rk3576: boolean;
  boardId: BoardId | null;
  boardName: string | null;
  compatible: string[];
  smbiosProduct: string | null;
  emmc: { device: string; bytes: number; model: string; mounts: string[]; id: DriveId | null } | null;
  emmcRefusal: string | null;
  mtd: Array<{ device: string; name: string; bytes: number }>;
  noMtdHelp: string;
}

/** A staged install or a host build onto an SD card or NVMe drive attached to this PC. */
export interface HostBuildRequest {
  /** board-nvme only staged (stage-disk): a host build never makes an SD card that installs onto the board. */
  target: 'emmc' | 'sd' | 'nvme';
  boardId: BoardId;
  /** sd, nvme: the drive (drivelist device). */
  device?: string;
  drive?: DriveId | null;
  windowsToken: string;
  index: number;
  setup: SetupOptions;
  drivers: string | null;
  /** This job turns SDIO Wi-Fi on in the board's UEFI settings (sdio-wifi.ts). */
  wifiSetting?: boolean;
  /** The woa-rk3576 release whose driver package is used (default: the WinPE release's). */
  driverTag?: string;
}

/** `missing`: what host-build.cmd says it left out (stage-scripts.ts %LEFT%), in its words. */
export type HostBuildResult = { ok: true; vhd?: Served; audit?: InstallAudit; missing?: string[] } | { ok: false; reason: string; detail?: string };

export type BoardJobRequest =
  | { kind: 'stage-disk'; wifiSetting?: boolean; target: DriveTarget; boardId: BoardId; device: string; drive: DriveId | null; windowsToken: string; index: number; setup: SetupOptions; drivers: string | null; driverTag?: string }
  | { kind: 'stage'; boardId: BoardId; device: string; drive: DriveId | null; windowsToken: string; index: number; setup: SetupOptions; drivers: string | null; driverTag?: string }
  | { kind: 'firmware'; boardId: BoardId; device: string; drive: DriveId | null; targetId: string }
  | { kind: 'spinor'; boardId: BoardId; device: string; targetId?: string };

/** Control by an AI assistant or the command line (docs/dev/ai-control.md). */
export type AiInfo = AiState & { launcher: LauncherInfo; /** The rules for an assistant, to copy (resources/assistant/SKILL.md). */ skill?: string };
/** What an assistant should know of this computer before it promises anything. */
export interface ComputerFacts {
  /** "Windows arm64", "macOS arm64", "Linux x64": the processor's own kind, also when the app runs translated. */
  words: string;
  windowsOnArm: boolean;
  /** Free space where the app keeps its downloads; null when it cannot be told. */
  freeBytes: number | null;
  /** The address of the app's own release lists answers. */
  online: boolean;
}

export interface AiApi {
  computer(): Promise<ComputerFacts>;
  /** The assistants whose settings the app can write, and whether it has. */
  clients(): Promise<ClientEntry[]>;
  addToClient(id: ClientId): Promise<boolean>;
  state(): Promise<AiInfo>;
  /** Only the switch in Settings and the Stop button call these. */
  set(on: boolean): Promise<AiInfo | { error: string }>;
  /** The person's answer to "Allow", for the program shown (AiState.asks.key). */
  allow(key: string, yes: boolean): Promise<void>;
  /** Whether the file at a path a program named can be a Windows ISO or an Armbian image at all (main/named-file.ts); asked before the person is. */
  canBe(kind: 'iso' | 'armbian', path: string): Promise<boolean>;
  /** The Windows ISO at a path an allowed program named (main/iso-path.ts); `by`: its name. */
  windowsAt(path: string, soc: Soc, by: string): Promise<WindowsChoice | { error: string }>;
  /** Whether that file is still the one that was read; with a path, also whether the path leads to it. */
  windowsSame(token: string, path?: string): Promise<boolean>;
  /** The same for an Armbian image on this computer. */
  armbianAt(path: string, board: BoardId, by: string): Promise<ArmbianChoice | { error: string }>;
  armbianSame(id: string, path?: string): Promise<boolean>;
  onState(cb: (s: AiState) => void): () => void;
  /** The page answers each request once. */
  onRequest(cb: (n: number, req: PageRequest) => void): () => void;
  reply(n: number, answer: PageAnswer): void;
  /** Marks the app in the taskbar; the window is never raised or focused under the person's hands. */
  attention(): void;
  /** The page's language: the server's own answers use it too. */
  setLang(lang: string): void;
}

/** The command "maskrom-studio" in a terminal (main/cli-install.ts). */
export interface CommandLine {
  /** How this copy of the app is installed, as far as the command cares. */
  way: 'windows' | 'portable' | 'mac' | 'brew' | 'package' | 'appimage';
  /** `new-terminal`: installed, but the folder is not on the PATH this app was started with. */
  state: 'installed' | 'new-terminal' | 'off';
  /** The script itself: works by its full path, installed or not. */
  path: string;
  /** What the button makes or removes: the entry in the PATH, or the link. Null when there is no button. */
  place: string | null;
  /** The first command, ready to copy. */
  first: string;
  /** Why the button cannot do it: something else has the name, or the app is not in its final place. */
  stop: 'taken' | 'move' | null;
  /** macOS: what the button does, as a line for a terminal, for when the folder is not the person's. */
  terminal?: { on: string; off: string };
}
export interface CommandLineApi {
  state(): Promise<CommandLine | null>;
  /** The person's click on Install or Remove. `error`: `terminal` (it needs the person's rights: show CommandLine.terminal), or the system's own words. */
  set(on: boolean): Promise<{ now: CommandLine | null; error: string | null }>;
}

/** The boot log (main/serial.ts). Everything here is the person's own click or typing. */
export interface SerialApi {
  get(): Promise<{ state: SerialState; log: Lines }>;
  ports(): Promise<Port[]>;
  /** `dtr`: for adapters that pass nothing on without it (Windows; elsewhere the system switches it on). */
  open(id: string, speed: number, dtr?: boolean, anyway?: boolean): Promise<void>;
  close(): Promise<void>;
  clear(): Promise<void>;
  save(): Promise<{ path: string } | { error: string } | null>;
  refuse(key: string): Promise<void>;
  allowRead(key: string, yes: boolean): Promise<void>;
  /** The person's own line, or a key. `hide`: a password; it is neither shown nor kept. An error in English, or null. */
  type(what: { text?: string; key?: KeyName; enter?: boolean; hide?: boolean }): Promise<string | null>;
  /** The answer to "may it send". `free`: only dangerous lines are asked for. */
  allowSend(key: string, yes: boolean, free: boolean): Promise<void>;
  /** The answer to one line, by the id of the question. */
  allowLine(id: string, yes: boolean, free: boolean): Promise<void>;
  /** Nobody but the person sends any more, at once. */
  stopSend(): Promise<void>;
  onState(cb: (s: SerialState) => void): () => void;
  onLines(cb: (l: Lines) => void): () => void;
}

export interface ImagerApi {
  platform: string;
  version: string;
  /** The app's data folder (settings, caches, the settings backups). */
  dataDir: string;
  /** The PC's region setting (app.getSystemLocale(), such as en-NZ): the language preselected for Windows. */
  systemLocale?: string;
  /** The PC's IANA time zone (such as Pacific/Auckland): the time zone preselected for Windows. */
  timeZone?: string;
  /** Unpackaged builds, screenshots only: the Maskrom worker script to use instead of woa-worker.js. */
  testWorker?: string;
  /** Windows x64: boards are reached through Rockchip's Rockusb driver (src/rockusb). `test`: the test mode (maskrom-host.ts), or null. */
  rockusb?: { test: TestMode; blockSectors: number };
  /** Developers' test (MASKROM_STUDIO_USB_DISK_TEST=1): USB disk mode is offered on every board. */
  usbDiskTest?: boolean;
  releases(force?: boolean): Promise<Releases>;
  /** Download the board's firmware from the release, checked, and serve it to the Maskrom worker. */
  prepareFirmware(board: BoardId, fromFile?: boolean): Promise<Served | { error: string }>;
  /** Choose the board's UEFI image from a file (.img, or the .zip of a CI build), checked for this board and kept for prepareFirmware(board, true). */
  pickFirmware(board: BoardId, file?: File): Promise<FirmwareChoice | { error: string } | null>;
  /** Download and decompress the WinPE image from the release, and serve it. */
  prepareWinpe(kind?: WinpeKind): Promise<Served | { error: string }>;
  /**
   * Choose the Windows ISO, WIM or ESD (dialog), and read its editions. Here and below, `file` is one that was dropped on
   * the window: it is taken instead of the dialog, with the same checks (main/chosen-file.ts).
   */
  pickWindows(soc?: Soc, file?: File): Promise<WindowsChoice | { error: string } | null>;
  /** Read the whole image once for its SHA-256, which the board checks again. */
  hashWindows(token: string): Promise<{ sha256: string } | { error: string }>;
  /** What Armbian publishes for the board (its image index). */
  listArmbian(board: BoardId): Promise<{ offers: ArmbianOffer[] } | { error: string }>;
  /** One of those images: name, kernel, date, sizes (only its .sha, .asc and the end of the file are downloaded). */
  findArmbian(board: BoardId, id: string): Promise<ArmbianChoice | { error: string }>;
  /** Choose an Armbian image on this computer (dialog), read and checked; null when none was chosen. Its id works as one of the list. */
  pickArmbian(board: BoardId, file?: File): Promise<ArmbianChoice | { error: string } | null>;
  /** Download it, check SHA-256 and signature, decompress it, and serve it. */
  prepareArmbian(board: BoardId, id: string): Promise<Served | { error: string }>;
  /** Write Armbian or the SD card firmware to a drive of this computer (download, check, write, read back). */
  writeDrive(req: DriveWriteRequest): Promise<JobResult>;
  /** Choose a factory update.img (dialog) and read it, checked for the board's eMMC or for a card. */
  pickFactory(board: BoardId, to: 'emmc' | 'card', file?: File): Promise<FactoryChoice | { error: string } | null>;
  /** Check its MD5 and serve it. */
  prepareFactory(token: string): Promise<Served | { error: string }>;
  /** The firmware for an upgrade: the latest release's eMMC image (downloaded, checked) or a file chosen here; read and checked for this board. */
  prepareUpgrade(board: BoardId, from: 'release' | 'file', file?: File): Promise<UpgradeImage | { error: string } | null>;
  /** Keep a copy of the board's UEFI settings (nvdata) on this computer; returns its path. */
  saveNvdata(board: BoardId, data: Uint8Array): Promise<{ path: string } | { error: string }>;
  /** Keep what a write is about to replace (partition table, UEFI settings) in a folder of its own; returns the folder. */
  /** Open a new GitHub issue for what went wrong (scrubbed in the main process). */
  reportProblem(f: { board?: string | null; mode?: string; task?: string | null; step?: string | null; error?: string | null; detail?: string | null; log?: string[] }): Promise<void>;
  /** Save the whole log, scrubbed, to a file the user picks. */
  saveLog(f: { board?: string | null; mode?: string; task?: string | null; step?: string | null; error?: string | null; detail?: string | null; result?: string | null; steps?: string[]; took?: string | null; log?: string[] }): Promise<{ path: string } | { error: string } | null>;
  saveBeforeWrite(board: BoardId, files: Array<{ name: string; data: Uint8Array }>, notes: string[]): Promise<{ path: string } | { error: string }>;
  /** The release's settings section for a board (FEATURES.json, uefi-settings.ts reads it), with the firmware version it was made for. */
  settingsSchema(board: BoardId): Promise<SettingsSchema>;
  /** Choose a copy of a board's UEFI settings saved before (nvdata-*.bin, or a whole SPI NOR copy) to write back. */
  pickSettingsBackup(): Promise<{ name: string; data: Uint8Array } | { error: string } | null>;
  /** The Partitions page: choose a file to write (with a .sha256 beside it, it is checked). */
  /** The page "Repair Windows" is open: until it is not, the desktop is asked not to mount new disks. */
  repairOpen(on: boolean): void;
  /** "Repair Windows": keeps the originals of a change on the computer; the folder, or why not. */
  repairKeep(board: BoardId, files: Array<{ name: string; data: Uint8Array }>, notes: string[]): Promise<{ path: string } | { error: string }>;
  /** A kept copy (change.undo) or a public SSH key the person picks; null when the dialog was closed. */
  /** "Update drivers": the package an install would take for this board and Windows build. */
  repairNewest(board: BoardId, build?: number): Promise<{ label: string; size: number } | { error: string }>;
  /** That package, or one chosen from this computer, checked whole. Null: nothing was chosen, or it was cancelled. */
  repairPackage(from: 'release' | 'file', board: BoardId, build?: number): Promise<{ label: string; zip: Uint8Array } | { error: string } | null>;
  repairPick(what: 'copy' | 'key'): Promise<{ data: Uint8Array } | { error: string } | null>;
  pickPartitionFile(file?: File): Promise<PartitionFile | { error: string } | null>;
  /** Several files at once, each checked as a single one is; null when the dialog was closed. */
  pickPartitionFiles(files?: File[]): Promise<Array<PartitionFile | PartitionFileFault> | { error: string } | null>;
  /** The files written together the last time on this board. Only named; nothing is read before the next one. */
  lastPartitionFiles(board: BoardId): Promise<LastPartitionFile[]>;
  /** Takes them again, each looked at and checked anew. */
  takeLastPartitionFiles(board: BoardId): Promise<Array<(PartitionFile | PartitionFileFault) & { part: string }> | { error: string }>;
  /** Keeps where these chosen files are, for the next start; an empty list forgets them. */
  keepPartitionFiles(board: BoardId, files: Array<{ token: string; part: string }>): Promise<void>;
  servePartitionFile(token: string): Promise<Served | { error: string }>;
  /** Choose a partition table: a saved GPT or a parameter.txt, of at most 1 MiB. */
  pickTable(file?: File): Promise<{ name: string; data: Uint8Array } | { error: string } | null>;
  /** Ask where a backup of `size` bytes goes and open it; then its pieces in order, then the end. `sum`: with a .sha256 file. */
  backupBegin(name: string, size: number): Promise<{ token: string } | { error: string } | null>;
  backupWrite(token: string, data: Uint8Array): Promise<string | null>;
  backupEnd(token: string, sum: boolean): Promise<{ path: string; sha256: string } | { error: string }>;
  backupAbort(token: string): Promise<void>;
  /** Serve the chosen Windows file to the Maskrom worker. */
  serveWindows(token: string): Promise<Served | { error: string }>;
  /** Choose a folder of extra driver packages (wddm-mali-g52, gt9271, ...). Errors are translation keys or messages. */
  pickDrivers(folder?: File): Promise<DriverFolder | { error: string } | null>;
  /** The files that go onto the staging volume besides the image: OpenSSH (pinned release), the board's drivers from the release's driver package (boardId), the added driver folder, Chrome, the Rockchip Tools, Charsiu Desktop. */
  /** The files stay with the app: the worker reads them at `url` until `token` is given back (releaseServed). */
  prepareExtras(o: ExtrasWanted): Promise<{ token: string | null; files: ExtraFile[]; audit?: InstallAudit } | { error: string }>;
  /** Is this app running on an RK3576 board (Linux)? */
  boardHere(): Promise<BoardHereInfo>;
  /** Windows host only: build a finished Windows with DISM on a drive here, or in a VHD for the eMMC. */
  hostBuild(req: HostBuildRequest): Promise<HostBuildResult>;
  /** Write this board's own eMMC or SPI NOR, or a staged install onto a drive attached here (elevated helper). */
  writeBoard(req: BoardJobRequest): Promise<JobResult>;
  /** The board's storage as a USB drive (main/usb-drive.ts), by the token of its request. `vm`: the app runs in a virtual machine. */
  usbDrive(token: Uint8Array): Promise<DriveNow & { vm: boolean }>;
  ejectUsbDrive(token: Uint8Array): Promise<Ejected>;
  /** Opens the file manager at one of the drive's places; false when it is not one. */
  showUsbDrive(token: Uint8Array, path: string): Promise<boolean>;
  listDrives(minSize: number): Promise<{ targets: Target[]; hidden: HiddenDrive[] }>;
  /** Write the WinPE image to a USB drive (the fallback install stick). */
  writeWinpeStick(device: string, drive: DriveId | null): Promise<JobResult>;
  /** What the downloads cache, the loader pieces and the UEFI settings copies hold. */
  cacheInfo(): Promise<CacheInfo>;
  /** Delete the downloads and loader pieces (and the UEFI settings copies when asked); refused while a write runs. */
  clearCache(o: { nvdata: boolean }): Promise<ClearResult>;
  /** The person does not wait for the rest of the check of a card or drive (shared/verify.ts). */
  skipCheck(): Promise<void>;
  cancel(): Promise<void>;
  onProgress(cb: (p: JobProgress) => void): () => void;
  /** `job`: what it is for. On Windows the main process gives it out only for a job that is open there. */
  getLoader(name: string, job?: { board: BoardId; fn: MaskromFunction }): Promise<{ url: string; /** A board in Loader mode may be used too. */ loaderMode: boolean } | { error: string }>;
  /** Windows: Rockchip USB devices Plug and Play has, with their driver ([] elsewhere). */
  boardShowsDisk(): Promise<boolean>;
  maskromPnp(): Promise<import('./maskrom-detect').PnpDevice[]>;
  releaseServed(token: string): Promise<void>;
  /** Just before the write: a sentence when a chosen file behind one of the tokens is not the one that was checked, or null. */
  servedProblem(tokens: string[]): Promise<string | null>;
  onUsbChoice(cb: (choices: { deviceId: string; productName?: string; productId: number }[]) => void): () => void;
  answerUsbChoice(deviceId: string): void;
  getSettings(): Promise<AppSettings>;
  setSettings(s: { updateCheck?: boolean; appChannel?: 'stable' | 'prerelease' | 'ci'; firmwareChannel?: 'stable' | 'prerelease' | 'ci'; checkWrites?: boolean; resetAfterMaskrom?: boolean; uiMode?: 'simple' | 'advanced' }): Promise<void>;
  checkUpdate(force: boolean): Promise<UpdateCheck | null>;
  installUpdate?(): Promise<UpdateResult>;
  cancelUpdate?(): Promise<void>;
  restartApp?(): Promise<void>;
  onUpdateProgress?(cb: (p: { bytes: number; total: number }) => void): () => void;
  onUpdateStage?(cb: (stage: string) => void): () => void;
  onUpdateLog?(cb: (text: string) => void): () => void;
  copyText?(text: string): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  setTheme(theme: 'light' | 'dark'): void;
  ai?: AiApi;
  commandLine?: CommandLineApi;
  serial?: SerialApi;
  /** Who holds the serial port, the board, a disk and the app's job (main/resources.ts). */
  resources?: { list(): Promise<Held[]>; onChange(cb: (held: Held[]) => void): () => void };
  /** A write is running (the words to ask with before the window closes), or null once it has ended. */
  setBusy?(ask: { title: string; text: string; stay: string; leave: string } | null): void;
}
