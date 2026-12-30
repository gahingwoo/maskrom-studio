/// <reference lib="webworker" />
// Dedicated worker that runs rkdeveloptool (WASM) for one WoA job over
// Maskrom: the staged Windows install or a firmware write. Like Roxora
// Imager's maskrom/worker.ts, whose runner and file reading it uses, but the
// job is planned here once the board has answered (its eMMC size and
// partition table are needed for the layout), and the page is asked to
// confirm what will be erased before anything is written.

import { createRunner } from '../maskrom/runner';
import { checkedRunner, sayWhoHolds } from '../maskrom/checked-runner';
import { prepareLoaderMode } from '../maskrom/loader-mode';
// maskrom/worker.ts also listens for its own 'start' message; this worker
// never sends one, so only its xhrSource is used here.
import { isSparse, sparseSources } from '../rockusb/factory';
import { createRockusbRunner } from '../rockusb/runner';
import { HelperTransport, portExchange } from '../rockusb/transport';
import { xhrSource } from '../maskrom/worker';
import { isChangedText } from '../shared/file-changed';
import type { SkipCheck } from '../shared/verify';
import { otherStorageProblem, woaBoard, firmwareTargets, type WoaBoard } from './boards';
import { firmwareRegions } from './firmware-plan';
import { writeRegions, type RegionJob, type RegionStage } from './maskrom-regions';
import { planStage, StageError, type Region } from './stage-layout';
import { HybridError, readArmbianImage, type ArmbianParts } from './armbian-hybrid';
import { planArmbianAlone } from './armbian-alone';
import { planHostImage } from './host-image';
import { readVhd } from './vhd';
import { extentSource, type Extent } from './udf';
import type { ByteSource } from './pieces';
import type { SetupOptions } from './setup-files';
import { addArmbian } from './add-armbian-job';
import { planFactoryRegions, planWhole } from './restore-plan';
import { readUpdateImage } from './rkfw';
import { TRUSTED_READ_BYTES } from './maskrom-regions';
import { planUpgrade } from './upgrade-plan';
import { checkInstalled, planFreshInstall } from './install-or-update';
import { keepEmmc, loaderModeJob, outcome, type JobOutcome, type Lost } from './before-write';
import { readSpiPreWriteBackup } from './pre-write-backup';
import { spiStorageProblem } from './spi-image';
import { checkArmbianOnce, emmcStorageProblem } from './armbian-once';
import { STORAGES } from '../maskrom/boards';
import type { Probe } from './maskrom-regions';
import { boardSettingsRegion, readBoardArea, tryPlan, withFlashSettings, type BoardArea, type FlashSettings } from './settings-board';
import { DEFAULT_BOOT_OS, type BootChoice } from './boot-choice';
import { acpiForWindows } from './system-table';
import { armbianReplaced, isRk3588 } from './rk3588-boot';
import { sameFirmware, type SettingOption, type SettingsRequest } from './uefi-settings';
import { bytesSource } from './pieces';
import { readOtherUefiLayout } from './other-uefi';
import { openOver } from '../usbdisk/port';
import { withoutOldSystems } from './old-systems';
import { planDrive } from './usb-drive-job';
import { sameBoardOnly, withoutRequest, writeThroughUsb, writeToShownDisk, type UsbHooks, type UsbJobResult } from './usb-job';
import { checkBoardFirmware, planFreshFirmware, type FreshFirmware, type FreshSummary } from './fresh-firmware';

export interface FileRef { url: string; size: number }

/**
 * A fresh install on the eMMC ("Erase the eMMC first", fresh-firmware.ts): the chosen edk2-rk3576
 * eMMC image written first, the board's saved UEFI settings kept when asked and valid. Without it
 * the firmware on the board is kept, and checked before anything is written.
 */
export interface FreshChoice { image: FileRef; keepSettings: boolean;
  /** The firmware must start Armbian from the SD card (CM5-IO hybrid): its SPL is checked for the tag. */
  armbianOnce?: boolean }

export type WoaJob =
  | { kind: 'stage'; boardId: string; winpe: FileRef;
      image: FileRef & { extents: Extent[] | null; name: 'install.wim' | 'install.esd'; imageSize: number;
        sha256: string | null; index: number; edition: string; build: number };
      appVersion: string; spotCheck: boolean; resetAfter: boolean;
      setup: SetupOptions; extras: Array<{ path: string; data: Uint8Array } | { path: string; url: string; size: number }>;
      /** Armbian next to Windows: Armbian's disk image (decompressed) and the size of its partition. */
      armbian?: FileRef & { partitionBytes: number; label: string };
      /** The default system and the boot list's timeout, set in the board's UEFI settings (boot-choice.ts). */
      boot?: BootChoice; fresh?: FreshChoice }
  | { kind: 'firmware'; boardId: string; targetId: string; image: FileRef; spotCheck: boolean; resetAfter: boolean; settings?: FlashSettings;
      /** Simple mode: when this board's firmware is not there, offer the whole image instead of stopping (install-or-update.ts). */
      orFresh?: boolean }
  /** A finished Windows built on a Windows PC into a VHD (host-build.ts), for the eMMC. */
  | { kind: 'vhd'; boardId: string; vhd: FileRef; spotCheck: boolean; resetAfter: boolean; fresh?: FreshChoice;
      /** SDIO Wi-Fi in the board's UEFI settings (sdio-wifi.ts). */
      boot?: BootChoice }
  /**
   * Armbian alone on the eMMC with the UEFI firmware kept (armbian-alone.ts): its root partition after the
   * firmware, its U-Boot in the slot, and the default system set to Armbian (`boot`, required: without it
   * the board would not start Armbian by itself). `fresh`: the firmware is written first.
   */
  | { kind: 'armbian-keep'; boardId: string; image: FileRef; label: string; resetAfter: boolean; boot: BootChoice; fresh?: FreshChoice }
  /** A whole-disk image (Armbian) from sector 0: replaces everything on the eMMC. */
  | { kind: 'whole'; boardId: string; image: FileRef; label: string; resetAfter: boolean }
  /** A factory update.img: its partition table, loader and partitions. */
  | { kind: 'factory'; boardId: string; image: FileRef; resetAfter: boolean }
  /** A new edk2-rk3576 eMMC image from sector 64, keeping the partition table, Windows and (if asked) the saved UEFI settings. */
  | { kind: 'upgrade'; boardId: string; image: FileRef; keepSettings: boolean; resetAfter: boolean; settings?: FlashSettings; orFresh?: boolean }
  /**
   * The board's UEFI settings: read them (posted as settings-read), wait for the
   * page's settings-apply, then write the changed area, read it back and compare.
   * `options` is the release's settings list, made for `firmwareVersion`.
   */
  | { kind: 'settings'; boardId: string; options: SettingOption[]; firmwareVersion: string | null; resetAfter: boolean }
  /** Read only: does the SPL on the board's SPI NOR flash or eMMC start Armbian once from the SD card (armbian-once.ts)? */
  | { kind: 'armbian-once-check'; boardId: string; resetAfter: boolean;
      /** Also set the default system and the boot list's timeout in the board's UEFI settings once the check passed. */
      boot?: BootChoice;
      /**
       * The settings must be written (Armbian alone on the ROCK 4D's SD card, armbian-alone.ts
       * armbianKeepsFirmwareOnSd): without DefaultBootOs = 5 the board would not start Armbian by itself,
       * so a board that cannot take it stops the job before anything is written.
       */
      bootRequired?: boolean }
  /** Armbian into free space behind an installed Windows (add-armbian-job.ts). The board shows its eMMC already; nothing goes over MaskROM. */
  | { kind: 'add-armbian'; boardId: string; image: FileRef; label: string; desktop: boolean }
  /** The eMMC as a USB drive for the person (usb-drive-job.ts). `image`: the release's firmware, written first only when the board's does not take the request. */
  | { kind: 'usb-drive'; boardId: string; token: Uint8Array; changes: boolean; image: FileRef | null; resetAfter: boolean };

export type WoaWorkerRequest =
  | { type: 'woa-start'; moduleUrl: string; wasmUrl: string; loaderUrl: string; job: WoaJob; reconnectTimeout?: number;
      /** Windows: the port to the USB helper, used in place of the WASM rkdeveloptool. */
      rockusb?: { port: MessagePort; blockSectors: number };
      /** Windows: whether a board in Loader mode may be used, as the main process said with the loader (maskrom-host.ts 'loader-mode'). */
      loaderMode?: boolean;
      /**
       * Write through the firmware's USB disk mode (usb-job.ts), over this port to the main process. `shown`: the
       * board shows the disk already, started from its own menu, and nothing goes over MaskROM.
       */
      usb?: { port: MessagePort; shown: boolean };
      /** The user has confirmed this very job for this board; it is written again after USB disk mode failed. */
      confirmed?: { capacity: number; heads: string[] };
      /** Skip the check behind the first 32 MiB from the start: the setting says so. */
      skipCheck?: boolean }
  /** `why`: not confirmed because of this (a chosen file changed while the question was open). */
  | { type: 'woa-confirm'; ok: boolean; why?: string }
  /** After usb-retry: once more over USB, or MaskROM. */
  | { type: 'usb-retry-answer'; again: boolean }
  /** Does the board's screen show the number of usb-code? */
  | { type: 'usb-code-answer'; same: boolean }
  /** The person does not wait for the rest of the check (shared/verify.ts). */
  | { type: 'woa-skip-check' }
  /** The page saved the settings backup (or could not). */
  | { type: 'woa-backup-saved'; path: string | null; error?: string }
  /** What to do with the settings read (settings job); close: write nothing. */
  | { type: 'settings-apply'; request: SettingsRequest | { kind: 'close' } };

export type WoaWorkerEvent =
  | { type: 'log'; line: string }
  | { type: 'stage'; stage: RegionStage; detail?: string }
  /** `skippable`: what is read back now may be skipped (woa-skip-check). */
  | { type: 'progress'; done: number; total: number; of?: 'check'; skippable?: true }
  /** USB disk mode: which part runs, and what to tell the user (messages.ts usb.*). */
  | { type: 'usb-stage'; stage: 'firmware' | 'write' | 'check' }
  | { type: 'usb-tell'; key: string }
  /** The app's helper for the disk did not start: why. Waits for usb-retry-answer. */
  | { type: 'usb-retry'; why: string }
  | { type: 'usb-code'; code: string }
  | { type: 'planned'; summary: unknown }
  /** Save this copy of the board's UEFI settings on the computer before anything is written. */
  | { type: 'backup'; boardId: string; data: Uint8Array }
  /** Before a write that replaces the eMMC's start: the partition table and UEFI settings, to keep on the computer (answered with woa-backup-saved). */
  | { type: 'pre-backup'; boardId: string; files: Array<{ name: string; data: Uint8Array }>; notes: string[] }
  /** The settings job read the board: its settings area, where it is and which firmware runs. */
  | { type: 'settings-read'; read: BoardArea & { sameFirmware: boolean } }
  | { type: 'result'; result: JobOutcome & Pick<UsbJobResult, 'usb'> & { zh?: string; room?: true; skipped?: true } };

const post = (m: WoaWorkerEvent) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);

let answer: ((ok: boolean) => void) | null = null;
let refused: string | null = null;
let codeAnswer: ((same: boolean) => void) | null = null;
let retryAnswer: ((again: boolean) => void) | null = null;
let saved: ((r: { path: string | null; error?: string }) => void) | null = null;
let settingsAnswer: ((r: SettingsRequest | { kind: 'close' }) => void) | null = null;

const skip: SkipCheck = { on: false };

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/**
 * The default system and the boot list's timeout as a region of the job's write (settings-board.ts
 * boardSettingsRegion). Never a reason to stop: a board that cannot take them yet is said so in the log
 * and in the summary, and the install goes on.
 */
async function bootRegion(board: WoaBoard, p: Probe, boot: BootChoice): Promise<{ region: Region | null; summary: { variables: string[]; skipped: string | null } }> {
  const log = (line: string) => post({ type: 'log', line });
  const r = await boardSettingsRegion(board, p.read, boot, log);
  if ('skipped' in r) {
    log(`The UEFI settings (${Object.keys(boot.edits).join(', ')}) were not written: ${r.skipped} Set them in the firmware's Setup (${isRk3588(board) ? 'Boot Settings' : 'RK3576 Platform Configuration'}).`);
    return { region: null, summary: { variables: [], skipped: r.skipped } };
  }
  return { region: r.region, summary: { variables: r.variables, skipped: null } };
}

/** What a fix for a missing firmware says, by where the firmware lives. */
const keepFix = (board: WoaBoard, erase = true) => (board.spi || !erase
  ? `Write the UEFI firmware to the ${board.spi ? 'SPI NOR flash' : 'eMMC'} first. Nothing was written.`
  : 'Turn on "Erase the eMMC first" so the install writes the firmware too, or write the UEFI firmware first. Nothing was written.');

/**
 * The firmware part of a Windows install on the eMMC: a fresh install plans the firmware written first;
 * one that keeps the board's firmware checks it is there and this board's.
 */
async function firmwareStep(board: WoaBoard, p: Probe, fresh: FreshChoice | undefined, boot: BootChoice | undefined, log: (line: string) => void):
  Promise<{ fresh: { firmware: FreshFirmware; summary: FreshSummary } | null; kept: string | null } | { stop: string }> {
  if (board.otherUefi) {
    // Another project's firmware (TaishanPi 1M and 4M): never written with Windows; its partitions and settings must be there.
    if (fresh) return { stop: `The firmware is not written with a Windows install on the ${board.name}. Write it with "UEFI firmware, whole image" first. Nothing was written.` };
    if (!p.read) return { stop: 'The eMMC could not be read, so the firmware on it cannot be checked. Nothing was written.' };
    const read = p.read;
    const l = await readOtherUefiLayout(board, (lba, n) => (lba === 0 && n === 34 && p.head ? p.head : read(lba, n)));
    if (typeof l === 'string') return { stop: `The ${board.otherUefi.project} firmware is not on this eMMC: ${l} Write it with "UEFI firmware, whole image" first. Nothing was written.` };
    if (l.wrongBoard) return { stop: `The eMMC holds another board's firmware: ${l.wrongBoard}. Check which board is connected. If it is the ${board.name}, write "UEFI firmware, whole image" first. Nothing was written.` };
    log(`Firmware kept on the eMMC: ${board.otherUefi.project}, sectors ${l.firstLba} to ${l.lastLba}, UEFI settings ${l.store ? 'present' : 'not written yet'}; not written.`);
    return { fresh: null, kept: board.otherUefi.project };
  }
  if (!fresh) {
    const c = await checkBoardFirmware(board, p.read, keepFix(board));
    if (!c.ok) return { stop: c.reason };
    log(`Firmware kept on the ${board.spi ? 'SPI NOR flash' : 'eMMC'}: edk2-rk3576 ${c.version ?? '(version not found)'} (${c.dt}); not written.`);
    return { fresh: null, kept: c.version ?? '' };
  }
  log(`Fresh install: the firmware is written first, then the new partition table and Windows (UEFI settings: ${fresh.keepSettings ? 'keep the board\'s when valid' : 'defaults'}).`);
  const image = xhrSource(fresh.image.url, fresh.image.size);
  const f = await planFreshFirmware({ board, image, read: p.read, keepSettings: fresh.keepSettings, ...(boot ? { boot } : {}), log });
  if ('stop' in f) return f;
  if (fresh.armbianOnce) {
    const tag = await checkArmbianOnce(board, async (lba, n) => image.read(lba * 512, n * 512));
    if (!tag.ok) return { stop: tag.reason.replace(/^The firmware on this .+? cannot/, 'The chosen firmware cannot') };
    log(`ArmbianOnce/1 found in the SPL of the firmware written, at byte 0x${tag.offset.toString(16)}.`);
  }
  return { fresh: f, kept: null };
}

/** The SPL that will run must take the request for Armbian's U-Boot in the slot: the one written now, or the board's. A reason to stop, or null. */
async function slotProblem(board: WoaBoard, p: Probe, fresh: FreshChoice | undefined, log: (line: string) => void): Promise<string | null> {
  const image = fresh ? xhrSource(fresh.image.url, fresh.image.size) : null;
  const tag = await checkArmbianOnce(board, image ? async (lba, n) => image.read(lba * 512, n * 512) : p.read ?? (async () => null), 'slot');
  if (!tag.ok) return image ? tag.reason.replace(/^The firmware on this .+? cannot/, 'The chosen firmware cannot') : tag.reason;
  log(`ArmbianOnce/1 found in the SPL ${image ? 'of the firmware written' : 'on the eMMC'}, at byte 0x${tag.offset.toString(16)}.`);
  return null;
}

const firmwareSummary = (s: { fresh: { summary: FreshSummary } | null; kept: string | null }) => (s.fresh
  ? { mode: 'fresh' as const, ...s.fresh.summary }
  : { mode: 'kept' as const, installed: s.kept });

/** The other files of the install, one after the other from the app (main/extras-store.ts). */
async function loadExtras(files: Extract<WoaJob, { kind: 'stage' }>['extras']): Promise<Array<{ path: string; data: Uint8Array }>> {
  const out: Array<{ path: string; data: Uint8Array }> = [];
  for (const f of files) {
    if ('data' in f) { out.push(f); continue; }
    const r = await fetch(f.url);
    const data = r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    if (data?.length !== f.size) throw new Error(`${f.path} could not be read from the app. Nothing was written.`);
    out.push({ path: f.path, data });
  }
  return out;
}

self.addEventListener('message', async (ev: MessageEvent<WoaWorkerRequest>) => {
  const m = ev.data;
  if (m.type === 'woa-confirm') { refused = m.ok ? null : m.why ?? null; answer?.(m.ok); answer = null; return; }
  if (m.type === 'usb-retry-answer') { retryAnswer?.(m.again); retryAnswer = null; return; }
  if (m.type === 'usb-code-answer') { codeAnswer?.(m.same); codeAnswer = null; return; }
  if (m.type === 'woa-backup-saved') { saved?.({ path: m.path, ...(m.error ? { error: m.error } : {}) }); saved = null; return; }
  if (m.type === 'settings-apply') { settingsAnswer?.(m.request); settingsAnswer = null; return; }
  if (m.type === 'woa-skip-check') { skip.on = true; return; }
  if (m.type !== 'woa-start') return;
  skip.on = m.skipCheck === true;
  try {
    const log = (line: string) => post({ type: 'log', line });
    const wasmRunner = async () => {
      const imported = await import(/* @vite-ignore */ m.moduleUrl);
      const factory = imported.default ?? imported.createRKDevelopToolModule;
      return createRunner(factory, { log, locateFile: (p) => (p.endsWith('.wasm') ? m.wasmUrl : p) });
    };
    const loader = new Uint8Array(await (await fetch(m.loaderUrl)).arrayBuffer());
    const job = m.job;
    const board = woaBoard(job.boardId);
    if (!board) throw new Error(`unknown board ${job.boardId}`);
    const usb = m.usb ?? null;
    const rockusb = m.rockusb
      ? createRockusbRunner(new HelperTransport(portExchange(m.rockusb.port, log)), { log, blockSectors: m.rockusb.blockSectors, pid: board.maskromPid })
      : null;
    // One is checked inside src/rockusb/runner.ts, the other by checkedRunner around it.
    const runner = rockusb ?? checkedRunner(await wasmRunner(), board.maskromPid);
    const confirm = (summary: unknown) => new Promise<boolean>((resolve) => {
      answer = resolve;
      post({ type: 'planned', summary });
    });
    const hooks = {
      stage: (stage: RegionStage, detail?: string) => post({ type: 'stage', stage, ...(detail ? { detail } : {}) }),
      progress: (() => {
        let last = -1;
        return (done: number, total: number) => {
          const pct = Math.floor((done * 1000) / Math.max(1, total));
          if (pct !== last) { last = pct; post({ type: 'progress', done, total }); }
        };
      })(),
      log: (line: string) => post({ type: 'log', line }),
      sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
      cancelled: () => false, // cancelling terminates the worker
    };
    // Every write here but the upgrade (which keeps its own copy) replaces the
    // eMMC's partition table or its firmware: keep both on the computer first.
    type Planned = { regions: import('./stage-layout').Region[]; summary: unknown } | { stop: string };
    const keepFirst = (plan: (p: Probe) => Promise<Planned>) => async (p: Probe): Promise<Planned> => {
      let probe = p;
      let b: import('./pre-write-backup').PreWriteBackup | null;
      let lost: Lost | null = null;
      if (board.spi) {
        // Only the SPI NOR flash is read and kept: never a UFS module the loader may have chosen.
        const where = spiStorageProblem(board, p.capacity);
        if (where) return { stop: where };
        b = await readSpiPreWriteBackup(board, p, hooks.log);
        if (!b) return { stop: 'The SPI NOR flash could not be read for the copy kept before writing. Nothing was written.' };
      } else {
        // The eMMC's partition table, and the UEFI settings where the firmware is there (on the TaishanPi 1M the
        // factory system's table, which a whole Armbian image replaces).
        const k = await keepEmmc(job.boardId, p, hooks.log);
        if ('stop' in k) return k;
        ({ probe, backup: b, lost } = k);
      }
      const files = b;
      const s = await new Promise<{ path: string | null; error?: string }>((resolve) => {
        saved = resolve;
        post({ type: 'pre-backup', boardId: job.boardId, files: files.files, notes: files.notes });
      });
      if (!s.path) return { stop: `The copy of the partition table and UEFI settings could not be saved on this computer${s.error ? `: ${s.error}` : ''}. Nothing was written.` };
      const planned = await plan(probe);
      // For the confirmation: the partitions on the eMMC now.
      return 'stop' in planned || !lost ? planned : { ...planned, summary: { ...(planned.summary as object), lost } };
    };

    // A board in Loader mode is asked first, and sent to MaskROM mode when the job or its loader needs that. One that
    // shows its storage as a USB disk already is in neither mode.
    const ready = usb?.shown ? { mode: 'other' as const } : await prepareLoaderMode(runner, {
      ...loaderModeJob(board, job.kind, !!rockusb && m.loaderMode !== true, !!rockusb),
      ...(m.reconnectTimeout ? { returnTimeout: m.reconnectTimeout } : {}),
    }, hooks);
    if ('stop' in ready) {
      const r: UsbJobResult = { ok: false, written: 0, reason: ready.stop, ...(ready.detail ? { detail: ready.detail } : {}) };
      post({ type: 'result', result: outcome(r, board.spi ? 'SPI NOR flash' : 'eMMC', runner, !!rockusb) });
      return;
    }

    // The jobs that may go through USB disk mode; `firmware`: the image written with it, null when the board's is kept.
    const usbHooks = (port: MessagePort): UsbHooks => {
      const disk = openOver(port, log, (key) => post({ type: 'usb-tell', key }));
      const last = { write: -1, check: -1 };
      return {
        ...disk,
        tell: (key) => post({ type: 'usb-tell', key }),
        tryAgain: (why) => new Promise((resolve) => { retryAnswer = resolve; post({ type: 'usb-retry', why }); }),
        sameCode: (code) => new Promise((resolve) => { codeAnswer = resolve; post({ type: 'usb-code', code }); }),
        stage: (stage) => { if (stage !== 'firmware') last[stage] = -1; post({ type: 'usb-stage', stage }); },
        progress: (of, done, total, skippable) => {
          const pct = Math.floor((done * 1000) / Math.max(1, total)) + (skippable ? 0.5 : 0);
          if (pct !== last[of]) { last[of] = pct; post({ type: 'progress', done, total, ...(of === 'check' ? { of } : {}), ...(skippable ? { skippable: true as const } : {}) }); }
        },
        skip,
      };
    };
    const write = (given: RegionJob, firmware: ByteSource | null, wholeDisk = false): Promise<UsbJobResult> => {
      const region = wholeDisk ? given : withoutOldSystems(given, { board, setsDefault: 'boot' in job && !!job.boot && DEFAULT_BOOT_OS in job.boot.edits, settings: !usb?.shown }, log);
      if (!usb) {
        const job = board.spi ? region : withoutRequest(region, log);
        return writeRegions(runner, m.confirmed ? sameBoardOnly(job, m.confirmed, log) : job, hooks);
      }
      const u = usbHooks(usb.port);
      const o = { board, firmware, wholeDisk, token: random(16), usb: u };
      return usb.shown ? writeToShownDisk(region, hooks, o) : writeThroughUsb(runner, region, hooks, o);
    };
    const freshImage = (f: FreshChoice | undefined) => (f ? xhrSource(f.image.url, f.image.size) : null);

    if (job.kind === 'add-armbian') {
      if (!usb?.shown) throw new Error('the board has to show its storage for this job');
      let armbian: ArmbianParts;
      try { armbian = readArmbianImage(xhrSource(job.image.url, job.image.size)); } catch (e) {
        if (!(e instanceof HybridError)) throw e;
        post({ type: 'result', result: { ok: false, written: 0, reason: `${e.message} Nothing was written.` } });
        return;
      }
      const r = await addArmbian({
        board, armbian, label: job.label, desktop: job.desktop, usb: usbHooks(usb.port), random,
        hooks: { stage: hooks.stage, log, confirm, keep: async (files, notes) => {
          const s = await new Promise<{ path: string | null; error?: string }>((resolve) => { saved = resolve; post({ type: 'pre-backup', boardId: job.boardId, files, notes }); });
          return s.path ? null : s.error ?? '?';
        } },
      });
      post({ type: 'result', result: !r.ok ? { ...r, ...(refused ? { reason: refused, zh: undefined } : {}) } : { ...r, checks: { headBytes: r.written, matched: 0, filler: 0, unsure: 0, samples: 0 } } });
      return;
    }
    let result: UsbJobResult;
    if (job.kind === 'stage') {
      const winpe = xhrSource(job.winpe.url, job.winpe.size);
      const file = xhrSource(job.image.url, job.image.size);
      const extras = await loadExtras(job.extras);
      const imageSrc: ByteSource = job.image.extents
        ? extentSource(file, { path: job.image.name, size: job.image.imageSize, extents: job.image.extents })
        : file;
      result = await write({
        loader, readHead: true, spotCheck: job.spotCheck, resetAfter: job.resetAfter,
        // With the firmware written, everything in the first 32 MiB is read back and compared.
        ...(job.fresh ? { checkHeadBytes: TRUSTED_READ_BYTES } : {}),
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: keepFirst(async (p) => {
          if (p.capacity === null) return { stop: 'The loader did not report the eMMC size, which the install layout needs. Nothing was written.' };
          if (!p.head) return { stop: 'The partition table could not be read from the eMMC. Nothing was written.' };
          try {
            const armbian = job.armbian ? { parts: readArmbianImage(xhrSource(job.armbian.url, job.armbian.size)), partitionBytes: job.armbian.partitionBytes } : undefined;
            const fw = await firmwareStep(board, p, job.fresh, job.boot, hooks.log);
            if ('stop' in fw) return fw;
            const slot = armbian ? await slotProblem(board, p, job.fresh, hooks.log) : null;
            if (slot) return { stop: slot };
            const plan = planStage({
              board, diskBytes: p.capacity, head: p.head, winpe, rand: random, appVersion: job.appVersion,
              setup: job.setup, extras, ...(armbian ? { armbian } : {}), ...(fw.fresh ? { firmware: fw.fresh.firmware } : {}),
              image: { source: imageSrc, name: job.image.name, sha256: job.image.sha256, index: job.image.index, edition: job.image.edition, build: job.image.build },
            });
            // A fresh install sets the default system in the settings written with the firmware.
            const boot = fw.fresh
              ? (job.boot ? { region: null, summary: { variables: fw.fresh.summary.applied, skipped: fw.fresh.summary.skipped } } : undefined)
              : job.boot ? await bootRegion(board, p, job.boot) : undefined;
            // Before the two partition tables, which stay last.
            const acpi = await acpiForWindows(board, p.read, hooks.log);
            const replaced = armbian || boot ? null : await armbianReplaced(board, plan.removed, p.read, hooks.log);
            const settings = [boot?.region, acpi?.region, replaced].filter((r) => !!r);
            const regions = [...plan.regions.slice(0, -2), ...settings, ...plan.regions.slice(-2)];
            return {
              regions,
              summary: {
                kind: 'stage', capacity: p.capacity, windowsBytes: plan.windowsBytes, totalBytes: plan.totalBytes,
                removed: plan.removed.map((x) => ({ name: x.name || '(no name)', bytes: (x.lastLba - x.firstLba + 1) * 512 })),
                diskGuid: plan.diskGuid, certificates: plan.certificates, layout: plan.layout, chosen: !!job.setup?.layout,
                armbian: plan.armbian && job.armbian ? { bytes: plan.armbian.bytes, label: job.armbian.label } : null,
                ...(boot ? { boot: boot.summary } : {}), ...(acpi ? { acpi: acpi.acpi, clock: acpi.clock } : {}), firmware: firmwareSummary(fw),
              },
            };
          } catch (e) {
            if (e instanceof StageError || e instanceof HybridError) return { stop: e instanceof HybridError ? `${e.message} Nothing was written.` : e.message };
            throw e;
          }
        }),
        confirm,
      }, freshImage(job.fresh));
    } else if (job.kind === 'vhd') {
      const vhd = readVhd(xhrSource(job.vhd.url, job.vhd.size));
      result = await write({
        loader, readHead: true, spotCheck: job.spotCheck, resetAfter: job.resetAfter,
        ...(job.fresh ? { checkHeadBytes: TRUSTED_READ_BYTES } : {}),
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: keepFirst(async (p) => {
          if (p.capacity === null) return { stop: 'The loader did not report the eMMC size, which the install layout needs. Nothing was written.' };
          if (!p.head) return { stop: 'The partition table could not be read from the eMMC. Nothing was written.' };
          try {
            const fw = await firmwareStep(board, p, job.fresh, job.boot, hooks.log);
            if ('stop' in fw) return fw;
            const plan = planHostImage({ board, capacity: p.capacity, head: p.head, vhd, ...(fw.fresh ? { firmware: fw.fresh.firmware } : {}) });
            // SDIO Wi-Fi in the UEFI settings, as the staged install sets it.
            const boot = !job.boot ? undefined
              : fw.fresh ? { region: null, summary: { variables: fw.fresh.summary.applied, skipped: fw.fresh.summary.skipped } } : await bootRegion(board, p, job.boot);
            const acpi = await acpiForWindows(board, p.read, hooks.log);
            const settings = [boot?.region, acpi?.region].filter((r) => !!r);
            return {
              regions: [...plan.regions.slice(0, -2), ...settings, ...plan.regions.slice(-2)],
              summary: {
                kind: 'stage', capacity: p.capacity, windowsBytes: plan.windowsBytes, totalBytes: plan.totalBytes,
                removed: plan.removed.map((x) => ({ name: x.name || '(no name)', bytes: (x.lastLba - x.firstLba + 1) * 512 })),
                ...(boot ? { boot: boot.summary } : {}), ...(acpi ? { acpi: acpi.acpi, clock: acpi.clock } : {}), firmware: firmwareSummary(fw),
              },
            };
          } catch (e) {
            if (e instanceof StageError) return { stop: e.message };
            throw e;
          }
        }),
        confirm,
      }, freshImage(job.fresh));
    } else if (job.kind === 'armbian-keep') {
      const image = xhrSource(job.image.url, job.image.size);
      result = await write({
        loader, readHead: true, spotCheck: true, resetAfter: job.resetAfter,
        ...(job.fresh ? { checkHeadBytes: TRUSTED_READ_BYTES } : {}),
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: keepFirst(async (p) => {
          if (p.capacity === null) return { stop: 'The loader did not report the eMMC size, which the layout needs. Nothing was written.' };
          if (!p.head) return { stop: 'The partition table could not be read from the eMMC. Nothing was written.' };
          try {
            const parts = readArmbianImage(image);
            const fresh = job.fresh ? { ...job.fresh, armbianOnce: false } : undefined;
            const fw = await firmwareStep(board, p, fresh, job.boot, hooks.log);
            if ('stop' in fw) return fw;
            const slot = await slotProblem(board, p, job.fresh, hooks.log);
            if (slot) return { stop: slot };
            const plan = planArmbianAlone({ board, diskBytes: p.capacity, head: p.head, parts, rand: random, ...(fw.fresh ? { firmware: fw.fresh.firmware } : {}) });
            // Without Armbian as the default the board would stop in the boot manager: stop before writing.
            const boot = fw.fresh
              ? { region: null, summary: { variables: fw.fresh.summary.applied, skipped: fw.fresh.summary.skipped } }
              : await bootRegion(board, p, job.boot);
            if (boot.summary.skipped) {
              return { stop: `Armbian could not be made the default system in the UEFI settings: ${boot.summary.skipped} Without it the board would not start Armbian by itself. ${job.fresh ? '' : 'Turn on "Erase the eMMC first" so a firmware that has the setting is written. '}Nothing was written.` };
            }
            const regions = boot.region ? [...plan.regions.slice(0, -2), boot.region, ...plan.regions.slice(-2)] : plan.regions;
            return {
              regions,
              summary: {
                kind: 'armbian-keep', capacity: p.capacity, totalBytes: regions.reduce((a, r) => a + r.source.size, 0),
                removed: plan.removed.map((x) => ({ name: x.name || '(no name)', bytes: (x.lastLba - x.firstLba + 1) * 512 })),
                armbian: { bytes: plan.armbian.bytes, firstLba: plan.armbian.firstLba, label: job.label, uuid: parts.uuid },
                boot: boot.summary, firmware: firmwareSummary(fw),
              },
            };
          } catch (e) {
            if (e instanceof StageError || e instanceof HybridError) return { stop: e instanceof HybridError ? `${e.message} Nothing was written.` : e.message };
            throw e;
          }
        }),
        confirm,
      }, freshImage(job.fresh));
    } else if (job.kind === 'whole') {
      const image = xhrSource(job.image.url, job.image.size);
      result = await write({
        loader, readHead: false, spotCheck: true, resetAfter: job.resetAfter, checkHeadBytes: TRUSTED_READ_BYTES,
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: keepFirst(async (p) => planWhole(image, job.label, p.capacity)),
        confirm,
      }, null, true);
    } else if (job.kind === 'upgrade') {
      const image = xhrSource(job.image.url, job.image.size);
      const keep = job.keepSettings;
      result = await writeRegions(runner, {
        loader, readHead: true, spotCheck: false, resetAfter: job.resetAfter, checkHeadBytes: TRUSTED_READ_BYTES,
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: async (raw) => {
          const c = job.orFresh ? await checkInstalled(board, raw, image) : null;
          if (c && 'stop' in c) return c;
          if (c?.state === 'absent') return keepFirst(() => planFreshInstall(board, image, c, job.settings, hooks.log))(c.probe);
          return planUpgrade({
            boardId: job.boardId, image, probe: c?.probe ?? raw, keepSettings: keep, log: hooks.log, ...(job.settings ? { settings: job.settings } : {}),
            saveBackup: (data) => new Promise((resolve) => { saved = resolve; post({ type: 'backup', boardId: job.boardId, data }); }),
          });
        },
        confirm,
      }, hooks);
    } else if (job.kind === 'armbian-once-check') {
      // Nothing is written, unless the default system is set too (job.boot): then the board's copy is
      // kept on the computer first and the settings area is read back whole after the write.
      const check = async (p: Probe): Promise<Planned> => {
        const where = spiStorageProblem(board, p.capacity) ?? emmcStorageProblem(board, p.capacity);
        if (where) return { stop: where };
        const storage = board.spi ? 'SPI NOR' : 'eMMC';
        if (!p.read) return { stop: `The ${board.spi ? 'SPI NOR flash' : 'eMMC'} cannot be read over MaskROM. Nothing was written.` };
        // The install relies on the firmware on the board: it must be there and this board's.
        const fw = await checkBoardFirmware(board, p.read, keepFix(board, false));
        if (!fw.ok) return { stop: fw.reason };
        hooks.log(`Firmware on the ${storage}: edk2-rk3576 ${fw.version ?? '(version not found)'} (${fw.dt}).`);
        const r = await checkArmbianOnce(board, p.read);
        if (!r.ok) return { stop: r.reason };
        hooks.log(`ArmbianOnce/1 found in the SPL at ${storage} byte 0x${r.offset.toString(16)}.`);
        const boot = job.boot ? await bootRegion(board, p, job.boot) : undefined;
        if (job.bootRequired && (!boot || boot.summary.skipped)) {
          return { stop: `Armbian could not be made the default system in the UEFI settings: ${boot?.summary.skipped ?? 'no setting was asked for.'} Without it the board would not start Armbian by itself. Write the UEFI firmware to the ${storage === 'SPI NOR' ? 'SPI NOR flash' : 'eMMC'} first. Nothing was written.` };
        }
        return { regions: boot?.region ? [boot.region] : [], summary: { kind: 'armbian-once', offset: r.offset, ...(boot ? { boot: boot.summary } : {}) } };
      };
      result = await writeRegions(runner, {
        loader, readHead: false, spotCheck: false, resetAfter: job.resetAfter,
        ...(board.spi ? { storage: { code: STORAGES.spinor.code, label: STORAGES.spinor.label } } : {}),
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        ...(job.boot ? { checkHeadBytes: board.spi ? board.spi.bytes : TRUSTED_READ_BYTES } : {}),
        plan: job.boot ? keepFirst(check) : check,
        confirm: async () => true,
      }, hooks);
    } else if (job.kind === 'settings') {
      // 1. Read: nothing is written and the board is not reset, so the page can show the settings
      //    and the same loader session takes the write.
      const storage = board.spi ? { storage: { code: STORAGES.spinor.code, label: STORAGES.spinor.label } } : {};
      const wait = m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {};
      let first: BoardArea | null = null;
      const readArea = async (p: Probe): Promise<BoardArea | string> => {
        if (board.spi) { const where = spiStorageProblem(board, p.capacity); if (where) return where; }
        if (!p.read) return 'The board cannot be read over MaskROM.';
        return readBoardArea(board, p.read);
      };
      const read = await writeRegions(runner, {
        loader, readHead: false, spotCheck: false, resetAfter: false, ...storage, ...wait,
        plan: async (p) => {
          const a = await readArea(p);
          if (typeof a === 'string') return { stop: `${a} Nothing was written.` };
          first = a;
          hooks.log(`UEFI settings read from sector ${a.lba} (${a.area.length} bytes)${a.stamp ? `, firmware ${a.stamp}` : ''}${a.problem ? `: ${a.problem}` : ''}.`);
          return { regions: [], summary: { kind: 'settings-read' } };
        },
        confirm: async () => true,
      }, hooks);
      const got = first as BoardArea | null;
      if (!read.ok || !got) { result = read; } else {
        const shown: BoardArea = got;
        const same = sameFirmware(shown.stamp, job.firmwareVersion);
        post({ type: 'settings-read', read: { ...shown, sameFirmware: same } });
        const request = await new Promise<SettingsRequest | { kind: 'close' }>((resolve) => { settingsAnswer = resolve; });
        if (request.kind === 'close') {
          if (job.resetAfter) await runner.run(['rd']);
          result = { ok: true, capacity: read.capacity, written: 0, checks: null, summary: { kind: 'settings', variables: [], written: false } };
        } else {
          // 2. Write: the area again, unchanged since it was shown, the copy on the computer, the new
          //    area, then all of it read back and compared (it lies in the part where reads are trusted).
          result = await writeRegions(runner, {
            loader, readHead: false, spotCheck: false, resetAfter: job.resetAfter, ...storage, ...wait,
            checkHeadBytes: board.spi ? board.spi.bytes : TRUSTED_READ_BYTES,
            plan: keepFirst(async (p) => {
              const now = await readArea(p);
              if (typeof now === 'string') return { stop: `${now} Nothing was written.` };
              if (now.lba !== shown.lba || now.area.length !== shown.area.length || now.area.some((x, i) => x !== shown.area[i])) {
                return { stop: 'The UEFI settings on the board changed since they were read. Read them again. Nothing was written.' };
              }
              const plan = tryPlan(now.area, request, job.options, same);
              if ('stop' in plan) return plan;
              const summary = { kind: 'settings', variables: plan.variables, reclaimed: plan.reclaimed, lba: now.lba, written: !!plan.bytes, restore: request.kind === 'restore' };
              if (!plan.bytes) { hooks.log('The settings on the board already have these values; nothing to write.'); return { regions: [], summary }; }
              hooks.log(`Writing ${plan.bytes.length} bytes at sector ${now.lba}${plan.variables.length ? `: ${plan.variables.join(', ')}` : ''}${plan.reclaimed ? ' (the store was compacted to make room)' : ''}.`);
              return { regions: [{ lba: now.lba, source: bytesSource(plan.bytes), label: 'The UEFI settings' }], summary };
            }),
            confirm: async () => true,
          }, hooks);
        }
      }
    } else if (job.kind === 'usb-drive') {
      const image = job.image ? xhrSource(job.image.url, job.image.size) : null;
      result = await writeRegions(runner, {
        loader, readHead: true, spotCheck: false, resetAfter: true, checkHeadBytes: TRUSTED_READ_BYTES,
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: (probe) => planDrive({ board, probe, changes: job.changes, token: job.token, image, log: hooks.log,
          saveBackup: (data) => new Promise((resolve) => { saved = resolve; post({ type: 'backup', boardId: job.boardId, data }); }) }),
        confirm,
      }, hooks);
    } else if (job.kind === 'factory') {
      const file = xhrSource(job.image.url, job.image.size);
      const pkg = readUpdateImage(file);
      const before: NonNullable<Parameters<typeof writeRegions>[1]['before']> = [];
      result = await writeRegions(runner, {
        loader, readHead: false, spotCheck: true, resetAfter: job.resetAfter, checkHeadBytes: TRUSTED_READ_BYTES, before,
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: keepFirst(async (p) => {
          const none = otherStorageProblem(board, p.capacity);
          if (none) return { stop: none };
          const r = planFactoryRegions(file, pkg, p.capacity, board.soc);
          if ('stop' in r) return r;
          // The partition table from parameter.txt, then the partitions, then the boot loader (restore-plan.ts), compared like them.
          before.push({ what: 'Writing the partition table', files: [{ name: 'parameter.txt', data: r.parameter }], args: ([f]) => ['gpt', f] });
          // Over Rockusb a sparse partition is written unpacked, so that it can be compared like the others.
          const regions = !rockusb ? r.regions : r.regions.flatMap((g) => (isSparse(g.source)
            ? sparseSources(g.source).map((x) => ({ lba: g.lba + x.sector, source: x.source, label: g.label })) : [g]));
          return { regions, summary: r.summary };
        }),
        confirm,
      }, hooks);
    } else {
      const target = firmwareTargets(board).find((t) => t.id === job.targetId);
      if (!target) throw new Error(`unknown firmware choice ${job.targetId}`);
      const image = xhrSource(job.image.url, job.image.size);
      result = await writeRegions(runner, {
        loader, readHead: board.firmwareStorage === 'emmc' || !!board.otherUefi, spotCheck: job.spotCheck, resetAfter: job.resetAfter,
        // The SPI NOR is selected explicitly, and everything written there (16 MiB) is read back and compared.
        ...(board.spi ? { storage: { code: STORAGES.spinor.code, label: STORAGES.spinor.label }, checkHeadBytes: board.spi.bytes }
          // The way through the Windows driver is new: everything the loader reads back reliably is compared.
          : m.rockusb ? { checkHeadBytes: TRUSTED_READ_BYTES } : {}),
        ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
        plan: keepFirst(async (p) => {
          const c = job.orFresh ? await checkInstalled(board, p, image) : null;
          if (c && 'stop' in c) return c;
          if (c?.state === 'absent') return planFreshInstall(board, image, c, job.settings, hooks.log);
          const r = await firmwareRegions(board, target, image, p);
          if ('stop' in r) return r;
          if (!job.settings) return { regions: r.regions, summary: { kind: 'firmware', ...r.summary } };
          const s = await withFlashSettings(board, target, image, r.regions, p.read, job.settings, hooks.log);
          return 'stop' in s ? s : { regions: s.regions, summary: { kind: 'firmware', ...r.summary, applied: s.variables } };
        }),
        confirm,
      }, hooks);
    }
    const ended = outcome(!result.ok && refused ? { ...result, reason: refused } : result, board.spi ? 'SPI NOR flash' : 'eMMC', runner, !!rockusb);
    const out = rockusb ? ended : await sayWhoHolds(ended, board.maskromPid);
    post({ type: 'result', result: result.usb ? { ...out, usb: result.usb, ...(!out.ok && 'partly' in result.usb && result.usb.partly ? { partly: 'eMMC' } : {}) } : out });
  } catch (e) {
    const text = String((e as Error)?.message ?? e);
    post({ type: 'result', result: isChangedText(text) ? { ok: false, written: 0, reason: text } : { ok: false, written: 0, reason: 'The MaskROM writer could not start.', detail: text } });
  }
});
