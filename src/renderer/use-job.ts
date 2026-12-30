// The one job of the page: what was chosen (src/job Choices), what the app
// knows of the world while it is chosen (lists, images, drives), and the
// functions that change either. The steps, the run and the assistant share it;
// what follows from it is answered by src/job alone.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { choicesFor, job, moreBoards, pickBoard, pickTask, pickWindows, say, setMode, start, type Choices, type Job, type Mode, type Speaker, type Task, type Text, type World } from '../job';
import { driveDifference } from '../shared/drive-id';
import { formatBytes } from '../shared/format';
import { isLocalImage, type ArmbianChoice, type BoardHereInfo, type Releases, type UpgradeImage, type WindowsChoice } from '../shared/ipc';
import type { Target } from '../shared/targets';
import { defaultLanguage, windowsZoneFor } from '../shared/windows-intl';
import { ARMBIAN_RESTORE, type ArmbianOffer } from '../woa/armbian-restore';
import { hybridOnSd, minDiskBytes, woaBoard, type BoardId } from '../woa/boards';
import { simpleBoards } from '../woa/simple-mode';
import { settingOptions } from '../woa/uefi-settings';
import { api } from './common';
import { useI18n } from './i18n';

/** The row for an Armbian image on this computer is chosen, and no file yet. */
export const LOCAL_ROW = 'local:';

/** Something the app asks for: on its way, there, or why not. */
export type Asked<X> = X | { error: string } | 'looking' | null;
const got = <X extends object>(x: Asked<X>): X | null => (x && typeof x === 'object' && !('error' in x) ? x as X : null);
export const errorOf = (x: Asked<object>): string | null => (x && typeof x === 'object' && 'error' in x ? String(x.error) : null);

export interface JobView {
  c: Choices; w: World; j: Job;
  /** Before the settings were read there is no mode, and no page. */
  ready: boolean;
  say(x: Text): string;
  /** An error in the page's words. */
  errorText(e: string): string;
  change(patch: Partial<Choices>): void;
  pickBoard(id: BoardId): void;
  pickTask(t: Task): void;
  /** Advanced or Simple; every choice stays. */
  setMode(m: Mode): void;
  lists: { loading: boolean; load(force: boolean): Promise<void> };
  /** What Armbian publishes for the board, and the chosen image of it, for either task. */
  armbian: { offers: Asked<ArmbianOffer[]>; image: Asked<ArmbianChoice>; again(): void;
    /** An image on this computer instead; `note`: how far the reading of it is. */
    local: { error: string | null; note: string | null; choose(file?: File): Promise<void>; /** None is chosen any more; one of this computer is still wanted. */ remove(): void; /** A file a program named, as if it had been picked; Simple mode keeps the image it has when the file is no good. */ take(r: ArmbianChoice | { error: string }): void; clear(): void } };
  /** `take`: a file a program named (an assistant, the command line), as if it had been picked. */
  windows: { error: string | null; reading: boolean; remove(): void; choose(file?: File): Promise<void>; take(r: WindowsChoice | { error: string }): void };
  factory: { error: string | null; reading: boolean; remove(): void; choose(file?: File): Promise<void> };
  firmwareFile: { error: string | null; reading: boolean; remove(): void; choose(file?: File): Promise<void> };
  drivers: { error: string | null; reading: boolean; remove(): void; choose(folder?: File): Promise<void> };
  upgrade: { loading: boolean; error: string | null; note: string | null; load(from: 'release' | 'file', file?: File): Promise<void>; /** Ends one that is on its way. */ stop(): Promise<void>; drop(): void };
  drives: { list: Target[] | null; refresh(): void; /** The drives an assistant was told of, so its choice names the same ones. */ set(list: Target[]): void };
  /** The language was picked by hand: a new image no longer changes it. */
  localePicked(): void;
  /** The setting "Check what was written" was changed. */
  setCheckWrites(on: boolean): void;
}

const Ctx = createContext<JobView | null>(null);
export const JobContext = Ctx;
/** For everything under App. */
export function useJobView(): JobView {
  const x = useContext(Ctx);
  if (!x) throw new Error('no job here');
  return x;
}

const NETWORK = /^net::ERR_[A-Z_]+|fetch failed|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EPIPE|socket hang up/i;
/** What the box at the end spoke of: a change of any of it takes the tick away. */
const TICKED_FOR: Array<keyof Choices> = ['task', 'board', 'dest', 'disk', 'drive', 'method', 'armbianTo', 'sdDrive', 'withArmbian', 'armbian', 'armbianBoot', 'hybridImage', 'windows', 'edition', 'factory', 'firmwareFile', 'driveChanges'];

/** `runs`: a run of this page goes on. The choices stay free, but nothing is asked of the main process that would take or end its one job. */
export function useJob(running: boolean, runs: { current: boolean }): JobView {
  const { t, lang, msg } = useI18n();
  const speaker: Speaker = { t, lang, msg };
  const [ready, setReady] = useState(false);
  const [c, setC] = useState<Choices>(() => start('simple', windowsZoneFor(api.timeZone) ?? ''));
  const now = useRef(c);
  now.current = c;
  const change = (next: Partial<Choices> | ((x: Choices) => Choices)) => setC((was) => {
    const is = typeof next === 'function' ? next(was) : { ...was, ...next };
    return is.understood && TICKED_FOR.some((k) => is[k] !== was[k]) ? { ...is, understood: false } : is;
  });

  // --- the release lists, and this computer when it is a board ---------------
  const [releases, setReleases] = useState<Releases | null>(null);
  const [loading, setLoading] = useState(false);
  const listsAsked = useRef(0);
  const load = (force: boolean) => {
    // A new try ends the one that runs: only the last answer counts.
    const mine = ++listsAsked.current;
    setLoading(true);
    return api.releases(force).then((r) => { if (mine === listsAsked.current) setReleases(r); }).catch(() => {})
      .finally(() => { if (mine === listsAsked.current) setLoading(false); });
  };
  const [here, setHere] = useState<BoardHereInfo | null>(null);
  const [checkWrites, setCheckWrites] = useState(true);
  useEffect(() => {
    void api.getSettings().then(async (st) => {
      // Simple mode always uses the Stable firmware and WinPE.
      const stable = st.uiMode === 'simple' && st.firmwareChannel !== 'stable';
      if (stable) await api.setSettings({ firmwareChannel: 'stable' });
      change({ mode: st.uiMode });
      setCheckWrites(st.checkWrites !== false);
      setReady(true);
      void load(stable);
    });
    void api.boardHere().then((h) => { setHere(h); if (h.boardId) { const id = h.boardId; change((x) => ({ ...pickBoard(x, world.current, id), via: 'here' })); } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- the firmware's settings list ------------------------------------------
  const [settings, setSettings] = useState<World['settings']>(null);
  useEffect(() => {
    if (Object.keys(now.current.settings).length) change({ settings: {} });
    if (!c.board) { setSettings(null); return undefined; }
    let live = true;
    api.settingsSchema(c.board).then((x) => {
      if (!live) return;
      const o = settingOptions(x.section);
      setSettings({ options: typeof o === 'string' ? null : o, why: typeof o === 'string' ? o : null, tag: x.tag, firmwareVersion: x.firmwareVersion });
    }).catch(() => { if (live) setSettings(null); });
    return () => { live = false; };
  }, [c.board, releases]);

  // --- Armbian: the board's images, then what the chosen one is --------------
  const [offers, setOffers] = useState<Asked<ArmbianOffer[]>>(null);
  const [images, setImages] = useState<Record<string, Asked<ArmbianChoice>>>({});
  const [tries, setTries] = useState(0);
  const listOf = useRef<string | null>(null);
  const wanted = c.task === 'armbian' || c.task === 'add-armbian' || (c.task === 'windows' && c.withArmbian);
  useEffect(() => {
    if (!wanted || !c.board || !ARMBIAN_RESTORE[c.board]) return undefined;
    let live = true;
    // A board's list that was read stays in sight while it is read again: going back and forth between the choices does not empty the page.
    const mine = `${c.board} ${tries}`;
    if (listOf.current !== mine) setOffers('looking');
    // A file of this computer does not depend on the list.
    setImages((x) => Object.fromEntries(Object.entries(x).filter(([k]) => isLocalImage(k))));
    void api.listArmbian(c.board).then((r) => {
      if (!live) return;
      listOf.current = 'error' in r ? null : mine;
      if ('error' in r) { setOffers(r); return; }
      setOffers(r.offers);
      change((x) => choicesFor(x, r.offers));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, c.task, c.board, tries]);
  const list = got(offers) ?? [];
  const id = c.task === 'armbian' || c.task === 'add-armbian' ? c.armbian : c.withArmbian ? c.hybridImage : null;
  const offered = !!id && list.some((o) => o.id === id);
  useEffect(() => {
    if (!wanted || !c.board || !id || !offered) return undefined;
    let live = true;
    setImages((x) => ({ ...x, [id]: 'looking' }));
    void api.findArmbian(c.board, id).then((r) => { if (live) setImages((x) => ({ ...x, [id]: r })); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, c.board, id, offered, tries]);

  // --- the drives of this computer --------------------------------------------
  const [drives, setDrives] = useState<Target[] | null>(null);
  const before = useRef<Target[]>([]);
  const take = (targets: Target[]) => {
    const was = before.current, is = before.current = targets.filter((x) => !x.disabled);
    // A choice stays only while its device name still means the same drive.
    const kept = (dev: string | null) => {
      const a = was.find((x) => x.device === dev), b = is.find((x) => x.device === dev);
      if (!b) return null;
      return a && (a.id && b.id ? driveDifference(a.id, b.id) !== null : a.description !== b.description || a.size !== b.size) ? null : dev;
    };
    change((x) => ({ ...x, disk: kept(x.disk), sdDrive: kept(x.sdDrive), drive: kept(x.drive) }));
    setDrives(is);
  };

  const world = useRef<World>({ platform: api.platform, rockusb: api.rockusb ?? null, usbDiskTest: api.usbDiskTest === true, releases: null, here: null, settings: null, offers: [], images: {}, drives: [] });
  const w = useMemo<World>(() => ({ ...world.current, releases, here, settings, offers: list,
    images: Object.fromEntries(Object.entries(images).flatMap(([k, v]) => { const x = got(v); return x ? [[k, x]] : []; })), drives: drives ?? [], checkWrites }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [releases, here, settings, offers, images, drives, checkWrites]);
  world.current = w;
  const j = job(c, w), f = j.facts;

  const refresh = () => {
    setDrives(null);
    void api.listDrives(f.listFrom ?? 0).then((x) => take(x.targets));
  };
  const lists = f.listFrom !== null;
  useEffect(() => {
    if (lists) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lists, c.board, c.task, c.dest, f.armbianTo, f.hybridSd]);
  // A card or drive that has become too small for what was chosen after it is no choice any more.
  const small = (dev: string | null, need: number | null | undefined) => { const x = drives?.find((d) => d.device === dev); return !!x && !!need && x.size < need; };
  const [smallDisk, smallCard, smallDrive] = [small(c.disk, f.windowsToDrive ? f.driveMin : null), small(c.sdDrive, f.hybridImage?.minBytes), small(c.drive, f.oneDrive ? f.driveMin : null)];
  useEffect(() => {
    if (smallDisk || smallCard || smallDrive) change((x) => ({ ...x, ...(smallDisk ? { disk: null } : {}), ...(smallCard ? { sdDrive: null } : {}), ...(smallDrive ? { drive: null } : {}) }));
  }, [smallDisk, smallCard, smallDrive]);

  // --- the files ----------------------------------------------------------------
  const errorText = (e: string) => (/^[a-z]+\.[a-z.]+$/.test(e) ? t(e) : NETWORK.test(e) ? t('error.network', { code: NETWORK.exec(e)![0] }) : msg(e));
  const [errors, setErrors] = useState<{ windows: string | null; factory: string | null; firmware: string | null; drivers: string | null; armbian: string | null }>({ windows: null, factory: null, firmware: null, drivers: null, armbian: null });
  const fault = (what: keyof typeof errors, e: string | null) => setErrors((x) => ({ ...x, [what]: e }));
  const byHand = useRef(false);
  const takeWindows = (r: WindowsChoice | { error: string }) => {
    fault('windows', null);
    if ('error' in r) { fault('windows', errorText(r.error)); change({ windows: null, edition: null }); return; }
    change((x) => {
      const next = pickWindows(x, r);
      return byHand.current ? next : { ...next, account: { ...next.account, locale: defaultLanguage(api.systemLocale, languagesOf(r)) } };
    });
  };
  /** What is being read now. A dialog that is open is no reading yet: the page says so only once a file is named. */
  const [reads, setReads] = useState<{ windows?: boolean; factory?: boolean; firmware?: boolean; drivers?: boolean }>({});
  const read = async <R,>(what: 'windows' | 'factory' | 'firmware' | 'drivers', dropped: boolean, get: () => Promise<R>): Promise<R | { error: string }> => {
    if (dropped) setReads((x) => ({ ...x, [what]: true }));
    try { return await get(); } catch (e) { return { error: String((e as Error)?.message ?? e) }; } finally { setReads((x) => ({ ...x, [what]: false })); }
  };
  const chooseWindows = async (file?: File) => {
    fault('windows', null);
    const { board } = now.current, r = await read('windows', !!file, () => api.pickWindows(f.board?.soc, file));
    // Another board was chosen while the file was read: it was checked for the other one.
    if (r && now.current.board === board) takeWindows(r);
  };
  const [localNote, setLocalNote] = useState<string | null>(null);
  const takeLocal = (r: ArmbianChoice | { error: string }) => {
    const bad = 'error' in r ? errorText(r.error) : null;
    fault('armbian', bad);
    if (!('error' in r)) setImages((x) => ({ ...x, [r.id]: r }));
    if ('error' in r && now.current.mode === 'simple') return;
    const id_ = 'error' in r ? LOCAL_ROW : r.id;
    change((x) => (x.task === 'armbian' || x.task === 'add-armbian' ? { ...x, armbian: id_ } : { ...x, hybridImage: id_ }));
  };
  const chooseLocal = async (file?: File) => {
    const { board, task } = now.current;
    if (!board || localNote !== null) return;
    // Reading it takes the main process's one job, which the run needs for its next step.
    if (runs.current) { fault('armbian', t('wait.run')); return; }
    fault('armbian', null);
    setLocalNote('');
    const off = api.onProgress((x) => setLocalNote(t(`progress.${x.stage}`, { done: formatBytes(x.bytes), total: formatBytes(x.total) })));
    const r = await api.pickArmbian(board, file).catch((e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
    off();
    setLocalNote(null);
    // Another board or task was chosen while the file was read: it is not for that one.
    if (r && now.current.board === board && now.current.task === task && now.current.mode === 'advanced') takeLocal(r);
  };
  const chooseFactory = async (file?: File) => {
    fault('factory', null);
    const { board, task } = now.current, r = await read('factory', !!file, () => api.pickFactory(board!, task === 'factory-card' ? 'card' : 'emmc', file));
    if (!r || now.current.board !== board || now.current.task !== task) return;
    if ('error' in r) { change({ factory: null }); fault('factory', errorText(r.error)); return; }
    change({ factory: r });
  };
  const chooseFirmware = async (file?: File) => {
    fault('firmware', null);
    const { board } = now.current, r = await read('firmware', !!file, () => api.pickFirmware(board!, file));
    // It was checked for the board that was chosen then.
    if (!r || now.current.board !== board) return;
    if ('error' in r) { change({ firmwareFile: null }); fault('firmware', errorText(r.error)); return; }
    change({ firmwareFile: r });
  };
  const chooseDrivers = async (folder?: File) => {
    fault('drivers', null);
    const r = await read('drivers', !!folder, () => api.pickDrivers(folder));
    if (!r) return;
    if ('error' in r) { fault('drivers', errorText(r.error)); return; }
    change({ drivers: r });
  };

  // --- the firmware for an update: got as soon as the task is chosen ------------
  const [upgrade, setUpgrade] = useState<{ loading: boolean; error: string | null; note: string | null }>({ loading: false, error: null, note: null });
  const asked = useRef(0);
  const onItsWay = useRef<Promise<void> | null>(null);
  /** Another board: the image that was loaded, is loading or failed was not for it. */
  const drop = () => { asked.current++; setUpgrade({ loading: false, error: null, note: null }); change({ upgrade: null }); };
  const loadUpgrade = async (from: 'release' | 'file', file?: File) => {
    if (!c.board || runs.current) return;
    const mine = ++asked.current;
    change({ upgradeFrom: from, upgrade: null });
    setUpgrade({ loading: true, error: null, note: null });
    // The image of the board chosen before may still be loading: one at a time, and only the last answer counts.
    if (onItsWay.current) { void api.cancel(); await onItsWay.current; }
    if (mine !== asked.current) return;
    const off = api.onProgress((x) => { if (mine === asked.current) setUpgrade({ loading: true, error: null, note: t(`progress.${x.stage}`, { done: formatBytes(x.bytes), total: formatBytes(x.total) }) }); });
    const answer = api.prepareUpgrade(c.board, from, file).catch((e: unknown): { error: string } => ({ error: String((e as Error)?.message ?? e) }));
    onItsWay.current = answer.then(() => { off(); onItsWay.current = null; });
    const r: UpgradeImage | { error: string } | null = await answer;
    if (mine !== asked.current) { if (r && 'served' in r) void api.releaseServed(r.served.token); return; }
    setUpgrade({ loading: false, error: r && 'error' in r ? errorText(r.error) : null, note: null });
    if (r && 'served' in r) change({ upgrade: r });
  };
  useEffect(() => {
    if (c.task === 'upgrade' && c.board && !c.upgrade && !upgrade.loading && !upgrade.error && f.firmware) void loadUpgrade('release');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.task, c.board, f.firmware, running]);

  // --- a list that is missing: again by itself -----------------------------------
  const retries = useRef(0);
  const bad = !running && f.lists.some((x) => x.failed);
  useEffect(() => {
    if (!bad) { retries.current = 0; return undefined; }
    const again = () => { retries.current++; void load(false); };
    const timer = setTimeout(again, Math.min(300, 20 * 2 ** retries.current) * 1000);
    window.addEventListener('online', again);
    return () => { clearTimeout(timer); window.removeEventListener('online', again); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bad, releases]);
  useEffect(() => {
    if (bad && !loading) void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.board, c.task]);

  return {
    c, w, j, ready, errorText, say: (x) => say(x, speaker), change,
    pickBoard: (to) => {
      if (to === c.board) return;
      const file = c.windows, next = pickBoard(c, w, to);
      change(next);
      drop();
      setErrors({ windows: file && !next.windows ? t('win.otherBoard', { file: file.fileName, board: woaBoard(to)!.name }) : null, factory: null, firmware: null, drivers: errors.drivers, armbian: null });
    },
    pickTask: (to) => { if (to !== c.task) { fault('factory', null); fault('armbian', null); change((x) => pickTask(x, to)); } },
    // The image that goes with Simple mode has the recommended one in its place.
    setMode: (m) => { fault('armbian', null); change((x) => { const next = setMode(x, m, list, [...simpleBoards(releases), ...moreBoards(w).map((b) => b.id)]); return list.length && (next.armbian !== x.armbian || next.hybridImage !== x.hybridImage) ? choicesFor(next, list) : next; }); },
    lists: { loading, load },
    armbian: { offers, image: id ? images[id] ?? null : null, again: () => setTries((n) => n + 1), local: { error: errors.armbian, note: localNote, choose: chooseLocal, take: takeLocal, remove: () => { fault('armbian', null); change((x) => (x.task === 'armbian' ? { ...x, armbian: LOCAL_ROW } : { ...x, hybridImage: LOCAL_ROW })); }, clear: () => { if (errors.armbian) fault('armbian', null); } } },
    windows: { error: errors.windows, reading: !!reads.windows, choose: chooseWindows, take: takeWindows, remove: () => { fault('windows', null); change({ windows: null, edition: null }); } },
    factory: { error: errors.factory, reading: !!reads.factory, choose: chooseFactory, remove: () => { fault('factory', null); change({ factory: null }); } },
    firmwareFile: { error: errors.firmware, reading: !!reads.firmware, choose: chooseFirmware, remove: () => { fault('firmware', null); change({ firmwareFile: null }); } },
    drivers: { error: errors.drivers, reading: !!reads.drivers, choose: chooseDrivers, remove: () => { fault('drivers', null); change({ drivers: null }); } },
    upgrade: { ...upgrade, ...(running && !c.upgrade && !upgrade.error ? { error: t('wait.run') } : {}), load: loadUpgrade, drop, stop: async () => { if (onItsWay.current && !runs.current) { drop(); void api.cancel(); await onItsWay.current; } } },
    drives: { list: drives, refresh, set: (x) => { before.current = x; setDrives(x); } },
    localePicked: () => { byHand.current = true; }, setCheckWrites,
  };
}
export const languagesOf = (x: WindowsChoice): string[] => [...new Set(x.editions.flatMap((e) => e.languages))];
