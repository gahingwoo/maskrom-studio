// The Electron main process: the window, the app:// protocol, WebUSB access
// for the Maskrom worker, and everything that touches disks or the network.

import { app, BrowserWindow, clipboard, dialog, ipcMain as everyIpc, nativeTheme, net, powerSaveBlocker, screen, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, createReadStream, createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { CHROME_MSI, chromeAssociations } from '../woa/trim';
import { homedir, release as osRelease, tmpdir, type as osType, userInfo } from 'node:os';
import { fullLog, issueUrl, scrub, type ReportFacts, type Who } from '../shared/report';
import { basename, dirname, join } from 'node:path';
import * as drivelist from 'drivelist';
import { classifyDrives, isOfferedTarget, type DriveInfo, type Target } from '../shared/targets';
import { withDiskFacts } from './linux-disks';
import { packDriveId, type DriveId } from '../shared/drive-id';
import { driveLeft, otherDrive, readDriveIds, setAskSame } from './drive-ids';
import { isWindowsSourceUrl } from '../shared/windows-sources';
import { checkFactoryMd5, checkSigned, findOfferedArmbian, inspectFactory, listWithPrereleases, type ArmbianImage, type FactoryImage } from './restore';
import { planFactory } from '../woa/rkfw';
import { factoryCardMinBytes, factoryCardProblem } from '../woa/factory-card';
import { checkNewImage } from '../woa/upgrade-plan';
import type { UpgradeImage } from '../shared/ipc';
import { ARMBIAN_RESTORE, minimumDiskBytes, parseArmbianIndex, type ArmbianOffer } from '../woa/armbian-restore';
import { isLocalImage, type ArmbianChoice, type DriveWriteRequest, type FactoryChoice } from '../shared/ipc';
import { sha256OfFile } from './local-image';
import type { BoardHereInfo, BoardJobRequest, ExtrasWanted, FirmwareChoice, JobProgress, JobResult, Releases, Served, WindowsChoice } from '../shared/ipc';
import { helperLaunch, loadSudoPrompt, runHelper, sudoOptions, sudoPromptElevate } from './elevate';
import { moveFile, needSpace } from './files';
import { cleanJobTemps, clearHostBuild } from './work-dirs';
import { decompress, fetchImage, forgetFile, serveChosen, servedFile, serveFile, serveFileAs } from './images';
import { checkFileLater, markOf, type FileMark } from '../helper/file-mark';
import { ensureLoader } from './loader-cache';
import { httpsOnly } from './https-fetch';
import { keepAwake } from './keep-awake';
import { noteKept, readKept } from './kept';
import { releaseStore } from './release-store';
import { CATALOG_URL, ListError, releaseSource, type ListFault, type ReleaseSource } from '../woa/release-source';
import type { ListState } from '../shared/ipc';
import { handleProtocol, ORIGIN, registerScheme } from './protocol';
import { guardIpc } from './ipc-guard';
import { migrateOldData } from './migrate';
import { cacheInfo, clearCache } from './cache';
import { macWrite, macWriteRegions } from './mac-write';
import { loadSettings, saveSettings } from './settings';
import { AiServer, type PageAnswer, type PageRequest } from './ai-server';
import { installLauncher, launcherInfo } from './ai-install';
import { commandLine, linksTo, setCommandLine, type CliPlace } from './cli-install';
import { addToClient, listClients } from './ai-clients';
import type { AiInfo, ComputerFacts } from '../shared/ipc';
import { pickLang } from '../shared/i18n';
import { afterUpdateCleanup, cancelUpdate, checkForUpdate, installUpdate, installedKind, restartApp } from './updater';
import { feature, featureGate, featureProblems, FEATURE_IDS, type Here, type RawGate } from '../shared/features';
import { defaultDriverRelease } from '../shared/driver-releases';
import { MASKROM_OFF, type TestMode } from '../shared/maskrom-host';
import { runHelper as runRockusbHelper, type HelperCommand, type HelperRun } from './rockusb-helper';
import { boardShowsDisk, serveUsbDisk } from './usb-disk';
import { driveNow, ejectDrive, runProgram, type DriveDeps } from './usb-drive';
import { usbIdentities } from './usb-identity';
import { inVirtualMachine } from './virtual';
import { knownUsbIds } from '../usbdisk/identity';
import { SerialLog, type RawPort } from './serial';
import { PortList, portUse, startReader } from './serial-ports';
import { asFile } from '../shared/serial';
import { Resources, THE_BOARD, WINDOW, type Lease } from './resources';
import { elevatedDiskHelper, macDiskHelper, pipedDiskHelper } from './disk-helper';
import { DEFAULT_BLOCK, MAX_BLOCK_SECTORS } from '../rockusb/runner';
import { installUsbHandlers, originOf, ROCKCHIP_VID, type UsbChoice } from './usb';
import { boardHere, NO_MTD_HELP } from './board-here';
import { hashWindowsImage, type WindowsImage } from './windows-image';
import { heavy, watchLoop } from './heavy';
import { dropExtras, holdExtras, packExtras } from './extras-store';
import { ARMBIAN_PATH, ARMBIAN_RULE, ISO_PATH, IsoPathError, isoFile } from './iso-path';
import { droppedOf, droppedPath } from './chosen-file';
import { canBe } from './named-file';
import { inspectLocalArmbian, localArmbianGone, type LocalArmbian } from './local-armbian';
import { clientName } from '../ai/protocol';
import { rockchipPnp } from './pnp-rockchip';
import { driverStamp, DRIVERS_STAMP, DRIVERS_WHOLE, type PackageSelection, type SelectOptions } from '../woa/driver-package';
import { mirrorUrl } from '../woa/driver-firmware';
import { finishExtras, stagedFirmware, wantedFirmware, type StagedFile } from '../woa/install-extras';
import type { InstallAudit } from '../woa/install-audit';
import { scriptEdition, type Soc } from '../shared/windows-version';
import { FEATURE_KEYS, parseFeatures } from '../woa/firmware-features';
import { firmwareRelease, FIRMWARE_REPO, loadDriverReleases, loadFirmwareFeatures, noReleaseYet, otherUefiRelease, releaseAsset, releaseSums, tierRelease, TOOLS_REPO, toolsForEveryBoard, toolsRelease, WINPE_REPO, winpeRelease, type ReleaseAsset, type FirmwareRelease, type GithubRelease, type OtherUefiRelease, type WinpeRelease } from '../woa/releases';
import { CHARSIU_PINNED, CHARSIU_REPO, CHARSIU_SETUP_PATH, charsiuFromRelease, chooseCharsiu, type CharsiuInstaller } from '../woa/charsiu-desktop';
import { ciCommit, isChannel, releaseLabel, type Channel } from '../shared/channel';
import type { BoardId } from '../woa/boards';
import type { SettingsSchema } from '../shared/ipc';
import { driveJobMinBytes, fileSource, planDriveJob, type BoardJob, type DriveJob } from '../helper/board-write';
import { hostBuildFiles } from '../woa/host-build';
import { MIN_DISK_BYTES, minDiskBytes, targetRefusal } from '../woa/stage-layout';
import { BackupFile, backupName, describeFile, cleanKeptFiles, isThere, MAX_FILES } from './partition-files';
import type { LastPartitionFile, PartitionFile, PartitionFileFault } from '../shared/ipc';
import { backupFileProblem } from '../woa/pre-write-backup';
import { MORE_BOARDS, WOA_BOARDS, woaBoard } from '../woa/boards';
import { winpeEnd, winpeKind, type WinpeKind } from '../woa/winpe-image';
import type { HostBuildRequest, HostBuildResult } from '../shared/ipc';

/** The eMMC size the Windows host build makes its virtual disk for (the boards' eMMC as seen). */
import { OPENSSH, type SetupOptions } from '../woa/setup-files';
import { EHCI_NOINTERLOCKED, ehciNeeded, selectEhci } from '../woa/third-party-drivers';
import { unzip } from '../woa/zip';
import { Automount } from './automount';
import { firmwareImageProblem, MAX_FIRMWARE_FILE, readFirmwareFile } from '../woa/firmware-file';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { readdirSync } from 'node:fs';
import { readFile, realpath, statfs } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

registerScheme();
// One copy at a time: two share the download folder, where each deletes the image the other is writing, and both
// would ask for the board. A second start shows the window of the first and ends here.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  if (!win || HIDDEN) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});
// Before anything reads the settings: carry them over from the old name's folder.
migrateOldData(app.getPath('appData'), app.getPath('userData'));

// For screenshots and tests: do not show the window.
const HIDDEN = !app.isPackaged && process.env.WOA_IMAGER_HIDDEN === '1';
// The tests look at a page that has come to rest; scripts/electron-motion-e2e.mjs looks at the movement.
const MOTION = !app.isPackaged && process.env.WOA_IMAGER_MOTION === '1';
// Unpackaged builds only: a pretend board for the screenshots (a folder laid out like / with proc and sys).
const FAKE_ROOT = !app.isPackaged ? process.env.WOA_IMAGER_FAKE_ROOT : undefined;

const fetchHttps = httpsOnly((url, init) => net.fetch(url, init), () => !app.isPackaged);

const appDir = app.getAppPath();
const resourcesDir = join(appDir, 'resources');
const cacheDir = () => join(app.getPath('userData'), 'images');
const loaderDir = () => join(app.getPath('userData'), 'loaders');
/** This system; for tests and screenshots (unpackaged builds only), another one. */
const shownPlatform = (): string => (!app.isPackaged && process.env.WOA_IMAGER_SHOW_PLATFORM) || process.platform;
/** The way through the Rockusb driver, still under test: it opens the MaskROM functions on Windows (shared/maskrom-host.ts). */
// The variable (unpackaged runs only: an installed app takes no variable that opens functions), or a test build:
// rockusb-app.yml puts this file into its installer, release.yml never does.
const ROCKUSB_TEST: TestMode = !app.isPackaged && process.env.MASKROM_STUDIO_ROCKUSB_TEST === '1' ? 'dev'
  : app.isPackaged && process.platform === 'win32' && existsSync(join(process.resourcesPath, 'rockusb', 'TEST-BUILD')) ? 'build' : null;
/** Rockchip has no arm64 driver (DriverAssistant 5.14 holds x86 and x64 only), so x64 Windows alone. */
const ROCKUSB = shownPlatform() === 'win32' && ((process.arch === 'x64' && !app.runningUnderARM64Translation) || process.platform !== 'win32');
/** Features opened in a test build: test-build.yml puts this file into its packages, release.yml never does (docs/dev/features.md). */
const TEST_FEATURES = app.isPackaged && existsSync(join(process.resourcesPath, 'writer', 'TEST-FEATURES.json')) ? join(process.resourcesPath, 'writer', 'TEST-FEATURES.json') : null;
/** A test build must not be taken for the released app. */
const TITLE = (ROCKUSB && ROCKUSB_TEST !== null) || TEST_FEATURES ? 'Maskrom Studio TEST' : 'Maskrom Studio';
/** Sectors per command; the test mode can try others. */
const ROCKUSB_BLOCK = Math.min(MAX_BLOCK_SECTORS, Math.max(1, Math.floor(Number((ROCKUSB_TEST !== null && process.env.MASKROM_STUDIO_ROCKUSB_BLOCK) || DEFAULT_BLOCK)) || DEFAULT_BLOCK));

const WRITER = process.platform === 'win32' ? 'maskrom-studio-writer.exe' : 'maskrom-studio-writer';
const RAWDISK = 'maskrom-studio-rawdisk';
function writerPath(name = WRITER): string {
  return app.isPackaged ? join(process.resourcesPath, 'writer', name) : join(appDir, 'build-res', 'writer', name);
}

const OWN_LINKS = /^https:\/\/(github\.com\/gahingwoo\/|flash\.gahingwoo\.com\/|edk2\.gahingwoo\.com\/|www\.armbian\.com\/boards\/|wiki\.lckfb\.com\/|docs\.armsom\.org\/|gahingwoo\.com$|gahingwoo\.com\/|github\.com\/roxora-os\/imager)/;
/** Links the page may open in the browser: ours, and the listed places to get Windows. */
const LINKS = { test: (url: string) => OWN_LINKS.test(url) || isWindowsSourceUrl(url) };

let win: BrowserWindow | null = null;
/** Messages count only from the main frame of this window, at the app's own address (ipc-guard.ts). */
const ipcMain = guardIpc<IpcMainEvent & IpcMainInvokeEvent>(everyIpc, () => win, ORIGIN);
/** Who holds what (resources.ts). Whoever wants the board, a disk or a serial port asks here. */
const resources = new Resources();
/** Aborted when the person does not wait for the rest of that job's check (shared/verify.ts). */
let skipCheck = new AbortController();
/** The one job of exclusive(), for the person's cancel. */
let job: AbortController | null = null;
const pendingUsb = new Map<number, (id: string) => void>();

function sendProgress(wc: WebContents, p: JobProgress) {
  if (!wc.isDestroyed()) wc.send('job:progress', p);
}

function askUsb(wc: WebContents, choices: UsbChoice[]): Promise<string> {
  return new Promise((resolve) => {
    pendingUsb.get(wc.id)?.('');
    pendingUsb.set(wc.id, resolve);
    wc.send('usb:choose', choices.map((c) => ({ deviceId: c.deviceId, productName: c.productName, productId: c.productId })));
  });
}

function createWindow() {
  // Never larger than the screen's work area (a 1366x768 laptop at 125%
  // has 1093x614 to give): a window taller than the screen hides its bottom,
  // and no scrolling inside it can reach that. At least 560 high (UX audit
  // D7): at 480 the content had about 250 px and the confirm page's "erased"
  // row needed scrolling.
  const area = screen.getPrimaryDisplay().workAreaSize;
  win = new BrowserWindow({
    width: Math.min(1100, area.width), height: Math.min(780, area.height),
    minWidth: Math.min(720, area.width), minHeight: Math.min(560, area.height),
    show: false,
    title: TITLE,
    icon: join(resourcesDir, 'icons', 'png', 'maskrom-studio-256.png'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d21' : '#f0f0f0',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(appDir, 'build', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      ...(HIDDEN ? { offscreen: true } : {}),
    },
  });
  // The page's own <title> is the same without the word TEST.
  win.on('page-title-updated', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (LINKS.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (originOf(url) !== ORIGIN) e.preventDefault(); });
  // Closing the window in the middle of a write leaves the board, card or drive half written: ask first.
  win.on('close', (e) => {
    if (!busy || HIDDEN || !win) return;
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: [busy.stay, busy.leave], defaultId: 0, cancelId: 0, noLink: true, title: busy.title, message: busy.title, detail: busy.text,
    });
    if (choice === 0) e.preventDefault();
    else busy = null;
  });
  if (!HIDDEN) win.once('ready-to-show', () => win?.show());
  win.loadURL(`${ORIGIN}/index.html${HIDDEN && !MOTION ? '?still' : ''}`);
}

/** Run one job at a time; a second one is refused. `disk`: the drive of this computer the job writes. */
async function exclusive<T>(fn: (signal: AbortSignal) => Promise<T>, busy: T, disk?: string): Promise<T> {
  const purpose = disk === undefined ? 'preparing files' : 'writing a drive';
  const held: Lease[] = [];
  for (const want of [{ kind: 'job', id: 'job' } as const, ...(disk === undefined ? [] : [{ kind: 'usbdisk', id: disk } as const])]) {
    const r = resources.acquire({ ...want, owner: WINDOW, purpose });
    if (!r.ok) { for (const h of held) h.release(); return busy; }
    if (disk !== undefined) r.writing(true);
    held.push(r);
  }
  job = new AbortController();
  skipCheck = new AbortController();
  try {
    return await fn(job.signal);
  } finally {
    job = null;
    for (const h of held) h.release();
  }
}
resources.on('change', (held) => { if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('resources:changed', held); });
ipcMain.handle('resources:list', () => resources.list());

// --- releases ---------------------------------------------------------------

let firmware: FirmwareRelease | null = null;
/** UEFI firmware from other projects (WoaBoard.otherUefi, the TaishanPi 1M's quartz64_uefi), by board; null until read. */
let otherUefi: Partial<Record<BoardId, OtherUefiRelease>> | null = null;
let otherUefiProblems: string[] = [];
let winpe: WinpeRelease | null = null;
/** What the page is told about each: the tier asked for, the tier used, the release's label and commit. */
interface Tier { asked: Channel; used: Channel; label: string; commit: string | null }
let firmwareTier: Tier | null = null;
let winpeTier: Tier | null = null;
let toolsProgram: ReleaseAsset | null = null;
/** Charsiu Desktop's installer: its stable release's, else the pin (charsiu-desktop.ts). */
let charsiuInstaller: CharsiuInstaller | null = null;
/** The woa-rk3576 releases with a driver package (driver-releases.ts), and their drivers.tsv by ref. */
let driverRels: Awaited<ReturnType<typeof loadDriverReleases>> | null = null;
const driverTables = new Map<string, string>();

/**
 * The release of `repo` for `channel`. A repository without a CI release yet
 * falls back to its Prerelease tier, and says so (used !== asked).
 */
async function tiered(repo: string, channel: Channel, fetchFn: (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>):
  Promise<{ rel: GithubRelease; sums: Map<string, string>; tier: Tier }> {
  let used = channel;
  let got;
  try { got = await tierRelease(repo, channel, fetchFn); } catch (e) {
    if (channel !== 'ci' || !/no CI build release/.test((e as Error).message)) throw e;
    used = 'prerelease';
    got = await tierRelease(repo, used, fetchFn);
  }
  return { ...got, tier: { asked: channel, used, label: releaseLabel(got.rel), commit: got.rel.tag_name === 'ci' ? ciCommit(got.rel) : null } };
}

// Unpackaged builds only, for the screenshots: made-up releases, no network.
const FAKE_RELEASES = !app.isPackaged && process.env.WOA_IMAGER_FAKE_RELEASES === '1';
// The made-up release lists every feature on every board, so the screenshots and e2e runs see every page.
// WOA_IMAGER_FAKE_SETTINGS names a FEATURES.json settings section (a file) to give every board, for the
// pages that need a settings list, such as how Armbian starts.
const FAKE_SETTINGS: unknown = FAKE_RELEASES && process.env.WOA_IMAGER_FAKE_SETTINGS
  ? JSON.parse(readFileSync(process.env.WOA_IMAGER_FAKE_SETTINGS, 'utf8')) : undefined;
const FAKE_FEATURES: FirmwareRelease['features'] = { from: 'release', boards: Object.fromEntries(WOA_BOARDS.map((b) => [b.id, {
  firmwareVersion: null, features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, { built: true }])),
  ...(FAKE_SETTINGS !== undefined ? { settings: FAKE_SETTINGS } : {}) }])) };
// With a FEATURES.json given, its boards' firmware versions and settings lists (the settings screenshots).
if (FAKE_RELEASES && process.env.WOA_IMAGER_TEST_FEATURES) {
  for (const [id, b] of Object.entries(parseFeatures(readFileSync(process.env.WOA_IMAGER_TEST_FEATURES, 'utf8')))) {
    const fake = FAKE_FEATURES.boards[id as BoardId];
    if (fake && b) FAKE_FEATURES.boards[id as BoardId] = { ...fake, firmwareVersion: b.firmwareVersion, ...(b.settings !== undefined ? { settings: b.settings } : {}) };
  }
}
if (FAKE_RELEASES) {
  const a = (file: string, size: number) => ({ file, url: `https://example.invalid/${file}`, size, sha256: '0'.repeat(64), sample: false as const });
  firmware = { tag: '0.4.1', url: null, problems: [], images: {
    tspi3m: a('TaishanPi3M-emmc-edk2-0.4.1.img', 33554432), cm5io: a('CM5IO-emmc-edk2-0.4.1.img', 33554432), rock4d: a('ROCK4D-spi-edk2-0.4.1.img', 16777216),
  }, sdcard: { tspi3m: a('TaishanPi3M-sdcard-edk2-0.4.1.img', 33554432), cm5io: a('CM5IO-sdcard-edk2-0.4.1.img', 33554432) }, features: FAKE_FEATURES };
  winpe = { tag: '0.1.1', url: null, problems: [], image: a('woa-rk3576-winpe-0.1.1.img.xz', 352252908) };
  otherUefi = { tspi1m: { project: 'quartz64_uefi', tag: 'v2.3-tspi1m.1', url: null, asset: a('TAISHANPI-1M_EFI.img.gz', 1048576) } };
  // The TaishanPi 4M has none unless a run asks for one, by the FEATURES.json it is to have.
  const rk3588 = !app.isPackaged ? process.env.WOA_IMAGER_FAKE_RK3588 : undefined;
  if (rk3588) {
    otherUefi.tspi4m = { project: 'edk2-rk3588', tag: 'v1.1-tspi4m.3', url: null, asset: a('tspi-4m_UEFI_Release_v1.1-tspi4m.3.img', 6986240),
      features: parseFeatures(readFileSync(rk3588, 'utf8')).tspi4m ?? 'failed' };
  }
  // The group "More boards": there once a run opens the feature.
  for (const b of MORE_BOARDS) otherUefi[b.id] = { project: b.otherUefi!.project, tag: 'v1.1-woa.1', url: null, asset: a(b.otherUefi!.asset.replace('*', 'v1.1-woa.1'), 6986240) };
  firmwareTier = { asked: 'stable', used: 'stable', label: '0.4.1', commit: null };
  winpeTier = { asked: 'stable', used: 'stable', label: '0.1.1', commit: null };
}

const releaseStoreFile = releaseStore(join(app.getPath('userData'), 'release-lists.json'));
/** What the catalog last closed, for a start without it: a fault does not end when the network does. What it opened is not kept. */
const GATE_KEY = `${CATALOG_URL}#features`;
let gate = (() => {
  let raw: unknown;
  try {
    // 0.5.1 kept catalog/windows-maskrom.json alone, under another name.
    const own = releaseStoreFile.get(GATE_KEY)?.text, before = releaseStoreFile.get(`${CATALOG_URL}#windowsMaskrom`)?.text;
    raw = own ? JSON.parse(own) : before ? { windowsMaskrom: JSON.parse(before) } : null;
  } catch { /* as if there were none */ }
  return featureGate(raw, app.getVersion(), true);
})();
/** For developers: a file as catalog/features.json, used in place of the published one (docs/dev/features.md). */
const FEATURES_FILE = TEST_FEATURES ?? (!app.isPackaged && process.env.MASKROM_STUDIO_FEATURES);
async function readGate(source: ReleaseSource): Promise<void> {
  let raw: RawGate = FAKE_RELEASES ? { windowsMaskrom: JSON.parse(process.env.WOA_IMAGER_FAKE_GATE ?? 'null'), features: JSON.parse(process.env.WOA_IMAGER_FAKE_FEATURES ?? 'null') } : await source.gate();
  if (!FAKE_RELEASES && (raw.windowsMaskrom || raw.features)) releaseStoreFile.set(GATE_KEY, { text: JSON.stringify(raw), time: new Date().toISOString() });
  if (FEATURES_FILE) {
    try {
      const features = JSON.parse(readFileSync(FEATURES_FILE, 'utf8')) as unknown;
      for (const x of featureProblems(features)) console.log(`MASKROM_STUDIO_FEATURES: ${x}`);
      // A test build opens its features beside the published ones; a developer's file stands in their place.
      const more = TEST_FEATURES ? (raw.features as { features?: unknown[] } | null)?.features : null;
      raw = { ...raw, features: Array.isArray(more) ? { features: [...(features as { features: unknown[] }).features, ...more] } : features };
    } catch (e) { console.log(`MASKROM_STUDIO_FEATURES: ${(e as Error).message}`); }
  }
  if (raw.windowsMaskrom || raw.features) gate = featureGate(raw, app.getVersion());
}
const hereNow = (): Here => ({ platform: shownPlatform(), rockusb: shownPlatform() === 'win32' && ROCKUSB ? { test: ROCKUSB_TEST } : null, gate });

const NOT_ASKED: ListState = { failed: false, saved: null, fault: null };
/** Where each list came from at its last load. */
let lists: Releases['lists'] = { firmware: NOT_ASKED, winpe: NOT_ASKED, uefi: {} };
/** False once the catalog named a file that is not there, or another one: from then on the lists come from GitHub itself. */
let useCatalog = true;

/**
 * Downloads a file of the lists. The catalog is up to an hour old, and the ci releases are replaced all the time:
 * when the file is gone or is another one, the lists are read again without it, and the download is tried once more.
 */
type Listed = { file: string; url: string; size: number; sha256: string } | null | undefined;
async function fetchListed(asset: () => Listed | Promise<Listed>, missing: string, progress: (p: JobProgress) => void, signal: AbortSignal): Promise<string> {
  const get = async () => { const a = await asset(); if (!a) throw new Error(missing); return fetchImage({ ...a, sample: false }, cacheDir(), progress, signal); };
  try { return await get(); } catch (e) {
    if (!useCatalog || FAKE_RELEASES || signal.aborted || !/HTTP 404|does not match|longer than the release|shorter than/.test(String((e as Error)?.message))) throw e;
    console.log(`The release lists are read again without the catalog: ${(e as Error).message}`);
    useCatalog = false;
    await readReleases(true);
    return get();
  }
}

/** One load at a time: the page may ask again while one runs. */
let loadingReleases: { done: Promise<Releases>; cancel(): void } | null = null;

ipcMain.handle('woa:releases', (_e, force: boolean) => readReleases(force));

async function readReleases(force: boolean): Promise<Releases> {
  // A forced one is for a new channel or a new try: the one that runs ends at once instead of being waited for.
  while (loadingReleases) {
    if (!force) return loadingReleases.done;
    loadingReleases.cancel();
    await loadingReleases.done.catch(() => {});
  }
  const source = releaseSource(fetchHttps, releaseStoreFile, { catalog: useCatalog });
  const done = loadReleases(force, source).finally(() => { loadingReleases = null; releaseStoreFile.flush(); });
  loadingReleases = { done, cancel: () => source.cancel() };
  return done;
}

async function loadReleases(force: boolean, source: ReleaseSource): Promise<Releases> {
  const problems: string[] = [];
  if (FAKE_RELEASES) force = false;
  await readGate(source);
  const fetchFn = source.fetch;
  const loaded = (repo: string, failed: ListFault | null = null): ListState => {
    const s = source.state(repo);
    return { failed: failed !== null, saved: failed ? null : s?.saved ?? null, fault: failed ?? s?.fault ?? null };
  };
  const faultOf = (e: unknown): ListFault => (e instanceof ListError ? e.fault : 'server');
  const channel = loadSettings().firmwareChannel;
  if (!firmware || force || firmwareTier?.asked !== channel || firmware.features.failed) {
    try {
      const { rel, sums, tier } = await tiered(FIRMWARE_REPO, channel, fetchFn);
      firmware = await loadFirmwareFeatures(firmwareRelease(rel, sums), rel, sums, fetchFn);
      firmwareTier = tier;
      lists.firmware = loaded(FIRMWARE_REPO, firmware.features.failed ? source.state(FIRMWARE_REPO)?.fault ?? 'offline' : null);
    } catch (e) {
      problems.push(`edk2-rk3576: ${(e as Error).message}`);
      firmware = null; firmwareTier = null;
      lists.firmware = loaded(FIRMWARE_REPO, faultOf(e));
    }
  }
  if (!winpe || force || winpeTier?.asked !== channel) {
    try {
      const { rel, sums, tier } = await tiered(WINPE_REPO, channel, fetchFn);
      winpe = winpeRelease(rel, sums);
      winpeTier = tier;
      lists.winpe = loaded(WINPE_REPO);
    } catch (e) {
      problems.push(`woa-rockchip: ${(e as Error).message}`);
      winpe = null; winpeTier = null;
      lists.winpe = loaded(WINPE_REPO, faultOf(e));
    }
  }
  // The program has its own releases, newest whatever the channel. Without it the older bundle of the woa-rockchip
  // release is installed, which is only for the RK3576; with the made-up releases nothing is asked.
  if (!FAKE_RELEASES && (!toolsProgram || force)) {
    let found: ReleaseAsset | string;
    try {
      const { rel, sums } = await tierRelease(TOOLS_REPO, 'stable', fetchFn);
      found = toolsRelease(rel, sums);
    } catch (e) { found = (e as Error).message; }
    if (typeof found === 'string') console.log(`Rockchip Tools: the bundle of the woa-rockchip release (${found})`);
    toolsProgram = typeof found === 'string' ? null : found;
  }
  // The newest release with each such board's image, whatever the channel: these projects have no tiers.
  if (!FAKE_RELEASES && (!otherUefi || force || Object.values(lists.uefi).some((x) => x.failed))) {
    const got: Partial<Record<BoardId, OtherUefiRelease>> = {};
    otherUefiProblems = [];
    lists.uefi = {};
    // The boards of the group come from the same lists, and only when the group is open.
    for (const b of [...WOA_BOARDS, ...MORE_BOARDS.filter((x) => feature('more-boards', x.id, hereNow()).state === 'open')]) {
      const o = b.otherUefi;
      if (!o) continue;
      try {
        const r = await fetchFn(`https://api.github.com/repos/${o.repo}/releases?per_page=50`);
        const found = await otherUefiRelease(await r.json() as GithubRelease[], o, (rel) => releaseSums(rel, o.repo, fetchFn), { board: b.id, fetch: fetchFn });
        // Such a board has its own words on the page, and no other board has to hear of it.
        if (typeof found !== 'string') got[b.id] = found;
        else if (b.more) console.log(`${b.name}: ${found}`);
        else if (!(o.fromFile && found === noReleaseYet(o))) otherUefiProblems.push(found);
        lists.uefi[b.id] = loaded(o.repo);
      } catch (e) { if (!b.more) otherUefiProblems.push(`${o.project}: ${(e as Error).message}`); lists.uefi[b.id] = loaded(o.repo, faultOf(e)); }
    }
    otherUefi = got;
  }
  // Which releases' driver packages can be chosen; none with the made-up releases, so e2e runs stay offline.
  if (!FAKE_RELEASES && (!driverRels || force)) {
    try { driverRels = await loadDriverReleases(WINPE_REPO, fetchFn, driverTables); } catch (e) {
      driverRels = null;
      problems.push(`woa-rockchip driver packages: ${(e as Error).message}`);
    }
  }
  if (!FAKE_RELEASES && (!charsiuInstaller || force)) {
    let found: CharsiuInstaller | string | null = null;
    try {
      const { rel, sums } = await tierRelease(CHARSIU_REPO, 'stable', fetchFn);
      found = charsiuFromRelease(rel, sums);
    } catch (e) { found = (e as Error).message; }
    const { installer, why } = chooseCharsiu(found);
    if (why) console.log(`Charsiu Desktop: the pinned ${installer.file} (${why})`);
    charsiuInstaller = installer;
  }
  return {
    firmware: firmware ? {
      tag: firmware.tag, url: firmware.url,
      boards: Object.fromEntries(Object.entries(firmware.images).map(([k, v]) => [k, { file: v!.file, size: v!.size }])),
      sdcard: Object.fromEntries(Object.entries(firmware.sdcard).map(([k, v]) => [k, { file: v!.file, size: v!.size }])),
      features: { from: firmware.features.from, ...(firmware.features.failed ? { failed: true as const } : {}), boards: Object.fromEntries(Object.entries(firmware.features.boards)
        .map(([k, v]) => [k, { features: v!.features, firmwareVersion: v!.firmwareVersion }])) },
      tier: firmwareTier!,
    } : null,
    winpe: winpe?.image ? { tag: winpe.tag, url: winpe.url, file: winpe.image.file, size: winpe.image.size, tier: winpeTier!,
      tools: toolsAsset() ? { file: toolsAsset()!.file, size: toolsAsset()!.size, everyBoard: toolsForEveryBoard(toolsAsset()!.file) } : null,
      rk3588: ((x) => (x ? { file: x.file, size: x.size } : null))(rk3588Winpe()),
      drivers: driversAsset() ? { file: driversAsset()!.file, size: driversAsset()!.size } : null } : null,
    // The release's or the pinned installer (charsiu-desktop.ts); none with the made-up releases, so e2e runs stay offline.
    charsiu: FAKE_RELEASES || !charsiuInstaller ? null : { tag: charsiuInstaller.tag, file: charsiuInstaller.file, size: charsiuInstaller.size },
    driverReleases: driverRels?.map((x) => x.info) ?? [],
    boardUefi: Object.fromEntries(Object.entries(otherUefi ?? {}).map(([k, v]) => [k, { project: v!.project, tag: v!.tag, url: v!.url, file: v!.asset.file, size: v!.asset.size,
      ...(v!.features === 'failed' ? { unread: true as const } : { armbianOnce: v!.features?.features.armbianOnce?.built ?? null }) }])),
    driversNeeded: !FAKE_RELEASES,
    problems: [...problems, ...otherUefiProblems, ...(firmware?.problems ?? []), ...(winpe?.problems ?? [])],
    gate,
    lists,
  };
}

// Files served to the Maskrom worker, and the paths behind them (the page holds tokens only).
const servedPaths = new Map<string, string>();
const serve = (path: string, name: string): Served => {
  const s = serveFile(path);
  servedPaths.set(s.token, path);
  return { token: s.token, url: `${ORIGIN}/file/${s.token}`, size: s.size, name };
};

/** The same for a file the user chose, which must be the one that was checked. */
const servePicked = async (path: string, name: string, mark: FileMark): Promise<Served> => {
  const s = await serveChosen(path, mark);
  servedPaths.set(s.token, path);
  return { token: s.token, url: `${ORIGIN}/file/${s.token}`, size: s.size, name };
};
/** checkFile as a reason to stop, before anything is written. */
const pickedProblem = async (path: string, mark: FileMark): Promise<string | null> => {
  try { await checkFileLater(path, mark); return null; } catch (e) { return `${String((e as Error).message ?? e)} Nothing was written.`; }
};

/**
 * Another project's firmware image (WoaBoard.otherUefi): the release's .img.gz (TaishanPi 1M) or .img
 * (TaishanPi 4M), checked, then gunzipped when it is gzipped, once per release into the cache, with its
 * SHA-256 beside it.
 */
async function otherFirmwareFile(wc: WebContents, board: BoardId, signal: AbortSignal): Promise<{ path: string; name: string }> {
  const rel = otherUefi?.[board];
  if (FAKE_RELEASES && rel && process.env.WOA_IMAGER_TEST_FIRMWARE) return { path: process.env.WOA_IMAGER_TEST_FIRMWARE, name: rel.asset.file };
  if (!rel) throw new Error(`The ${woaBoard(board)?.otherUefi?.project ?? 'firmware'} release has no image for this board (or it could not be read).`);
  const name = rel.asset.file.replace(/\.gz$/, '');
  const dir = join(cacheDir(), `uefi-${board}`);
  const keep = join(dir, `${rel.tag.replace(/[^\w.-]/g, '_')}-${name}`);
  if (await readKept(keep, rel.asset.sha256)) return { path: keep, name };
  const gz = await fetchListed(() => otherUefi?.[board]?.asset, 'The firmware release could not be read again.', (p) => sendProgress(wc, p), signal);
  // The lists may have been read again for this download: then it is another release's file, not to be kept as this one's.
  const now = otherUefi?.[board]?.asset ?? rel.asset;
  if (now.sha256 !== rel.asset.sha256) return otherFirmwareFile(wc, board, signal);
  const raw = /\.gz$/i.test(rel.asset.file) ? gunzipSync(readFileSync(gz), { maxOutputLength: 256 << 20 }) : readFileSync(gz);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(keep, raw);
  noteKept(keep, { sha256: createHash('sha256').update(raw).digest('hex'), size: raw.length }, rel.asset.sha256);
  return { path: keep, name };
}

async function firmwareFile(wc: WebContents, board: BoardId, signal: AbortSignal): Promise<string> {
  // Tests: the made-up releases have no file; a test image stands in.
  if (FAKE_RELEASES && process.env.WOA_IMAGER_TEST_FIRMWARE) return process.env.WOA_IMAGER_TEST_FIRMWARE;
  return fetchListed(() => firmware?.images[board], 'The edk2-rk3576 release has no firmware image for this board (or it could not be read).', (p) => sendProgress(wc, p), signal);
}

/** The UEFI images chosen from a file (WoaBoard.otherUefi.fromFile), copied into the cache once checked. */
const firmwareFiles = new Map<BoardId, FirmwareChoice & { path: string }>();

ipcMain.handle('woa:pick-firmware', async (_e, id: BoardId, from: unknown): Promise<FirmwareChoice | { error: string } | null> => {
  const board = woaBoard(id);
  if (!board?.otherUefi?.fromFile) return { error: 'This board takes no firmware file.' };
  const path = await chosenPath(from, {
    title: `Choose the ${board.name} UEFI image`, properties: ['openFile'],
    filters: [{ name: 'Firmware image', extensions: ['img', 'zip'] }, { name: 'All files', extensions: ['*'] }],
  }, !app.isPackaged ? process.env.WOA_IMAGER_TEST_FIRMWARE : undefined);
  if (typeof path !== 'string') return path;
  try {
    const name = basename(path);
    if (statSync(path).size > MAX_FIRMWARE_FILE) return { error: `${name} is too large for a firmware image.` };
    const img = await readFirmwareFile(board, name, readFileSync(path), (d) => inflateRawSync(d, { maxOutputLength: MAX_FIRMWARE_FILE }));
    if (typeof img === 'string') return { error: img };
    const dir = join(cacheDir(), `uefi-file-${board.id}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const keep = join(dir, img.name.replace(/[^\w.-]/g, '_'));
    writeFileSync(keep, img.data);
    const c = { file: img.name, size: img.data.length, sha256: createHash('sha256').update(img.data).digest('hex') };
    firmwareFiles.set(board.id, { ...c, path: keep });
    return c;
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

ipcMain.handle('woa:prepare-firmware', (e, board: BoardId, fromFile?: boolean) => exclusive(async (signal) => {
  try {
    if (fromFile) {
      const f = firmwareFiles.get(board);
      // Read again: what is written is what was checked, or nothing.
      if (!f || createHash('sha256').update(readFileSync(f.path)).digest('hex') !== f.sha256) return { error: 'Choose the firmware file again.' };
      return serve(f.path, f.file);
    }
    if (woaBoard(board)?.otherUefi) {
      const f = await otherFirmwareFile(e.sender, board, signal);
      return serve(f.path, f.name);
    }
    const path = await firmwareFile(e.sender, board, signal);
    return serve(path, firmware!.images[board]!.file);
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

/** An older unpacked image. Tried again while Windows says that a file in it is in use. */
const removeDir = (dir: string) => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

/** The WinPE image, decompressed once into the cache (about 540 MB). */
interface WinpeImg { download: string; path: string; size: number; sha256: string }
let winpeImg: WinpeImg | null = null;
/** For a test build and from the source: the RK3588's WinPE as a file (.img.xz), before a release has it (docs/dev/features.md). */
const OWN_RK3588_WINPE = (TEST_FEATURES || !app.isPackaged) && process.env.MASKROM_STUDIO_RK3588_WINPE ? process.env.MASKROM_STUDIO_RK3588_WINPE : null;
const rk3588Winpe = (): { file: string; size: number } | null => (OWN_RK3588_WINPE && existsSync(OWN_RK3588_WINPE) ? { file: basename(OWN_RK3588_WINPE), size: statSync(OWN_RK3588_WINPE).size } : winpe?.rk3588 ?? null);
async function winpeFile(wc: WebContents, signal: AbortSignal, kind: WinpeKind = 'own'): Promise<WinpeImg> {
  const told = (p: Parameters<typeof sendProgress>[1]) => sendProgress(wc, p);
  const asset = () => (kind === 'rk3588' ? winpe?.rk3588 : winpe?.image);
  const own = kind === 'rk3588' && OWN_RK3588_WINPE && existsSync(OWN_RK3588_WINPE) ? OWN_RK3588_WINPE : null;
  if (!own && !asset()) throw new Error('The woa-rockchip release has no WinPE image (or it could not be read).');
  const download = own ? await fileSha256(own) : asset()!.sha256;
  if (winpeImg && winpeImg.download === download) return winpeImg;
  const xz = own ?? ((FAKE_RELEASES && process.env.WOA_IMAGER_TEST_WINPE)
    || await fetchListed(asset, 'The woa-rockchip release could not be read again.', told, signal));
  // One decompressed copy per release, kept with its SHA-256 beside it; older ones are removed.
  const dir = join(cacheDir(), 'winpe');
  const name = `${(own ? basename(own) : asset()!.file).replace(/\.xz$/, '')}`;
  const keep = join(dir, name);
  const kept = await readKept(keep, download, told);
  if (kept) return (winpeImg = { download, path: keep, ...kept });
  removeDir(dir);
  const out = await decompress(xz, dir, told, signal, undefined, kind === 'rk3588' ? winpeEnd : undefined);
  await moveFile(out.path, keep);
  noteKept(keep, out, download);
  return (winpeImg = { download, path: keep, size: out.size, sha256: out.sha256 });
}

ipcMain.handle('woa:prepare-winpe', (e, kind?: unknown) => exclusive(async (signal) => {
  try {
    const w = await winpeFile(e.sender, signal, kind === 'rk3588' ? 'rk3588' : 'own');
    return serve(w.path, basename(w.path));
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

ipcMain.handle('woa:served-problem', async (_e, tokens: unknown) => {
  for (const x of Array.isArray(tokens) ? tokens : []) {
    const bad = await servedFile(String(x))?.chosen?.problemLater();
    if (bad) return `${bad} Nothing was written.`;
  }
  return null;
});

ipcMain.handle('woa:release', (_e, token: string) => {
  dropExtras(token);
  const path = servedPaths.get(token);
  servedPaths.delete(token);
  forgetFile(token, false);
  // The virtual disk of a Windows built here: written, or not going to be.
  if (path && dirname(path) === hostBuildDir()) clearHostBuild(hostBuildDir());
});

/** Where Windows is built on this PC (work-dirs.ts). */
const hostBuildDir = () => join(app.getPath('userData'), 'host-build');
// Not under a build that still runs with administrator rights: its script would lose the disk it has to detach.
app.on('will-quit', () => { if (!job) clearHostBuild(hostBuildDir(), { keepLog: true }); });

/** At the start: what an app that was ended from outside left of its jobs. */
function clearWorkDirs(): void {
  clearHostBuild(hostBuildDir(), { keepLog: true, idle: true });
  for (const p of cleanJobTemps(tmpdir())) console.log(`removed ${p}, left by an earlier job`);
}

// --- the Windows image --------------------------------------------------------

const windowsImages = new Map<string, WindowsImage & { sha256?: string }>();

/** The SoC sent by the page, or RK3576 for anything else. */
const socOf = (x: unknown): Soc => (x === 'RK3566' || x === 'RK3588' ? x : 'RK3576');

async function describeWindows(path: string, soc: Soc): Promise<WindowsChoice | { error: string }> {
  try {
    const img = await heavy('inspect', { path, soc });
    const token = randomBytes(16).toString('hex');
    windowsImages.set(token, img);
    return {
      token, fileName: img.fileName, container: img.container, imageName: img.imageName, imageSize: img.imageSize,
      fileSize: img.fileSize, extents: img.extents, boot: img.boot, refuse: img.refuse, soc: img.soc,
      editions: img.editions.map((x) => ({
        index: x.index, name: x.name, editionId: x.editionId, build: x.build, sure: x.sure, spBuild: x.spBuild, archName: x.archName, release: x.release, version: x.version, languages: x.languages,
        refuse: x.refuse, check: { level: x.check.level, code: x.check.code, vars: x.check.vars }, totalBytes: x.totalBytes,
      })),
    };
  } catch (e) {
    return { error: String((e as Error).message ?? e) };
  }
}

/** A file from the system's dialog, or the one that was dropped (chosen-file.ts): from here on there is no difference. */
async function chosenPath(from: unknown, o: Electron.OpenDialogOptions, test?: string): Promise<string | { error: string } | null> {
  const drop = droppedOf(from);
  if (drop) return droppedPath(drop, o.properties?.includes('openDirectory'));
  if (test) return test;
  const r = await dialog.showOpenDialog(win!, o);
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
}

const TEST_PICK = !app.isPackaged ? process.env.WOA_IMAGER_TEST_PICK : undefined;

ipcMain.handle('woa:pick-windows', async (_e, soc: unknown, from: unknown) => {
  const path = await chosenPath(from, {
    title: 'Choose the Windows ARM64 image',
    properties: ['openFile'],
    filters: [{ name: 'Windows images', extensions: ['iso', 'wim', 'esd'] }, { name: 'All files', extensions: ['*'] }],
  }, TEST_PICK);
  return typeof path === 'string' ? describeWindows(path, socOf(soc)) : path;
});

ipcMain.handle('woa:hash-windows', (e, token: string) => exclusive(async (signal) => {
  const img = windowsImages.get(token);
  if (!img) return { error: 'Choose the Windows image again.' };
  if (img.sha256) return { sha256: img.sha256 };
  try {
    img.sha256 = await hashWindowsImage(img, (bytes) => sendProgress(e.sender, { stage: 'check', bytes, total: img.imageSize }), signal);
    return { sha256: img.sha256 };
  } catch (err) {
    if (signal.aborted) return { error: 'Cancelled.' };
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

// --- upgrading the firmware, keeping Windows and the settings -------------

/** Where the copies of the boards' UEFI settings are kept. */
const nvdataDir = () => join(app.getPath('userData'), 'nvdata-backups');

ipcMain.handle('upgrade:prepare', (e, board: BoardId, from: 'release' | 'file', dropped: unknown) => exclusive(async (signal): Promise<UpgradeImage | { error: string } | null> => {
  try {
    let path: string;
    let origin: string;
    let name: string;
    // Screenshots: the made-up releases have no file; a test image stands in for both choices.
    const testImage = !app.isPackaged ? process.env.WOA_IMAGER_TEST_FIRMWARE : undefined;
    if (from === 'release' && FAKE_RELEASES && testImage) from = 'file';
    if (from === 'file') {
      const pick = await chosenPath(dropped, {
        title: 'Choose an edk2-rk3576 eMMC image', properties: ['openFile'],
        filters: [{ name: 'Firmware image', extensions: ['img'] }, { name: 'All files', extensions: ['*'] }],
      }, testImage);
      if (typeof pick !== 'string') return pick;
      path = pick;
      name = path.split(/[\\/]/).pop()!;
      origin = name;
    } else {
      path = await firmwareFile(e.sender, board, signal);
      name = firmware!.images[board]!.file;
      origin = `edk2-rk3576 ${firmware!.tag}`;
    }
    const f = fileSource(path);
    let info;
    let mark;
    try { mark = markOf(f.fd); info = await checkNewImage(f, board); } finally { f.close(); }
    if (typeof info === 'string') return { error: info };
    return { served: from === 'file' ? await servePicked(path, name, mark) : serve(path, name), origin, version: info.version, dt: info.dt, nvdataLba: info.nvdata.lba, nvdataSectors: info.nvdata.sectors };
  } catch (err) {
    if (signal.aborted) return { error: 'Cancelled.' };
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

ipcMain.handle('upgrade:save-nvdata', (_e, board: BoardId, data: Uint8Array) => {
  try {
    if (!(data instanceof Uint8Array) || data.length === 0 || data.length > 1 << 20) return { error: 'Not a settings copy.' };
    mkdirSync(nvdataDir(), { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const path = join(nvdataDir(), `${board}-nvdata-${stamp}.bin`);
    writeFileSync(path, data);
    return { path: shownPath(path) };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

/** Before a write over MaskROM: the partition table and UEFI settings, with a note of what each is. */
ipcMain.handle('backup:save-before-write', (_e, board: BoardId, files: Array<{ name: string; data: Uint8Array }>, notes: string[]) => {
  try {
    if (!woaBoard(board)) return { error: 'Unknown board.' };
    if (!Array.isArray(files) || files.length === 0 || files.length > 4) return { error: 'Nothing to keep.' };
    for (const f of files) {
      const why = backupFileProblem(f);
      if (why) return { error: why };
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = join(nvdataDir(), `${board}-before-write-${stamp}`);
    mkdirSync(dir, { recursive: true });
    for (const f of files) writeFileSync(join(dir, f.name), f.data);
    const text = (Array.isArray(notes) ? notes : []).map((l) => String(l).replace(/[\r\n]/g, ' ')).join('\n');
    writeFileSync(join(dir, 'backup.txt'), `${text}\n`);
    return { path: shownPath(dir) };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

// --- UEFI settings ----------------------------------------------------------

ipcMain.handle('settings:schema', (_e, board: BoardId): SettingsSchema => {
  // Of another project's firmware only the options of the default system are used (woa/rk3588-boot.ts).
  const o = otherUefi?.[board];
  const f = o ? (o.features === 'failed' ? undefined : o.features) : firmware?.features.boards[board];
  return { tag: (o ? o.tag : firmware?.tag) ?? null, firmwareVersion: f?.firmwareVersion ?? null, ...(f?.settings !== undefined ? { section: f.settings } : {}) };
});

/** A settings copy to write back: a 192 KiB area (nvdata-*.bin), or a whole 16 MiB SPI NOR copy, whose area is taken. */
ipcMain.handle('settings:pick-backup', async () => {
  try {
    const r = await dialog.showOpenDialog(win!, {
      title: 'Choose a copy of the UEFI settings', defaultPath: nvdataDir(), properties: ['openFile'],
      filters: [{ name: 'UEFI settings copy', extensions: ['bin'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (r.canceled || r.filePaths.length === 0) return null;
    const path = r.filePaths[0];
    const size = statSync(path).size;
    if (size !== 0x30000 && size !== 16 << 20) return { error: 'This file is not a copy of the UEFI settings (it is neither 196608 bytes nor a whole 16 MiB SPI NOR copy).' };
    const all = new Uint8Array(readFileSync(path));
    return { name: path.split(/[\\/]/).pop()!, data: size === 0x30000 ? all : all.slice(0xfc0000, 0xff0000) };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

// --- Repair Windows ----------------------------------------------------------

/** From the page's opening to its end (automount.ts). */
const automount = new Automount(process.platform);
ipcMain.on('repair:open', (_e, on: unknown) => { automount.hold(on === true); });
app.on('will-quit', () => automount.hold(false));

/** The originals of a change to the Windows on a board, whole, before anything is written. They stay on this computer. */
ipcMain.handle('repair:keep', (_e, board: BoardId, files: Array<{ name: string; data: Uint8Array }>, notes: string[]) => {
  try {
    if (!woaBoard(board)) return { error: 'Unknown board.' };
    if (!Array.isArray(files) || !files.length || files.length > 8 || files.some((f) => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(String(f?.name)) || !(f.data instanceof Uint8Array) || f.data.length > 256 << 20)) return { error: 'Not a file to keep.' };
    const dir = join(nvdataDir(), `${board}-windows-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    mkdirSync(dir, { recursive: true });
    // SYSTEM has what Windows keeps to itself: only this user of the computer may read it.
    for (const f of files) writeFileSync(join(dir, f.name), f.data, { mode: 0o600 });
    writeFileSync(join(dir, 'about.txt'), `${(Array.isArray(notes) ? notes : []).map((l) => String(l).replace(/[\r\n]/g, ' ')).join('\n')}\n`);
    return { path: shownPath(dir) };
  } catch (err) { return { error: String((err as Error).message ?? err) }; }
});
const mayUpdate = (board: BoardId) => feature('repair-update-drivers', board, hereNow()).state === 'open';
/** What an install of this Windows on this board would take (shared/driver-releases.ts). */
const updateAsset = async (board: BoardId, build?: number) => {
  await readReleases(false);
  return packageAsset(defaultDriverRelease(driverRels?.map((x) => x.info) ?? [], winpe?.tag ?? null, build, board).tag ?? undefined);
};
const buildOf = (x: unknown) => (typeof x === 'number' && x > 10000 && x < 100000 ? Math.floor(x) : undefined);
ipcMain.handle('repair:newest', async (_e, board: BoardId, build: unknown) => {
  try {
    if (!mayUpdate(board)) return { error: 'Not for this board.' };
    const a = FAKE_RELEASES ? null : await updateAsset(board, buildOf(build));
    return a ? { label: a.label, size: a.asset.size } : { error: 'The woa-rockchip release has no driver package, or it could not be read.' };
  } catch (err) { return { error: String((err as Error).message ?? err) }; }
});
ipcMain.handle('repair:package', (e, from: unknown, board: BoardId, build: unknown) => exclusive(async (signal) => {
  try {
    if (!mayUpdate(board)) return { error: 'Not for this board.' };
    const windows = buildOf(build);
    let zip: string, label: string | null = null;
    if (from === 'file') {
      const r = await dialog.showOpenDialog(win!, { title: 'Choose the driver package (rockchip-drivers-arm64-*.zip)', properties: ['openFile'], filters: [{ name: 'Driver packages', extensions: ['zip'] }] });
      if (r.canceled || !r.filePaths.length) return null;
      zip = r.filePaths[0];
      if (statSync(zip).size > MAX_DRIVER_BYTES) return { error: 'This file is too large.' };
    } else {
      const a = await updateAsset(board, windows);
      if (!a) return { error: 'The woa-rockchip release has no driver package, or it could not be read.' };
      label = a.label;
      zip = await fetchListed(async () => (await updateAsset(board, windows))?.asset, 'The woa-rockchip release could not be read again.', (x) => sendProgress(e.sender, x), signal);
    }
    const p = await heavy('wholePackage', { zip, board, build: windows });
    return signal.aborted ? null : { label: label ?? p.version, zip: p.data };
  } catch (err) { return signal.aborted ? null : { error: String((err as Error).message ?? err) }; }
}, { error: 'Another job is running.' }));
ipcMain.handle('repair:pick', async (_e, what: unknown) => {
  try {
    const key = what === 'key';
    const r = await dialog.showOpenDialog(win!, {
      title: key ? 'Choose the public key' : 'Choose the kept copy', defaultPath: key ? join(homedir(), '.ssh') : nvdataDir(), properties: ['openFile', 'showHiddenFiles'],
      filters: [key ? { name: 'Public keys', extensions: ['pub'] } : { name: 'Kept copies', extensions: ['undo'] }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    if (statSync(r.filePaths[0]).size > (key ? 16 << 10 : 64 << 20)) return { error: 'This file is too large.' };
    return { data: new Uint8Array(readFileSync(r.filePaths[0])) };
  } catch (err) { return { error: String((err as Error).message ?? err) }; }
});

// --- the Partitions page ----------------------------------------------------

const partitionFiles = new Map<string, { path: string; mark: FileMark }>();
const backups = new Map<string, BackupFile>();
/** Unpackaged builds only: files instead of the dialogs, for tests and screenshots. */
const TEST_PARTS: { file?: string; files?: string[]; table?: string; saveDir?: string } = !app.isPackaged && process.env.WOA_IMAGER_TEST_PARTS ? JSON.parse(process.env.WOA_IMAGER_TEST_PARTS) : {};

ipcMain.handle('parts:pick-file', (e, from: unknown) => exclusive(async (signal): Promise<PartitionFile | { error: string } | null> => {
  const path = await chosenPath(from, { title: 'Choose the file to write', properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['img', 'bin', 'ext4', 'itb'] }, { name: 'All files', extensions: ['*'] }] }, TEST_PARTS.file);
  if (typeof path !== 'string') return path;
  const f = await takePartitionFile(e.sender, path, signal);
  if ('error' in f) return { error: f.error };
  return f;
}, { error: 'Another job is running.' }));

/** Looks at a file for the Partitions page and gives it a token; a write reads this very file, unchanged. */
async function takePartitionFile(wc: WebContents, path: string, signal: AbortSignal): Promise<PartitionFile | PartitionFileFault> {
  const name = basename(path);
  if (!isThere(path)) return { name, error: `${name} is no longer where it was.` };
  let mark: FileMark;
  try { const s = fileSource(path); try { mark = markOf(s.fd); } finally { s.close(); } } catch (err) { return { name, error: String((err as Error).message ?? err) }; }
  const f = await describeFile(path, (bytes, total) => sendProgress(wc, { stage: 'check', bytes, total }), signal);
  if ('error' in f) return { name, error: f.error };
  const token = randomBytes(16).toString('hex');
  // The page asks for files again and again; the newest ones are the ones it shows.
  for (const old of [...partitionFiles.keys()].slice(0, Math.max(0, partitionFiles.size - 4 * MAX_FILES))) partitionFiles.delete(old);
  partitionFiles.set(token, { path, mark });
  return { token, ...f };
}
async function takePartitionFiles(wc: WebContents, paths: string[], signal: AbortSignal): Promise<Array<PartitionFile | PartitionFileFault>> {
  const out: Array<PartitionFile | PartitionFileFault> = [];
  for (const p of paths) { signal.throwIfAborted(); out.push(await takePartitionFile(wc, p, signal)); }
  return out;
}
ipcMain.handle('parts:pick-files', (e, from: unknown) => exclusive(async (signal) => {
  let paths: string[];
  if (Array.isArray(from)) {
    const at = from.map((x) => { const d = droppedOf(x); return d ? droppedPath(d) : { error: 'That is not a file on this computer.' }; });
    const bad = at.find((x) => typeof x !== 'string');
    if (bad) return bad as { error: string };
    paths = at as string[];
  } else if (TEST_PARTS.files) paths = TEST_PARTS.files;
  else {
    const r = await dialog.showOpenDialog(win!, { title: 'Choose the files to write', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['img', 'bin', 'ext4', 'itb'] }, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled || !r.filePaths.length) return null;
    paths = r.filePaths;
  }
  if (paths.length > MAX_FILES) return { error: `Choose at most ${MAX_FILES} files.` };
  try { return await takePartitionFiles(e.sender, paths, signal); } catch (err) { return { error: signal.aborted ? 'Cancelled.' : String((err as Error).message ?? err) }; }
}, { error: 'Another job is running.' }));
const lastFiles = (board: unknown) => (woaBoard(String(board)) ? loadSettings().partitionFiles[String(board)] ?? [] : []);
ipcMain.handle('parts:last-files', (_e, board: unknown): LastPartitionFile[] => lastFiles(board).map((f) => ({ name: basename(f.path), part: f.part, there: isThere(f.path) })));
ipcMain.handle('parts:take-last', (e, board: unknown) => exclusive(async (signal) => {
  const last = lastFiles(board);
  try { return (await takePartitionFiles(e.sender, last.map((f) => f.path), signal)).map((f, i) => ({ ...f, part: last[i].part })); } catch (err) { return { error: signal.aborted ? 'Cancelled.' : String((err as Error).message ?? err) }; }
}, { error: 'Another job is running.' }));
ipcMain.handle('parts:keep-files', (_e, board: unknown, files: unknown) => {
  if (!woaBoard(String(board)) || !Array.isArray(files)) return;
  const s = loadSettings();
  // Only files the person chose in this run of the app, by their tokens: the page has no path to give.
  const list = files.flatMap((f: { token?: unknown; part?: unknown }) => { const at = partitionFiles.get(String(f?.token)); return at ? [{ path: at.path, part: String(f.part) }] : []; });
  saveSettings({ ...s, partitionFiles: cleanKeptFiles({ ...s.partitionFiles, [String(board)]: list }) });
});

ipcMain.handle('parts:serve-file', async (_e, token: string) => {
  const f = partitionFiles.get(token);
  if (!f) return { error: 'Choose the file again.' };
  try { return await servePicked(f.path, basename(f.path), f.mark); } catch (err) { return { error: String((err as Error).message ?? err) }; }
});

ipcMain.handle('parts:pick-table', async (_e, from: unknown) => {
  try {
    const path = await chosenPath(from, { title: 'Choose a partition table', properties: ['openFile'],
      filters: [{ name: 'Partition tables', extensions: ['bin', 'txt', 'img'] }, { name: 'All files', extensions: ['*'] }] }, TEST_PARTS.table);
    if (typeof path !== 'string') return path;
    if (statSync(path).size > 1 << 20) return { error: 'This file is too large to be a partition table.' };
    return { name: basename(path), data: new Uint8Array(readFileSync(path)) };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

ipcMain.handle('parts:backup-begin', async (_e, name: string, size: number) => {
  if (!Number.isSafeInteger(size) || size < 1) return { error: 'Nothing to back up.' };
  const file = backupName(name);
  let path = TEST_PARTS.saveDir ? join(TEST_PARTS.saveDir, file) : undefined;
  if (!path) {
    const r = await dialog.showSaveDialog(win!, { title: 'Save the backup', defaultPath: join(app.getPath('documents'), file) });
    if (r.canceled || !r.filePath) return null;
    path = r.filePath;
  }
  const b = await BackupFile.create(path, size);
  if ('error' in b) return b;
  const token = randomBytes(16).toString('hex');
  backups.set(token, b);
  return { token };
});
ipcMain.handle('parts:backup-write', (_e, token: string, data: unknown) => {
  const b = backups.get(token);
  return b && data instanceof Uint8Array ? b.write(data) : 'The backup file is closed.';
});
ipcMain.handle('parts:backup-end', async (_e, token: string, sum: boolean) => {
  const b = backups.get(token);
  backups.delete(token);
  if (!b) return { error: 'The backup file is closed.' };
  const r = await b.finish(sum === true);
  return 'path' in r ? { ...r, path: shownPath(r.path) } : r;
});
const dropBackup = (token: string) => { backups.get(token)?.abort(); backups.delete(token); };
ipcMain.handle('parts:backup-abort', (_e, token: string) => dropBackup(token));
// Closed in the middle of a backup: no half file stays.
app.on('will-quit', () => { for (const token of [...backups.keys()]) dropBackup(token); });

// --- restoring Armbian or a factory image ----------------------------------

// Tests: a local server in place of Armbian's (every address goes to it, behind its own), and the key its images are signed with.
const testArmbian = app.isPackaged ? undefined : process.env.WOA_IMAGER_TEST_ARMBIAN;
const TEST_ARMBIAN = testArmbian ? JSON.parse(testArmbian) as { base: string; key: { fingerprint: string; packet: string } } : null;
const armbianFetch = (url: string, init?: RequestInit) => fetchHttps(TEST_ARMBIAN ? `${TEST_ARMBIAN.base}/${encodeURIComponent(url)}` : url, init);
const FAKE_ARMBIAN = FAKE_RELEASES && !TEST_ARMBIAN;
const FAKE_ARMBIAN_VERSION = (!app.isPackaged && process.env.WOA_IMAGER_FAKE_ARMBIAN_VERSION) || '26.11.0-trunk.137';
const armbianFound = new Map<string, ArmbianImage>();
const armbianKey = (board: BoardId, id: string) => `${board}:${id}`;
/** The offers last listed that are nightly builds (looked up on dl.armbian.com/nightly/). */
const armbianNightly = new Set<string>();
/** What the list said of each image, to compare with the file that is found. */
const armbianOffered = new Map<string, ArmbianOffer>();

/** Screenshots: Armbian's offers as the index had them on 2026-11-24, no network. */
function fakeArmbianOffers(board: BoardId): ArmbianOffer[] {
  const k = (branch: string) => (branch === 'edge' ? '7.3.5' : '6.1.172');
  const rows: Array<[string, string, string, number, boolean]> = [
    ['trixie', 'vendor', 'minimal', 352968008, true], ['trixie', 'edge', 'minimal', 370574004, false],
    ['resolute', 'vendor', 'minimal', 365602440, false], ['resolute', 'edge', 'minimal', 370312004, false],
    ['resolute', 'vendor', 'gnome', 984104848, true], ['resolute', 'edge', 'gnome', 1002010176, false],
    ['resolute', 'vendor', 'kde-plasma', 1203277816, false], ['resolute', 'edge', 'kde-plasma', 1235194848, false],
  ];
  return parseArmbianIndex({ assets: rows.map(([distro, branch, variant, size, promoted]) => ({
    board_slug: ARMBIAN_RESTORE[board]!.slug, file_extension: 'img.xz', file_application: '', distro, branch, variant,
    // The ROCK 4D's vendor images are nightly builds only (armbian-restore.ts).
    redi_url: `https://dl.armbian.com/${board === 'rock4d' && branch === 'vendor' ? 'nightly/' : ''}${ARMBIAN_RESTORE[board]!.slug}/${distro[0].toUpperCase()}${distro.slice(1)}_${branch}_${variant}`,
    file_size: String(size), file_date: '2026-11-20T19:44:46Z', promoted: String(promoted), armbian_version: FAKE_ARMBIAN_VERSION, kernel_version: k(branch),
  })) }, ARMBIAN_RESTORE[board]!.slug);
}

/** The pre-releases of Armbian (woa/armbian-prerelease.ts), from the catalog like the app's own lists; kept for ten minutes, a failure not at all. */
let armbianPre: { at: number; list: Promise<GithubRelease[]> } | null = null;
function armbianPrereleases(): Promise<GithubRelease[]> {
  // The tests with a server in place of Armbian's have none.
  if (TEST_ARMBIAN) return Promise.resolve([]);
  if (armbianPre && Date.now() - armbianPre.at < 600_000) return armbianPre.list;
  const list = releaseSource(fetchHttps, releaseStoreFile, { catalog: useCatalog && armbianCatalog }).armbianPrereleases();
  const mine = armbianPre = { at: Date.now(), list };
  list.catch(() => { if (armbianPre === mine) armbianPre = null; });
  return list;
}
/** False once the catalog's list named a file that GitHub does not have like that: it is up to an hour old. */
let armbianCatalog = true;

ipcMain.handle('restore:list-armbian', async (_e, board: BoardId): Promise<{ offers: ArmbianOffer[] } | { error: string }> => {
  try {
    const offers = FAKE_ARMBIAN ? fakeArmbianOffers(board) : await listWithPrereleases(board, armbianFetch, armbianPrereleases);
    for (const o of offers) { armbianNightly[o.nightly ? 'add' : 'delete'](armbianKey(board, o.id)); armbianOffered.set(armbianKey(board, o.id), o); }
    return { offers };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

ipcMain.handle('restore:find-armbian', async (_e, board: BoardId, id: string): Promise<ArmbianChoice | { error: string }> => {
  try {
    let a: ArmbianImage;
    if (FAKE_ARMBIAN) {
      const o = fakeArmbianOffers(board).find((x) => x.id === id);
      if (!o) throw new Error(`No ${id}.`);
      const imageBytes = o.desktop ? 6979321856 : 2059403264;
      const slugName = ARMBIAN_RESTORE[board]!.slug.replace(/^./, (c) => c.toUpperCase());
      a = { board, id, branch: o.branch, file: `Armbian_community_${o.version}_${slugName}_${o.distro}_${o.branch}_${o.kernel}_${o.variant}${o.desktop ? '_desktop' : ''}.img.xz`,
        url: 'https://example.invalid/a.img.xz', size: o.size, sha256: '0'.repeat(64), asc: '', version: o.version, kernel: o.kernel, distro: o.distro,
        variant: o.variant, signed: o.date, desktop: o.desktop, imageBytes, minBytes: minimumDiskBytes(imageBytes, o.desktop) };
    } else {
      // The file must be the one of the list that was shown (restore.ts): size and version.
      const r = await findOfferedArmbian(board, id, armbianOffered.get(armbianKey(board, id)), armbianFetch, undefined, armbianNightly.has(armbianKey(board, id)));
      if (r.reread) console.log(`armbian: ${id} was not the image of the list any more; the list was read again and names it`);
      a = r.image;
    }
    armbianFound.set(armbianKey(board, id), a);
    if (a.prerelease) console.log(`armbian: ${a.file} is from a pre-release: ${a.asc === null ? 'no signature, checked with the SHA-256 of GitHub' : 'signed'}`);
    return { id, branch: a.branch, file: a.file, size: a.size, version: a.version, kernel: a.kernel, distro: a.distro, variant: a.variant,
      signed: a.signed, desktop: a.desktop, imageBytes: a.imageBytes, minBytes: a.minBytes, ...(a.prerelease ? { prerelease: { signed: a.asc !== null } } : {}) };
  } catch (err) {
    if (armbianOffered.get(armbianKey(board, id))?.prerelease && /^GitHub /.test(String((err as Error).message))) { armbianPre = null; armbianCatalog = false; }
    return { error: String((err as Error).message ?? err) };
  }
});

/** Armbian images the person has on this computer, by the id the page chooses them with. */
const armbianLocal = new Map<string, LocalArmbian>();

/** Reads and checks such a file; the answer has the shape of an image of the list. */
async function localArmbian(wc: WebContents, path: string, board: BoardId, signal: AbortSignal): Promise<ArmbianChoice> {
  const x = await inspectLocalArmbian(path, board, {
    fetch: FAKE_ARMBIAN ? null : armbianFetch, nightly: (id) => armbianNightly.has(armbianKey(board, id)), key: TEST_ARMBIAN?.key,
    progress: (bytes, total) => sendProgress(wc, { stage: 'check', bytes, total }), signal,
  });
  const id = `local:${randomBytes(16).toString('hex')}`;
  armbianLocal.set(id, x);
  const s = x.said;
  return { id, branch: s?.branch ?? '', file: x.name, size: x.size, version: s?.version ?? '', kernel: s?.kernel ?? '', distro: s?.distro ?? '', variant: s?.variant.replace(/_desktop$/, '') ?? '',
    signed: x.signed, desktop: x.desktop, imageBytes: x.imageBytes, minBytes: x.minBytes, local: x.local };
}

ipcMain.handle('restore:pick-armbian', (e, board: BoardId, from: unknown) => exclusive(async (signal): Promise<ArmbianChoice | { error: string } | null> => {
  try {
    if (!ARMBIAN_RESTORE[board]) return { error: 'Unknown board.' };
    const path = await chosenPath(from, {
      title: 'Choose an Armbian image', properties: ['openFile'],
      filters: [{ name: 'Armbian image', extensions: ['img', 'xz'] }, { name: 'All files', extensions: ['*'] }],
    }, !app.isPackaged ? process.env.WOA_IMAGER_TEST_PICK_ARMBIAN : undefined);
    if (typeof path !== 'string') return path;
    return await localArmbian(e.sender, path, board, signal);
  } catch (err) {
    if (signal.aborted) return { error: 'Cancelled.' };
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

interface ArmbianReady { path: string; name: string; size: number; sha256: string; minBytes: number; /** The person's own unpacked file, read where it is. */ picked?: LocalArmbian }

/** A file of this computer as armbianFile gives it: an .img as it is, an .img.xz unpacked into the cache. `hash`: the write needs the SHA-256. */
async function localArmbianFile(wc: WebContents, x: LocalArmbian, hash: boolean, signal: AbortSignal): Promise<ArmbianReady> {
  const progress = (p: JobProgress) => sendProgress(wc, p);
  const gone = async () => { const bad = await localArmbianGone(x); if (bad) throw new Error(bad); };
  await gone();
  if (!x.xz) {
    const sha256 = hash ? await sha256OfFile(x.path, (bytes) => progress({ stage: 'check', bytes, total: x.size }), signal) : '';
    await gone();
    return { path: x.path, name: x.name, size: x.size, sha256, minBytes: x.minBytes, picked: x };
  }
  const dir = join(cacheDir(), 'armbian');
  const name = x.name.replace(/\.xz$/i, '');
  const keep = join(dir, name), from = createHash('sha256').update(JSON.stringify(x.mark)).digest('hex');
  const done = (size: number, sha256: string) => ({ path: keep, name, size, sha256, minBytes: minimumDiskBytes(size, x.desktop) });
  const kept = await readKept(keep, from, progress);
  if (kept) return done(kept.size, kept.sha256);
  removeDir(dir);
  await needSpace(cacheDir(), x.imageBytes, 'the Armbian image');
  const out = await decompress(x.path, dir, progress, signal, x.imageBytes).catch((e: unknown) => {
    if (signal.aborted || /is full\./.test(String(e))) throw e;
    throw new Error(`"${x.name}" cannot be unpacked. It is damaged or incomplete: get it again. (${(e as Error).message}) Nothing was written.`);
  });
  await gone();
  await moveFile(out.path, keep);
  noteKept(keep, out, from);
  return done(out.size, out.sha256);
}

/** Armbian's image for the board, downloaded, checked (SHA-256, signature) and decompressed into the cache; or the person's own file. */
async function armbianFile(wc: WebContents, board: BoardId, id: string, signal: AbortSignal, hash = false): Promise<ArmbianReady> {
  if (isLocalImage(id)) {
    const x = armbianLocal.get(id);
    if (!x) throw new Error('Choose the Armbian image again.');
    return localArmbianFile(wc, x, hash, signal);
  }
  const a = armbianFound.get(armbianKey(board, id));
  if (!a) throw new Error('Look up the Armbian image again.');
  const progress = (p: JobProgress) => sendProgress(wc, p);
  const dir = join(cacheDir(), 'armbian');
  const name = a.file.replace(/\.xz$/, '');
  const keep = join(dir, name);
  const done = (size: number, sha256: string) => ({ path: keep, name, size, sha256, minBytes: minimumDiskBytes(size, a.desktop) });
  // Room for the download and the unpacked image (a desktop: about 8 GB) before the first byte, not after an hour.
  const there = (f: string) => { try { return statSync(join(cacheDir(), f)).size; } catch { return 0; } };
  const kept = await readKept(keep, a.sha256, progress);
  if (!kept) removeDir(dir);
  await needSpace(cacheDir(), Math.max(0, a.size - Math.max(there(a.file), there(`${a.file}.part`))) + (kept ? 0 : a.imageBytes ?? 0), 'the Armbian image');
  const xz = await fetchImage({ file: a.file, url: a.url, size: a.size, sha256: a.sha256, sample: false }, cacheDir(), progress, signal, armbianFetch);
  const bad = await checkSigned(xz, a, (bytes) => progress({ stage: 'check', bytes, total: a.size }), signal, TEST_ARMBIAN?.key);
  if (bad) { rmSync(xz, { force: true }); throw new Error(`${bad} The download was deleted.`); }
  if (kept) return done(kept.size, kept.sha256);
  const out = await decompress(xz, dir, progress, signal, a.imageBytes ?? undefined);
  await moveFile(out.path, keep);
  noteKept(keep, out, a.sha256);
  return done(out.size, out.sha256);
}

/** The drive's size, as the drive list has it; null when it is not listed. */
async function driveSize(device: string): Promise<number | null> {
  const drives = await drivelist.list() as unknown as Array<{ device: string; size: number | null }>;
  return drives.find((d) => d.device === device)?.size ?? null;
}

/** The end of a write to a drive of this computer, which may have been pulled out. */
async function ended(r: { ok: true; sha256?: string; skipped?: true } | { ok: false; reason: string; detail?: string }, device: string): Promise<JobResult> {
  if (r.ok) return { ok: true, sha256: r.sha256 ?? '', ...(r.skipped ? { skipped: true as const } : {}) };
  const { reason, detail } = driveLeft(r, await driveSize(device).catch(() => 0));
  return { ok: false, reason, ...(detail ? { detail } : {}) };
}

/** SHA-256 of a whole file, read in pieces. */
async function fileSha256(path: string, signal?: AbortSignal): Promise<string> {
  const h = createHash('sha256');
  for await (const piece of createReadStream(path, { signal, highWaterMark: 4 << 20 })) h.update(piece as Buffer);
  return h.digest('hex');
}

/** Write an image file to a removable drive of this computer (the Roxora path: elevated helper or authopen), read back and compared. */
async function writeImageToDrive(wc: WebContents, signal: AbortSignal, img: { path: string; size: number; sha256: string; picked?: LocalArmbian }, device: string, drive: DriveId | null): Promise<JobResult> {
  // Tests (unpackaged builds): a file stands for the card, so that what gets onto it can be looked at.
  const card = !app.isPackaged ? process.env.WOA_IMAGER_TEST_CARD : undefined;
  if (card) {
    copyFileSync(img.path, card);
    return await fileSha256(card) === img.sha256 ? { ok: true, sha256: img.sha256 } : { ok: false, reason: 'The card does not hold the image.' };
  }
  // Before the password is asked for; the writer looks again.
  const other = await otherDrive(device, await driveSize(device), drive);
  if (other) return { ok: false, reason: other };
  // The file as it is now, which was checked: the writer with administrator rights takes no other one (write-helper.ts).
  let imageSum = '';
  try { if (process.platform !== 'darwin') imageSum = img.picked ? img.sha256 : await fileSha256(img.path, signal); } catch (e) {
    return { ok: false, reason: signal.aborted ? 'Cancelled. Nothing was written.' : 'The image file cannot be read. Nothing was written.', ...(signal.aborted ? {} : { detail: String((e as Error).message) }) };
  }
  const out = process.platform === 'darwin'
    ? await macWrite({
      signal, skip: skipCheck.signal, image: img.path, device, expect: drive, extractSize: img.size, extractSha256: img.sha256, helperPath: writerPath(RAWDISK),
      onProgress: (p) => sendProgress(wc, { stage: p.stage, bytes: p.bytes, total: img.size, speed: p.speed, ...(p.skippable ? { skippable: true as const } : {}) }),
    })
    : await runHelper({
      signal, skip: skipCheck.signal,
      launch: (dir) => helperLaunch({ writerPath: writerPath(), dir, appImage: process.env.APPIMAGE }),
      args: (socket, token) => ['--socket', socket, '--token', token, '--image', img.path, '--image-sha256', imageSum, '--device', device,
        '--extract-size', String(img.size), '--extract-sha256', img.sha256, '--expect', packDriveId(drive!)],
      onMessage: (m) => { if (m.type === 'progress') sendProgress(wc, { stage: m.stage, bytes: m.bytes, total: img.size, speed: m.speed, ...(m.skippable ? { skippable: true as const } : {}) }); },
      elevate: sudoPromptElevate,
    });
  return ended(out, device);
}

/** Armbian, the SD card variant of the firmware, or a factory system, onto an SD card or USB drive of this computer. */
ipcMain.handle('restore:write-drive', (e, req: DriveWriteRequest) => exclusive(async (signal): Promise<JobResult> => {
  try {
    if (req.kind === 'factory-card') {
      const f = factoryImages.get(req.token);
      if (!f) return { ok: false, reason: 'Choose the update.img again. Nothing was written.' };
      const bad = await factoryMd5Problem(e.sender, f, signal);
      if (bad) return { ok: false, reason: bad };
      // Before the password is asked for; the writer looks again.
      const other = await otherDrive(req.device, await driveSize(req.device), req.drive);
      if (other) return { ok: false, reason: other };
      return await runDriveJob(e.sender, signal, { kind: 'factory-card', device: req.device, expect: req.drive, boardId: req.board, image: f.path, mark: f.mark }, f.size, 'the system');
    }
    let img: { path: string; size: number; sha256: string };
    const own = woaBoard(req.board);
    if (req.kind === 'uefi-sd' && own?.more) {
      // One image for every place; that it is this board's is looked at in the image itself, too.
      if (feature('firmware-card', own.id, hereNow()).state !== 'open') return { ok: false, reason: 'This is switched off. Nothing was written.' };
      const f = await otherFirmwareFile(e.sender, own.id, signal);
      const data = new Uint8Array(readFileSync(f.path));
      const bad = await firmwareImageProblem(own, f.name, data);
      if (bad) return { ok: false, reason: `${bad} Nothing was written.` };
      img = { path: f.path, size: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    }
    else if (req.kind === 'armbian') {
      const a = await armbianFile(e.sender, req.board, req.id, signal, true);
      const have = await driveSize(req.device);
      if (have !== null && have < a.minBytes) {
        return { ok: false, reason: `The drive is ${(have / 1e9).toFixed(1)} GB; this Armbian image needs at least ${(a.minBytes / 1e9).toFixed(1)} GB (the image and room for its first start). Nothing was written.` };
      }
      img = a;
    }
    else {
      const a = firmware?.sdcard[req.board];
      if (!a) return { ok: false, reason: 'The edk2-rk3576 release has no SD card image for this board.' };
      const path = await fetchListed(() => firmware?.sdcard[req.board], 'The edk2-rk3576 release has no SD card image for this board.', (p) => sendProgress(e.sender, p), signal);
      // The list may have been read again on the way, with a newer image: its size and hash, not those of before.
      const now = firmware?.sdcard[req.board] ?? a;
      img = { path, size: now.size, sha256: now.sha256 };
    }
    return await writeImageToDrive(e.sender, signal, img, req.device, req.drive);
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: 'Cancelled.' };
    return { ok: false, reason: String((err as Error).message ?? err) };
  }
}, { ok: false, reason: 'Another write is running.' }, req.device));

ipcMain.handle('restore:prepare-armbian', (e, board: BoardId, id: string) => exclusive(async (signal) => {
  // Tests (unpackaged builds): an image of theirs instead of the download.
  if (!app.isPackaged && process.env.WOA_IMAGER_TEST_ARMBIAN_IMAGE && !isLocalImage(id)) return serve(process.env.WOA_IMAGER_TEST_ARMBIAN_IMAGE, 'armbian.img');
  try {
    const f = await armbianFile(e.sender, board, id, signal);
    const emmc = woaBoard(board)?.emmc?.bytes ?? null;
    if (emmc !== null && emmc < f.minBytes) return { error: `This Armbian image needs at least ${(f.minBytes / 1e9).toFixed(1)} GB; the board's eMMC has ${(emmc / 1e9).toFixed(1)} GB. Nothing was written.` };
    return f.picked ? await servePicked(f.path, f.name, f.picked.mark) : serve(f.path, f.name);
  } catch (err) {
    if (signal.aborted) return { error: 'Cancelled.' };
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

const factoryImages = new Map<string, FactoryImage & { md5Checked?: boolean }>();

/** The MD5 inside the package, once per chosen file: what is wrong, or null. */
async function factoryMd5Problem(wc: WebContents, f: FactoryImage & { md5Checked?: boolean }, signal: AbortSignal): Promise<string | null> {
  if (f.md5Checked) return await pickedProblem(f.path, f.mark);
  const bad = await checkFactoryMd5(f, (bytes, total) => sendProgress(wc, { stage: 'check', bytes, total }), signal);
  // The rest of the file, and what was read while it was being changed.
  const changed = await pickedProblem(f.path, f.mark);
  if (!bad && !changed) f.md5Checked = true;
  return bad ?? changed;
}

ipcMain.handle('restore:pick-factory', async (_e, boardId: BoardId, to: 'emmc' | 'card', from: unknown): Promise<FactoryChoice | { error: string } | null> => {
  const path = await chosenPath(from, {
    title: 'Choose the update.img',
    properties: ['openFile'],
    filters: [{ name: 'Rockchip firmware', extensions: ['img'] }, { name: 'All files', extensions: ['*'] }],
  }, !app.isPackaged ? process.env.WOA_IMAGER_TEST_FACTORY : undefined);
  if (typeof path !== 'string') return path;
  try {
    const f = inspectFactory(path);
    const token = randomBytes(16).toString('hex');
    factoryImages.set(token, f);
    const board = woaBoard(boardId);
    if (!board) return { error: 'Unknown board.' };
    const plan = planFactory(f.info, null, board.soc);
    return {
      token, fileName: f.fileName, size: f.size, chip: f.info.chip, loaderChip: f.info.loader?.chip ?? null,
      model: f.info.model, manufacturer: f.info.manufacturer, version: f.info.version, released: f.info.released, hasMd5: !!f.info.md5,
      partitions: f.info.parts.map((p) => ({ name: p.name, lba: p.lba, bytes: p.size, sparse: p.sparse })),
      refuse: to === 'card' ? factoryCardProblem(board, f.info) : 'stop' in plan ? plan.stop : null,
      cardBytes: factoryCardMinBytes(f.info),
    };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

ipcMain.handle('restore:prepare-factory', (e, token: string) => exclusive(async (signal) => {
  const f = factoryImages.get(token);
  if (!f) return { error: 'Choose the update.img again.' };
  try {
    const bad = await factoryMd5Problem(e.sender, f, signal);
    if (bad) return { error: bad };
    return await servePicked(f.path, f.fileName, f.mark);
  } catch (err) {
    if (signal.aborted) return { error: 'Cancelled.' };
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

ipcMain.handle('woa:serve-windows', (_e, token: string) => {
  const img = windowsImages.get(token);
  if (!img) return { error: 'Choose the Windows image again.' };
  return servePicked(img.path, img.fileName, img.mark).catch((err: unknown) => ({ error: `${String((err as Error).message ?? err)} Nothing was written.` }));
});

// --- what goes with the image: OpenSSH, extra drivers -------------------------------

/** The OpenSSH release files, from the pinned Win32-OpenSSH zip (downloaded once, checked). */
async function opensshFiles(wc: WebContents, signal: AbortSignal): Promise<Array<{ path: string; data: Uint8Array }>> {
  const zip = await fetchImage({ ...OPENSSH, sample: false }, cacheDir(), (p) => sendProgress(wc, p), signal);
  return (await heavy('unzip', { zip }))
    .filter((e) => e.path.startsWith(OPENSSH.root) && e.data.length > 0)
    .map((e) => ({ path: `openssh/${e.path.slice(OPENSSH.root.length)}`, data: e.data }));
}

const MAX_DRIVER_BYTES = 512 << 20;
const driverFolders = new Map<string, { dir: string; name: string; files: string[]; bytes: number }>();

function readDriverFolder(dir: string): { token: string; name: string; files: number; bytes: number; infs: number } | { error: string } {
  const files: string[] = [];
  let bytes = 0;
  const walk = (d: string, depth: number) => {
    if (depth > 8) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) { files.push(p); bytes += statSync(p).size; }
    }
  };
  try { walk(dir, 0); } catch (err) { return { error: String((err as Error).message ?? err) }; }
  const infs = files.filter((f) => /\.inf$/i.test(f)).length;
  if (!infs) return { error: 'driver.noinf' };
  if (bytes > MAX_DRIVER_BYTES || files.length > 5000) return { error: 'driver.toobig' };
  const token = randomBytes(16).toString('hex');
  const name = dir.split(/[\\/]/).filter(Boolean).pop() ?? 'drivers';
  driverFolders.set(token, { dir, name, files, bytes });
  return { token, name, files: files.length, bytes, infs };
}

async function driverFiles(token: string): Promise<Array<{ path: string; data: Uint8Array }>> {
  const f = driverFolders.get(token);
  if (!f) throw new Error('Choose the driver folder again.');
  const safe = f.name.replace(/[^A-Za-z0-9._-]/g, '_') || 'drivers';
  return Promise.all(f.files.map(async (p) => ({
    path: `extra-drivers/${safe}/${p.slice(f.dir.length).split(/[\\/]/).filter(Boolean).map((x) => x.replace(/[\\:*?"<>|]/g, '_')).join('/')}`,
    data: new Uint8Array(await readFile(p)),
  })));
}

/**
 * Rockchip Tools: the program of its own newest release, else the woa-rockchip release's rockchip-tools-arm64*.zip,
 * or in an unpackaged run, for testing a build not yet released, WOA_IMAGER_RK3576_TOOLS_URL with
 * _SHA256 and _SIZE (e.g. the CI artifact's zip put somewhere reachable).
 */
function toolsAsset(): { file: string; url: string; size: number; sha256: string } | null {
  const url = app.isPackaged ? undefined : process.env.WOA_IMAGER_RK3576_TOOLS_URL;
  const sha = process.env.WOA_IMAGER_RK3576_TOOLS_SHA256;
  const size = Number(process.env.WOA_IMAGER_RK3576_TOOLS_SIZE);
  if (url && sha && /^[0-9a-f]{64}$/i.test(sha) && size > 0) return { file: 'rk3576-tools-arm64.zip', url, size, sha256: sha.toLowerCase() };
  return toolsProgram ?? winpe?.tools ?? null;
}

/** The bundle, checked against its SHA-256, as files under rk3576-tools/ (the folder holding offline-install.cmd). */
async function toolsFiles(wc: WebContents, signal: AbortSignal): Promise<Array<{ path: string; data: Uint8Array }>> {
  const a = toolsAsset();
  if (!a) throw new Error('No release of Rockchip Tools was found. Turn the Rockchip Tools off, or try again later.');
  const zip = await fetchListed(toolsAsset, 'The release of Rockchip Tools could not be read again.', (p) => sendProgress(wc, p), signal);
  const entries = await heavy('unzip', { zip });
  const marker = entries.find((e) => /(^|\/)offline-install\.cmd$/i.test(e.path));
  if (!marker) throw new Error('The Rockchip Tools bundle has no offline-install.cmd.');
  const root = marker.path.slice(0, marker.path.length - 'offline-install.cmd'.length);
  return entries.filter((e) => e.path.startsWith(root) && e.data.length > 0 && !e.path.split('/').includes('..'))
    .map((e) => ({ path: `rk3576-tools/${e.path.slice(root.length)}`, data: e.data }));
}

const DRIVERS_OVERRIDE = app.isPackaged ? undefined : process.env.WOA_IMAGER_RK3576_DRIVERS_URL;
/**
 * The RK3576 Windows driver package: the woa-rk3576 release's
 * rk3576-drivers-arm64*.zip, or in an unpackaged run, for testing a build not yet released,
 * WOA_IMAGER_RK3576_DRIVERS_URL with _SHA256 and _SIZE (e.g. the CI
 * artifact's zip put somewhere reachable).
 */
function driversAsset(): { file: string; url: string; size: number; sha256: string } | null {
  const url = DRIVERS_OVERRIDE;
  const sha = process.env.WOA_IMAGER_RK3576_DRIVERS_SHA256;
  const size = Number(process.env.WOA_IMAGER_RK3576_DRIVERS_SIZE);
  if (url && sha && /^[0-9a-f]{64}$/i.test(sha) && size > 0) return { file: 'rk3576-drivers-arm64.zip', url, size, sha256: sha.toLowerCase() };
  return winpe?.drivers ?? null;
}

/**
 * The board's drivers from the package (checked against the release's
 * SHA-256, then each file against the package's SHA256SUMS.txt), as files
 * under rk3576-drivers/, and the firmware files they need (firmwareFor). A
 * release without a usable package stops the install: the WinPE image's own
 * drivers are storage, network and little more, and nothing on the board
 * would say why the GPU, audio, Wi-Fi and the rest are missing.
 */
async function packageDriverFiles(wc: WebContents, signal: AbortSignal, board: BoardId, build?: number, tag?: string, opts: SelectOptions = {}): Promise<Array<{ path: string; data: Uint8Array }>> {
  const p = await packageAsset(tag);
  if (!p) {
    if (FAKE_RELEASES) return [];
    const why = winpe?.problems.find((x) => /drivers-arm64/.test(x));
    throw new Error(`The woa-rockchip release ${winpeTier?.label ?? winpe?.tag ?? ''} has no driver package this app can use${why ? ` (${why})` : ''}, so Windows would lack most of the board's drivers. If the release was just being updated, try again in a few minutes; or choose another release in Settings. Nothing was written.`);
  }
  const zip = await fetchListed(async () => (await packageAsset(tag))?.asset, 'The woa-rockchip release could not be read again.', (x) => sendProgress(wc, x), signal);
  const selection = await heavy('drivers', { zip, board, build, opts });
  const stamp = driverStamp({ release: p.label, commit: p.commit, file: p.asset.file, sha256: p.asset.sha256, selection, board, build });
  // The package itself, for Rockchip Tools on the board (firstboot step driver-package): "Reinstall" then needs no network.
  const whole = mayUpdate(board) ? [{ path: DRIVERS_WHOLE, data: new Uint8Array(await readFile(zip)) }] : [];
  return [...selection.files, { path: DRIVERS_STAMP, data: new TextEncoder().encode(stamp) }, ...whole, ...await firmwareFor(wc, signal, board, selection)];
}

/**
 * The firmware files the board's drivers read (driver-firmware.ts), downloaded here so that a board without
 * a wired network has Wi-Fi at its first start. One that cannot be downloaded is not an error: the first
 * start fetches it, and the audit says so.
 */
async function firmwareFor(wc: WebContents, signal: AbortSignal, board: BoardId, selection: PackageSelection): Promise<StagedFile[]> {
  const got: Array<{ file: ReturnType<typeof wantedFirmware>[number]; data: Uint8Array }> = [];
  for (const file of wantedFirmware(board, selection)) {
    const get = (url: string) => fetchImage({ file: `firmware-${file.dest.replace(/\//g, '-')}`, url, size: file.size, sha256: file.sha256, sample: false }, cacheDir(), (x) => sendProgress(wc, x), signal);
    try {
      const path = await get(file.url).catch((e: unknown) => {
        const other = signal.aborted ? null : mirrorUrl(file.url);
        if (!other) throw e;
        console.log(`${file.dest}: ${(e as Error).message}; trying ${new URL(other).host}`);
        return get(other);
      });
      got.push({ file, data: new Uint8Array(readFileSync(path)) });
    } catch (e) {
      if (signal.aborted) throw e;
      console.log(`${file.dest}: ${(e as Error).message}; left to the first start`);
    }
  }
  return stagedFirmware(selection, got);
}

/**
 * The driver package to install: the test override (driversAsset), the
 * chosen release's (`tag`, checked against that release's SHA256SUMS.txt
 * and GitHub's digest), else the WinPE release's. Null: none, the WinPE's
 * own drivers are installed.
 */
async function packageAsset(tag?: string): Promise<{ asset: { file: string; url: string; size: number; sha256: string }; label: string; commit: string | null } | null> {
  if (DRIVERS_OVERRIDE || !tag || tag === winpe?.tag) {
    const a = driversAsset();
    return a ? { asset: a, label: DRIVERS_OVERRIDE ? 'test override' : winpeTier?.label ?? winpe?.tag ?? '?', commit: winpeTier?.commit ?? null } : null;
  }
  const x = driverRels?.find((r) => r.info.tag === tag);
  if (!x) throw new Error(`woa-rockchip ${tag} is not in the list of driver packages any more. Choose the drivers again. Nothing was written.`);
  const a = releaseAsset(x.rel, await releaseSums(x.rel, WINPE_REPO, (u) => fetchHttps(u)), x.info.file);
  if (typeof a === 'string') throw new Error(`${a}. Nothing was written.`);
  return { asset: a, label: x.info.label, commit: x.info.commit };
}

/**
 * Google's Chrome MSI for Windows on Arm, downloaded from Google at write
 * time (it is not ours to ship) and kept a week. Google publishes no
 * checksum for it: here it must be an MSI for Arm64 of a plausible size;
 * on the board SetupComplete.cmd installs it only when its Authenticode
 * signature is valid and Google LLC's (trim.ts chromeFirstStart).
 */
async function chromeFiles(wc: WebContents, signal: AbortSignal): Promise<Array<{ path: string; data: Uint8Array }>> {
  const dest = join(cacheDir(), CHROME_MSI.file);
  const fresh = (() => { try { return Date.now() - statSync(dest).mtimeMs < 7 * 86400e3; } catch { return false; } })();
  if (!fresh) {
    mkdirSync(cacheDir(), { recursive: true });
    // Named: it is the one file here from Google, and the one an install can do without.
    const failed = (why: string) => new Error(`Google Chrome could not be downloaded from dl.google.com (${why}). Try again, or install without it: turn off the recommended trimming, or Chrome alone in Advanced mode. Nothing was written.`);
    try {
      const r = await fetchHttps(CHROME_MSI.url, { signal });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
      // Google sends it gzipped: content-length is the size on the way, not the file's, which has a header of its own.
      const total = Number(r.headers.get('x-identity-content-length') ?? (r.headers.get('content-encoding') ? 0 : r.headers.get('content-length'))) || 0;
      let done = 0;
      const count = new Transform({ transform(c: Buffer, _enc, cb) { done += c.length; sendProgress(wc, { stage: 'download', bytes: done, total: total || done }); cb(null, c); } });
      // pipeline: a full disk ends it with an error instead of a run that waits for ever.
      await pipeline(Readable.fromWeb(r.body as never), count, createWriteStream(`${dest}.part`), { signal });
      if (total && done !== total) throw new Error('the download ended early');
    } catch (e) {
      rmSync(`${dest}.part`, { force: true });
      if (signal.aborted) throw e;
      throw failed(String((e as Error)?.message ?? e));
    }
    await moveFile(`${dest}.part`, dest);
  }
  const data = new Uint8Array(await readFile(dest));
  const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every((b, i) => data[i] === b);
  if (!ole || data.length < 50e6 || data.length > 600e6 || !Buffer.from(data.buffer, data.byteOffset, data.length).includes('Arm64;')) {
    rmSync(dest, { force: true });
    throw new Error('What Google sent is not the Chrome installer for Windows on Arm. Nothing was written.');
  }
  return [
    { path: CHROME_MSI.path, data },
    { path: 'chrome/defaults.xml', data: new TextEncoder().encode(chromeAssociations()) },
  ];
}

/** Charsiu Desktop's installer (charsiu-desktop.ts: the release's, else the pin), downloaded once and checked against its SHA-256. */
async function charsiuFiles(wc: WebContents, signal: AbortSignal): Promise<Array<{ path: string; data: Uint8Array }>> {
  const c = charsiuInstaller ?? CHARSIU_PINNED;
  const file = await fetchListed(() => charsiuInstaller ?? CHARSIU_PINNED, '', (p) => sendProgress(wc, p), signal);
  return [{ path: CHARSIU_SETUP_PATH, data: new Uint8Array(readFileSync(file)) }];
}

/** Everything besides the image that goes onto the staging volume (or the PC build's folder), and what it leaves out. */
async function extrasFor(wc: WebContents, signal: AbortSignal, o: ExtrasWanted): Promise<{ files: StagedFile[]; audit?: InstallAudit }> {
  const files = [
    ...(o.boardId ? await packageDriverFiles(wc, signal, o.boardId, o.build, o.driverTag, { optional: uiMode() === 'advanced' ? o.optional ?? [] : [], target: o.target }) : []),
    ...(o.ssh ? await opensshFiles(wc, signal) : []),
    ...(o.drivers ? await driverFiles(o.drivers) : []),
    ...(o.chrome ? await chromeFiles(wc, signal) : []),
    ...(o.rkTools ? await toolsFiles(wc, signal) : []),
    ...(o.charsiu ? await charsiuFiles(wc, signal) : []),
    ...(o.ehci && ehciNeeded(woaBoard(o.ehci.boardId), o.ehci.build) ? await ehciFiles(wc, signal) : []),
  ];
  // The stand-in packages of the tests have no real INFs to look into.
  if (!o.boardId || !o.build || FAKE_RELEASES && !process.env.WOA_IMAGER_TEST_AUDIT) return { files };
  return finishExtras({ board: o.boardId, build: o.build, target: o.target ?? 'emmc', files, wifiSetting: !!o.wifiSetting });
}

/**
 * worproject's usbehci_nointerlocked, downloaded from its release when the user agreed (never shipped
 * with this app; third-party-drivers.ts), checked against the pinned SHA-256, as files under third-party/.
 */
async function ehciFiles(wc: WebContents, signal: AbortSignal): Promise<Array<{ path: string; data: Uint8Array }>> {
  const e = EHCI_NOINTERLOCKED;
  const zip = await fetchImage({ file: e.file, url: e.url, size: e.size, sha256: e.sha256, sample: false }, cacheDir(), (p) => sendProgress(wc, p), signal);
  const bytes = new Uint8Array(readFileSync(zip));
  return selectEhci(unzip(bytes, (d) => new Uint8Array(inflateRawSync(d, { maxOutputLength: 1 << 30 }))), createHash('sha256').update(bytes).digest('hex'));
}

ipcMain.handle('woa:pick-drivers', async (_e, from: unknown) => {
  const path = await chosenPath(from, { title: 'Choose a folder with driver packages (.inf, .cat, .sys)', properties: ['openDirectory'] });
  return typeof path === 'string' ? readDriverFolder(path) : path;
});

ipcMain.handle('woa:prepare-extras', (e, o: ExtrasWanted) => exclusive(async (signal) => {
  try {
    const { files, audit } = await extrasFor(e.sender, signal, o);
    return { ...(o.check ? { token: null, files: [] } : holdExtras(files)), ...(audit ? { audit } : {}) };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
}, { error: 'Another job is running.' }));

// --- Windows built on this PC (Windows hosts only) -------------------------------

ipcMain.handle('woa:host-build', (e, req: HostBuildRequest) => exclusive(async (signal): Promise<HostBuildResult> => {
  if (process.platform !== 'win32') return { ok: false, reason: 'host.windowsOnly' };
  const wc = e.sender;
  const img = windowsImages.get(req.windowsToken);
  if (!img) return { ok: false, reason: 'Choose the Windows image again. Nothing was written.' };
  const ed = img.editions.find((x) => x.index === req.index);
  if (!ed || ed.refuse) return { ok: false, reason: ed?.refuse ?? 'Choose an edition. Nothing was written.' };
  if (woaBoard(req.boardId)?.soc !== img.soc) return { ok: false, reason: 'The Windows image was checked for another board. Choose it again. Nothing was written.' };
  const changed = await pickedProblem(img.path, img.mark);
  if (changed) return { ok: false, reason: changed };
  const dir = hostBuildDir();
  let built = false;
  let keep = false;
  try {
    let diskNumber: number | undefined;
    let diskBytes: number | undefined;
    if (req.target !== 'emmc') {
      const drives = await withDiskFacts(await drivelist.list() as unknown as DriveInfo[]);
      if (!req.device || !isOfferedTarget(req.device, drives, { minSize: MIN_DISK_BYTES, platform: process.platform, internal: false })) {
        return { ok: false, reason: `${req.device ?? 'The drive'} is not a drive the imager writes to (system disk, read-only, too small, or gone). Nothing was written.` };
      }
      const m = /PhysicalDrive(\d+)$/i.exec(req.device);
      if (!m) return { ok: false, reason: `${req.device} is not a physical drive.` };
      diskNumber = Number(m[1]);
      diskBytes = drives.find((d) => d.device === req.device)!.size ?? undefined;
      const other = await otherDrive(req.device, diskBytes ?? null, req.drive);
      if (other) return { ok: false, reason: other };
    }
    const pe = await winpeFile(wc, signal);
    const { files: extras, audit } = await extrasFor(wc, signal, { ssh: req.setup.ssh, drivers: req.drivers, chrome: !!req.setup.trim?.chrome, rkTools: !!req.setup.rkTools, charsiu: !!req.setup.charsiuDesktop, boardId: req.boardId, build: ed.build ?? undefined, driverTag: req.driverTag, optional: req.setup.optionalDrivers, target: req.target, wifiSetting: req.wifiSetting });
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const vhdPath = join(dir, 'woa-emmc.vhd');
    const board = woaBoard(req.boardId);
    if (!board) return { ok: false, reason: `There is no board ${req.boardId}.` };
    if (!board.windowsTargets.includes(req.target)) return { ok: false, reason: targetRefusal(board, req.target) };
    const winpeSrc = fileSource(pe.path);
    let files;
    try {
      files = hostBuildFiles({
        target: req.target, mode: req.target === 'emmc' ? 'vhd' : 'disk',
        ...(req.target === 'emmc' ? { vhdPath, vhdBytes: board.emmc!.bytes } : { diskNumber, diskBytes, drive: req.drive! }),
        source: img.container === 'iso' ? { path: img.path, kind: 'iso', inner: `sources\\${img.imageName}` } : { path: img.path, kind: 'wim', inner: '' },
        index: ed.index, edition: scriptEdition(ed), build: ed.build ?? 0, winpe: winpeSrc, setup: req.setup, extras, appVersion: app.getVersion(),
        compact: !board.uncompressedWindows,
      });
    } finally {
      winpeSrc.close();
    }
    // Before the files: the answer file among them may hold the password.
    const other = req.target !== 'emmc' ? await otherDrive(req.device!, await driveSize(req.device!), req.drive) : null;
    if (other) return { ok: false, reason: other };
    for (const f of files) {
      const p = join(dir, ...f.path.split('/'));
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, f.data);
    }
    // DISM opens the file by its path: looked at once more before it starts.
    const late = await pickedProblem(img.path, img.mark);
    if (late) return { ok: false, reason: late };
    // The script runs elevated (UAC); its console goes to a file this process follows.
    const consoleFile = join(dir, 'console.txt');
    writeFileSync(consoleFile, '');
    let seen = 0, notStarted = '';
    const timer = setInterval(() => {
      try {
        const text = readFileSync(consoleFile, 'utf8');
        const lines = text.split(/\r?\n/).filter((l) => l.trim());
        if (lines.length > seen) { seen = lines.length; sendProgress(wc, { stage: 'write', bytes: seen, total: 0, note: lines[lines.length - 1] }); }
      } catch { /* not yet */ }
    }, 1000);
    try {
      const sudo = await loadSudoPrompt();
      await new Promise<void>((resolve, reject) => {
        sudo.exec(`cmd.exe /c ""${join(dir, 'host-build.cmd')}" > "${consoleFile}" 2>&1"`, sudoOptions(),
          (err: Error | undefined) => (err ? reject(err) : resolve()));
      }).catch((e: unknown) => { notStarted = String((e as Error)?.message ?? e); /* once it runs, its log says what happened */ });
    } finally {
      clearInterval(timer);
    }
    const log = (() => { try { return readFileSync(join(dir, 'host-build.log'), 'utf8'); } catch { return ''; } })();
    // The answer file held the password: gone before anything else happens.
    rmSync(join(dir, 'unattend.xml'), { force: true });
    rmSync(join(dir, 'woa-autologon.ps1'), { force: true });
    if (!/WOA-HOST-BUILD-OK/.test(log)) {
      return { ok: false, reason: 'host.failed', detail: log.trim() ? log.split(/\r?\n/).slice(-30).join('\n') : notStarted };
    }
    built = true;
    const missing = (() => { try { return readFileSync(join(dir, 'host-build.log.left.txt'), 'utf8').split(/\r?\n/).filter((l) => l.trim()); } catch { return []; } })();
    const said = { ...(audit ? { audit } : {}), ...(missing.length ? { missing } : {}) };
    if (req.target === 'emmc') {
      const s = serve(vhdPath, 'woa-emmc.vhd');
      // Until the page has written it (woa:release).
      keep = true;
      return { ok: true, vhd: s, ...said };
    }
    return { ok: true, ...said };
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: 'Cancelled.' };
    return { ok: false, reason: String((err as Error).message ?? err) };
  } finally {
    if (!keep) clearHostBuild(dir, { keepLog: !built });
  }
}, { ok: false, reason: 'Another job is running.' }, req.target === 'emmc' ? undefined : req.device));

// --- this board ------------------------------------------------------------------

ipcMain.handle('woa:board-here', async (): Promise<BoardHereInfo> => {
  const h = await boardHere(FAKE_ROOT ?? '');
  return {
    rk3576: h.rk3576, boardId: h.board?.id ?? null, boardName: h.board?.name ?? null,
    compatible: h.compatible, smbiosProduct: h.smbiosProduct,
    emmc: h.emmc ? { device: h.emmc.device, bytes: h.emmc.bytes, model: h.emmc.model, mounts: h.emmc.mounts,
      id: FAKE_ROOT ? null : (await readDriveIds([{ device: h.emmc.device, size: h.emmc.bytes }]))[h.emmc.device] ?? null } : null,
    emmcRefusal: h.emmcRefusal, mtd: h.mtd, noMtdHelp: NO_MTD_HELP,
  };
});

function runElevated(wc: WebContents, signal: AbortSignal, args: (socket: string, token: string) => string[], total: () => number): Promise<JobResult> {
  return runHelper({
    signal, skip: skipCheck.signal,
    launch: (dir) => helperLaunch({ writerPath: writerPath(), dir, appImage: process.env.APPIMAGE }),
    args,
    onMessage: (m) => {
      if (m.type === 'progress') sendProgress(wc, { stage: m.stage, bytes: m.bytes, total: Math.max(total(), m.bytes), speed: m.speed, ...(m.skippable ? { skippable: true as const } : {}) });
    },
    elevate: sudoPromptElevate,
  }).then((out) => (out.ok ? { ok: true, sha256: out.sha256, ...(out.skipped ? { skipped: true as const } : {}) } : { ok: false, reason: out.reason, ...(out.detail ? { detail: out.detail } : {}) }));
}

/**
 * macOS: the staged layout (or a factory system) on an SD card or NVMe drive, planned here (it is
 * plain TypeScript) and written through maskrom-studio-rawdisk --regions,
 * which macOS lets open the disk after the password dialog.
 */
async function driveJobMac(wc: WebContents, signal: AbortSignal, job: DriveJob, what?: string): Promise<JobResult> {
  const size = await driveSize(job.device);
  if (size === null) return { ok: false, reason: `${job.device} is no longer connected. Nothing was written.` };
  let planned: ReturnType<typeof planDriveJob>;
  try {
    planned = planDriveJob(job, size);
  } catch (err) {
    return { ok: false, reason: String((err as Error).message ?? err) };
  }
  if ('stop' in planned) return { ok: false, reason: planned.stop };
  try {
    const out = await macWriteRegions({
      signal, skip: skipCheck.signal, device: job.device, expect: job.expect, regions: planned.regions, changed: planned.changed, minSize: driveJobMinBytes(job), helperPath: writerPath(RAWDISK), ...(what ? { what } : {}),
      onProgress: (p) => sendProgress(wc, { stage: p.stage, bytes: p.bytes, total: p.total, speed: p.speed, ...(p.skippable ? { skippable: true as const } : {}) }),
    });
    return await ended(out, job.device);
  } finally {
    planned.close();
  }
}

/** Write a job through the elevated writer, from a job file only this user can read. */
async function runJobFile(wc: WebContents, signal: AbortSignal, job: BoardJob, total: number): Promise<JobResult> {
  const dir = mkdtempSync(join(tmpdir(), 'maskrom-studio-job-'));
  const jobFile = join(dir, 'job.json');
  const text = JSON.stringify(job);
  writeFileSync(jobFile, text, { mode: 0o600 });
  // The writer takes the job only when it is this text: the file lies in a folder of the user until the password is given.
  const sum = createHash('sha256').update(text).digest('hex');
  try {
    const r = await runElevated(wc, signal, (socket, token) => ['--socket', socket, '--token', token, '--job', jobFile, '--job-sha256', sum], () => total);
    return job.kind === 'stage-disk' || job.kind === 'factory-card' ? await ended(r, job.device) : r;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A card or drive of this computer, written in regions: the elevated writer, or on macOS the raw disk helper. */
function runDriveJob(wc: WebContents, signal: AbortSignal, job: DriveJob, total: number, what: string): Promise<JobResult> {
  return process.platform === 'darwin' ? driveJobMac(wc, signal, job, what) : runJobFile(wc, signal, job, total);
}

/** `folder`: one for the files of the job, made when it is asked for. */
async function writeBoard(wc: WebContents, signal: AbortSignal, req: BoardJobRequest, folder: () => string): Promise<JobResult> {
  if (process.platform !== 'linux' && req.kind !== 'stage-disk') return { ok: false, reason: 'Writing the board this runs on works on Linux only.' };
  let bj: BoardJob;
  let total = 0;
  let audit: InstallAudit | undefined;
  const packed = (files: StagedFile[]) => packExtras(files, join(folder(), 'extras.bin'));
  const withAudit = (r: JobResult): JobResult => (r.ok && audit ? { ...r, audit } : r);
  try {
    if (req.kind === 'stage-disk') {
      const img = windowsImages.get(req.windowsToken);
      if (!img) return { ok: false, reason: 'Choose the Windows image again. Nothing was written.' };
      const ed = img.editions.find((x) => x.index === req.index);
      if (!ed || ed.refuse) return { ok: false, reason: ed?.refuse ?? 'Choose an edition. Nothing was written.' };
      if (woaBoard(req.boardId)?.soc !== img.soc) return { ok: false, reason: 'The Windows image was checked for another board. Choose it again. Nothing was written.' };
      const changed = await pickedProblem(img.path, img.mark);
      if (changed) return { ok: false, reason: changed };
      const pe = await winpeFile(wc, signal, winpeKind(woaBoard(req.boardId)!, req.target));
      if (!img.sha256) img.sha256 = await hashWindowsImage(img, (bytes) => sendProgress(wc, { stage: 'check', bytes, total: img.imageSize }), signal);
      const { files: extras, audit: left } = await extrasFor(wc, signal, { ssh: req.setup.ssh, drivers: req.drivers, chrome: !!req.setup.trim?.chrome, rkTools: !!req.setup.rkTools, charsiu: !!req.setup.charsiuDesktop, boardId: req.boardId, build: ed.build ?? undefined, driverTag: req.driverTag, optional: req.setup.optionalDrivers, target: req.target, wifiSetting: req.wifiSetting });
      audit = left;
      bj = { kind: 'stage-disk', target: req.target, device: req.device, expect: req.drive, boardId: req.boardId, winpe: pe.path, appVersion: app.getVersion(),
        setup: req.setup, extras: await packed(extras),
        image: { path: img.path, extents: img.extents, name: img.imageName, size: img.imageSize, sha256: img.sha256,
          index: ed.index, edition: scriptEdition(ed), build: ed.build ?? 0, mark: img.mark } };
      total = img.imageSize + pe.size;
    } else if (req.kind === 'stage') {
      const img = windowsImages.get(req.windowsToken);
      if (!img) return { ok: false, reason: 'Choose the Windows image again. Nothing was written.' };
      const ed = img.editions.find((x) => x.index === req.index);
      if (!ed || ed.refuse) return { ok: false, reason: ed?.refuse ?? 'Choose an edition. Nothing was written.' };
      if (woaBoard(req.boardId)?.soc !== img.soc) return { ok: false, reason: 'The Windows image was checked for another board. Choose it again. Nothing was written.' };
      const changed = await pickedProblem(img.path, img.mark);
      if (changed) return { ok: false, reason: changed };
      const pe = await winpeFile(wc, signal);
      if (!img.sha256) img.sha256 = await hashWindowsImage(img, (bytes) => sendProgress(wc, { stage: 'check', bytes, total: img.imageSize }), signal);
      const { files: extras, audit: left } = await extrasFor(wc, signal, { ssh: req.setup.ssh, drivers: req.drivers, chrome: !!req.setup.trim?.chrome, rkTools: !!req.setup.rkTools, charsiu: !!req.setup.charsiuDesktop, boardId: req.boardId, build: ed.build ?? undefined, driverTag: req.driverTag, optional: req.setup.optionalDrivers, target: 'emmc' });
      audit = left;
      bj = { kind: 'stage', device: req.device, expect: req.drive, boardId: req.boardId, winpe: pe.path, appVersion: app.getVersion(),
        setup: req.setup, extras: await packed(extras),
        image: { path: img.path, extents: img.extents, name: img.imageName, size: img.imageSize, sha256: img.sha256,
          index: ed.index, edition: scriptEdition(ed), build: ed.build ?? 0, mark: img.mark } };
      total = img.imageSize + pe.size;
    } else {
      const path = await firmwareFile(wc, req.boardId, signal);
      bj = req.kind === 'firmware'
        ? { kind: 'firmware', device: req.device, expect: req.drive, boardId: req.boardId, targetId: req.targetId, image: path }
        : { kind: 'spinor', device: req.device, boardId: req.boardId, image: path, ...(req.targetId ? { targetId: req.targetId } : {}) };
      total = firmware!.images[req.boardId]!.size;
    }
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: 'Cancelled. Nothing was written.' };
    return { ok: false, reason: String((err as Error).message ?? err) };
  }
  if (bj.kind === 'stage-disk') {
    const other = await otherDrive(bj.device, await driveSize(bj.device), bj.expect);
    if (other) return { ok: false, reason: other };
  }
  if (process.platform === 'darwin' && bj.kind === 'stage-disk') return withAudit(await driveJobMac(wc, signal, bj));
  return withAudit(await runJobFile(wc, signal, bj, total));
}

ipcMain.handle('woa:write-board', (e, req: BoardJobRequest) => exclusive(async (signal): Promise<JobResult> => {
  let dir: string | null = null;
  try {
    return await writeBoard(e.sender, signal, req, () => (dir ??= mkdtempSync(join(tmpdir(), 'maskrom-studio-job-'))));
  } finally { if (dir) rmSync(dir, { recursive: true, force: true }); }
}, { ok: false, reason: 'Another write is running.' }, req.device));

// --- the fallback: the WinPE image on a USB drive ----------------------------------

// Tests and screenshots: the drives to list instead of this computer's (a JSON array of Target), never in a package.
const FAKE_DRIVES = !app.isPackaged ? process.env.WOA_IMAGER_FAKE_DRIVES : undefined;

ipcMain.handle('drives:list', async (_e, minSize: number) => {
  if (FAKE_DRIVES) {
    const listed = JSON.parse(FAKE_DRIVES) as Target[];
    return { targets: listed.map((t) => (t.size < minSize ? { ...t, disabled: 'too small' } : t)), hidden: [] };
  }
  const drives = await withDiskFacts(await drivelist.list() as unknown as DriveInfo[]);
  const listed = classifyDrives(drives, { minSize, platform: process.platform, internal: false });
  const ids = await readDriveIds(listed.targets);
  return { ...listed, targets: listed.targets.map((t) => ({ ...t, id: ids[t.device] })) };
});

ipcMain.handle('woa:write-stick', (e, device: string, drive: DriveId | null) => exclusive(async (signal): Promise<JobResult> => {
  const wc = e.sender;
  try {
    const w = await winpeFile(wc, signal);
    return await writeImageToDrive(wc, signal, w, device, drive);
  } catch (err) {
    if (signal.aborted) return { ok: false, reason: 'Cancelled.' };
    return { ok: false, reason: String((err as Error).message ?? err) };
  }
}, { ok: false, reason: 'Another write is running.' }, device));

// --- reporting a problem -------------------------------------------------------------

const reporter = (): Who => ({ home: homedir(), user: (() => { try { return userInfo().username; } catch { return ''; } })() });
declare const __BUILD_COMMIT__: string;
const reportFacts = (f: Partial<ReportFacts>): ReportFacts => ({
  version: app.getVersion(), commit: typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : 'unknown',
  os: `${osType()} ${osRelease()}`, arch: process.arch,
  board: typeof f.board === 'string' ? f.board : null, mode: typeof f.mode === 'string' ? f.mode : '?',
  task: typeof f.task === 'string' ? f.task : null, step: typeof f.step === 'string' ? f.step : null,
  error: typeof f.error === 'string' ? f.error : null, detail: typeof f.detail === 'string' ? f.detail : null,
  result: typeof f.result === 'string' ? f.result : null, took: typeof f.took === 'string' ? f.took : null,
  steps: Array.isArray(f.steps) ? f.steps.map(String).slice(0, 30) : [],
  log: Array.isArray(f.log) ? f.log.map(String).slice(-5000) : [],
});

/** Open a new GitHub issue with what the page knows, scrubbed. */
ipcMain.handle('report:open', (_e, f: Partial<ReportFacts>) => shell.openExternal(issueUrl(reportFacts(f), reporter())));

/** The whole log, scrubbed, into a file the user picks (to attach to the issue). */
ipcMain.handle('report:save-log', async (_e, f: Partial<ReportFacts>): Promise<{ path: string } | { error: string } | null> => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const r = await dialog.showSaveDialog(win!, {
    title: 'Save the log', defaultPath: join(app.getPath('documents'), `maskrom-studio-log-${stamp}.txt`),
    filters: [{ name: 'Text', extensions: ['txt'] }],
  });
  if (r.canceled || !r.filePath) return null;
  try {
    const facts = reportFacts(f);
    const calls = ai.callLines();
    writeFileSync(r.filePath, fullLog({ ...facts, log: [...facts.log, ...(calls.length ? ['', 'Calls of assistants and the command line:', ...calls] : [])] }, reporter()));
    return { path: shownPath(r.filePath) };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

ipcMain.handle('job:skip-check', () => { skipCheck.abort(); });
ipcMain.handle('job:cancel', () => { job?.abort(); });

// --- control by an AI assistant or the command line (docs/dev/ai-control.md) ----------

/** The page, while there is one: a closed window has no webContents, and asking it for them stops the app from ending. */
const aiPage = (): WebContents | null => (win && !win.isDestroyed() && !win.webContents.isDestroyed() ? win.webContents : null);
const aiDir = () => join(app.getPath('userData'), 'ai');
/** What starts the launcher: the AppImage itself, whose mounted files are gone when it ends. */
const aiExe = () => process.env.APPIMAGE ?? process.execPath;
const aiAsked = new Map<number, (a: PageAnswer) => void>();
let aiNext = 1;
/** Hands a call to the page, which has the choices and their checks. The page may wait for a list or a download. */
function askPage(req: PageRequest): Promise<PageAnswer> {
  if (req.method === 'dropped') resources.clientGone(req.client.id);
  const wc = aiPage();
  if (!wc) return Promise.resolve({ ok: false, code: 'APP_NOT_READY' });
  const n = aiNext++;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { console.log(`assistant control: the page did not answer "${req.method}" in 100 s`); done({ ok: false, code: 'PAGE_TIMEOUT' }); }, 100_000);
    const done = (a: PageAnswer) => { clearTimeout(timer); aiAsked.delete(n); resolve(a); };
    aiAsked.set(n, done);
    wc.send('ai:request', { n, req });
  });
}
const pageLang = { now: null as string | null };

// The boot log from the board's serial port (serial.ts). Opened and closed by the window's messages below, and by nothing else.
/** Tests and screenshots (unpackaged builds): a file with the list of ports; the computer's own are then left alone. */
const FAKE_PORTS = !app.isPackaged ? process.env.WOA_IMAGER_FAKE_PORTS : undefined;
const portList = new PortList(() => aiPage());
const SERIAL = `maskrom-studio-serial${process.platform === 'win32' ? '.exe' : ''}`;
const serial = new SerialLog({
  ports: async () => (FAKE_PORTS ? JSON.parse(readFileSync(FAKE_PORTS, 'utf8')) as RawPort[] : portList.list()),
  read: (path, speed, dtr) => startReader({ command: app.isPackaged ? join(process.resourcesPath, 'serial', SERIAL) : join(appDir, 'build-res', 'serial', SERIAL) }, path, speed, dtr),
  use: portUse,
  resources, who: reporter(),
  // A run of the page (it says so before it begins), or anything that holds the board or writes a disk.
  writing: () => !!busy || resources.list().some((h) => h.writing || h.kind === 'rockusb'),
  onState: (s) => { aiPage()?.send('serial:changed', s); },
  onLines: (l) => { aiPage()?.send('serial:lines', l); },
  lang: () => pickLang(pageLang.now, app.getPreferredSystemLanguages()),
  attention: () => { if (!HIDDEN && aiPage()) win?.flashFrame(true); },
  log: (line) => console.log(line),
});
/** From the app's own page only. */
const fromPage = (e: { senderFrame: unknown }) => !!e.senderFrame && e.senderFrame === aiPage()?.mainFrame;
ipcMain.handle('serial:ports', (e) => (fromPage(e) ? serial.ports() : []));
ipcMain.handle('serial:get', () => ({ state: serial.state(), log: serial.all() }));
ipcMain.handle('serial:open', async (e, id: unknown, speed: unknown, dtr: unknown, anyway: unknown) => { if (fromPage(e) && typeof id === 'string' && typeof speed === 'number') await serial.open(id, speed, dtr === true, anyway === true); });
ipcMain.handle('serial:close', async (e) => { if (fromPage(e)) await serial.close(); });
ipcMain.handle('serial:clear', (e) => { if (fromPage(e)) serial.clear(); });
ipcMain.handle('serial:refuse', (e, key: unknown) => { if (fromPage(e)) serial.refuseRequest(key); });
ipcMain.handle('serial:allow-read', (e, key: unknown, yes: unknown) => { if (fromPage(e)) serial.allowRead(key, yes === true); });
ipcMain.handle('serial:type', (e, what: unknown) => (fromPage(e) ? serial.type(what) : 'not from the page'));
ipcMain.handle('serial:allow-send', (e, key: unknown, yes: unknown, free: unknown) => { if (fromPage(e)) serial.allowSend(key, yes === true, free === true); });
ipcMain.handle('serial:allow-line', async (e, id: unknown, yes: unknown, free: unknown) => { if (fromPage(e)) await serial.allowLine(id, yes === true, free === true); });
ipcMain.handle('serial:stop-send', (e) => { if (fromPage(e)) serial.stopSend(); });
ipcMain.handle('serial:save', async (): Promise<{ path: string } | { error: string } | null> => {
  const r = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath('documents'), `boot-log-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`), filters: [{ name: 'Text', extensions: ['txt'] }] });
  if (r.canceled || !r.filePath) return null;
  const log = serial.all();
  try { writeFileSync(r.filePath, asFile(log.lines, log.tail)); return { path: shownPath(r.filePath) }; } catch (err) { return { error: String((err as Error).message ?? err) }; }
});
app.on('will-quit', () => serial.stop());
const ai = new AiServer({
  dir: aiDir(), version: app.getVersion(), page: askPage,
  lang: () => pickLang(pageLang.now, app.getPreferredSystemLanguages()),
  onState: (s) => { if (!s.on) serial.forget(); aiPage()?.send('ai:changed', s); },
  log: (line) => console.log(line),
  scrub: (text) => scrub(text, reporter()),
  serial,
});
const aiSkill = (() => { try { return readFileSync(join(resourcesDir, 'assistant', 'SKILL.md'), 'utf8'); } catch { return undefined; } })();
const aiInfo = (): AiInfo => ({ ...ai.state(), launcher: launcherInfo({ dir: aiDir(), exe: aiExe(), platform: process.platform }), skill: aiSkill });
const putLauncher = () => installLauncher({ dir: aiDir(), source: join(appDir, 'build', 'ai', 'launcher.js'), exe: aiExe(), platform: process.platform });
async function aiStart(): Promise<void> {
  putLauncher();
  await ai.start();
}
/** One after the other: the start of the app and a click on the switch can come together. */
let aiTurn: Promise<void> = Promise.resolve();
function aiSet(on: boolean): Promise<void> {
  const now = aiTurn.then(() => (on ? aiStart() : ai.stop()));
  aiTurn = now.catch(() => {});
  return now;
}
/** Where the assistants keep their settings; tests (unpackaged builds) have a home of their own. */
const aiPlaces = () => {
  const test = !app.isPackaged ? process.env.WOA_IMAGER_TEST_HOME : undefined;
  return test ? { home: test, appData: join(test, 'appdata') } : { home: app.getPath('home'), appData: app.getPath('appData'), codexHome: process.env.CODEX_HOME };
};
// The command "maskrom-studio" (cli-install.ts, docs/dev/command-line.md).
const cliPlace = (): CliPlace | null => {
  const test = !app.isPackaged ? process.env.WOA_IMAGER_TEST_HOME : undefined;
  if (!app.isPackaged && !test) return null;
  // Tests: the way of the AppImage, whose link is in the home folder.
  return { kind: test ? 'appimage' : installedKind(), platform: test ? 'linux' : process.platform, exe: process.execPath, resources: process.resourcesPath,
    home: test ?? app.getPath('home'), script: join(aiDir(), 'maskrom-studio'), pathEnv: process.env.PATH ?? '', prepare: putLauncher };
};
/** An AppImage that was updated or moved: the script behind the link names the file as it is now. */
function cliRenew(): void {
  const p = cliPlace();
  try { if (p?.kind === 'appimage' && linksTo(join(p.home, '.local', 'bin', 'maskrom-studio'), p.script)) putLauncher(); } catch (e) { console.log(`command line: ${(e as Error).message}`); }
}
ipcMain.handle('cli:state', async () => {
  const p = cliPlace();
  // The page shows the script by its full path: it has to be there, in the app's own data folder.
  if (p?.kind === 'appimage' && !existsSync(p.script)) putLauncher();
  return p && commandLine(p);
});
ipcMain.handle('cli:set', async (e, on: unknown) => {
  const p = cliPlace();
  // Only the person's click in the app's own window: no tool of an assistant leads here.
  if (!p || e.senderFrame !== aiPage()?.mainFrame) return { now: null, error: 'not here' };
  const error = await setCommandLine(p, on === true);
  if (error && error !== 'cancelled') console.log(`command line: ${error}`);
  return { now: await commandLine(p), error };
});
let online: { at: number; yes: boolean } | null = null;
/** Asks the address the release lists come from, which the app contacts anyway; a sign-in page of a hotel does not pass for it. */
async function isOnline(): Promise<boolean> {
  if (FAKE_RELEASES) return true;
  if (!net.isOnline()) return false;
  if (online && Date.now() - online.at < (online.yes ? 60_000 : 10_000)) return online.yes;
  const yes = await fetchHttps(CATALOG_URL, { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then((r) => r.status < 500, () => false);
  online = { at: Date.now(), yes };
  return yes;
}
ipcMain.handle('ai:computer', async (): Promise<ComputerFacts> => {
  const os = shownPlatform();
  const arch = app.runningUnderARM64Translation ? 'arm64' : process.arch;
  return {
    words: `${os === 'win32' ? 'Windows' : os === 'darwin' ? 'macOS' : 'Linux'} ${arch}`, windowsOnArm: os === 'win32' && !ROCKUSB,
    freeBytes: await statfs(app.getPath('userData')).then((s) => s.bavail * s.bsize, () => null), online: await isOnline(),
  };
});
ipcMain.handle('ai:clients', () => listClients(aiPlaces(), aiInfo().launcher));
ipcMain.handle('ai:add-client', (_e, id: unknown) => { try { return addToClient(id, aiPlaces(), aiInfo().launcher); } catch (e) { console.log(`assistant settings: ${(e as Error).message}`); return false; } });
ipcMain.handle('ai:state', () => aiInfo());
ipcMain.handle('ai:set', async (_e, on: unknown): Promise<AiInfo | { error: string }> => {
  try {
    await aiSet(on === true);
    // Kept for the next start. Which programs the person allowed is not: each is asked about again in every run (rule 12).
    saveSettings({ ...loadSettings(), assistant: on === true });
    return aiInfo();
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});
ipcMain.handle('ai:allow', (e, key: unknown, yes: unknown) => { if (e.senderFrame === aiPage()?.mainFrame) ai.allow(key, yes === true); });
// The paths a program may name (iso-path.ts): a Windows ISO and an Armbian image. A plan comes this far only from one the person allowed (ai-server.ts).
ipcMain.handle('ai:windows-at', async (_e, path: unknown, soc: unknown, by: unknown): Promise<WindowsChoice | { error: string }> => {
  if (!ai.state().on || typeof path !== 'string') return { error: ISO_PATH.form };
  try {
    const file = await isoFile(path);
    const r = await describeWindows(file, socOf(soc));
    if ('error' in r) return r;
    return r.container === 'iso' ? { ...r, named: { asked: path, path: file, by: clientName(by) } } : { error: ISO_PATH.ending };
  } catch (e) { return { error: e instanceof IsoPathError ? e.message : ISO_PATH.gone }; }
});
// Whether it can be such a file at all, before the person is asked to let it replace their own choice.
ipcMain.handle('ai:can-be', async (_e, kind: unknown, path: unknown) => ai.state().on && (kind === 'iso' || kind === 'armbian') && typeof path === 'string' && canBe(kind, path));
ipcMain.handle('ai:windows-same', async (_e, token: unknown, path: unknown) => {
  const x = windowsImages.get(String(token));
  if (!x) return false;
  if (typeof path === 'string') {
    if (!ai.state().on) return false;
    // Both as the system writes them: Windows has short names and does not mind the case.
    const [a, b] = await Promise.all([isoFile(path).then((p) => realpath(p)), realpath(x.path)].map((p) => p.catch(() => null)));
    if (a === null || a !== b) return false;
  }
  return await pickedProblem(x.path, x.mark) === null;
});
ipcMain.handle('ai:armbian-at', (e, path: unknown, board: BoardId, by: unknown) => exclusive(async (signal): Promise<ArmbianChoice | { error: string }> => {
  if (!ai.state().on || typeof path !== 'string' || !ARMBIAN_RESTORE[board]) return { error: ARMBIAN_PATH.form };
  try {
    const file = await isoFile(path, undefined, undefined, ARMBIAN_RULE);
    const r = await localArmbian(e.sender, file, board, signal);
    return { ...r, local: { ...r.local!, named: { asked: path, path: file, by: clientName(by) } } };
  } catch (err) {
    if (signal.aborted) return { error: 'Cancelled.' };
    return { error: err instanceof Error ? err.message : ARMBIAN_PATH.gone };
  }
}, { error: 'Another job is running.' }));
ipcMain.handle('ai:armbian-same', async (_e, id: unknown, path: unknown) => {
  const x = armbianLocal.get(String(id));
  if (!x) return false;
  if (typeof path === 'string') {
    if (!ai.state().on) return false;
    const [a, b] = await Promise.all([isoFile(path, undefined, undefined, ARMBIAN_RULE).then((p) => realpath(p)), realpath(x.path)].map((p) => p.catch(() => null)));
    if (a === null || a !== b) return false;
  }
  return await localArmbianGone(x) === null;
});
ipcMain.on('ai:reply', (e, n: number, answer: PageAnswer) => { if (e.sender === aiPage()) aiAsked.get(n)?.(answer); });
ipcMain.on('ai:lang', (_e, l: unknown) => { pageLang.now = typeof l === 'string' ? l : null; });
ipcMain.on('ai:attention', () => { if (!HIDDEN && aiPage()) win?.flashFrame(true); });
app.on('will-quit', () => ai.stop());

// --- Maskrom loader, USB, settings, updates ---------------------------------------

ipcMain.handle('maskrom:pnp', () => (!app.isPackaged && process.env.WOA_IMAGER_FAKE_PNP ? JSON.parse(process.env.WOA_IMAGER_FAKE_PNP) : rockchipPnp()));

// Windows: the MaskROM worker's port to the USB helper, one helper per job (rockusb-helper.ts).
const rockusbCommand = (): HelperCommand => {
  const fake = !app.isPackaged ? process.env.WOA_IMAGER_ROCKUSB_HELPER : undefined; // tests: a JSON array, program and arguments
  if (fake) { const [exec, ...args] = JSON.parse(fake) as string[]; return { exec, args, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }; }
  return { exec: app.isPackaged ? join(process.resourcesPath, 'rockusb', 'rockusb-helper.exe') : join(appDir, 'build-res', 'rockusb', 'rockusb-helper.exe'), args: [] };
};
/** Longer than the helper of a stopped job needs to end (rockusb-helper.ts). */
const ENDING_MS = 5000;
/** The board for one worker, which may write at any time. The worker of a job that was stopped may still be closing its port: that is waited for, one that works is not touched. */
async function holdBoard(kind: 'rockusb' | 'usbdisk', purpose: string): Promise<Lease | { ok: false; why: string }> {
  const r = await resources.whenFree({ kind, id: THE_BOARD, owner: WINDOW, purpose }, ENDING_MS);
  if (!r.ok) return { ok: false, why: `The board is in use by ${r.heldBy === WINDOW ? 'another job of this window' : r.heldBy} (${r.purpose}).` };
  r.writing(true);
  return r;
}
let rockusbRun: HelperRun | null = null;
/** Whether the last loader asked for was given out: no helper starts for a job that is off. */
let loaderGiven = false;
ipcMain.on('maskrom:rockusb', async (e) => {
  const port = e.ports[0];
  if (!port) return;
  if (!ROCKUSB || !(loaderGiven || ROCKUSB_TEST === 'dev') || new URL(e.senderFrame?.url ?? 'about:blank').host !== 'local') { port.close(); return; }
  const held = await holdBoard('rockusb', 'a job in MaskROM or Loader mode');
  if (!held.ok) { port.postMessage({ gone: held.why }); port.close(); return; }
  rockusbRun = runRockusbHelper(rockusbCommand(), {
    post: (m) => port.postMessage(m),
    onMessage: (cb) => { port.on('message', (x) => cb(x.data)); port.start(); },
    onClose: (cb) => { port.on('close', cb); },
    close: () => port.close(),
  });
  // Not before the helper has ended: until then it may have the board open.
  void rockusbRun.ended.then(held.release);
});
app.on('will-quit', () => rockusbRun?.stop());

// The board's storage as a USB disk (usbdisk/): the worker's port, one session per job (usb-disk.ts).
const USB_DISK_TEST = !app.isPackaged && process.env.MASKROM_STUDIO_USB_DISK_TEST === '1';
/** Tests (unpackaged builds): a file with the list of drives, and a pretend helper (JSON array, program and arguments). */
const FAKE_USB_DISK = !app.isPackaged && process.env.WOA_IMAGER_FAKE_USB_DISK ? JSON.parse(process.env.WOA_IMAGER_FAKE_USB_DISK) as { drives: string; helper: string[] } : null;
let usbDiskRun: { stop(): void } | null = null;
/** Which disk is the board (usbdisk/identity.ts), and the USB IDs its firmware may have. */
const whichUsb = usbIdentities();
const usbIds = (): string[] => knownUsbIds(firmware?.features);
ipcMain.on('maskrom:usbdisk', async (e) => {
  const port = e.ports[0];
  if (!port) return;
  if (new URL(e.senderFrame?.url ?? 'about:blank').host !== 'local') { port.close(); return; }
  const held = await holdBoard('usbdisk', 'the storage of the board as a disk');
  if (!held.ok) {
    // Each request gets an answer; the way back is MaskROM (usbdisk/fallback.ts).
    port.on('message', (x) => { if (!('close' in x.data)) port.postMessage({ failed: { cause: 'no-disk', detail: held.why } }); });
    port.start();
    return;
  }
  usbDiskRun = serveUsbDisk({
    post: (m) => port.postMessage(m),
    onMessage: (cb) => { port.on('message', (x) => cb(x.data)); port.start(); },
    onClose: (cb) => { port.on('close', () => { cb(); held.release(); }); },
  }, {
    drives: async () => (FAKE_USB_DISK ? JSON.parse(readFileSync(FAKE_USB_DISK.drives, 'utf8')) as DriveInfo[] : withDiskFacts(await drivelist.list() as unknown as DriveInfo[])),
    helper: (device, description, bytes) => (FAKE_USB_DISK ? pipedDiskHelper(FAKE_USB_DISK.helper, { ...process.env, ELECTRON_RUN_AS_NODE: '1' })
      : process.platform === 'darwin' ? macDiskHelper({ path: writerPath(RAWDISK), device, bytes, description })
        : elevatedDiskHelper({ launch: (dir) => helperLaunch({ writerPath: writerPath(), dir, appImage: process.env.APPIMAGE }), elevate: sudoPromptElevate })),
    platform: process.platform, usbIds,
    identities: async (disks) => (FAKE_USB_DISK ? {} : whichUsb(disks)),
    virtual: async () => !FAKE_USB_DISK && inVirtualMachine(),
  });
});
app.on('will-quit', () => usbDiskRun?.stop());

// The board's storage as a USB drive of the person's (usb-drive.ts): the app only looks where it is and ejects it.
const DRIVE_DEPS: DriveDeps = {
  platform: process.platform, run: runProgram,
  drives: async () => (FAKE_USB_DISK ? JSON.parse(readFileSync(FAKE_USB_DISK.drives, 'utf8')) as DriveInfo[] : withDiskFacts(await drivelist.list() as unknown as DriveInfo[])),
  identities: async (drives) => (FAKE_USB_DISK ? {} : whichUsb(drives)), usbIds,
};
const driveToken = (x: unknown): Uint8Array => { if (!(x instanceof Uint8Array) || x.length !== 16) throw new Error('bad token'); return x; };
let isVirtual: Promise<boolean> | null = null;
ipcMain.handle('usbdisk:shown', () => boardShowsDisk(DRIVE_DEPS).catch(() => false));
ipcMain.handle('usbdrive:now', async (_e, token: unknown) => ({ ...await driveNow(driveToken(token), DRIVE_DEPS), vm: !FAKE_USB_DISK && await (isVirtual ??= inVirtualMachine()) }));
ipcMain.handle('usbdrive:eject', (_e, token: unknown) => ejectDrive(driveToken(token), DRIVE_DEPS));
ipcMain.handle('usbdrive:show', async (_e, token: unknown, path: unknown) => {
  const x = await driveNow(driveToken(token), DRIVE_DEPS);
  if (x.state !== 'open' || !x.places.some((p) => p.path === path)) return false;
  return await shell.openPath(path as string) === '';
});

/** The job is open on this computer, by the same question as the page's, and the loader is its board's (shared/features.ts). */
function jobOpen(name: string, job: unknown): boolean {
  if (shownPlatform() === 'win32' && !ROCKUSB) return false;
  if (ROCKUSB_TEST === 'dev') return true;
  const j = job as { board?: unknown; fn?: unknown } | undefined;
  const board = woaBoard(String(j?.board));
  const fn = FEATURE_IDS.find((f) => f === j?.fn), s = board && fn ? feature(fn, board.id, hereNow()).state : null;
  return shownPlatform() === 'win32' ? s === 'open' && board!.loader === name : s !== 'closed' && s !== 'hidden';
}

ipcMain.handle('maskrom:loader', async (_e, name: string, job: unknown) => {
  // No MaskROM job can start without the loader. The catalog may just be on its way.
  loaderGiven = false;
  if (shownPlatform() === 'win32') await loadingReleases?.done.catch(() => {});
  if (!jobOpen(name, job)) return { error: MASKROM_OFF };
  try {
    await ensureLoader(loaderDir(), name, (url) => fetchHttps(url));
    loaderGiven = true;
    // jobOpen has found the board on Windows; elsewhere Loader mode is open for all.
    const board = woaBoard(String((job as { board?: unknown } | undefined)?.board));
    const loaderMode = shownPlatform() !== 'win32' || (board ? feature('loader-mode', board.id, hereNow()).state === 'open' : ROCKUSB_TEST === 'dev');
    return { url: `${ORIGIN}/loader/${encodeURIComponent(name)}`, loaderMode };
  } catch (err) {
    return { error: String((err as Error).message ?? err) };
  }
});

ipcMain.on('usb:answer', (e, deviceId: string) => {
  const r = pendingUsb.get(e.sender.id);
  pendingUsb.delete(e.sender.id);
  r?.(deviceId);
});

// Screenshots only (unpackaged builds): the data folder as a neutral profile
// would have it, instead of the path on the machine that takes them.
const SHOWN_DATA_DIR = !app.isPackaged ? process.env.WOA_IMAGER_SHOW_DATA_DIR : undefined;
const shownPath = (p: string) => (SHOWN_DATA_DIR ? p.replace(app.getPath('userData'), SHOWN_DATA_DIR) : p);

ipcMain.handle('cache:info', () => {
  const c = cacheInfo(app.getPath('userData'));
  for (const part of [c.images, c.loaders, c.nvdata]) part.dir = shownPath(part.dir);
  return c;
});
ipcMain.handle('cache:clear', (_e, o: { nvdata: boolean }) => {
  // A running job, or files served to a MaskROM run (the worker reads them
  // while it writes), may be the cached images themselves.
  const r = clearCache(app.getPath('userData'), { nvdata: o?.nvdata === true, busy: job !== null || servedPaths.size > 0 });
  if (r.ok) winpeImg = null;
  return r;
});

/** The page's mode. Tests and screenshots (unpackaged builds) start in the mode they ask for. */
function uiMode(): 'simple' | 'advanced' {
  const forced = !app.isPackaged ? process.env.WOA_IMAGER_UI_MODE : undefined;
  return forced === 'simple' || forced === 'advanced' ? forced : loadSettings().uiMode;
}

ipcMain.handle('settings:get', () => {
  const s = loadSettings();
  return { updateCheck: s.updateCheck, appChannel: s.appChannel, firmwareChannel: s.firmwareChannel, resetAfterMaskrom: s.resetAfterMaskrom, checkWrites: s.checkWrites, uiMode: uiMode(), lastUpdateCheck: s.lastUpdateCheck };
});
ipcMain.handle('settings:set', (_e, patch: { updateCheck?: boolean; checkWrites?: boolean; appChannel?: unknown; firmwareChannel?: unknown; resetAfterMaskrom?: boolean; uiMode?: unknown }) => {
  const s = loadSettings();
  saveSettings({
    ...s,
    ...(typeof patch.updateCheck === 'boolean' ? { updateCheck: patch.updateCheck } : {}),
    // A new tier for the app: the last check's offer was for the old one.
    ...(isChannel(patch.appChannel) ? { appChannel: patch.appChannel, lastUpdateCheck: 0, knownRelease: null } : {}),
    ...(isChannel(patch.firmwareChannel) ? { firmwareChannel: patch.firmwareChannel } : {}),
    ...(patch.uiMode === 'simple' || patch.uiMode === 'advanced' ? { uiMode: patch.uiMode } : {}),
    ...(typeof patch.resetAfterMaskrom === 'boolean' ? { resetAfterMaskrom: patch.resetAfterMaskrom } : {}),
    ...(typeof patch.checkWrites === 'boolean' ? { checkWrites: patch.checkWrites } : {}),
  });
});
ipcMain.handle('update:check', (_e, force: boolean) => checkForUpdate(force === true));
ipcMain.handle('update:install', (e) => (job
  ? { ok: false, reason: 'A write is running. Update when it is done.' } : installUpdate(e.sender)));
ipcMain.handle('update:cancel', () => cancelUpdate());
ipcMain.handle('update:restart', () => { if (!job) restartApp(); });
ipcMain.handle('clipboard:write', (_e, text: unknown) => {
  if (typeof text !== 'string' || text.length > 20000) return false;
  clipboard.writeText(text);
  return true;
});
ipcMain.handle('open-external', (_e, url: string) => {
  if (LINKS.test(url)) return shell.openExternal(url);
});
ipcMain.on('app:info', (e) => {
  e.returnValue = {
    platform: shownPlatform(),
    version: app.getVersion(), dataDir: shownPath(app.getPath('userData')),
    ...(ROCKUSB ? { rockusb: { test: ROCKUSB_TEST, blockSectors: ROCKUSB_BLOCK } } : {}),
    ...(USB_DISK_TEST ? { usbDiskTest: true } : {}),
    // What the "skip setup" page preselects; tests set their own (unpackaged builds).
    systemLocale: (!app.isPackaged && process.env.WOA_IMAGER_TEST_LOCALE) || app.getSystemLocale(),
    timeZone: (!app.isPackaged && process.env.WOA_IMAGER_TEST_TZ) || Intl.DateTimeFormat().resolvedOptions().timeZone,
    // Screenshots only (unpackaged builds): a worker with a pretend board.
    ...(!app.isPackaged && process.env.WOA_IMAGER_TEST_WORKER ? { testWorker: process.env.WOA_IMAGER_TEST_WORKER } : {}),
  };
});
ipcMain.on('theme', (_e, t: 'light' | 'dark') => { nativeTheme.themeSource = t; });
let busy: { title: string; text: string; stay: string; leave: string } | null = null;
const awake = keepAwake(powerSaveBlocker);
ipcMain.on('app:busy', (_e, ask: typeof busy) => { busy = ask; awake(!!ask); });

// A drive of which nothing but its size can be read (no PowerShell, no lsblk): asked once more before every write to it.
setAskSame(async (device, bytes) => {
  // Tests: the made-up drives have no identity, and nobody is there to answer.
  if (!app.isPackaged && process.env.WOA_IMAGER_FAKE_DRIVES) return true;
  const size = `${(bytes / 1e9).toFixed(1)} GB`;
  const o = {
    type: 'warning' as const, buttons: ['Stop / \u505c\u6b62', 'It is the same drive / \u662f\u540c\u4e00\u4e2a\u76d8'], defaultId: 0, cancelId: 0, noLink: true,
    title: 'Maskrom Studio',
    message: `The drive could not be recognised again. Is it still the same card or drive?\n\u65e0\u6cd5\u518d\u6b21\u8bc6\u522b\u8fd9\u4e2a\u76d8\u3002\u5b83\u8fd8\u662f\u521a\u624d\u786e\u8ba4\u7684\u90a3\u5f20\u5361\u6216\u90a3\u4e2a\u76d8\u5417\uff1f`,
    detail: `${size}, ${device}\n\nThis computer does not tell its model, serial number or connection, so only its size and place can be compared. Everything on it is erased.\n\u8fd9\u53f0\u7535\u8111\u8bfb\u4e0d\u5230\u5b83\u7684\u578b\u53f7\u3001\u5e8f\u5217\u53f7\u548c\u8fde\u63a5\uff0c\u53ea\u80fd\u6309\u5927\u5c0f\u548c\u4f4d\u7f6e\u6bd4\u5bf9\u3002\u76d8\u4e0a\u7684\u5185\u5bb9\u4f1a\u5168\u90e8\u64e6\u9664\u3002`,
  };
  // Not the Sync one: that would stop the main process until somebody answers.
  return (await (win ? dialog.showMessageBox(win, o) : dialog.showMessageBox(o))).response === 1;
});

app.whenReady().then(() => {
  watchLoop((l) => console.log(l));
  if (!app.hasSingleInstanceLock()) return;
  afterUpdateCleanup();
  clearWorkDirs();
  handleProtocol(join(appDir, 'build', 'renderer'), resourcesDir, loaderDir());
  const testVid = !app.isPackaged ? Number(process.env.WOA_IMAGER_USB_TEST_VID ?? NaN) : NaN;
  const vendorIds = Number.isInteger(testVid) ? [ROCKCHIP_VID, testVid] : [ROCKCHIP_VID];
  if (!app.isPackaged && process.env.WOA_IMAGER_TEST_SERVE) serveFileAs('test', process.env.WOA_IMAGER_TEST_SERVE);
  if (!app.isPackaged && process.env.WOA_IMAGER_TEST_SERVE_XZ) serveFileAs('xz', process.env.WOA_IMAGER_TEST_SERVE_XZ);
  if (!app.isPackaged && process.env.WOA_IMAGER_TEST_SERVE_FW) serveFileAs('fw', process.env.WOA_IMAGER_TEST_SERVE_FW);
  installUsbHandlers(session.defaultSession, { origins: [ORIGIN], vendorIds }, askUsb, portList);
  createWindow();
  cliRenew();
  if (loadSettings().assistant) aiSet(true).catch((e: Error) => console.log(`assistant control: not turned on: ${e.message}`));
});

app.on('window-all-closed', () => app.quit());
