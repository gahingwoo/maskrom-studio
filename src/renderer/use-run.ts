// The job being done: its stages, its log, what the board said and how it
// ended, for every way to write (MaskROM, USB disk mode, a drive of this
// computer, the board itself). What is written comes from the job model;
// nothing here decides anything about it.
import { useEffect, useRef, useState } from 'react';
import type { BoardRead, Task } from '../job';
import { firmwareText } from '../job/erased';
import { driverLabel } from '../job/summary';
import { formatBytes } from '../shared/format';
import { sentences } from '../shared/i18n';
import { betweenTries, told } from './usb-say';
import { EtaBoard, etaMessage, SteadyMinutes } from '../shared/eta';
import type { EditionInfo, ExtraFile, ExtrasWanted, HostBuildRequest, JobProgress, JobResult, Served } from '../shared/ipc';
import { MASKROM_OFF } from '../shared/maskrom-host';
import type { Cause } from '../usbdisk/fallback';
import { FALLBACK } from '../usbdisk/fallback';
import type { BootChoice } from '../woa/boot-choice';
import type { JobOutcome } from '../woa/before-write';
import { scriptEdition } from '../shared/windows-version';
import { driveBoard } from '../usbdisk/drive';
import type { BoardId, DriveTarget, WoaBoard } from '../woa/boards';
import type { InstallAudit } from '../woa/install-audit';
import type { RegionStage } from '../woa/maskrom-regions';
import { hasKernelChoice } from '../woa/armbian-restore';
import { withImageLanguage, type SetupOptions } from '../woa/setup-files';
import type { AcpiState } from '../woa/system-table';
import { anyTrim } from '../woa/trim';
import type { SettingOption } from '../woa/uefi-settings';
import type { WoaJob, WoaWorkerEvent, WoaWorkerRequest } from '../woa/woa-worker';
import { api } from './common';
import { useI18n } from './i18n';
import { look } from './maskrom-live';
import { startWorker } from './start-worker';
import type { DriveState } from './usb-drive';
import type { SettingsRead } from './uefi-settings-view';
import type { JobView } from './use-job';

type WorkerResult = Extract<WoaWorkerEvent, { type: 'result' }>['result'];

/** eta: "about N min left" (shared/eta.ts), only while bytes are moving and there is enough to go on. */
export interface Stage { id: string; /** What is done in it now, when the app says it: a card's stage first downloads. */ doing?: JobProgress['stage']; label: string; percent: number | null; /** The same with its decimals, for the bar. */ exact?: number; note?: string; eta?: string; /** Reading back: the rest may be skipped (shared/verify.ts). */ skippable?: boolean }
export interface Run {
  title: string;
  stages: Stage[];
  log: string[];
  confirm: BoardRead | null;
  /** The board shows its storage as a USB drive, or is about to (usb-drive.tsx). */
  drive?: { token: Uint8Array; changes: boolean; state: DriveState };
  /** The person clicked Skip: the job ends as after a whole check. */
  skipping?: boolean;
  result: { ok: boolean; /** What was read back, where all of it could be: everything, or the first 32 MiB only. */ checked?: 'all' | 'head'; /** Most of what was written could not be read back. */ few?: boolean; title: string; text?: string; detail?: string; next?: string[]; help?: 'noBoard' | 'gone' | 'stuck'; partly?: string; reason?: string } | null;
  /** USB disk mode: what is said while it runs, the number to compare, and the way back to MaskROM (usbdisk/fallback.ts). */
  usb?: { tell?: string; /** A second line under it (usb-say.ts). */ more?: string; code?: string; /** The app's helper did not start: why. */ retry?: string; back?: { say: string; boot: boolean; ended: boolean; vm?: boolean } | null };
  /** Where the partition table and UEFI settings were kept before the write (pre-write-backup.ts). */
  backup?: string;
  /** A Windows install: its drivers, and what it leaves out (install-audit.ts), known before anything is written. */
  audit?: InstallAudit;
  /** What a build on this PC could not add, in host-build.cmd's words. */
  missing?: string[];
  /** Date.now() at the start and at the end, for the saved log. */
  started?: number;
  ended?: number;
  /** The settings job: what it read, waiting for the page to say what to write (uefi-settings-view.tsx). */
  settings?: { read: SettingsRead; options: SettingOption[] | null; why: string | null; release: { tag: string | null; firmwareVersion: string | null } } | null;
}

export type RunState = ReturnType<typeof useRun>;

export function useRun(J: JobView, openPartitions: () => void, makeWay: () => Promise<void>) {
  const { t, lang } = useI18n();
  const { c, w, j: { facts: f }, errorText, say } = J;
  const [run, setRun] = useState<Run | null>(null);
  /** Where the log was saved, or why it was not; said beside the buttons. */
  const [savedLog, setSavedLog] = useState<{ path: string } | { error: string } | null>(null);
  const worker = useRef<Worker | null>(null);
  /** Ends the wait for the board to come back in MaskROM after USB disk mode failed. */
  const backWait = useRef<(() => void) | null>(null);
  const servedTokens = useRef<string[]>([]);
  const etas = useRef(new EtaBoard()), steady = useRef(new SteadyMinutes());
  /** Stop was pressed: what runs between two downloads or writes looks here, since there is nothing to end then. */
  const stopped = useRef(false);
  /** This run has written something, or been told to over MaskROM. */
  const writing = useRef(false);
  /** A card or drive of this computer was written to: its partition table is another one now, so the drive that was confirmed is not found again. */
  const driveTouched = useRef(false);
  const startedAt = useRef(0);
  /** A card or drive was written by a way that reads everything back. */
  const readsBack = useRef(false);
  /** A part of this run was not checked whole. */
  const headOnly = useRef(false);
  /** Each write has its own check. */
  const checkAgain = () => setRun((r) => (r?.skipping ? { ...r, skipping: false } : r));
  const skipCheck = () => {
    setRun((r) => (r && !r.skipping ? { ...r, skipping: true } : r));
    if (worker.current) worker.current.postMessage({ type: 'woa-skip-check' } satisfies WoaWorkerRequest); else void api.skipCheck();
  };

  // The job, by short names.
  const { board, task, dest, method, onBoard, edition, fresh, hybridEmmc, hybridSd, hybridSdEmmc, driveTask, factoryTask, restoreTask, packageThere, armbianBytes, wifiValues, driverRelease: driverRel, other: otherFw, releases, firmwareTag: fwTag } = f;
  const { windows, edition: index, disk, sdDrive, drive: stick, factory, armbian: armbianId, hybridImage: hybridId, ssh, drivers, keepSettings, driveChanges } = c;
  const { here, settings: settingsList } = w;
  const { armbian: armbianFound, hybridImage: hybridChoice, keepSd: armbianKeepSd, keepEmmc: armbianKeepEmmc, trim, tools: rkTools, charsiu: charsiuDesktop, ehci: ehciOn, optionalDrivers: optChosen } = f;
  /** No signature is checked for an image of a pre-release that has none. */
  const noSignature = (task === 'armbian' || f.adds ? armbianFound : hybridChoice)?.prerelease?.signed === false ? '.prerelease' : '';
  /** Said beside the warning about Armbian's boot loader update, where the firmware stays. */
  const kernelNext = hasKernelChoice((task === 'armbian' || f.adds ? armbianFound : f.hybrid ? hybridChoice : null)?.version) ? [t('armbian.kernelLater')] : [];
  const getArmbian = t(f.localImage ? 'run.local.armbian' : `run.restore.armbian${noSignature}`);
  const setup: SetupOptions = { skipSetup: f.skipSetup ? withImageLanguage(c.account, c.windows?.editions.find((e) => e.index === c.edition)?.languages) : null, ssh, sshKey: ssh ? c.sshKey : '', ...(f.layout ? { layout: f.layout } : {}), ...(anyTrim(trim) ? { trim } : {}), ...(rkTools ? { rkTools: true } : {}),
    ...(charsiuDesktop ? { charsiuDesktop: true } : {}), ...(hybridSd ? { armbianOnSd: true } : {}), ...(f.hybrid && c.hybridDefault === 'armbian' ? { osSetupPending: true } : {}), ...(f.skipUpdates ? {} : { skipOobeUpdates: false }), ...(optChosen.length ? { optionalDrivers: optChosen } : {}) };
  const bootChoice: BootChoice | null = f.settingsWritten ? { options: f.options!, edits: f.settingsWritten, firmwareVersion: settingsList!.firmwareVersion } : null;
  const flashSettings = f.flash ? { settings: { options: f.options!, edits: c.settings } } : {};
  const orFresh = f.installsOrUpdates ? { orFresh: true } : {};
  const loaderJob = board && f.fn ? { board: board.id, fn: f.fn } : undefined;
  const maskromOffHere = f.off, usbFirst = f.usbDisk && c.writeWay === 'auto', fromShown = usbFirst && f.usbShownOffered && c.usbShown;
  const freshJob = (s: Record<string, Served>) => (fresh && s.fw
    ? { fresh: { image: { url: s.fw.url, size: s.fw.size }, keepSettings: f.freshKeep, ...(hybridSdEmmc ? { armbianOnce: true } : {}) } } : {});
  const freshPrep = (b: WoaBoard) => (fresh ? [{ id: 'fw', get: () => api.prepareFirmware(b.id) }] : []);
  const freshStage = (): Stage[] => (fresh ? [{ id: 'fw', label: t('run.fw', { tag: fwTag }), percent: null }] : []);
  const driverWords = say(driverLabel(f)), driverFile = driverRel?.file ?? releases?.winpe?.drivers?.file ?? '';
  // The install log's first line about the drivers (the board's woa-stage.log gets the package's own stamp).
  const driversLog = () => (packageThere ? [t('run.log.drivers', { what: `woa-rockchip ${driverWords}`, file: driverFile })] : []);
  /** Which drive the page shows under this path: a write goes to that one or to none. */
  const shownDrive = (dev: string | null) => w.drives.find((x) => x.device === dev)?.id ?? null;

  // --- running -----------------------------------------------------------------
  const update = (f: (r: Run) => Run) => setRun((cur) => (cur ? f(cur) : cur));
  // A patch without an eta drops the old one: the bar moved on to something else.
  const setStage = (id: string, patch: Partial<Stage>) => update((r) => ({ ...r, stages: r.stages.map((s) => (s.id === id ? { ...s, eta: undefined, skippable: false, ...patch } : s)) }));
  const etaFor = (id: string, done: number, total: number): string | undefined => {
    const m = steady.current.show(id, etaMessage(etas.current.update(id, done, total)));
    return m ? t(m.key, { n: m.n }) : undefined;
  };
  const addLog = (line: string) => update((r) => ({ ...r, log: [...r.log.slice(-5000), line] }));
  const noteWifiSetting = () => update((r) => (r.audit && !r.audit.leftOut.some((x) => x.why === 'setting')
    ? { ...r, audit: { ...r.audit, leftOut: [...r.audit.leftOut, { what: 'audit.what.wifi', why: 'setting', detail: 'SDIO Wi-Fi' }] } } : r));
  const finish = (result: Run['result']) => { etas.current.clear(); steady.current.clear(); update((r) => ({ ...r, result, confirm: null, started: r.started ?? startedAt.current, ended: Date.now(), stages: r.stages.map((s) => ({ ...s, eta: undefined, skippable: false, ...(result?.checked === 'head' ? { percent: 100 } : {}) })) })); };

  const withProgress = async <R,>(id: string, fn: () => Promise<R>): Promise<R> => {
    const off = api.onProgress((p: JobProgress) => {
      if (p.stage === 'write' || p.stage === 'verify') driveTouched.current = true;
      if (p.stage === 'write') { readsBack.current = true; checkAgain(); }
      if (p.skippable && f.skipRest) skipCheck();
      setStage(id, {
        doing: p.stage,
        percent: p.total > 0 ? Math.min(100, Math.floor((p.bytes * 100) / p.total)) : 0, exact: p.total > 0 ? Math.min(100, (p.bytes * 100) / p.total) : 0,
        note: t(`progress.${p.stage}`, { done: formatBytes(p.bytes), total: formatBytes(p.total) }),
        eta: etaFor(`${id}.${p.stage}`, p.bytes, p.total), skippable: p.skippable === true && f.maySkip,
      });
    });
    try { return await fn(); } finally { off(); }
  };

  const resultOf = (r: JobResult | WorkerResult, okTitle: string, next?: string[]): Run['result'] => {
    if (r.ok) {
      let text: string | undefined;
      let few = false;
      if ('usb' in r && r.usb && 'speed' in r.usb) text = t((r.usb as { skipped?: boolean }).skipped ? 'usb.done.skipped' : 'usb.done', { size: formatBytes(r.usb.bytes), speed: formatBytes(r.usb.speed) }) + (r.usb.restarts ? '' : ` ${t('usb.restart')}`);
      else if ('checks' in r && r.checks) {
        const c = r.checks, c_ = J.c;
        const head = c.headBytes ? `${t('result.samples.head', { size: formatBytes(c.headBytes) })} ` : '';
        // The loader answers past 32 MiB with filler (0xCC) on purpose: nothing was compared there (maskrom-regions.ts).
        few = (c.filler + c.unsure) * 2 > c.samples;
        if (few) addLog(`${c.matched} of ${c.samples} samples equal, ${c.filler} came back as 0xCC filler, ${c.unsure} not readable or different.`);
        const unread = c.matched < c.samples, own = task === 'windows' && f.staged;
        text = few ? head + t('result.few.text') : head + (c.samples === 0 ? '' : c.matched === c.samples
          ? t('result.samples.all', { n: c.samples })
          : t('result.samples.some', { m: c.matched, n: c.samples, k: c.filler + c.unsure, filler: c.filler ? t('result.samples.filler', { n: c.filler }) : '' }));
        // What nobody has read is said as it is: Windows is checked by the board, Armbian beside it by nothing.
        if (unread) text = [text, own ? t('result.few.windows') : '', hybridEmmc ? t('result.few.armbian') : own ? '' : t('result.few.other'), f.usbDisk && c_.writeWay === 'maskrom' ? t('cf.checked.useUsb') : ''].reduce(sentences);
      }
      const usb = 'usb' in r && !!r.usb && 'speed' in r.usb, skipped = ('skipped' in r && r.skipped) || (usb && !!(r.usb as { skipped?: boolean }).skipped) || headOnly.current;
      const checked = skipped ? 'head' as const : usb || f.adds || ('sha256' in r && readsBack.current) ? 'all' as const : null;
      if (checked) addLog(t(`result.checked.${checked}`));
      return { ok: true, title: okTitle, ...(checked ? { checked } : {}), ...(few ? { few } : {}), ...(text ? { text } : {}), ...(next ? { next } : {}) };
    }
    return { ok: false, title: 'zh' in r && r.zh && lang !== 'en' ? r.zh : errorText(r.reason), reason: r.reason, ...('room' in r && r.room ? { next: ['1', '2', '3', '4'].map((n) => t(`add.shrink.${n}`)) } : {}), ...('partly' in r && r.partly ? { partly: r.partly } : {}), ...('detail' in r && r.detail ? { detail: r.detail } : {}),
      ...(/^The board does not answer over USB any more/.test(r.reason) ? { help: 'stuck' as const } : /^No board in MaskROM mode was found|^The board is connected, but another program|^The board did not switch from Loader mode|^The board is in Loader mode, which/.test(r.reason) ? { help: 'noBoard' as const }
        : /^The board was disconnected/.test(r.reason) || /LIBUSB_ERROR_NO_DEVICE/.test('detail' in r && r.detail ? r.detail : '') ? { help: 'gone' as const } : {}) };
  };

  const noteAudit = (r: { ok: boolean; audit?: InstallAudit; missing?: string[] }) => {
    if (r.ok) update((x) => ({ ...x, ...(r.audit ? { audit: r.audit } : {}), ...(r.missing ? { missing: r.missing } : {}) }));
  };

  // What helps when the first start hangs: the firmware's own switch, else the page for repairs where the board can show its storage.
  const STUCK = board?.soc === 'RK3576' ? [t('next.stuck.rk3576')] : board && driveBoard(board.id) ? [t('next.stuck')] : [];
  const STAGE_NEXT = [...['next.stage.1', 'next.stage.2', 'next.stage.3', 'next.stage.4'].map((k) => t(k)), ...STUCK];

  /** Ends the run when Stop was pressed; true then. */
  const stopHere = (): boolean => {
    if (stopped.current) finish({ ok: false, title: t(writing.current ? 'result.cancelled.between' : 'result.cancelled.before'), reason: writing.current ? 'Cancelled.' : 'Stopped before writing. Nothing was written.' });
    return stopped.current;
  };

  const startMaskrom = async (jobFor: (served: Record<string, Served>, extras: ExtraFile[]) => WoaJob,
    prep: Array<{ id: string; /** Its bar is full already: this only hands the file over. */ ready?: true; get: () => Promise<Served | { error: string }> }>, extras: ExtrasWanted | null, onWritten?: () => Promise<void>) => {
    if (maskromOffHere) { finish({ ok: false, title: errorText(MASKROM_OFF) }); return; }
    const served: Record<string, Served> = {};
    for (const p of prep) {
      if (!p.ready) setStage(p.id, { percent: 0, note: t('run.starting') });
      const s = await (p.ready ? p.get() : withProgress(p.id, p.get));
      if (stopHere()) { if ('token' in s) api.releaseServed(s.token); return; }
      if ('error' in s) { finish({ ok: false, title: errorText(s.error), reason: s.error }); return; }
      served[p.id] = s;
      servedTokens.current.push(s.token);
      setStage(p.id, { percent: 100, note: `${s.name}, ${formatBytes(s.size)}` });
    }
    let extraFiles: ExtraFile[] = [];
    if (extras && (extras.ssh || extras.drivers || extras.chrome || extras.rkTools || extras.charsiu || extras.boardId || extras.ehci)) {
      setStage('extras', { percent: 0, note: t('run.starting') });
      const x = await withProgress('extras', () => api.prepareExtras(extras));
      if ('token' in x && x.token) servedTokens.current.push(x.token);
      if (stopHere()) return;
      if ('error' in x) { finish({ ok: false, title: errorText(x.error), reason: x.error }); return; }
      extraFiles = x.files;
      if (x.audit) { const audit = x.audit; update((r) => ({ ...r, audit })); }
      if (extras.boardId) addLog(t('run.log.drivers', { what: `woa-rockchip ${driverWords}`, file: driverFile }));
      setStage('extras', { percent: 100, note: formatBytes(extraFiles.reduce((a, f) => a + f.size, 0)) });
    }
    // The chosen board's SoC loader (rk3576 or rk356x, maskrom/loaders.ts); a MaskROM job always has a board.
    const loader = await api.getLoader(board!.loader, loaderJob);
    if (stopHere()) return;
    if ('error' in loader) { finish({ ok: false, title: t('result.loader'), detail: loader.error }); return; }
    const settingsNow = await api.getSettings();
    if (stopHere()) return;
    const job = jobFor(served, extraFiles);
    if (job.kind === 'firmware' || job.kind === 'whole' || job.kind === 'armbian-keep' || job.kind === 'factory' || job.kind === 'upgrade' || job.kind === 'settings') job.resetAfter = settingsNow.resetAfterMaskrom;
    const chip = board!;
    const at = (p: string) => new URL(p, document.baseURI).href;
    let vmTold = false;
    /** After USB disk mode failed: wait until the board is in MaskROM, then write everything again that way. */
    const goBack = (usb: { cause: Cause; boot: boolean; ended: boolean; capacity: number; heads: string[] }) => {
      let live = true;
      const id = setInterval(() => {
        look(chip.maskromPid).then((s) => {
          if (!live || s.kind !== 'ready') return;
          backWait.current?.();
          run_(null, usb.heads.length ? { capacity: usb.capacity, heads: usb.heads } : undefined);
        }).catch(() => {});
      }, 1500);
      backWait.current = () => { live = false; clearInterval(id); backWait.current = null; };
      etas.current.clear(); steady.current.clear();
      update((r) => ({ ...r, confirm: null, usb: { back: { say: FALLBACK[usb.cause].say, boot: usb.boot, ended: usb.ended, vm: vmTold } },
        stages: r.stages.map((s) => (['board', 'write', 'check'].includes(s.id) ? { ...s, percent: null, note: undefined, eta: undefined } : s)) }));
    };
    const run_ = (usbWay: { shown: boolean } | null, confirmed?: { capacity: number; heads: string[] }) => {
    const w = new Worker(api.testWorker ?? 'woa-worker.js', { type: 'module' });
    worker.current = w;
    if (!usbWay) update((r) => (r.usb ? { ...r, usb: { ...r.usb, back: null } } : r));
    w.onmessage = (e: MessageEvent<WoaWorkerEvent>) => {
      const m = e.data;
      if (m.type === 'log') addLog(m.line);
      else if (m.type === 'usb-tell') { const key = m.key; vmTold ||= key === 'usb.wait.vm'; if (key.endsWith('.again')) { etas.current.clear(); steady.current.clear(); } update((r) => ({ ...r, usb: told(r.usb, key), stages: betweenTries(key, r.stages, t('run.waiting')) })); if (key.startsWith('usb.wait')) setStage('board', { percent: 100, note: t('run.connected') }); }
      else if (m.type === 'usb-retry') { const { why } = m; update((r) => ({ ...r, usb: { retry: why } })); }
      else if (m.type === 'usb-code') { const code = m.code; update((r) => ({ ...r, usb: { ...r.usb, code } })); }
      else if (m.type === 'usb-stage') {
        writing.current = true;
        if (m.stage === 'firmware') setStage('board', { percent: null, note: t('usb.stage.firmware') });
        else {
          // The disk is there: only what is worth knowing during the write stays.
          if (m.stage === 'write') checkAgain();
          update((r) => ({ ...r, usb: { ...(r.usb?.tell === 'usb.usb2' ? { tell: r.usb.tell } : {}) } }));
          setStage('board', { percent: 100, note: t('run.connected') });
          if (m.stage === 'check') setStage('write', { percent: 100, note: t('run.written') });
          setStage(m.stage, { note: t(`usb.stage.${m.stage}`) });
        }
      } else if (m.type === 'stage') {
        if (m.stage === 'write') writing.current = true;
        if (m.stage === 'write' || m.stage === 'check' || m.stage === 'reset') setStage('board', { percent: 100, note: t('run.connected') });
        if (m.stage === 'check') setStage('write', { percent: 100, note: t('run.written') });
        const target = m.stage === 'write' ? 'write' : m.stage === 'check' || m.stage === 'reset' ? 'check' : 'board';
        setStage(target, { note: t(m.stage === 'probe' && board && !board.emmc ? 'stage.probe.spinor' : `stage.${m.stage as RegionStage}`) });
      } else if (m.type === 'progress') {
        const bar = m.of ?? 'write';
        setStage(bar, { percent: Math.min(100, Math.floor((m.done * 100) / Math.max(1, m.total))), exact: Math.min(100, (m.done * 100) / Math.max(1, m.total)), note: t('run.of', { done: formatBytes(m.done), total: formatBytes(m.total) }), eta: etaFor(bar, m.done, m.total), skippable: m.skippable === true && f.maySkip });
      } else if (m.type === 'backup') {
        api.saveNvdata(m.boardId as BoardId, m.data).then((r) => {
          if ('path' in r) addLog(t('upgrade.backupSaved', { path: r.path }));
          w.postMessage({ type: 'woa-backup-saved', path: 'path' in r ? r.path : null, ...('error' in r ? { error: r.error } : {}) } satisfies WoaWorkerRequest);
        });
      } else if (m.type === 'pre-backup') {
        api.saveBeforeWrite(m.boardId as BoardId, m.files, m.notes).then((r) => {
          if ('path' in r) { const path = r.path; update((x) => ({ ...x, backup: path })); addLog(t(board?.spi ? 'backup.where.spinor' : 'backup.where', { path })); }
          w.postMessage({ type: 'woa-backup-saved', path: 'path' in r ? r.path : null, ...('error' in r ? { error: r.error } : {}) } satisfies WoaWorkerRequest);
        });
      } else if (m.type === 'settings-read') {
        setStage('board', { percent: 100, note: t('run.settings.read') });
        setStage('edit', { note: t('run.settings.waiting') });
        const l = settingsList;
        update((r) => ({ ...r, settings: { read: m.read, options: l?.options ?? null, why: l?.why ?? null, release: { tag: l?.tag ?? null, firmwareVersion: l?.firmwareVersion ?? null } } }));
      } else if (m.type === 'planned') {
        update((r) => ({ ...r, confirm: m.summary as Run['confirm'] }));
      } else if (m.type === 'result') {
        w.terminate();
        worker.current = null;
        const failedUsb = !m.result.ok && m.result.usb && 'cause' in m.result.usb ? m.result.usb : null;
        if (failedUsb) { goBack(failedUsb); return; }
        // The settings write was skipped (a store the app does not write): SDIO Wi-Fi stays as it was.
        const boot = m.result.ok && job.kind !== 'armbian-keep' ? (m.result.summary as { boot?: { skipped: string | null } } | null)?.boot : undefined;
        if (wifiValues && boot?.skipped) noteWifiSetting();
        // By hand while the board restarts: without it neither WinPE nor Windows starts.
        const byHand = m.result.ok && (m.result.summary as { acpi?: AcpiState } | null)?.acpi?.state === 'by-hand' ? [t('next.acpi')] : [];
        const wroteFresh = m.result.ok && !!(m.result.summary as { fresh?: unknown } | null)?.fresh;
        const wroteSettings = m.result.ok && (m.result.summary as { written?: boolean } | null)?.written === true;
        if (m.result.ok && onWritten) {
          headOnly.current ||= !!m.result.usb && 'skipped' in m.result.usb && m.result.usb.skipped;
          // The run goes on (the Armbian card): the MaskROM part is done.
          update((r) => ({ ...r, stages: r.stages.map((s) => (['board', 'write', 'check'].includes(s.id) ? { ...s, percent: 100 } : s)) }));
          onWritten().catch((e: unknown) => finish({ ok: false, title: errorText(String((e as Error)?.message ?? e)) }));
          return;
        }
        const done = resultOf(m.result, job.kind === 'stage' ? t('result.staged') : job.kind === 'vhd' ? t('result.hostEmmc')
          : wroteFresh ? t('result.firmware') : job.kind === 'upgrade' ? t('result.upgrade')
          : job.kind === 'settings' ? t(wroteSettings ? 'result.settings' : 'result.settings.none')
          : job.kind === 'whole' ? t('result.restore.armbian') : job.kind === 'armbian-keep' ? t('result.armbianKeep')
          : job.kind === 'add-armbian' ? t('add.done') : job.kind === 'factory' ? t('result.restore.factory') : t('result.firmware'),
          wroteFresh ? [say(firmwareText(board!, { id: 'uefi' }, 'done')), t('s.fresh.next')]
          : job.kind === 'stage' ? [...byHand, ...STAGE_NEXT, ...(hybridEmmc && kernelNext.length ? [...kernelNext, keepNext(board!)] : [])] : job.kind === 'vhd' ? [...byHand, t('next.hostEmmc'), ...STUCK]
          : job.kind === 'add-armbian' ? [t('add.next.1'), ...(kernelNext.length ? [...kernelNext, keepNext(board!)] : []), t('add.next.2')]
          : job.kind === 'armbian-keep' ? [t('next.armbianKeep.1'), t('next.armbianKeep.2'), ...kernelNext, t('next.armbianKeep.3')]
          : job.kind === 'whole' && kernelNext.length ? [t('s.after.armbian'), ...kernelNext] : undefined);
        finish(done);
        // The virtual disk is many GB: not kept until the result page is closed.
        if (job.kind === 'vhd') api.releaseServed(job.vhd.url.split('/').pop()!);
        if (m.result.ok) update((r) => ({ ...r, stages: r.stages.map((s) => ({ ...s, percent: 100 })) }));
      }
    };
    w.onerror = (e) => { finish({ ok: false, title: t('result.workerStopped'), detail: e.message }); w.terminate(); };
    // A session from the board's menu leaves the firmware and its settings alone; the way back writes all of the job.
    const { fresh: _fresh, boot: _boot, ...kept } = job as Extract<WoaJob, { kind: 'stage' }>;
    startWorker(w, { type: 'woa-start', job: usbWay?.shown ? kept as WoaJob : job, moduleUrl: at('wasm/rkdeveloptool.js'), wasmUrl: at('wasm/rkdeveloptool.wasm'), loaderUrl: loader.url, loaderMode: loader.loaderMode,
      ...(confirmed !== undefined ? { confirmed } : {}), ...(f.skipRest ? { skipCheck: true } : {}) }, usbWay);
    };
    run_(usbFirst && (job.kind === 'stage' || job.kind === 'vhd' || job.kind === 'armbian-keep' || job.kind === 'whole') ? { shown: fromShown } : job.kind === 'add-armbian' ? { shown: true } : null);
  };

  const answer = async (ok: boolean) => {
    update((r) => ({ ...r, confirm: null }));
    const w = worker.current;
    // The question can have been open for hours: the chosen file is compared once more before anything is erased.
    const own = c.upgrade ? [c.upgrade.served.token] : [];
    const why = ok ? await api.servedProblem([...servedTokens.current, ...own]).catch(() => null) : null;
    if (worker.current !== w) return;
    if (ok && !why) writing.current = true;
    w?.postMessage({ type: 'woa-confirm', ok: ok && !why, ...(why ? { why } : {}) } satisfies WoaWorkerRequest);
  };

  const storageWord = (b: WoaBoard, tk: Task) => t(tk !== 'windows' && b.firmwareStorage === 'spinor' ? 'storage.spinor' : 'storage.emmc');

  // The staged install over MaskROM: its stages, then the job (WinPE, the image, extras, Armbian on the eMMC).
  // In the order they run: stageWindows checks the image, startMaskrom gets the files, then what goes with them.
  const windowsStages = (): Stage[] => [
    { id: 'image', label: t('run.image', { file: windows!.fileName }), percent: null },
    ...freshStage(),
    { id: 'winpe', label: t('run.winpe', { tag: releases?.winpe?.tier.label ?? '' }), percent: null },
    ...(hybridEmmc ? [{ id: 'armbian', label: getArmbian, percent: null }] : []),
    ...(ssh || drivers || trim.chrome || rkTools || charsiuDesktop || packageThere || ehciOn ? [{ id: 'extras', label: t('run.extras'), percent: null }] : []),
    { id: 'board', label: t('run.board'), percent: null },
    { id: 'write', label: t('run.write'), percent: 0 },
    { id: 'check', label: t('run.check'), percent: null },
  ];
  /** What goes onto the staging volume beside the image: drivers, their firmware, tools. */
  const extrasFor = (b: WoaBoard, ed: EditionInfo): ExtrasWanted => ({ ssh, drivers: drivers?.token ?? null, chrome: trim.chrome, rkTools, charsiu: charsiuDesktop, ...(packageThere || releases?.driversNeeded !== false ? { boardId: b.id, build: ed.build ?? undefined, target: 'emmc' as const, wifiSetting: !!wifiValues, ...(optChosen.length ? { optional: optChosen } : {}), ...(driverRel ? { driverTag: driverRel.tag } : {}) } : {}), ...(ehciOn ? { ehci: { boardId: b.id, build: ed.build! } } : {}) });
  /** Stage Windows on the eMMC over MaskROM; `onWritten` runs after a good write instead of ending the run. */
  const stageWindows = async (b: WoaBoard, onWritten?: () => Promise<void>) => {
    const ed = edition!;
    const hash = await withProgress('image', () => api.hashWindows(windows!.token));
    if (stopHere()) return;
    if ('error' in hash) { finish({ ok: false, title: errorText(hash.error), reason: hash.error }); return; }
    setStage('image', { percent: 100, note: undefined });
    await startMaskrom((s, extras) => ({
      kind: 'stage', boardId: b.id, appVersion: api.version, spotCheck: true, resetAfter: true, setup, extras,
      winpe: { url: s.winpe.url, size: s.winpe.size },
      image: { url: s.image.url, size: s.image.size, extents: windows!.extents, name: windows!.imageName, imageSize: windows!.imageSize,
        sha256: hash.sha256, index: ed.index, edition: scriptEdition(ed), build: ed.build ?? 0 },
      ...(hybridEmmc && s.armbian ? { armbian: { url: s.armbian.url, size: s.armbian.size, partitionBytes: armbianBytes, label: hybridChoice?.file ?? s.armbian.name } } : {}),
      // With the firmware written here the default system goes into its settings; else the board's (hybridEmmc).
      // SDIO Wi-Fi is set the same way on every install of those boards.
      ...((hybridEmmc || (fresh && hybridSdEmmc) || wifiValues) && bootChoice ? { boot: bootChoice } : {}),
      ...freshJob(s),
    }), [
      ...freshPrep(b),
      { id: 'winpe', get: () => (f.winpeOf === 'own' ? api.prepareWinpe() : api.prepareWinpe(f.winpeOf)) },
      { id: 'image', ready: true, get: () => api.serveWindows(windows!.token) },
      ...(hybridEmmc ? [{ id: 'armbian', get: () => api.prepareArmbian(b.id, hybridId!) }] : []),
    ], extrasFor(b, ed), onWritten);
  };

  // Every failure ends on the run page with Try again, never in a run that waits for nothing.
  const start = () => { startedAt.current = Date.now(); stopped.current = false; writing.current = false; driveTouched.current = false; readsBack.current = false; headOnly.current = false; setSavedLog(null); return makeWay().then(startJob).catch((e: unknown) => {
    const reason = String((e as Error)?.message ?? e);
    setRun((r) => ({ ...(r ?? { title: t('run.stopped'), stages: [], log: [], confirm: null }), confirm: null,
      result: { ok: false, title: errorText(reason), reason } }));
  }); };
  const startJob = async () => {
    if (!board || !task) return;
    // The firmware image of a choice that was given up may still be loading, and one job runs at a time.
    await J.upgrade.stop();
    // Before any download: this computer cannot do the MaskROM part (shared/maskrom-host.ts).
    if (maskromOffHere) throw new Error(MASKROM_OFF);
    // The Partitions page has its own runs, one per thing done there.
    if (task === 'partitions') { openPartitions(); return; }
    if (driveTask) {
      const isArmbian = task === 'armbian';
      setRun({ title: isArmbian ? t('run.drive.armbian') : t(factoryTask ? 'run.drive.factory' : 'run.drive.uefi'), log: [], confirm: null, result: null,
        stages: [
          // ROCK 4D, firmware kept: as the hybrid's first step, the SPL read and "Default Boot Entry" set to Armbian.
          ...(armbianKeepSd ? [{ id: 'board', label: t('run.hybridSd.check', { board: board.name }), percent: null }] : []),
          { id: 'write', label: isArmbian ? t(f.localImage ? 'run.local.armbian.drive' : `run.drive.armbian.stage${noSignature}`) : t(factoryTask ? 'run.drive.factory.stage' : 'run.drive.uefi.stage'), percent: 0 },
        ] });
      if (armbianKeepSd) {
        const c = await checkArmbianOnce(board, 'board', true, bootChoice, true);
        if (!c.ok) { finish(resultOf(c, '')); return; }
        setStage('board', { percent: 100, note: t('run.keepSd.checked') });
      }
      const r = await withProgress('write', () => api.writeDrive(isArmbian
        ? { kind: 'armbian', board: board.id, id: armbianId!, device: stick!, drive: shownDrive(stick) }
        : task === 'factory-card' ? { kind: 'factory-card', board: board.id, token: factory!.token, device: stick!, drive: shownDrive(stick) } : { kind: 'uefi-sd', board: board.id, device: stick!, drive: shownDrive(stick) }));
      finish(resultOf(r, armbianKeepSd ? t('result.keepSd') : isArmbian ? t('result.drive.armbian') : t(factoryTask ? 'result.drive.factory' : 'result.drive.uefi'),
        armbianKeepSd ? [t('next.drive.format'), t('next.keepSd.1', { board: board.name }), t('next.armbianKeep.2'), ...kernelNext, t('next.hybridSd.keep')]
          : task === 'factory-card' ? [t('next.factoryCard.1', { board: board.name }), t('next.drive.format')] : [t('next.drive.format'), t(`next.drive.${board.sdBoot}`, { board: board.name }), ...kernelNext]));
      return;
    }
    if (task === 'stick') {
      setRun({ title: t('run.stick'), log: [], confirm: null, result: null, stages: [{ id: 'write', label: t('run.stick.stage'), percent: 0 }] });
      const r = await withProgress('write', () => api.writeWinpeStick(stick!, shownDrive(stick)));
      finish(resultOf(r, t('result.stick'), [t('next.stick.1'), t('next.stick.2')]));
      return;
    }
    if (task === 'windows' && hybridSd) { await startHybridSd(board); return; }
    if (task === 'windows' && (dest !== 'emmc' || method === 'host')) {
      // As the firmware's list names it (boot-next.ts).
      const two = (key: string) => t(key, { name: `Windows ${(edition?.build ?? 22000) < 22000 ? 10 : 11} (${dest === 'sd' ? 'SD' : 'NVMe'})` });
      const req = { target: dest, boardId: board.id, windowsToken: windows!.token, index: index!, setup, drivers: drivers?.token ?? null, ...(driverRel ? { driverTag: driverRel.tag } : {}) };
      if (method === 'host') {
        setRun({ title: t('run.host'), log: driversLog(), confirm: null, result: null, stages: [
          { id: 'build', label: dest === 'emmc' ? t('run.host.vhd') : t('run.host.disk'), percent: null },
          ...(dest === 'emmc' ? [...freshStage(), { id: 'board', label: t('run.board'), percent: null }, { id: 'write', label: t('run.write'), percent: 0 }, { id: 'check', label: t('run.check'), percent: null }] : []),
        ] });
        const off = api.onProgress((p) => { if (p.note) addLog(p.note); setStage('build', { note: p.note ?? t(`progress.${p.stage}`, { done: formatBytes(p.bytes), total: formatBytes(p.total) }) }); });
        if (dest !== 'emmc') driveTouched.current = true;
        const r = await api.hostBuild({ ...req, wifiSetting: dest === 'emmc' && !!wifiValues, target: dest as HostBuildRequest['target'], ...(dest !== 'emmc' ? { device: disk!, drive: shownDrive(disk) } : {}) }).finally(off);
        if (!r.ok) { finish({ ok: false, title: errorText(r.reason), ...(r.detail ? { detail: r.detail } : {}) }); return; }
        noteAudit(r);
        setStage('build', { percent: 100, note: t('run.written') });
        if (dest !== 'emmc') { finish({ ok: true, title: t('result.hostDisk'), next: [t(`next.disk.${dest}`), t('next.disk.boot'), two('next.two.host'), ...STUCK] }); return; }
        servedTokens.current.push(r.vhd!.token);
        await startMaskrom((s) => ({ kind: 'vhd', boardId: board.id, vhd: { url: r.vhd!.url, size: r.vhd!.size }, spotCheck: true, resetAfter: true, ...(wifiValues && bootChoice ? { boot: bootChoice } : {}), ...freshJob(s) }), freshPrep(board), null);
        return;
      }
      setRun({ title: t('run.stagingDisk'), log: driversLog(), confirm: null, result: null, stages: [{ id: 'write', label: t('run.stagingDisk.stage'), percent: 0 }] });
      const r = await withProgress('write', () => api.writeBoard({ kind: 'stage-disk', ...req, target: dest as DriveTarget, device: disk!, drive: shownDrive(disk) }));
      noteAudit(r);
      finish(resultOf(r, t('result.stagedDisk'), dest === 'board-nvme'
        ? ['next.boardNvme.1', board.otherUefi ? 'next.boardNvme.2.list' : 'next.boardNvme.2', 'next.boardNvme.3', 'next.boardNvme.4', 'next.boardNvme.5'].map((k) => t(k, { board: board.name })).concat(two('next.two'), STUCK)
        : [t(`next.disk.${dest}`), t(board.otherUefi ? 'next.disk.boot.list' : 'next.disk.boot'), ...STAGE_NEXT.slice(1, 3), two('next.two'), ...STAGE_NEXT.slice(3)]));
      return;
    }
    if (task === 'usb-drive') {
      const token = crypto.getRandomValues(new Uint8Array(16));
      const changes = driveChanges;
      setRun({ title: t('ud.run'), log: [], confirm: null, result: null, stages: [
        { id: 'fw', label: t('ud.run.fw'), percent: null },
        { id: 'board', label: t('run.board'), percent: null },
        { id: 'write', label: t('ud.run.write'), percent: 0 },
        { id: 'check', label: t('run.check.full'), percent: null },
        { id: 'drive', label: t('ud.run.drive'), percent: null },
      ] });
      // Needed only when the board's own firmware is too old, so a failed download does not end the job.
      const fw = await withProgress('fw', () => api.prepareFirmware(board.id)).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
      if ('token' in fw) servedTokens.current.push(fw.token); else addLog(fw.error);
      if (stopHere()) return;
      setStage('fw', { percent: 100, note: 'token' in fw ? `${fw.name}, ${formatBytes(fw.size)}` : t('ud.fw.none') });
      await startMaskrom(() => ({ kind: 'usb-drive', boardId: board.id, token, changes, image: 'token' in fw ? { url: fw.url, size: fw.size } : null, resetAfter: true }), [], null,
        async () => { update((r) => ({ ...r, drive: { token, changes, state: 'wait' } })); });
      return;
    }
    if (task === 'settings') {
      const list = settingsList;
      setRun({ title: t('run.settings'), log: [], confirm: null, result: null, settings: null, stages: [
        { id: 'board', label: t('run.settings.board'), percent: null },
        { id: 'edit', label: t('run.settings.edit'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: storageWord(board, task) }), percent: 0 },
        { id: 'check', label: t('run.check.full'), percent: null },
      ] });
      await startMaskrom(() => ({ kind: 'settings', boardId: board.id, options: list?.options ?? [], firmwareVersion: list?.firmwareVersion ?? null, resetAfter: true }), [], null);
      return;
    }
    if (task === 'upgrade') {
      const up = c.upgrade!;
      setRun({ title: t(orFresh.orFresh ? 'run.firmware' : 'run.upgrade'), log: [], confirm: null, result: null, stages: [
        { id: 'fw', label: t('run.upgrade.image', { origin: up.origin }), percent: 100, note: `${up.served.name}, ${formatBytes(up.served.size)}` },
        { id: 'board', label: t('run.upgrade.board'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: t('storage.emmc') }), percent: 0 },
        { id: 'check', label: t('run.check.full'), percent: null },
      ] });
      await startMaskrom(() => ({ kind: 'upgrade', boardId: board.id, image: { url: up.served.url, size: up.served.size }, keepSettings, resetAfter: true, ...flashSettings, ...orFresh }), [], null);
      return;
    }
    if (armbianKeepEmmc) {
      setRun({ title: t('run.restore', { what: armbianFound?.file ?? '' }), log: [], confirm: null, result: null, stages: [
        ...freshStage(),
        { id: 'img', label: getArmbian, percent: null },
        { id: 'board', label: t('run.board'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: t('storage.emmc') }), percent: 0 },
        { id: 'check', label: t('run.check'), percent: null },
      ] });
      await startMaskrom((sv) => ({ kind: 'armbian-keep', boardId: board.id, image: { url: sv.img.url, size: sv.img.size }, label: armbianFound?.file ?? sv.img.name,
        resetAfter: true, boot: bootChoice!, ...freshJob(sv) }),
      [...freshPrep(board), { id: 'img', get: () => api.prepareArmbian(board.id, armbianId!) }], null);
      return;
    }
    if (f.adds) {
      setRun({ title: t('task.addArmbian'), log: [], confirm: null, result: null, stages: [
        { id: 'img', label: getArmbian, percent: null },
        { id: 'board', label: t('add.run.board'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: t('storage.emmc') }), percent: 0 },
        { id: 'check', label: t('run.check'), percent: null },
      ] });
      await startMaskrom((sv) => ({ kind: 'add-armbian', boardId: board.id, image: { url: sv.img.url, size: sv.img.size }, label: armbianFound?.file ?? sv.img.name, desktop: !!armbianFound?.desktop }),
        [{ id: 'img', get: () => api.prepareArmbian(board.id, armbianId!) }], null);
      return;
    }
    if (restoreTask) {
      const isArmbian = task === 'armbian';
      const what = isArmbian ? armbianFound?.file ?? '' : factory?.fileName ?? '';
      setRun({ title: t('run.restore', { what }), log: [], confirm: null, result: null, stages: [
        { id: 'img', label: isArmbian ? getArmbian : t('run.restore.factory'), percent: null },
        { id: 'board', label: t('run.board'), percent: null },
        { id: 'write', label: t('run.writeTo', { storage: t('storage.emmc') }), percent: 0 },
        { id: 'check', label: t('run.check'), percent: null },
      ] });
      await startMaskrom((sv) => (isArmbian
        ? { kind: 'whole', boardId: board.id, image: { url: sv.img.url, size: sv.img.size }, label: 'The Armbian image', resetAfter: true }
        : { kind: 'factory', boardId: board.id, image: { url: sv.img.url, size: sv.img.size }, resetAfter: true }),
      [{ id: 'img', get: () => (isArmbian ? api.prepareArmbian(board.id, armbianId!) : api.prepareFactory(factory!.token)) }], null);
      return;
    }
    if (onBoard) {
      setRun({ title: task === 'windows' ? t('run.stagingHere') : t('run.firmware'), log: task === 'windows' ? driversLog() : [], confirm: null, result: null,
        stages: [{ id: 'write', label: task === 'windows' ? t('run.here.windows') : t('run.here.firmware', { storage: storageWord(board, task) }), percent: 0 }] });
      const device = board.firmwareStorage === 'spinor' && task !== 'windows' ? here!.mtd[0]?.device : here!.emmc?.device;
      const r = await withProgress('write', () => api.writeBoard(
        task === 'windows' ? { kind: 'stage', boardId: board.id, device: device!, drive: here!.emmc?.id ?? null, windowsToken: windows!.token, index: index!, setup, drivers: drivers?.token ?? null, ...(driverRel ? { driverTag: driverRel.tag } : {}) }
          : board.firmwareStorage === 'spinor' ? { kind: 'spinor', boardId: board.id, device: device!, targetId: task }
            : { kind: 'firmware', boardId: board.id, device: device!, drive: here!.emmc?.id ?? null, targetId: task },
      ));
      noteAudit(r);
      finish(resultOf(r, task === 'windows' ? t('result.stagedHere') : t('result.firmwareHere'),
        task === 'windows' ? [t('next.here.1'), ...STAGE_NEXT.slice(1)] : [t('next.fw.restart')]));
      return;
    }
    if (task === 'windows') {
      setRun({ title: t('run.staging'), log: [], confirm: null, result: null, stages: windowsStages() });
      await stageWindows(board);
      return;
    }
    setRun({ title: t('run.firmware'), log: [], confirm: null, result: null, stages: [
      { id: 'fw', label: board.otherUefi ? t('run.fw.other', { project: board.otherUefi.project, tag: otherFw?.tag ?? f.firmwareFile?.file ?? '' })
        : t('run.fw', { tag: releases?.firmware?.tier.label ?? '' }), percent: null },
      { id: 'board', label: t('run.board'), percent: null },
      { id: 'write', label: t('run.writeTo', { storage: storageWord(board, task) }), percent: 0 },
      { id: 'check', label: t('run.check'), percent: null },
    ] });
    await startMaskrom((s) => ({ kind: 'firmware', boardId: board.id, targetId: task, image: { url: s.fw.url, size: s.fw.size }, spotCheck: true, resetAfter: true, ...flashSettings, ...orFresh }),
      [{ id: 'fw', get: () => (f.firmwareFile ? api.prepareFirmware(board.id, true) : api.prepareFirmware(board.id)) }], null);
  };

  /**
   * Read-only over MaskROM: does the board's SPL start Armbian once from the SD card (armbian-once.ts)?
   * The run's stage `stageId` shows it; the promise ends with the worker's result. With `resetAfter` false
   * the loader keeps running, so the staged install that follows needs no new MaskROM entry.
   */
  const checkArmbianOnce = async (b: WoaBoard, stageId = 'board', resetAfter = true, boot: BootChoice | null = null, bootRequired = false): Promise<JobOutcome> => {
    if (maskromOffHere) return { ok: false, written: 0, reason: MASKROM_OFF };
    const loader = await api.getLoader(b.loader, loaderJob);
    if (stopped.current) return { ok: false, written: 0, reason: 'Cancelled. Nothing was written.' };
    if ('error' in loader) return { ok: false, written: 0, reason: t('result.loader'), detail: loader.error };
    const w = new Worker(api.testWorker ?? 'woa-worker.js', { type: 'module' });
    worker.current = w;
    const at = (p: string) => new URL(p, document.baseURI).href;
    return new Promise<JobOutcome>((resolve) => {
      const done = (r: JobOutcome) => { w.terminate(); worker.current = null; resolve(r); };
      w.onmessage = (e: MessageEvent<WoaWorkerEvent>) => {
        const m = e.data;
        if (m.type === 'stage' && m.stage === 'write') writing.current = true;
        if (m.type === 'log') addLog(m.line);
        else if (m.type === 'stage' && m.stage !== 'write' && m.stage !== 'confirm') setStage(stageId, { note: t(m.stage === 'probe' && b.spi ? 'stage.probe.spinor' : `stage.${m.stage as RegionStage}`) });
        else if (m.type === 'pre-backup') {
          // With the default system set too: the copy of the board's settings, kept before that write.
          api.saveBeforeWrite(m.boardId as BoardId, m.files, m.notes).then((r) => {
            if ('path' in r) addLog(t(b.spi ? 'backup.where.spinor' : 'backup.where', { path: r.path }));
            w.postMessage({ type: 'woa-backup-saved', path: 'path' in r ? r.path : null, ...('error' in r ? { error: r.error } : {}) } satisfies WoaWorkerRequest);
          });
        } else if (m.type === 'result') done(m.result);
      };
      w.onerror = (e) => done({ ok: false, written: 0, reason: t('result.workerStopped'), detail: e.message });
      startWorker(w, { type: 'woa-start', job: { kind: 'armbian-once-check', boardId: b.id, resetAfter, ...(boot ? { boot } : {}), ...(bootRequired ? { bootRequired } : {}) },
        moduleUrl: at('wasm/rkdeveloptool.js'), wasmUrl: at('wasm/rkdeveloptool.wasm'), loaderUrl: loader.url, loaderMode: loader.loaderMode });
    });
  };

  /**
   * Its download first, before anything is erased: without a connection, or without room for it, a run ended
   * with Windows written and no Armbian. False: the run has ended.
   */
  const fetchArmbianSd = async (b: WoaBoard): Promise<boolean> => {
    const s = await withProgress('sdget', () => api.prepareArmbian(b.id, hybridId!));
    if ('token' in s) servedTokens.current.push(s.token);
    if (stopHere()) return false;
    if ('error' in s) { finish({ ok: false, title: errorText(s.error) }); return false; }
    setStage('sdget', { percent: 100, note: `${s.name}, ${formatBytes(s.size)}` });
    return true;
  };
  /** Armbian's own image onto the SD card (downloaded and checked as for "Armbian onto an SD card"). */
  const writeArmbianSd = (b: WoaBoard) => withProgress('sd', () => api.writeDrive({ kind: 'armbian', board: b.id, id: hybridId!, device: sdDrive!, drive: shownDrive(sdDrive) }));
  const keepNext = (b: WoaBoard) => t(b.spi ? 'next.hybridSd.keep' : 'next.hybridSd.keep.emmc');

  /**
   * CM5-IO, Windows on the eMMC: check the board's firmware over MaskROM (nothing is written when it cannot
   * start Armbian; the loader keeps running), then Windows staged on the eMMC as without Armbian, then
   * Armbian's own image onto the SD card. The firmware on the eMMC is kept and writes the request itself.
   */
  const startHybridSdEmmc = async (b: WoaBoard) => {
    setRun({ title: t('run.hybridSd.emmc'), log: [], confirm: null, result: null, stages: [
      ...(fresh ? [] : [{ id: 'fwcheck', label: t('run.hybridSd.check', { board: b.name }), percent: null }]),
      { id: 'sdget', label: getArmbian, percent: null },
      ...windowsStages(),
      { id: 'sd', label: t(f.localImage ? 'run.local.sd' : `run.hybridSd.sd${noSignature}`), percent: 0 },
    ] });
    // A fresh install writes the firmware itself and checks its SPL in the same job (woa-worker.ts firmwareStep).
    if (!fresh) {
      const c = await checkArmbianOnce(b, 'fwcheck', false, bootChoice);
      if (!c.ok) { finish(resultOf(c, '')); return; }
      setStage('fwcheck', { percent: 100, note: t('run.hybridSd.checked') });
    }
    if (!await fetchArmbianSd(b)) return;
    await stageWindows(b, async () => {
      if (stopHere()) return;
      const a = await writeArmbianSd(b);
      finish(resultOf(a, t('result.hybridSd.emmc'), [t('next.stage.1'), t('next.stage.2'), t('next.stage.3'), t('next.hybridSd.card'), t('next.hybridSd.armbian'), ...kernelNext, keepNext(b), t('next.stage.4'), ...STUCK]));
    });
  };

  /**
   * Armbian next to Windows on an SD card: check the board's firmware over MaskROM (nothing is written when it
   * cannot start Armbian), then Windows onto the NVMe drive as without Armbian, then Armbian's own image
   * onto the SD card. On the CM5-IO with Windows on the eMMC, startHybridSdEmmc.
   */
  const startHybridSd = async (b: WoaBoard) => {
    if (dest === 'emmc') { await startHybridSdEmmc(b); return; }
    const req = { target: dest, boardId: b.id, windowsToken: windows!.token, index: index!, setup, drivers: drivers?.token ?? null, ...(driverRel ? { driverTag: driverRel.tag } : {}) };
    setRun({ title: t('run.hybridSd'), log: driversLog(), confirm: null, result: null, stages: [
      { id: 'board', label: t('run.hybridSd.check', { board: b.name }), percent: null },
      { id: 'sdget', label: getArmbian, percent: null },
      { id: 'write', label: method === 'host' ? t('run.host.disk') : t('run.stagingDisk.stage'), percent: method === 'host' ? null : 0 },
      { id: 'sd', label: t(f.localImage ? 'run.local.sd' : `run.hybridSd.sd${noSignature}`), percent: 0 },
    ] });
    const c = await checkArmbianOnce(b, 'board', true, bootChoice);
    if (!c.ok) { finish(resultOf(c, '')); return; }
    // That step wrote the board's UEFI settings, SDIO Wi-Fi with them.
    const wifiSetting = !!wifiValues && !(c.summary as { boot?: { skipped: string | null } } | null)?.boot?.skipped;
    setStage('board', { percent: 100, note: t('run.hybridSd.checked') });
    if (!await fetchArmbianSd(b)) return;
    if (method === 'host') {
      const off = api.onProgress((p) => { if (p.note) addLog(p.note); setStage('write', { note: p.note ?? t(`progress.${p.stage}`, { done: formatBytes(p.bytes), total: formatBytes(p.total) }) }); });
      driveTouched.current = true;
      const r = await api.hostBuild({ ...req, wifiSetting, target: dest as HostBuildRequest['target'], device: disk!, drive: shownDrive(disk) }).finally(off);
      if (!r.ok) { finish({ ok: false, title: errorText(r.reason), ...(r.detail ? { detail: r.detail } : {}) }); return; }
      noteAudit(r);
    } else {
      const r = await withProgress('write', () => api.writeBoard({ kind: 'stage-disk', ...req, wifiSetting, target: dest as DriveTarget, device: disk!, drive: shownDrive(disk) }));
      if (!r.ok) { finish(resultOf(r, '')); return; }
      headOnly.current ||= !!r.skipped;
      noteAudit(r);
    }
    writing.current = true;
    setStage('write', { percent: 100, note: t('run.written') });
    if (stopHere()) return;
    const a = await writeArmbianSd(b);
    finish(resultOf(a, t('result.hybridSd'), [t('next.disk.nvme'), t('next.hybridSd.windows'), t('next.hybridSd.card'), t('next.hybridSd.armbian'), ...kernelNext, keepNext(b), t('next.stage.4')]));
  };

  const cancel = () => {
    stopped.current = true;
    const waited = !!backWait.current;
    backWait.current?.();
    if (worker.current || waited) {
      worker.current?.terminate();
      worker.current = null;
      const storage = t(board?.spi ? 'storage.spinor' : 'storage.emmc');
      finish({ ok: false, title: writing.current ? t('result.cancelled', { storage }) : t('result.cancelled.before'), reason: writing.current ? 'Cancelled.' : 'Stopped before writing. Nothing was written.', ...(writing.current ? { partly: board?.spi ? 'SPI NOR flash' : 'eMMC' } : {}) });
    } else api.cancel();
  };
  // What a problem report says (shared/report.ts scrubs it in the main process).
  const reportFacts = () => {
    // A good run has no failed step, whatever its bars stopped at.
    const good = run?.result?.ok === true;
    const failed = good ? undefined : run?.stages.find((x) => x.percent !== 100);
    const secs = run?.started && run.ended ? Math.round((run.ended - run.started) / 1000) : null;
    return {
      ...(good ? { result: [run!.result!.title, run!.result!.text].filter(Boolean).join(' ') } : {}),
      ...(secs !== null ? { took: `${Math.floor(secs / 60)} min ${secs % 60} s, from ${new Date(run!.started!).toISOString()}` } : {}),
      steps: (run?.stages ?? []).map((x) => `${x.label}: ${[x.percent === null ? null : `${x.percent} %`, x.note].filter(Boolean).join(', ') || '-'}`),
      board: board?.name ?? null, mode: c.mode, task: run?.title ?? null, step: failed?.label ?? null,
      error: good ? null : run?.result?.reason ?? run?.result?.title ?? null, detail: run?.result?.detail ?? null, log: run?.log ?? [],
    };
  };
  const saveLog = () => { api.saveLog(reportFacts()).then((r) => { if (r) setSavedLog(r); }).catch((e: unknown) => setSavedLog({ error: String((e as Error)?.message ?? e) })); };

  /** The run's page is left; its files are given back. */
  const close = () => {
    for (const x of servedTokens.current) void api.releaseServed(x);
    servedTokens.current = [];
    setRun(null);
  };
  // The page's window is not closed under a run without a question (main.ts), in the page's words.
  // While the storage is open as a USB drive nothing of the app's runs: it can be closed, and the drive stays.
  const running = !!run && !run.result && !run.drive;
  useEffect(() => () => { worker.current?.terminate(); }, []);
  return { run, running,
    /** The job ended early after its drive was written to: the drive has to be chosen once more. */
    driveAgain: !!run?.result && !run.result.ok && driveTouched.current && f.listFrom !== null,
    savedLog, start, answer, cancel, skipCheck, close, saveLog, update, setStage, finish, extrasFor,
    reportFacts,
    send: (x: WoaWorkerRequest) => { worker.current?.postMessage(x); },
    /** Ends a run that has not been confirmed: a download, or the reading of the board. */
    endBeforeWriting: () => {
      // Between two steps nothing runs that could be ended: the run looks at this before the next one.
      stopped.current = true;
      if (!worker.current) { void api.cancel(); return; }
      worker.current.terminate();
      worker.current = null;
      finish({ ok: false, title: t('ai.run.ended'), reason: 'Stopped before writing. Nothing was written.' });
    } };
}
