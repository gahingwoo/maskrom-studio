// The page's side of assistant control (docs/dev/ai-control.md): it answers
// the calls main/ai-server.ts lets through by using the page as a person
// would, with the page's own setters, checks and texts (App.tsx gives them
// as Host), and shows what an assistant asked for. A request may get files
// and read the board, as the page's own Start does; the first write waits
// for one thing only, the click handler of AskWindow. Texts from an
// assistant are never shown; its name is, as what it calls itself.
import { useEffect, useRef, useState } from 'react';
import { digestOf, chipBoards, driveId, namedDrives, taskFacts, taskState } from '../ai/board-tasks';
import { codeOf, explain, type ErrorCode } from '../ai/codes';
import { GUIDE_MORE, HINTS, inLang } from '../ai/guide';
import { asData, BOTH, cleanText, dataLines, MAX_LOG_LINES, pageTask, type AssistantTask, type Choice, type Data } from '../ai/protocol';
import type { AiState, Client, PageAnswer, PageRequest } from '../main/ai-server';
import { simpleOffers } from '../woa/armbian-restore';
import type { ArmbianOffer } from '../woa/armbian-restore';
import { woaBoard, type BoardId, type WoaBoard } from '../woa/boards';
import { SIMPLE_BOARDS, simpleBranches, simpleHybrid, simpleTasks, type SimpleTask } from '../woa/simple-mode';
import { boardNames } from '../shared/board-name';
import type { Lang } from '../shared/i18n';
import { formatBytes, sizeWords } from '../shared/format';
import type { ArmbianChoice, Releases, Served, WindowsChoice } from '../shared/ipc';
import { feature, shown as isShown, type FeatureGate, type FeatureId, type FeatureState, type Here } from '../shared/features';
import { offLine, offWords, say as sayText } from '../job';
import { scrubLines } from '../shared/console-scrub';
import { ROCKCHIP_VID } from '../shared/maskrom-detect';
import type { Target } from '../shared/targets';
import { sourceFits, WINDOWS_SOURCES } from '../shared/windows-sources';
import { AssistantBanner, AssistantMessage, ChangeWindow, dialogOpen, STEPS, useMark, type Guide, type Need, type StepId } from './assistant-guide';
import { api } from './common';
import { ConfirmWindow, type ConfirmFacts } from './confirm';
import { Leaving } from './motion';
import { useI18n } from './i18n';

/** What the page is and can do right now; made anew on every render (App.tsx). */
export interface Host {
  mode: 'simple' | 'advanced' | null;
  releases: Releases | null;
  board: WoaBoard | null;
  task: string | null;
  /** Why this board cannot do the task yet, whatever the computer; null when it can. */
  notYet(b: WoaBoard, task: SimpleTask): string | null;
  /** A list, an image's facts or the firmware for an update is still on its way. */
  loading: boolean;
  /** Simple mode's own answers: everything chosen, and why Start would not go. */
  ready: boolean;
  why: string | null;
  /** A release list this choice needs is not there. */
  listMissing: boolean;
  /** The image on this computer is named for another board, and the person has not said yet that it is for theirs. */
  otherBoard: boolean;
  /** The page has this choice already (a drive aside): nothing on it has to change. */
  shows(c: Choice): boolean;
  /** What is chosen on the pages, by whomever; `both`: Windows and Armbian, `replace`: Armbian without the kept firmware. */
  choice: { board: BoardId | null; task: string | null; both: boolean; replace: boolean; image: string | null };
  /** "Windows and Armbian" under the task Windows: the page offers it now, it is on, its image, and why it is not offered. */
  both: { possible: boolean; on: boolean; image: string | null; why: string | null };
  /** Chooses it, as the page's own radio does; `image`: left out for the recommended one. */
  pickBoth(image?: string): void;
  /** The wizard's page: 1 board, 2 what to do, 3 get ready, 4 confirm. */
  page: number;
  /** The next page can be opened (Simple mode's own rule), `ready` for the third. */
  goTo(page: 1 | 2 | 3): void;
  /** The file this task needs from the person, and the button that chooses it. */
  needsFile: 'windows' | 'factory' | null;
  chooseFile(): void;
  /** Puts a Windows file on the page as if the person had picked it, or shows why it cannot be used. */
  takeWindows(r: WindowsChoice | { error: string }): void;
  /** The same for an Armbian image on this computer, for Armbian alone or beside Windows. */
  takeArmbian(r: ArmbianChoice | { error: string }): void;
  /** The image chosen is such a file; `asked`: the path as a program gave it. */
  localImage: { id: string; name: string; asked: string | null } | null;
  toSimple(): void;
  /** Gets what else the job needs (drivers, tools) and checks the chosen file; an error, or null. */
  fetchMore(): Promise<string | null>;
  /** What the question before the write says now. */
  facts: ConfirmFacts | null;
  /** The rows of Simple mode's Confirm page. */
  rows: Array<[string, string]>;
  erases: string;
  /** The task writes a card or drive of this computer; `min`: the smallest one it takes. */
  drive: { min: number; chosen: string | null } | null;
  /** The Partitions page is open; it has jobs of its own. */
  toolsOpen: boolean;
  /** The smallest card a chosen factory image takes. */
  minDrive: number | null;
  /** What the page says beside a job that writes through USB disk mode; `waits`: the person has to do something with the board. */
  aside: { waits: boolean; text: string; /** Nothing breaks when the window is closed. */ free?: boolean } | null;
  /** The job as chosen uses the board over MaskROM. */
  usesBoard: boolean;
  /** The file the person chose, why it is refused, or null. */
  file: { name: string; refuse: string | null; code?: ErrorCode; /** The Windows file: which reading of it this is. */ token?: string; /** Named by a program: the path as it gave it, and which reading of the file this is. */ named?: { asked: string; token: string } } | null;
  imageIds: string[];
  image: ArmbianChoice | null;
  usesFresh: boolean;
  run: RunView | null;
  /** `keeps`: Armbian leaves the firmware there (keepsFirmware). */
  taskWords(b: WoaBoard, task: SimpleTask, keeps?: boolean): { name: string; what: string; erases: string };
  keepsFirmware(b: WoaBoard): Promise<boolean>;
  steps(b: BoardId): { steps: string[]; cable: string };
  pickBoard(b: BoardId): void;
  pickTask(t: SimpleTask): void;
  /** The command line's --no-check, for this one job; the page says it before Start. */
  setSkipCheck(on: boolean): void;
  pickImage(id: string): void;
  pickDrive(drives: Target[], device: string): void;
  /** What the page's own Start button does. */
  start(): void;
  leaveRun(): void;
  answer(ok: boolean): void;
  /** Ends a run that has not been confirmed: a download, or the reading of the board. */
  endBeforeWriting(): void;
  errorText(e: string): string;
}
interface RunView {
  title: string;
  stages: Array<{ id: string; label: string; percent: number | null; note?: string; eta?: string }>;
  log: string[];
  confirm: object | null;
  result: { ok: boolean; title: string; text?: string; detail?: string; next?: string[]; partly?: string; reason?: string } | null;
}

/**
 * A request from its start to the person's answer. For a card or drive the window comes first ("ask"); for a board
 * the files are got and the board is read ("prepare"), and the window shows what the board said. "over": taken back.
 */
interface Request { client: Client; choice: Choice; digest: string; drive: Target | null; phase: 'ask' | 'prepare' | 'over' }
/** How a client's last request or download ended. `covered`: since then another client has used the pages, which show it no more. */
interface Done { view: Record<string, unknown>; covered: number | null }
type Outcome = { state: 'refused' | 'ended' | 'failed' | 'kept'; code: ErrorCode } | { state: 'succeeded'; title: string };
/** `outcome`: null while it waits, the number of the answer, or closed. */
interface Note { client: Client; text: string; answers: string[]; key: string; outcome: number | 'closed' | null }
interface Download { client: Client; percent: number; stop: boolean }
/** The question whether an assistant's plan replaces what the person chose. `key` is that question: once answered with no it is not asked again. */
interface Change { client: Client; choice: Choice; from: string; to: string; key: string }

const PLAN_WAIT = 45_000;
/** So long a client that waits for the end of its own job is told it, though another client goes on already. */
const COVERED_MS = 60_000;
const ASK_MINUTES = 10;
/** After this many refusals in a row the app takes no more requests until the person allows them again. */
const REFUSALS = 2;
/** Why a request cannot go on with what is on USB; null when the right chip is there, once. */
const boardFault = (state: string): ErrorCode | null => (({ none: 'NO_BOARD', several: 'SEVERAL_BOARDS', other_chip: 'WRONG_BOARD', unknown_chip: 'WRONG_BOARD', no_driver: 'NO_DRIVER', wrong_driver: 'NO_DRIVER' } as Record<string, ErrorCode>)[state] ?? null);
/** "E:", as Windows shows it to the person; elsewhere a place in the file system would tell the user's name. */
const lettersOf = (x: Target): string[] => x.mountpoints.flatMap((m) => /^([A-Za-z]:)\\?$/.exec(m)?.[1].toUpperCase() ?? []);
/** Windows and Armbian in one request: where both go to the board's own storage. With a card for Armbian the person chooses on the page. */
export const bothByAssistant = (b: WoaBoard, here: Here): boolean => b.hybrid === 'one-emmc' && simpleHybrid(b) && isShown(feature('windows-armbian', b.id, here));

const hereNow = (r: { gate: FeatureGate } | null | undefined): Here => ({ platform: api.platform, rockusb: api.rockusb ?? null, gate: r?.gate });

/** What a client may take back: its own, and one command what another command asked for. An assistant's is the assistant's. */
const ownOf = (of: Client, by: Client): boolean => of.id === by.id || (of.role === 'cli' && by.role === 'cli');
const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const no = (code: ErrorCode, details?: Data): PageAnswer => ({ ok: false, code, ...(details ? { details } : {}) });
const yes = (result: Record<string, unknown>): PageAnswer => ({ ok: true, result });

async function rockchipDevices(): Promise<Array<{ pid: number; service: string | null }>> {
  if (api.platform === 'win32') return (await api.maskromPnp().catch(() => [])).map((d) => ({ pid: d.productId, service: d.service }));
  const usb = (navigator as unknown as { usb?: { getDevices(): Promise<Array<{ vendorId: number; productId: number }>> } }).usb;
  return ((await usb?.getDevices()) ?? []).filter((d) => d.vendorId === ROCKCHIP_VID).map((d) => ({ pid: d.productId, service: null }));
}

/** What is on USB: the chip only, never the board. */
async function connected(chosen: WoaBoard | null, lang: Lang): Promise<Record<string, unknown>> {
  const all = await rockchipDevices();
  if (all.length === 0) return { state: 'none', help: HINTS.connected.none };
  if (all.length > 1) return { state: 'several', count: all.length, help: HINTS.connected.several };
  const found = chipBoards(SIMPLE_BOARDS, all[0].pid);
  if (!found) return { state: 'unknown_chip', usb_product_id: all[0].pid.toString(16).padStart(4, '0') };
  const service = all[0].service;
  const state = service === '' ? 'no_driver' : service !== null && service.toLowerCase() !== 'rockusb' ? 'wrong_driver' : chosen && chosen.maskromPid !== all[0].pid ? 'other_chip' : 'ready';
  const help = state === 'ready' ? undefined : HINTS.connected[state];
  return { state, chip: found.chip, could_be: found.boards.map((b) => boardNames(b.name, lang)), ...(help ? { help } : {}) };
}

/** Where the person gets a Windows file for this chip: the app's own list, the same as on its page. */
const windowsFile = (b: WoaBoard, lang: 'en' | 'zh-CN') => ({
  help: HINTS.windows_file, download_size: '5 GB',
  addresses: WINDOWS_SOURCES.filter((s) => sourceFits(s, b.soc)).map((s) => ({ address: s.url, name: s.title[lang], what: s.text[lang], recommended: !!s.recommended })),
});
/** The tasks that replace what the person had on the storage; the firmware updates do not. */
const WIPES = ['windows', BOTH, 'armbian', 'uefi', 'factory'];
/** A failed job's last lines that come with its answer; read_log has more. */
const TAIL_LINES = 15;
/** So long what is on USB is not asked again by a waiting get_progress. */
const USB_FRESH_MS = 1500;

/**
 * What a task leaves of what is on the storage it writes, as fixed words: nothing listed means that all of it is
 * replaced. `keepsFw`: Armbian leaves the board's firmware there (keepsFirmware).
 */
export function keepsOf(task: AssistantTask, keepsFw: boolean): Array<'systems' | 'files' | 'firmware' | 'firmware_settings'> {
  if (task === 'usb-drive') return ['systems', 'files', 'firmware', 'firmware_settings'];
  if (task === 'upgrade') return ['systems', 'files', 'firmware_settings'];
  if (task === 'uefi-keep') return ['systems', 'files'];
  if (task === 'armbian' && keepsFw) return ['firmware', 'firmware_settings'];
  return [];
}
/** Below this the computer is told to be nearly full. */
const LOW_SPACE = 10e9;

export function useAssistant(host: Host) {
  const { t, lang } = useI18n();
  const now = useRef(host);
  now.current = host;
  const words = useRef({ t, lang });
  words.current = { t, lang };
  /** Why a task is off here, and what works instead: the page's own words. The reason is text of the catalog. */
  const offData = (b: WoaBoard, id: FeatureId, s: FeatureState, here: Here) => asData('app', offLine(offWords(id, b, s, here, null), (x) => sayText(x, { ...words.current, msg: (m) => m }), words.current.lang));
  const [state, setState] = useState<AiState | null>(null);
  const [ask, setAskState] = useState<Request | null>(null);
  const asked = useRef<Request | null>(null);
  const setAsk = (a: Request | null) => { asked.current = a; setAskState(a); };
  const refusals = useRef(0);
  /** A change the person agreed to that could not be made, and why. */
  const notChanged = useRef<{ key: string; why: PageAnswer } | null>(null);
  const [off, setOff] = useState(false);
  const last = useRef<Outcome | null>(null);
  const loading = useRef<Download | null>(null);
  const loadingDone = useRef<Promise<void>>(Promise.resolve());
  const planning = useRef(false);
  /** Boards that got their boot firmware in this run of the app. */
  const hasFirmware = useRef(new Set<string>());
  /** The person chose something on the pages themselves since the last plan was put there. */
  const own = useRef(false);
  useEffect(() => {
    const note = (e: Event) => { if (e.isTrusted && (e.target as Element | null)?.closest?.('.pf-v6-c-wizard')) own.current = true; };
    document.addEventListener('change', note, true);
    return () => document.removeEventListener('change', note, true);
  }, []);
  const [change, setChangeState] = useState<Change | null>(null);
  const changing = useRef<Change | null>(null);
  const setChange = (x: Change | null) => { changing.current = x; setChangeState(x); };
  /** The questions answered with "Keep mine". */
  const kept = useRef(new Set<string>());
  /** An assistant made a plan or opened a page: from then on the bar says who waits for whom. */
  const [helping, setHelping] = useState(false);
  const [usb, setUsb] = useState<string | null>(null);
  /** What the pages were opened for last: a person who goes elsewhere is not taken back there. */
  const led = useRef('');
  const atConfirm = () => now.current.mode === 'simple' && !now.current.run && now.current.page === 4;
  /** Why the run ended, when it was not the job's own result: taken back, or the board went away. */
  const endedBy = useRef<ErrorCode | null>(null);
  /** Between the click and the run page. */
  const starting = useRef(false);
  const go = () => {
    last.current = null;
    starting.current = true;
    setTimeout(() => { starting.current = false; }, 10_000);
    now.current.start();
  };

  /** What an assistant wrote to the person (message_user): one at a time, a new one replaces it. */
  const [said, setNoteState] = useState<Note | null>(null);
  const noted = useRef<Note | null>(null);
  const setNote = (n: Note | null) => { noted.current = n; setNoteState(n); };
  /** Where a message is not shown: on the Confirm page and under the app's own questions, whose words nothing of an assistant stands beside. */
  const noteCovered = (): string | null => (document.hidden ? 'window_hidden' : atConfirm() || asked.current || changing.current || now.current.run?.confirm ? 'confirm_or_question' : null);
  /** The log of the last job: it stays readable when a new plan has taken the run page away. */
  const lastLog = useRef<string[]>([]);
  if (host.run) lastLog.current = host.run.log;
  /** What each assistant was told once already for the state it is in: the advice that does not change is not said with every answer. */
  const told = useRef(new Map<number, string>());
  /** The guide is given with the first get_status of each assistant. */
  const guided = useRef(new Set<number>());
  /** What is on USB, as last asked, for a get_progress that waits for the board. */
  const usbSeen = useRef<{ at: number; view: Record<string, unknown> } | null>(null);
  const outcomeView = (o: Outcome): Record<string, unknown> => (o.state === 'succeeded' ? { state: o.state, message: o.title, change_key: 'done' } : { state: o.state, ...explain(o.code, words.current.lang), change_key: o.state });
  const done = useRef(new Map<number, Done>());
  /** Whose request the open window or the run came from, until it is over. */
  const runOf = useRef<Client | null>(null);
  const ended = (o: Outcome, client = runOf.current) => {
    last.current = o;
    if (client) done.current.set(client.id, { view: outcomeView(o), covered: null });
    runOf.current = null;
  };
  /** Why nothing new can begin, in words, or null. get_progress says the same. */
  const busyWith = (): string | null => (asked.current ? 'A request is open already. get_progress says what it waits for.'
    : now.current.toolsOpen ? 'A tool page is open (Partitions, or Repair Windows). Ask the person to close it.'
    : loading.current ? 'Files are being downloaded. get_progress returns when that is done.'
    : starting.current || (now.current.run && !now.current.run.result) ? 'A job is running. get_progress says how far it is.'
    : planning.current ? 'Another plan is being made. Try again in a few seconds.' : null);
  const taskName = (b: BoardId, x: string) => (x === BOTH ? words.current.t('s.what.both') : now.current.taskWords(woaBoard(b)!, x as SimpleTask).name);
  /** What is chosen now and what the plan has instead, in words; null where they do not contradict each other. */
  const contradiction = (c: Choice): { from: string; to: string } | null => {
    const x = now.current.choice;
    const there = x.both ? now.current.both.image : x.task === 'armbian' ? x.image : null;
    const file = now.current.localImage, name = file && file.id === there ? file.name : there;
    const image = !!there && (c.armbian !== undefined ? file?.asked !== c.armbian : c.image !== undefined && there !== c.image);
    if (!x.board || (x.board === c.board && (!x.task || ((x.both ? BOTH : x.task) === c.task && !(c.task === 'armbian' && x.replace) && !image)))) return null;
    const say = (b: BoardId, what: string) => `${woaBoard(b)!.name}, ${what}`;
    const { t: tt } = words.current;
    return { from: x.task ? say(x.board, x.both ? tt('s.what.both') : taskName(x.board, x.task)) + (there ? ` (${name})` : '') : woaBoard(x.board)!.name,
      to: say(c.board as BoardId, taskName(c.board as BoardId, c.task)) + (c.image || c.armbian ? ` (${c.image ?? cleanText(c.armbian!.split(/[\\/]/).pop() ?? '', 120)})` : '') };
  };

  /** Chooses on the page what a person would click, and waits until the page has settled. */
  const choose = async (client: Client, c: Choice, agreed = false): Promise<{ drive: Target | null; moved: boolean } | PageAnswer> => {
    const h = () => now.current;
    if (h().mode !== 'simple') return no(h().mode ? 'ADVANCED_MODE' : 'APP_NOT_READY');
    const b = woaBoard(c.board);
    if (!b || !SIMPLE_BOARDS.includes(b.id)) return no('UNKNOWN_BOARD');
    const both = c.task === BOTH, task = pageTask(c.task);
    // Where the second system needs a card of its own, the person chooses both on the page.
    if (both && !bothByAssistant(b, hereNow(h().releases))) return no('TASK_NOT_OFFERED', asData('app', 'Windows and Armbian together are not planned from here for this board.'));
    const facts = taskFacts(b, task, task === 'armbian' ? await h().keepsFirmware(b) : true);
    if (!facts) return no('TASK_NOT_OFFERED');
    const may = taskState(b, facts, hereNow(h().releases), both);
    if (may.state === 'none' || may.state === 'hidden') return no('TASK_NOT_OFFERED');
    if (may.state !== 'open') return no('OFF_HERE', offData(b, both ? 'windows-armbian' : facts.what, may, hereNow(h().releases)));
    const later = h().notYet(b, task);
    if (later) return no('TASK_NOT_OFFERED', asData('app', later));
    if (c.image !== undefined && c.task !== 'armbian' && !both) return no('BAD_ARGUMENTS', asData('app', 'image is for the tasks armbian and windows-armbian only'));
    if (c.drive !== undefined && !facts.needs.includes('drive')) return no('BAD_ARGUMENTS', asData('app', 'this task does not write a drive of this computer'));
    if (c.iso !== undefined && task !== 'windows') return no('BAD_ARGUMENTS', asData('app', 'iso is for the tasks windows and windows-armbian only'));
    if (c.armbian !== undefined && ((c.task !== 'armbian' && !both) || c.image !== undefined)) return no('BAD_ARGUMENTS', asData('app', 'armbian is for the tasks armbian and windows-armbian only, and not together with image'));
    // Before anything is asked about it or changed on the page: a file that cannot be what it is named as is refused. The person's page stays, so it has no reason either.
    const mine = own.current || atConfirm();
    if (!agreed && mine) for (const kind of ['iso', 'armbian'] as const) {
      const path = c[kind];
      if (path !== undefined && !await api.ai!.canBe(kind, path)) return no(kind === 'iso' ? 'ISO_NOT_USED' : 'ARMBIAN_NOT_USED', asData('app', 'The page still shows what the person chose. This file is not one.'));
    }
    // What the person chose stays: a plan that agrees fills in the rest, one that contradicts is a question to the person.
    const other = contradiction(c);
    if (other && !agreed && (own.current || atConfirm())) return askChange(client, c, other);
    const same = !h().run && h().shows(c);
    if (!same) {
      if (h().run) {
        h().leaveRun();
        await pause(50);
        // A run that failed leads back to the Confirm page, for the person to try again; a new plan does not begin there.
        if (atConfirm()) { h().goTo(h().ready ? 3 : 2); await pause(50); }
      }
      if (!h().shows({ board: c.board, task: c.task })) {
        h().pickBoard(b.id);
        await pause(50);
        h().pickTask(task);
      }
    }
    h().setSkipCheck(c.skip_check === true);
    // The effects of the choice (lists, the image, the firmware for an update) begin after the render.
    await pause(300);
    const settled = async () => { const end = Date.now() + PLAN_WAIT; while (h().loading && Date.now() < end) await pause(100); return !h().loading; };
    if (!await settled() || h().listMissing) return no('LISTS_NOT_LOADED');
    if (c.iso !== undefined) {
      const there = h().file;
      // The very file the person picked themselves stays theirs; another one does not replace it without a question.
      const theirs = !!there?.token && !there.named && await api.ai!.windowsSame(there.token, c.iso);
      if (there && !there.named && !theirs && !agreed) return askChange(client, c, { from: cleanText(there.name, 120), to: cleanText(c.iso.split(/[\\/]/).pop() ?? '', 120) });
      if (!theirs && (there?.named?.asked !== c.iso || !(await api.ai!.windowsSame(there.named.token)))) {
        const r = await api.ai!.windowsAt(c.iso, b.soc, client.name);
        h().takeWindows(r);
        await pause(200);
        if ('error' in r) {
          // The page says the reason; the program gets one answer for all of them, for it could look through the disk with them.
          if (!atConfirm() && h().page !== 2) h().goTo(2);
          return no('ISO_NOT_USED');
        }
      }
    }
    /** Puts the Armbian image on this computer that was named on the page; the page says why one cannot be used. */
    const takeArmbian = async (): Promise<PageAnswer | null> => {
      const there = h().localImage;
      if (there?.asked === c.armbian && await api.ai!.armbianSame(there!.id)) return null;
      const r = await api.ai!.armbianAt(c.armbian!, b.id, client.name);
      h().takeArmbian(r);
      await pause(200);
      if (!('error' in r)) return null;
      if (!atConfirm() && h().page !== 2) h().goTo(2);
      return no('ARMBIAN_NOT_USED');
    };
    if (both) {
      // The page offers it only where the firmware and the layout allow it: its own rule, read after the task is there.
      if (!h().both.possible) return no('TASK_NOT_OFFERED', asData('app', h().both.why ?? 'The page does not offer Windows and Armbian together for this board now.', 300));
      if (c.image !== undefined && !h().imageIds.includes(c.image)) return no('UNKNOWN_IMAGE');
      if (!h().choice.both || (c.image !== undefined && c.image !== h().both.image)) h().pickBoth(c.image);
      await pause(300);
      if (!await settled()) return no('LISTS_NOT_LOADED');
      if (c.armbian !== undefined) { const bad = await takeArmbian(); if (bad) return bad; }
      // Never Windows alone under this name.
      if (!h().both.on) return no('TASK_NOT_OFFERED', asData('app', h().both.why ?? 'The page does not offer Windows and Armbian together for this board now.', 300));
    }
    if (c.task === 'armbian' && c.armbian !== undefined) {
      const bad = await takeArmbian();
      if (bad) return bad;
    } else if (c.task === 'armbian') {
      const there = h().choice.image;
      const id = c.image ?? ((own.current || atConfirm()) && there && (h().imageIds.includes(there) || h().localImage?.id === there) ? there : h().imageIds[0]);
      if (!id) return no('LISTS_NOT_LOADED');
      if (id !== h().localImage?.id && !h().imageIds.includes(id)) return no('UNKNOWN_IMAGE');
      if (id !== there) h().pickImage(id);
      await pause(300);
      if (!await settled()) return no('LISTS_NOT_LOADED');
    }
    let drive: Target | null = null;
    const byHand = h().drive?.chosen ?? null;
    if (facts.needs.includes('drive') && (c.drive !== undefined || byHand)) {
      const all = (await api.listDrives(h().drive?.min ?? 0)).targets;
      const picked = all.find((x) => x.device === byHand);
      drive = c.drive === undefined ? picked ?? null : namedDrives(all).find((x) => driveId(x) === c.drive) ?? null;
      if (!drive && c.drive !== undefined) return no(all.some((x) => driveId(x) === c.drive) ? 'STORAGE_TOO_SMALL' : 'DRIVE_GONE');
      const least = task === 'armbian' ? h().image?.minBytes : h().minDrive;
      if (drive && least && drive.size < least) return no('STORAGE_TOO_SMALL');
      if (drive && c.drive !== undefined && drive.device !== byHand) {
        const name = (x: Target) => `${cleanText(x.description, 80)} (${sizeWords(x.size)}, ${x.device})`;
        if (picked && (own.current || atConfirm()) && !agreed) return askChange(client, c, { from: name(picked), to: name(drive) });
        h().pickDrive(all.filter((x) => !x.disabled), drive.device);
        await pause(100);
      }
    }
    if (!same || agreed) own.current = false;
    return { drive, moved: !same };
  };

  /** Asks the person which choice counts. The window comes when it does not stand over something else (below). */
  const askChange = (client: Client, c: Choice, x: { from: string; to: string }): PageAnswer => {
    const key = JSON.stringify([c, x.from]);
    if (kept.current.has(key) || refusals.current >= REFUSALS) return no('CHOICE_KEPT', asData('app', x.from, 200));
    // The person agreed to this very change, and it could not be made: the reason, not the same question again.
    const failed = notChanged.current;
    if (failed?.key === JSON.stringify(c)) { notChanged.current = null; return failed.why; }
    if (!changing.current) setChange({ client, choice: c, ...x, key });
    return yes({ ...changeView(), next: 'Tell the person to answer that window. get_progress with wait_seconds returns as soon as they did; then plan_task again.' });
  };
  const changeView = (): Record<string, unknown> => {
    const tt = words.current.t;
    const need = needNow();
    return { state: 'waiting_for_person', on_the_screen: tt(need?.id === 'change' ? 'af.see.change' : 'af.see.change.later'), change_to: asData('app and chosen names', changing.current!.to, 200), ...(need && need.id !== 'change' ? { person_must: `${need.say}. ${need.more ?? ''}`.trim() } : {}) };
  };
  const personChanges = async (yesNo: boolean) => {
    const x = changing.current;
    if (!x) return;
    setChange(null);
    if (!yesNo) { kept.current.add(x.key); refused(); last.current = { state: 'kept', code: 'CHOICE_KEPT' }; return; }
    refusals.current = 0;
    last.current = null;
    planning.current = true;
    try {
      const r = await choose(x.client, x.choice, true);
      notChanged.current = 'ok' in r ? { key: JSON.stringify(x.choice), why: r } : null;
      if (!('ok' in r)) lead();
    } finally { planning.current = false; }
  };

  /** The one thing the person has to do now, from what the pages show, by whomever it was chosen. */
  const needNow = (): Need | null => {
    const h = now.current, tt = words.current.t;
    const name = quoted(), simple = h.mode === 'simple';
    if (!simple) return h.mode ? { id: 'simple', say: tt('af.simple', { name }), button: { label: tt('af.go.simple'), act: h.toSimple } } : null;
    if (h.run) return null;
    if (h.toolsOpen) return { id: 'tools', say: tt('af.tools', { name }) };
    if (changing.current) {
      if (h.page === 4) return { id: 'confirm', say: tt('af.confirm', { name }), more: tt('af.confirm.text') };
      return dialogOpen() ? { id: 'dialog', say: tt('af.dialog', { name }) } : { id: 'change', say: tt('af.change.title', { name }) };
    }
    if (h.page === 4) return null;
    const at = (id: StepId, say: string, label = 'af.show', act = () => h.goTo(STEPS[id].page)): Need => ({ id, say: tt(say), ...(h.page === STEPS[id].page && label !== 'file' ? {} : { button: { label: label === 'file' ? tt(h.needsFile === 'factory' ? 'restore.factory.choose' : 's.windows.choose') : tt(label), act } }) });
    if (!h.board) return at('board', 'af.board');
    if (!h.task) return at('task', 'af.task');
    if (h.needsFile && (!h.file || h.file.refuse)) {
      return at('file', `af.${h.needsFile === 'factory' ? 'factory' : 'file'}${h.file ? '.other' : ''}`, 'file', () => { if (h.page !== 2) h.goTo(2); h.chooseFile(); });
    }
    if (h.otherBoard) return at('image', 'af.image');
    if (!h.ready) return null;
    if (h.drive && !h.drive.chosen) return at('drive', 'af.drive');
    if (h.usesBoard && usbNow.current !== null && usbNow.current !== 'ready') return at('connect', 'af.connect', 'af.steps');
    return null;
  };
  const usbNow = useRef<string | null>(null);
  usbNow.current = usb;
  const quoted = (of: Client[] = state?.clients ?? []) => { const n = [...new Set(of.map((x) => x.name))].join(', '); return words.current.lang === 'en' ? `"${n}"` : `“${n}”`; };
  /** Opens the page of what the person has to do, once for each such thing, and never from the last page or under an open window. */
  const lead = () => {
    const h = now.current, need = needNow();
    const step = need && need.id in STEPS ? need.id as StepId : null;
    const key = JSON.stringify([step, h.choice.board, h.choice.task]);
    if (h.run || h.page === 4 || dialogOpen() || key === led.current || (need && !step)) return;
    led.current = key;
    const page = step ? STEPS[step].page : h.ready ? 3 : 2;
    if (h.page !== page && !(page > 2 && !h.ready)) h.goTo(page);
  };
  /** What a waiting assistant is told of it: the same words as the bar, with the names of page and button as the person sees them. */
  const needView = (n: Need): Record<string, unknown> => ({ person_must: [n.say, n.more].filter(Boolean).join('. '), ...(n.id in STEPS ? { page: words.current.t(STEPS[n.id as StepId].name) } : {}), ...(n.button ? { button: n.button.label } : {}) });

  /** Room the app needs for its own downloads, at most: what is there already is not taken off. The Windows file is not copied. */
  const spaceNeeded = (c: Choice): number | null => {
    const { releases: r, image } = now.current;
    if (!r) return null;
    const fw = (r.boardUefi?.[c.board]?.size ?? r.firmware?.boards[c.board]?.size ?? 0) * 2;
    // The Windows tools are unpacked beside the download (about 560 MB); OpenSSH, Chrome and firmware files are about 200 MB.
    if (pageTask(c.task) === 'windows') return fw + (r.winpe?.size ?? 0) + 560e6 + 200e6 + (r.winpe?.drivers?.size ?? 0) + (r.winpe?.tools?.size ?? 0) + (r.charsiu?.size ?? 0);
    if (c.task === 'armbian') return image?.imageBytes ? fw + (image.local ? (image.imageBytes === image.size ? 0 : image.imageBytes) : image.size + image.imageBytes) : null;
    return c.task === 'factory' || c.task === 'factory-card' ? 0 : fw;
  };
  type Plan = { digest: string | null; drive: Target | null; moved: boolean; view: Record<string, unknown> };
  const makePlan = async (client: Client, c: Choice): Promise<Plan | PageAnswer> => {
    const chosen = await choose(client, c);
    if ('ok' in chosen) return chosen;
    const h = now.current;
    const b = woaBoard(c.board)!;
    const task = pageTask(c.task);
    const facts = taskFacts(b, task)!;
    const tt = words.current.t;
    const missing = [
      ...(facts.needs.some((n) => n !== 'drive') && !h.file ? [{ what: task === 'windows' ? 'windows_file' : 'factory_file', how: tt(task === 'windows' ? 'ai.need.windows' : 'ai.need.factory'), ...(task === 'windows' ? windowsFile(b, words.current.lang) : {}) }] : []),
      ...(facts.needs.includes('drive') && !chosen.drive ? [{ what: 'drive', how: tt('ai.need.drive') }] : []),
    ];
    const blocked = h.file?.refuse ?? (!missing.length && (!h.ready || h.why) ? h.why ?? tt('ai.notReady') : null);
    const room = spaceNeeded(c);
    const free = (await api.ai?.computer().catch(() => null))?.freeBytes ?? null;
    const onUsb: Record<string, unknown> = h.usesBoard ? await connected(b, words.current.lang) : { state: 'not_needed' };
    if (h.usesBoard) { usbNow.current = onUsb.state as string; setUsb(usbNow.current); }
    const need = needNow();
    const wipes = !chosen.drive && WIPES.includes(c.task);
    const digest = missing.length || blocked ? null : digestOf(JSON.stringify([c, h.rows, h.file, h.erases, ...(h.localImage ? [h.localImage.id] : [])]));
    return {
      digest, drive: chosen.drive, moved: chosen.moved,
      view: {
        // One word for what the answer is: ready (plan_id is there), missing (the person chooses something), blocked (it cannot go as chosen).
        state: digest ? 'ready' : missing.length ? 'missing' : 'blocked',
        board: boardNames(b.name, words.current.lang), task: taskName(b.id, c.task),
        erases: asData('app and chosen names', h.erases),
        keeps: keepsOf(c.task, task === 'armbian' ? await h.keepsFirmware(b) : false),
        details: h.rows.map(([k, v]) => ({ what: k, value: asData('app and chosen names', v) })),
        storage: storageOf(b, facts.storage, chosen.drive),
        ...(b.otherUefi && task === 'windows' && !hasFirmware.current.has(b.id) ? { first: HINTS.two_rounds } : {}),
        ...(room ? { disk_space: { needed: formatBytes(room), ...(free === null ? {} : { free: formatBytes(free), enough: free > room, ...(free < room || free < LOW_SPACE ? { help: HINTS.low_space } : {}) }) } } : {}),
        ...(digest && wipes ? { good_to_know: HINTS.erase } : {}),
        ...(missing.length ? { missing } : {}),
        ...(blocked ? { blocked: { code: h.file?.refuse ? h.file.code ?? 'FILE_REFUSED' : codeOf(blocked) === 'FAILED' ? 'PLAN_BLOCKED' : codeOf(blocked), message: asData('app', blocked), ...(h.file?.refuse && task === 'windows' ? windowsFile(b, words.current.lang) : {}) } } : {}),
        connected: onUsb,
        ...(need ? needView(need) : {}),
        next: (need ? 'Tell the person this one thing. get_progress with wait_seconds returns as soon as it is done. ' : '')
          + (digest ? 'When nothing is missing: tell the person what is written and erased, then request_start.' : 'Then plan_task again.'),
      },
    };
  };
  const storageOf = (b: WoaBoard, s: 'emmc' | 'spinor' | 'drive', drive: Target | null): Record<string, unknown> => (s === 'drive'
    ? { kind: 'card_or_drive', ...(drive ? { name: asData('drive name', drive.description, 80), size_bytes: drive.size, size: sizeWords(drive.size) } : {}) }
    : { kind: s === 'emmc' ? 'board_emmc' : 'board_spi_nor_flash', sizes_sold_gb: s === 'emmc' ? b.emmc?.sizesGB ?? [] : [], note: words.current.t('ai.storage.later') });

  const same = async (client: Client, c: Choice, digest: string): Promise<Plan & { digest: string } | PageAnswer> => {
    const p = await makePlan(client, c);
    if ('ok' in p) return p;
    return p.digest === digest ? p as Plan & { digest: string } : no('PLAN_CHANGED');
  };

  /** Board, task and file on the pages, for noticing that the person chose something. */
  const chosenNow = (): string => { const { choice: x, file } = now.current; return [x.board ? woaBoard(x.board)!.name : '', x.board && x.task ? (x.both ? words.current.t('s.what.both') : taskName(x.board, x.task)) : '', file?.name ?? '', now.current.drive?.chosen ?? ''].filter(Boolean).join(', '); };
  const progress = (client: Client): Record<string, unknown> => {
    const h = now.current;
    const tt = words.current.t;
    const why = (code: ErrorCode) => explain(code, words.current.lang);
    const own = done.current.get(client.id);
    if (own?.covered && Date.now() - own.covered < COVERED_MS) return own.view;
    const q = asked.current;
    if (q && (q.phase === 'ask' || h.run?.confirm)) {
      return { state: 'waiting_for_person', yours: q.client.id === client.id, on_the_screen: tt('ai.see.ask'), ...(h.run?.confirm ? { board_read: boardRead(h.run.confirm) } : {}), change_key: 'ask' };
    }
    if (loading.current) return { state: 'downloading', yours: loading.current.client.id === client.id, percent: loading.current.percent, change_key: 'dl' };
    const r = h.run;
    if (!r && changing.current) return { ...changeView(), change_key: `change${needNow()?.id}` };
    if (!r) {
      if (starting.current) return { state: 'running', stages: [], change_key: 'run' };
      const o = last.current;
      const need = helping || h.toolsOpen ? needNow() : null;
      if (h.toolsOpen && need) return { state: 'waiting_for_choice', ...needView(need), change_key: 'tools' };
      if (o?.state === 'kept') return { state: 'idle', ...why(o.code), chosen_now: asData('app', chosenNow(), 200), change_key: `kept:${chosenNow()}` };
      if (!o && need) return { state: 'waiting_for_choice', ...needView(need), change_key: `need:${need.id}:${chosenNow()}` };
      if (!o && helping && atConfirm()) return { state: 'waiting_for_choice', page: tt('s.step.confirm'), person_must: tt('af.confirm.text'), change_key: 'confirm' };
      if (!o) return { state: 'idle', ...(helping ? { chosen_now: asData('app', chosenNow(), 200), next: 'Nothing waits for the person in the app. Go on: plan_task again if something was chosen, else ask in the chat.' } : {}), change_key: `idle:${chosenNow()}` };
      return outcomeView(o);
    }
    const stages = r.stages.map((s) => ({ step: asData('app and chosen names', s.label, 200), ...(s.percent === null ? {} : { percent: s.percent }), ...(s.note ? { note: asData('app and board', s.note, 200) } : {}), ...(s.eta ? { time_left: s.eta } : {}) }));
    if (!r.result) {
      const at = r.stages.findIndex((s) => s.percent !== 100);
      if (r.confirm) return { state: 'waiting_for_person', yours: false, board_read: boardRead(r.confirm), stages, change_key: 'confirm' };
      if (q) return { state: 'preparing', yours: q.client.id === client.id, stages, note: tt('ai.preparing'), change_key: `prep${at}` };
      const cur = at < 0 ? null : r.stages[at];
      return { state: 'running', ...(h.aside ? { [h.aside.waits ? 'person_must' : 'note']: h.aside.text } : {}), job: asData('app and chosen names', r.title, 200),
        overall_percent: overall(r.stages), step_number: (at < 0 ? r.stages.length : at + 1), steps: r.stages.length, ...(cur?.eta ? { time_left: cur.eta } : {}), stages,
        ...once(client, 'running', { ...(h.aside?.free ? {} : { keep: tt('run.keep') }), ...(WIPES.includes(h.task ?? '') ? { to_stop: HINTS.stop } : {}) }), change_key: `run${at}${h.aside?.text ?? ''}` };
    }
    if (r.result.ok) return { state: 'succeeded', message: r.result.title, ...(r.result.text ? { checked: r.result.text } : {}), next: r.result.next ?? [], ...once(client, 'succeeded', h.task === 'windows' ? { good_to_know: HINTS.after_windows } : {}), change_key: 'ok' };
    const found = endedBy.current ?? codeOf(r.result.reason ?? r.result.title, r.result.detail);
    // The reason of a cable that was pulled does not always say so: "before anything was written" would be wrong.
    const code: ErrorCode = found === 'BOARD_GONE' && r.result.partly ? 'BOARD_GONE_PARTLY_WRITTEN' : found;
    return { state: code === 'REFUSED_BY_PERSON' ? 'refused' : code === 'REQUEST_ENDED' ? 'ended' : 'failed', ...why(code), message: asData('app and tools', r.result.title), ...(r.result.detail ? { detail: asData('tools', r.result.detail) } : {}),
      partly_written: !!r.result.partly, ...(code === 'REFUSED_BY_PERSON' || code === 'REQUEST_ENDED' ? {} : failedView(r)), change_key: 'failed' };
  };
  /** All steps as one number: a step without a percent counts as not begun, or as done when a later one has begun. */
  const overall = (stages: RunView['stages']): number => {
    if (!stages.length) return 0;
    const lastBegun = stages.reduce((n, s, i) => ((s.percent ?? 0) > 0 ? i : n), -1);
    return Math.floor(stages.reduce((n, s, i) => n + (s.percent ?? (i < lastBegun ? 100 : 0)), 0) / stages.length);
  };
  /** Where a job failed, its last lines, and what does not have to be chosen or fetched again. */
  const failedView = (r: RunView): Record<string, unknown> => {
    const h = now.current;
    const at = r.stages.findIndex((s) => s.percent !== 100);
    const s = at < 0 ? null : r.stages[at];
    return {
      ...(s ? { failed_at: { step: asData('app and chosen names', s.label, 200), step_number: at + 1, steps: r.stages.length, ...(s.percent === null ? {} : { percent: s.percent }) } } : {}),
      overall_percent: overall(r.stages),
      log_tail: dataLines('log', scrubLines(r.log.slice(-2 * TAIL_LINES)), TAIL_LINES).lines,
      kept: [...(h.file && !h.file.refuse ? [h.needsFile === 'factory' ? 'factory_file' : 'windows_file'] : []), 'downloads'],
    };
  };
  /** `more` the first time this client is told of this state, then nothing. The command line is one new program a call, and gets it each time. */
  const once = (client: Client, state: string, more: Record<string, unknown>): Record<string, unknown> => {
    if (client.role !== 'mcp') return more;
    if (told.current.get(client.id) === state) return {};
    told.current.set(client.id, state);
    return more;
  };
  /** The storage as the board reported it, for the window the page shows now. */
  const boardRead = (summary: object): Record<string, unknown> => {
    const s = summary as { capacity?: number | null; lost?: { partitions?: Array<{ name: string; bytes: number }> }; removed?: Array<{ name: string; bytes: number }>; fresh?: unknown };
    // Left out when the job does not tell: an empty list would say that there are none.
    const parts = s.lost?.partitions ?? s.removed;
    return { storage_bytes: s.capacity ?? null, ...(parts ? { partitions_there_now: parts.slice(0, 40).map((p) => ({ name: asData('board', p.name, 80), size: formatBytes(p.bytes) })) } : {}), ...(s.fresh ? { erases_everything: true } : {}) };
  };

  const files = (c: Choice): Array<() => Promise<Served | { error: string }>> => {
    const b = woaBoard(c.board)!;
    const h = now.current;
    return [
      ...(c.task === 'uefi' || c.task === 'uefi-keep' || c.task === 'usb-drive' || (h.usesFresh && (pageTask(c.task) === 'windows' || c.task === 'armbian')) ? [() => api.prepareFirmware(b.id)] : []),
      ...(pageTask(c.task) === 'windows' ? [() => api.prepareWinpe()] : []),
      ...(c.task === BOTH && h.both.image ? [() => api.prepareArmbian(b.id, now.current.both.image!)] : []),
      ...(c.task === 'armbian' && h.image ? [() => api.prepareArmbian(b.id, now.current.image!.id)] : []),
    ];
  };
  const download = (client: Client, c: Choice) => {
    const d: Download = { client, percent: 0, stop: false };
    loading.current = d;
    last.current = null;
    const over = (o: Outcome) => ended(o, client);
    const off = api.onProgress((p) => { d.percent = p.total > 0 ? Math.min(100, Math.floor((p.bytes * 100) / p.total)) : 0; });
    loadingDone.current = (async () => {
      try {
        for (const get of files(c)) {
          if (d.stop) break;
          const s = await get();
          if ('error' in s) { over(d.stop ? { state: 'ended', code: 'REQUEST_ENDED' } : { state: 'failed', code: codeOf(s.error) }); return; }
          // Only the cache was wanted; the job asks for the file again.
          await api.releaseServed(s.token);
        }
        const bad = d.stop ? null : await now.current.fetchMore();
        if (bad) { over(d.stop ? { state: 'ended', code: 'REQUEST_ENDED' } : { state: 'failed', code: codeOf(bad) }); return; }
        over(d.stop ? { state: 'ended', code: 'REQUEST_ENDED' } : { state: 'succeeded', title: words.current.t('ai.downloaded') });
      } catch (e) { over({ state: 'failed', code: codeOf(String((e as Error)?.message ?? e)) }); } finally { off(); loading.current = null; }
    })();
  };
  /** The person comes first: a download an assistant began ends before a job of theirs starts. */
  const makeWay = async () => {
    if (!loading.current) return;
    loading.current.stop = true;
    await api.cancel();
    await loadingDone.current;
  };

  const answer = async (req: PageRequest): Promise<PageAnswer> => {
    const h = now.current;
    const tt = words.current.t;
    switch (req.method) {
      case 'status': {
        const p = progress({ ...req.client, role: 'cli' });
        // The longer rules, once for each assistant: the instructions at the start are short, for clients that cut them.
        const first = req.client.role === 'mcp' && !guided.current.has(req.client.id);
        if (first) guided.current.add(req.client.id);
        const pc = await api.ai?.computer().catch(() => null);
        return yes({ app: `Maskrom Studio ${api.version}`, computer: pc?.words ?? api.platform,
          ...(pc ? { ...(pc.freeBytes === null ? {} : { free_space_gb: Math.floor(pc.freeBytes / 1e9) }), internet: pc.online, ...(pc.windowsOnArm ? { help: HINTS.windows_on_arm } : {}), ...(pc.freeBytes !== null && pc.freeBytes < LOW_SPACE ? { help_space: HINTS.low_space } : {}) } : {}), language: words.current.lang, simple_mode: h.mode === 'simple', connected: await connected(h.board, words.current.lang),
          ...(h.board ? { board_on_the_page: boardNames(h.board.name, words.current.lang) } : {}), activity: p.state, ...(first ? { guide: inLang(GUIDE_MORE, words.current.lang) } : {}) });
      }
      case 'boards': {
        const here = hereNow(h.releases);
        // What Armbian erases depends on the firmware there is for the board: the same answer as the plan and the page.
        const keeps = new Map(await Promise.all(SIMPLE_BOARDS.map(async (id) => [id, await h.keepsFirmware(woaBoard(id)!)] as const)));
        return yes({ boards: SIMPLE_BOARDS.map((id) => {
          const b = woaBoard(id)!;
          const all: AssistantTask[] = simpleTasks(b).flatMap((x): AssistantTask[] => (x === 'windows' && bothByAssistant(b, here) ? [x, BOTH] : [x]))
            .filter((x) => isShown(taskState(b, taskFacts(b, pageTask(x), keeps.get(id))!, here, x === BOTH)));
          return { id, name: boardNames(b.name, words.current.lang), chip: b.soc, looks: (HINTS.looks as Partial<Record<BoardId, string>>)[id], tasks: all.map((x) => {
            const f = taskFacts(b, pageTask(x), keeps.get(id))!;
            const w = x === BOTH ? { ...h.taskWords(b, 'windows'), name: tt('s.what.both'), what: HINTS.both } : h.taskWords(b, x, keeps.get(id));
            const may = taskState(b, f, here, x === BOTH);
            return { id: x, ...w, keeps: keepsOf(x, !!keeps.get(id)), open_on_this_computer: may.state === 'open', ...(may.state === 'open' ? {} : { why_not: offData(b, x === BOTH ? 'windows-armbian' : f.what, may, here) }), board_in_flashing_mode: !!f.fn, person_must_choose: [...f.needs, ...(x === BOTH ? ['default_system'] : [])], ...(h.notYet(b, pageTask(x)) ? { not_yet: h.notYet(b, pageTask(x)) } : {}) };
          }) };
        }), notes: HINTS.boards });
      }
      case 'steps': {
        const b = woaBoard(req.board as BoardId);
        if (!b || !SIMPLE_BOARDS.includes(b.id)) return no('UNKNOWN_BOARD');
        return yes({ board: boardNames(b.name, words.current.lang), ...h.steps(b.id), ...(b.maskromEntry === 'pads' ? { picture: tt('ai.steps.picture') } : {}),
          driver: tt('ai.steps.driver'),
          when_it_worked: `${tt('live.ready', { board: b.name, soc: b.soc })}${words.current.lang === 'en' ? '. ' : '。'}${tt('ai.steps.dark')}`,
          ...(b.id in HINTS.connection ? { help: HINTS.connection[b.id as keyof typeof HINTS.connection] } : {}) });
      }
      case 'releases': {
        const b = woaBoard(req.board as BoardId);
        if (!b || !SIMPLE_BOARDS.includes(b.id)) return no('UNKNOWN_BOARD');
        const r = h.releases;
        if (!r) return no('LISTS_NOT_LOADED');
        const other = r.boardUefi?.[b.id];
        const own = r.firmware?.boards[b.id];
        const armbian = simpleTasks(b).includes('armbian') ? await api.listArmbian(b.id) : null;
        const offers: ArmbianOffer[] = armbian && 'offers' in armbian ? armbian.offers : [];
        const best = simpleOffers(offers).recommended;
        const both = [...new Map(simpleBranches(offers).flatMap((br) => { const s = simpleOffers(offers, br); return [...s.desktops, ...(s.cli ? [s.cli] : [])]; }).map((o) => [o.id, o])).values()];
        return yes({
          firmware: b.otherUefi ? (other ? { project: other.project, version: asData('release name', other.tag, 80), file: asData('file name', other.file, 120), size: formatBytes(other.size) } : null)
            : r.firmware && own ? { project: 'edk2-rk3576', version: asData('release name', r.firmware.tier.label, 80), kind: r.firmware.tier.used, file: asData('file name', own.file, 120), size: formatBytes(own.size) } : null,
          windows_tools: r.winpe ? { project: 'woa-rockchip', version: asData('release name', r.winpe.tier.label, 80), kind: r.winpe.tier.used, size: formatBytes(r.winpe.size) } : null,
          windows_itself: tt('win.get.text'),
          windows_file: windowsFile(b, words.current.lang),
          armbian: both.map((o) => ({ id: o.id, desktop: o.desktop ? asData('Armbian index', o.variant, 40) : null, kernel: asData('Armbian index', `${o.kernel} (${o.branch})`, 60), download: formatBytes(o.size), recommended: o.id === best, ...(o.prerelease ? { prerelease: true } : {}) })),
          ...(armbian && 'error' in armbian ? { armbian_problem: explain(codeOf(armbian.error), words.current.lang) } : {}),
          ...(r.problems.length ? { problems: r.problems.slice(0, 10).map((p) => asData('release lists', p, 300)) } : {}),
        });
      }
      case 'drives': {
        const all = namedDrives((await api.listDrives(4e9)).targets);
        return yes({ drives: all.map((x) => ({ id: driveId(x), name: asData('drive name', x.description, 80), size_bytes: x.size, size: sizeWords(x.size), kind: x.kind === 'sd' ? 'sd_card' : 'usb_drive', ...(lettersOf(x).length ? { drive_letters: lettersOf(x) } : {}), in_use_by_the_desktop: x.mountpoints.length > 0 })),
          note: tt('ai.drives.note') });
      }
      case 'log': return yes({ ...dataLines('log', scrubLines((h.run?.log ?? lastLog.current).slice(-2 * MAX_LOG_LINES)), req.lines), ...(h.run ? {} : lastLog.current.length ? { of: 'the last job' } : {}) });
      case 'progress': {
        const p = progress(req.client);
        // While the board is waited for, what is on USB is part of the answer: a missing driver returns the wait at once.
        if (p.state !== 'waiting_for_choice' || !String(p.change_key).startsWith('need:connect:')) return yes(p);
        if (!usbSeen.current || Date.now() - usbSeen.current.at > USB_FRESH_MS) usbSeen.current = { at: Date.now(), view: await connected(h.board, words.current.lang) };
        const u = usbSeen.current.view;
        return yes({ ...p, connected: u, change_key: `${String(p.change_key)}:${String(u.state)}` });
      }
      case 'withdraw':
        if (changing.current && ownOf(changing.current.client, req.client)) { setChange(null); refused(); return yes({ withdrawn: true }); }
        // Also after the click there is nothing left to take back: a write that runs is the person's.
        if (!asked.current) return h.run && !h.run.result ? no('WRITE_GOES_ON') : yes({ withdrawn: false, note: tt('ai.withdraw.none') });
        if (!ownOf(asked.current.client, req.client)) return no('APP_BUSY');
        takeBack('REQUEST_ENDED');
        return yes({ withdrawn: true });
      case 'dropped':
        done.current.delete(req.client.id);
        told.current.delete(req.client.id);
        guided.current.delete(req.client.id);
        if (noted.current?.client.id === req.client.id) setNote(null);
        if (changing.current?.client.id === req.client.id) setChange(null);
        if (asked.current?.client.id === req.client.id) takeBack('REQUEST_ENDED');
        if (runOf.current?.id === req.client.id) runOf.current = null;
        if (loading.current?.client.id === req.client.id) await makeWay();
        return yes({});
      case 'plan': case 'download': case 'request': {
        while (!asked.current && now.current.run && !now.current.run.result && Date.now() - closing.current < 5000) await pause(50);
        setHelping(true);
        // Another plan, or the change the person just agreed to, is being put on the pages: that takes moments.
        for (const end = Date.now() + 15_000; planning.current && Date.now() < end;) await pause(50);
        const busy = busyWith();
        if (busy) return no('APP_BUSY', asData('app', busy));
        if (changing.current) return changing.current.client.id === req.client.id ? yes(changeView()) : no('APP_BUSY');
        if (req.method === 'request' && refusals.current >= REFUSALS) return no('REQUESTS_OFF');
        planning.current = true;
        told.current.delete(req.client.id);
        done.current.delete(req.client.id);
        for (const x of done.current.values()) x.covered ??= Date.now();
        try {
          if (req.method === 'plan') {
            last.current = null;
            // Their word in the chat undoes "Keep mine"; the limit of refusals in a row stays.
            if (req.again) kept.current.clear();
            const p = await makePlan(req.client, req.choice);
            if ('ok' in p) return p;
            lead();
            return yes({ ...p.view, ...(p.digest ? { digest: p.digest } : {}) });
          }
          const p = await same(req.client, req.choice, req.digest);
          if ('ok' in p) return p;
          if (now.current.run) return no('APP_BUSY');
          // The person stands before the Start button of the very same job: no second window over it.
          if (req.method === 'request' && atConfirm()) return yes({ state: 'waiting_for_choice', page: tt('s.step.confirm'), person_must: tt('af.confirm.text'), note: 'The same job is on the page Confirm. The person ticks the box and clicks Start there, or goes back; get_progress tells.' });
          if (req.method === 'download') { download(req.client, req.choice); return yes({ state: 'downloading' }); }
          const b = woaBoard(req.choice.board)!;
          if (now.current.usesBoard) { const bad = boardFault((await connected(b, words.current.lang)).state as string); if (bad) return no(bad); }
          last.current = null;
          endedBy.current = null;
          const first = !!p.drive;
          runOf.current = req.client;
          setAsk({ client: req.client, choice: req.choice, digest: p.digest, drive: p.drive, phase: first ? 'ask' : 'prepare' });
          if (first) api.ai?.attention(); else go();
          return yes({ state: first ? 'waiting_for_person' : 'preparing', on_the_screen: tt('ai.see.ask'), ...(first ? {} : { note: tt('ai.preparing') }) });
        } finally { planning.current = false; }
      }
      case 'message': {
        const key = JSON.stringify([req.client.id, req.text, req.answers]);
        let n = noted.current;
        if (!n || n.key !== key) {
          n = { client: req.client, text: req.text, answers: req.answers, key, outcome: null };
          setNote(n);
          // A mark on the taskbar or dock when the window is not in front; it never takes the focus.
          api.ai?.attention();
        }
        if (n.outcome === 'closed') return yes({ state: 'closed', note: 'The person closed the message without an answer.', change_key: 'closed' });
        if (n.outcome !== null) return yes({ state: 'answered', answer_number: n.outcome + 1, answer: n.answers[n.outcome], note: 'An answer is only what the person says to you. It allows and starts nothing.', change_key: `answered${n.outcome}` });
        const why = noteCovered();
        return yes(why ? { state: 'hidden', why, note: why === 'window_hidden' ? 'The window of the app is not in sight. It is marked on the taskbar or dock; the message is there when the person comes back.' : 'The person is at the Confirm page or a question of the app, where no message is shown. It comes back afterwards.', change_key: `hidden:${why}` }
          : { state: 'shown', change_key: 'shown' });
      }
      case 'show': {
        setHelping(true);
        // The repair page reads the board's storage and has jobs of its own: only the person opens it. Here it is named.
        if (req.step === 'repair') {
          return yes({ shown: null, where: `${tt('menu.help')} > ${tt('menu.help.repair')}`, person_must: tt('ai.repair.open', { menu: tt('menu.help'), item: tt('menu.help.repair') }),
            note: 'The person opens it and reads to you what it says; you cannot read that page. While it is open you can plan nothing.' });
        }
        if (h.mode !== 'simple') return no(h.mode ? 'ADVANCED_MODE' : 'APP_NOT_READY');
        const busy = busyWith() ?? (changing.current ? 'A question is open.' : atConfirm() ? 'The person is on the page Confirm. They go back or start there themselves.' : dialogOpen() ? 'A window of the app is open.' : null);
        if (busy || h.run) return no('APP_BUSY', asData('app', busy ?? 'The result of the last job is shown.'));
        const want = STEPS[req.step];
        // Not further than the person's choices reach.
        const page = Math.min(want.page, h.ready ? 3 : h.board ? 2 : 1) as 1 | 2 | 3;
        h.goTo(page);
        led.current = '';
        await pause(100);
        const need = needNow();
        return yes({ shown: tt(['s.step.board', 's.step.what', 's.step.ready'][page - 1]), ...(page < want.page ? { not_yet: tt(want.name) } : {}), ...(need ? needView(need) : {}) });
      }
      default: return no('UNKNOWN_TOOL');
    }
  };
  const answerRef = useRef(answer);
  answerRef.current = answer;

  /** When a run was told to end: the next plan waits a moment for it instead of being called busy. */
  const closing = useRef(0);
  const sayNo = () => { closing.current = Date.now(); now.current.answer(false); };
  const refused = () => { refusals.current++; if (refusals.current >= REFUSALS) setOff(true); };
  /** Ends a request the person has not answered: taken back, its client gone, no answer, or the board gone. Nothing was written. */
  const takeBack = (code: ErrorCode) => {
    const q = asked.current;
    if (!q) return;
    // A window that came and went is one more the person had to look at: it counts like a refusal.
    if (code === 'REQUEST_ENDED' && (q.phase === 'ask' || now.current.run?.confirm)) refused();
    if (q.phase === 'ask') { setAsk(null); ended({ state: 'ended', code }); return; }
    endedBy.current = code;
    if (now.current.run?.confirm) { setAsk(null); sayNo(); return; }
    // Between two steps there may be nothing to cancel yet: the question is then answered with no when it comes (below).
    setAsk({ ...q, phase: 'over' });
    closing.current = Date.now();
    now.current.endBeforeWriting();
  };
  const question = !!ask && ask.phase !== 'ask' && !!host.run?.confirm;
  useEffect(() => {
    if (host.run?.result && runOf.current) {
      done.current.set(runOf.current.id, { view: progress(runOf.current), covered: null });
      runOf.current = null;
    }
    if (host.run?.result?.ok && host.task === 'uefi' && host.board) hasFirmware.current.add(host.board.id);
    if (host.run) starting.current = false; else if (!asked.current) endedBy.current = null;
    const q = asked.current;
    if (!q || q.phase === 'ask') return;
    if (host.run?.result) setAsk(null);
    else if (question && q.phase === 'over') { setAsk(null); sayNo(); } else if (question) api.ai?.attention();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host.run, question]);
  // The board the window speaks of must stay connected: another one plugged in later is not it.
  useEffect(() => {
    if (!question) return undefined;
    let gone = 0;
    const id = setInterval(() => {
      rockchipDevices().then((d) => { gone = d.length === 1 ? 0 : gone + 1; if (gone >= 2) takeBack('BOARD_GONE'); }, () => {});
    }, 1500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question]);

  useEffect(() => {
    if (!api.ai) return undefined;
    const ai = api.ai;
    ai.state().then(setState).catch(() => {});
    const offs = [ai.onState(setState), ai.onRequest((n, req) => {
      answerRef.current(req).catch((e: unknown) => no('INTERNAL_ERROR', asData('app', String((e as Error)?.message ?? e), 300))).then((a) => ai.reply(n, a));
    })];
    return () => offs.forEach((f) => f());
  }, []);
  useEffect(() => { api.ai?.setLang(lang); }, [lang]);
  // A window nobody answered does not wait for ever.
  const shown = !!ask && (ask.phase === 'ask' || (ask.phase === 'prepare' && question));
  useEffect(() => {
    if (!shown) return undefined;
    const id = setTimeout(() => takeBack('REQUEST_ENDED'), ASK_MINUTES * 60_000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  /** Called by the click in AskWindow only. A card is looked at once more: it may have been changed while the window was open. */
  const personStarts = async () => {
    const a = asked.current;
    if (!a || a.phase === 'over') return;
    const h = now.current;
    if (a.phase === 'prepare') {
      if (!h.run?.confirm) return;
      refusals.current = 0;
      // From here on it is the person's job: what the assistant does or whether it is still there changes nothing.
      setAsk(null);
      h.answer(true);
      return;
    }
    let bad: ErrorCode | null = h.run ? 'APP_BUSY' : digestOf(JSON.stringify([a.choice, h.rows, h.file, h.erases])) === a.digest ? null : 'PLAN_CHANGED';
    if (!bad && a.drive && !(await api.listDrives(0)).targets.some((x) => driveId(x) === driveId(a.drive!))) bad = 'DRIVE_GONE';
    if (asked.current !== a) return;
    setAsk(null);
    if (bad) { ended({ state: 'failed', code: bad }); return; }
    refusals.current = 0;
    go();
  };
  const personRefuses = () => {
    const a = asked.current;
    if (!a) return;
    refused();
    setAsk(null);
    if (a.phase === 'ask') ended({ state: 'refused', code: 'REFUSED_BY_PERSON' }); else sayNo();
  };

  // What the bar says is looked at again while something could change without the pages knowing: the board on USB, a window that was closed.
  const on = !!state?.on && !!state.clients.length;
  const [, again] = useState(0);
  const watch = on && helping && !host.run;
  useEffect(() => {
    if (!on) { setHelping(false); setChange(null); led.current = ''; kept.current.clear(); }
  }, [on]);
  useEffect(() => {
    if (!watch) return undefined;
    let live = true;
    const id = setInterval(() => {
      again((n) => n + 1);
      if (now.current.usesBoard && now.current.board) connected(now.current.board, words.current.lang).then((x) => { if (live) setUsb(x.state as string); }, () => {});
    }, 1000);
    return () => { live = false; clearInterval(id); };
  }, [watch]);
  const need = on && (helping || host.toolsOpen) ? needNow() : null;
  const name = quoted();
  const guide: Guide = { need, say: t(host.run ? (host.run.result ? 'af.done' : ask ? 'af.prepare' : 'af.run') : loading.current ? 'af.download' : host.page === 4 && host.mode === 'simple' ? 'af.confirm.text' : !helping ? 'af.idle' : planning.current ? 'af.working' : 'af.ready', { name }) };
  const step = need && need.id in STEPS ? need.id as StepId : null;
  useMark(step, `${step}:${host.page}`);
  const asksChange = need?.id === 'change' && !!change;
  useEffect(() => { if (asksChange) api.ai?.attention(); }, [asksChange]);

  const element = (
    <>
      <AssistantBanner state={state} off={off} guide={guide} onAllow={() => { refusals.current = 0; kept.current.clear(); setOff(false); }} />
      {said && said.outcome === null && !asksChange && !ask && !host.run?.confirm && !(host.mode === 'simple' && !host.run && host.page === 4)
        && <AssistantMessage key={said.key} name={quoted([said.client])} text={said.text} answers={said.answers} onAnswer={(i) => setNote({ ...said, outcome: i })} onClose={() => setNote({ ...said, outcome: 'closed' })} />}
      <Leaving>{asksChange && <ChangeWindow key={`${lang}${change.key}`} name={quoted([change.client])} from={change.from} to={change.to} onYes={() => { void personChanges(true); }} onNo={() => { void personChanges(false); }} />}</Leaving>
      <Leaving>{ask && shown && host.facts && <ConfirmWindow key={lang} facts={host.facts} who={ask.client.name} onGo={() => { void personStarts(); }} onStop={personRefuses} />}</Leaving>
    </>
  );
  return { element, makeWay, asks: !!ask && ask.phase !== 'ask' };
}
