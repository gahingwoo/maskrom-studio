// The page's side of assistant control (docs/dev/ai-control.md): it answers
// the calls main/ai-server.ts lets through by using the page as a person
// would, with the page's own setters, checks and texts (App.tsx gives them
// as Host), and shows what an assistant asked for. A request may get files
// and read the board, as the page's own Start does; the first write waits
// for one thing only, the click handler of AskWindow. Texts from an
// assistant are never shown; its name is, as what it calls itself.
import { useEffect, useRef, useState } from 'react';
import {
  Alert, AlertActionLink, Button, Checkbox, Content, DescriptionList, DescriptionListDescription, DescriptionListGroup, DescriptionListTerm, ExpandableSection,
  FormGroup, FormHelperText, FormSection, HelperText, HelperTextItem, List, ListItem, Modal, ModalBody, ModalFooter, ModalHeader, PageSection, Stack, Switch,
} from '@patternfly/react-core';
import { digestOf, chipBoards, driveId, namedDrives, openHere, taskFacts } from '../ai/board-tasks';
import { codeOf, explain, type ErrorCode } from '../ai/codes';
import { HINTS } from '../ai/guide';
import { asData, cleanText, type Choice, type Data } from '../ai/protocol';
import type { AiState, Client, PageAnswer, PageRequest } from '../main/ai-server';
import { simpleOffers } from '../woa/armbian-restore';
import type { ArmbianOffer } from '../woa/armbian-restore';
import { woaBoard, type BoardId, type WoaBoard } from '../woa/boards';
import { SIMPLE_BOARDS, simpleTasks, type SimpleTask } from '../woa/simple-mode';
import { formatBytes } from '../shared/format';
import type { ClientEntry } from '../main/ai-clients';
import type { AiInfo, ArmbianChoice, Releases, Served } from '../shared/ipc';
import { BUILT_IN_GATE } from '../shared/maskrom-host';
import { ROCKCHIP_VID } from '../shared/maskrom-detect';
import type { Target } from '../shared/targets';
import { sourceFits, WINDOWS_SOURCES } from '../shared/windows-sources';
import { api, CopyBlock } from './common';
import { useI18n } from './i18n';

/** What the page is and can do right now; made anew on every render (App.tsx). */
export interface Host {
  mode: 'simple' | 'advanced' | null;
  releases: Releases | null;
  board: WoaBoard | null;
  task: string | null;
  /** A list, an image's facts or the firmware for an update is still on its way. */
  loading: boolean;
  /** Simple mode's own answers: everything chosen, and why Start would not go. */
  ready: boolean;
  why: string | null;
  /** A release list this choice needs is not there. */
  listMissing: boolean;
  /** The page has this choice already (a drive aside): nothing on it has to change. */
  shows(c: Choice): boolean;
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
  aside: { waits: boolean; text: string } | null;
  /** The job as chosen uses the board over MaskROM. */
  usesBoard: boolean;
  /** The file the person chose, why it is refused, or null. */
  file: { name: string; refuse: string | null } | null;
  imageIds: string[];
  image: ArmbianChoice | null;
  usesFresh: boolean;
  run: RunView | null;
  taskWords(b: WoaBoard, task: SimpleTask): { name: string; what: string; erases: string };
  steps(b: BoardId): { steps: string[]; cable: string };
  pickBoard(b: BoardId): void;
  pickTask(t: SimpleTask): void;
  pickImage(id: string): void;
  pickDrive(drives: Target[], device: string): void;
  /** Opens Simple mode at a page: 2 what to install, 3 connecting the board. */
  open(step: 2 | 3): void;
  /** What the page's own Start button does. */
  start(): void;
  leaveRun(): void;
  /** What the board said, for the question before the first write; null while there is no such question. */
  confirmFacts: React.ReactNode;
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
interface Request { client: Client; choice: Choice; digest: string; rows: Array<[string, string]>; erases: string; drive: Target | null; phase: 'ask' | 'prepare' | 'over' }
type Outcome = { state: 'refused' | 'ended' | 'failed'; code: ErrorCode } | { state: 'succeeded'; title: string };
interface Download { client: Client; percent: number; stop: boolean }

const PLAN_WAIT = 45_000;
/** So long after the person's last click or key on the wizard its choices are not changed. */
const PERSON_MS = 60_000;
const ASK_MINUTES = 10;
/** After this many refusals in a row the app takes no more requests until the person allows them again. */
const REFUSALS = 2;
/** Why a request cannot go on with what is on USB; null when the right chip is there, once. */
const boardFault = (state: string): ErrorCode | null => (({ none: 'NO_BOARD', several: 'SEVERAL_BOARDS', other_chip: 'WRONG_BOARD', unknown_chip: 'WRONG_BOARD', no_driver: 'NO_DRIVER', wrong_driver: 'NO_DRIVER' } as Record<string, ErrorCode>)[state] ?? null);
/** "E:", as Windows shows it to the person; elsewhere a place in the file system would tell the user's name. */
const lettersOf = (x: Target): string[] => x.mountpoints.flatMap((m) => /^([A-Za-z]:)\\?$/.exec(m)?.[1].toUpperCase() ?? []);
const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const no = (code: ErrorCode, details?: Data): PageAnswer => ({ ok: false, code, ...(details ? { details } : {}) });
const yes = (result: Record<string, unknown>): PageAnswer => ({ ok: true, result });

async function rockchipDevices(): Promise<Array<{ pid: number; service: string | null }>> {
  if (api.platform === 'win32') return (await api.maskromPnp().catch(() => [])).map((d) => ({ pid: d.productId, service: d.service }));
  const usb = (navigator as unknown as { usb?: { getDevices(): Promise<Array<{ vendorId: number; productId: number }>> } }).usb;
  return ((await usb?.getDevices()) ?? []).filter((d) => d.vendorId === ROCKCHIP_VID).map((d) => ({ pid: d.productId, service: null }));
}

/** What is on USB: the chip only, never the board. */
async function connected(chosen: WoaBoard | null): Promise<Record<string, unknown>> {
  const all = await rockchipDevices();
  if (all.length === 0) return { state: 'none', help: HINTS.connected.none };
  if (all.length > 1) return { state: 'several', count: all.length, help: HINTS.connected.several };
  const found = chipBoards(SIMPLE_BOARDS, all[0].pid);
  if (!found) return { state: 'unknown_chip', usb_product_id: all[0].pid.toString(16).padStart(4, '0') };
  const service = all[0].service;
  const state = service === '' ? 'no_driver' : service !== null && service.toLowerCase() !== 'rockusb' ? 'wrong_driver' : chosen && chosen.maskromPid !== all[0].pid ? 'other_chip' : 'ready';
  const help = state === 'ready' ? undefined : HINTS.connected[state];
  return { state, chip: found.chip, could_be: found.boards.map((b) => b.name), ...(help ? { help } : {}) };
}

/** Where the person gets a Windows file for this chip: the app's own list, the same as on its page. */
const windowsFile = (b: WoaBoard, lang: 'en' | 'zh-CN') => ({
  help: HINTS.windows_file, download_size: '5 GB',
  addresses: WINDOWS_SOURCES.filter((s) => sourceFits(s, b.soc)).map((s) => ({ address: s.url, name: s.title[lang], what: s.text[lang], recommended: !!s.recommended })),
});
/** The tasks that replace what the person had on the storage; the firmware updates do not. */
const WIPES = ['windows', 'armbian', 'uefi', 'factory'];
/** Below this the computer is told to be nearly full. */
const LOW_SPACE = 10e9;

export function useAssistant(host: Host) {
  const { t, lang } = useI18n();
  const now = useRef(host);
  now.current = host;
  const words = useRef({ t, lang });
  words.current = { t, lang };
  const [state, setState] = useState<AiState | null>(null);
  const [ask, setAskState] = useState<Request | null>(null);
  const asked = useRef<Request | null>(null);
  const setAsk = (a: Request | null) => { asked.current = a; setAskState(a); };
  const refusals = useRef(0);
  const [off, setOff] = useState(false);
  const last = useRef<Outcome | null>(null);
  const loading = useRef<Download | null>(null);
  const loadingDone = useRef<Promise<void>>(Promise.resolve());
  const planning = useRef(false);
  /** Boards that got their start-up firmware in this run of the app. */
  const hasFirmware = useRef(new Set<string>());
  /** The id of the drive last chosen for an assistant. */
  const picked = useRef<string | null>(null);
  /** The person's last click or key on the pages (not in a dialog or the bar above them). */
  const used = useRef(0);
  useEffect(() => {
    const note = (e: Event) => { if (e.isTrusted && (e.target as Element | null)?.closest?.('.pf-v6-c-wizard')) used.current = Date.now(); };
    for (const x of ['pointerdown', 'keydown', 'wheel']) document.addEventListener(x, note, { capture: true, passive: true });
    return () => { for (const x of ['pointerdown', 'keydown', 'wheel']) document.removeEventListener(x, note, { capture: true }); };
  }, []);
  const atConfirm = () => !!document.getElementById('s-confirm-page');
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

  const ended = (o: Outcome) => { last.current = o; };
  const isBusy = () => !!asked.current || starting.current || now.current.toolsOpen || planning.current || !!loading.current || (!!now.current.run && !now.current.run.result);

  /** Chooses on the page what a person would click, and waits until the page has settled. */
  const choose = async (c: Choice): Promise<{ drive: Target | null; moved: boolean } | PageAnswer> => {
    const h = () => now.current;
    if (h().mode !== 'simple') return no(h().mode ? 'ADVANCED_MODE' : 'APP_NOT_READY');
    const b = woaBoard(c.board);
    if (!b || !SIMPLE_BOARDS.includes(b.id)) return no('UNKNOWN_BOARD');
    const facts = taskFacts(b, c.task);
    if (!facts) return no('TASK_NOT_OFFERED');
    if (!openHere(b, facts, api.platform, api.rockusb ?? null, h().releases?.windowsGate ?? BUILT_IN_GATE)) return no('OFF_HERE');
    if (c.image !== undefined && c.task !== 'armbian') return no('BAD_ARGUMENTS', asData('app', 'image is for the task armbian only'));
    if (c.drive !== undefined && !facts.needs.includes('drive')) return no('BAD_ARGUMENTS', asData('app', 'this task does not write a drive of this computer'));
    // Never under the person's hands: with other choices on the page, only when nobody used it lately. The same choices need no change.
    const same = !h().run && h().shows(c) && (c.drive === undefined || (c.drive === picked.current && !!h().drive?.chosen));
    if (!same && (atConfirm() || Date.now() - used.current < PERSON_MS)) return no('APP_BUSY', asData('app', 'the person is using the pages'));
    if (!same) {
      if (h().run) { h().leaveRun(); await pause(50); }
      h().pickBoard(b.id);
      await pause(50);
      h().pickTask(c.task);
    }
    // The effects of the choice (lists, the image, the firmware for an update) begin after the render.
    await pause(300);
    const settled = async () => { const end = Date.now() + PLAN_WAIT; while (h().loading && Date.now() < end) await pause(100); return !h().loading; };
    if (!await settled() || h().listMissing) return no('LISTS_NOT_LOADED');
    if (c.task === 'armbian') {
      const id = c.image ?? h().imageIds[0];
      if (!id) return no('LISTS_NOT_LOADED');
      if (!h().imageIds.includes(id)) return no('UNKNOWN_IMAGE');
      if (!same || c.image !== undefined) h().pickImage(id);
      await pause(300);
      if (!await settled()) return no('LISTS_NOT_LOADED');
    }
    let drive: Target | null = null;
    if (c.drive !== undefined) {
      const all = (await api.listDrives(h().drive?.min ?? 0)).targets;
      drive = namedDrives(all).find((x) => driveId(x) === c.drive) ?? null;
      if (!drive) return no(all.some((x) => driveId(x) === c.drive) ? 'STORAGE_TOO_SMALL' : 'DRIVE_GONE');
      const least = c.task === 'armbian' ? h().image?.minBytes : h().minDrive;
      if (least && drive.size < least) return no('STORAGE_TOO_SMALL');
      h().pickDrive(all.filter((x) => !x.disabled), drive.device);
      picked.current = c.drive;
      await pause(100);
    }
    return { drive, moved: !same };
  };

  /** Room the app needs for its own downloads, at most: what is there already is not taken off. The Windows file is not copied. */
  const spaceNeeded = (c: Choice): number | null => {
    const { releases: r, image } = now.current;
    if (!r) return null;
    const fw = (r.boardUefi?.[c.board]?.size ?? r.firmware?.boards[c.board]?.size ?? 0) * 2;
    // The Windows tools are unpacked beside the download (about 560 MB); OpenSSH, Chrome and firmware files are about 200 MB.
    if (c.task === 'windows') return fw + (r.winpe?.size ?? 0) + 560e6 + 200e6 + (r.winpe?.drivers?.size ?? 0) + (r.winpe?.tools?.size ?? 0) + (r.charsiu?.size ?? 0);
    if (c.task === 'armbian') return image?.imageBytes ? fw + image.size + image.imageBytes : null;
    return c.task === 'factory' || c.task === 'factory-card' ? 0 : fw;
  };
  type Plan = { digest: string | null; drive: Target | null; moved: boolean; view: Record<string, unknown> };
  const makePlan = async (c: Choice): Promise<Plan | PageAnswer> => {
    const chosen = await choose(c);
    if ('ok' in chosen) return chosen;
    const h = now.current;
    const b = woaBoard(c.board)!;
    const facts = taskFacts(b, c.task)!;
    const tt = words.current.t;
    const missing = [
      ...(facts.needs.some((n) => n !== 'drive') && !h.file ? [{ what: c.task === 'windows' ? 'windows_file' : 'factory_file', how: tt(c.task === 'windows' ? 'ai.need.windows' : 'ai.need.factory'), ...(c.task === 'windows' ? windowsFile(b, words.current.lang) : {}) }] : []),
      ...(facts.needs.includes('drive') && !chosen.drive ? [{ what: 'drive', how: tt('ai.need.drive') }] : []),
    ];
    const blocked = h.file?.refuse ?? (!missing.length && (!h.ready || h.why) ? h.why ?? tt('ai.notReady') : null);
    const need = spaceNeeded(c);
    const free = (await api.ai?.computer().catch(() => null))?.freeBytes ?? null;
    const usb: Record<string, unknown> = h.usesBoard ? await connected(b) : { state: 'not_needed' };
    const wipes = !chosen.drive && WIPES.includes(c.task);
    const digest = missing.length || blocked ? null : digestOf(JSON.stringify([c, h.rows, h.file, h.erases]));
    return {
      digest, drive: chosen.drive, moved: chosen.moved,
      view: {
        board: b.name, task: h.taskWords(b, c.task).name,
        erases: asData('app and chosen names', h.erases),
        details: h.rows.map(([k, v]) => ({ what: k, value: asData('app and chosen names', v) })),
        storage: storageOf(b, facts.storage, chosen.drive),
        ...(b.otherUefi && c.task === 'windows' && !hasFirmware.current.has(b.id) ? { first: HINTS.two_rounds } : {}),
        ...(need ? { disk_space: { needed: formatBytes(need), ...(free === null ? {} : { free: formatBytes(free), enough: free > need, ...(free < need || free < LOW_SPACE ? { help: HINTS.low_space } : {}) }) } } : {}),
        ...(digest && wipes ? { good_to_know: HINTS.erase } : {}),
        ...(missing.length ? { missing } : {}),
        ...(blocked ? { blocked: { code: h.file?.refuse ? 'FILE_REFUSED' : codeOf(blocked) === 'FAILED' ? 'PLAN_BLOCKED' : codeOf(blocked), message: asData('app', blocked), ...(h.file?.refuse && c.task === 'windows' ? windowsFile(b, words.current.lang) : {}) } } : {}),
        connected: usb,
        next: digest && usb.state !== 'ready' && usb.state !== 'not_needed' ? 'Connect the board first (get_connection_steps, then get_status until it is ready). Then tell the person what is written and erased, and request_start.'
          : digest ? 'Tell the person what is written and erased, then request_start.' : 'Settle what is missing or blocked, then plan_task again.',
      },
    };
  };
  const storageOf = (b: WoaBoard, s: 'emmc' | 'spinor' | 'drive', drive: Target | null): Record<string, unknown> => (s === 'drive'
    ? { kind: 'card_or_drive', ...(drive ? { name: asData('drive name', drive.description, 80), size_bytes: drive.size, size: formatBytes(drive.size) } : {}) }
    : { kind: s === 'emmc' ? 'board_emmc' : 'board_spi_nor_flash', sizes_sold_gb: s === 'emmc' ? b.emmc?.sizesGB ?? [] : [], note: words.current.t('ai.storage.later') });

  const same = async (c: Choice, digest: string): Promise<Plan & { digest: string } | PageAnswer> => {
    const p = await makePlan(c);
    if ('ok' in p) return p;
    return p.digest === digest ? p as Plan & { digest: string } : no('PLAN_CHANGED');
  };

  const progress = (client: Client): Record<string, unknown> => {
    const h = now.current;
    const tt = words.current.t;
    const why = (code: ErrorCode) => explain(code, words.current.lang);
    const q = asked.current;
    if (q && (q.phase === 'ask' || h.run?.confirm)) {
      return { state: 'waiting_for_person', yours: q.client.id === client.id, on_the_screen: tt('ai.see.ask'), ...(h.run?.confirm ? { board_read: boardRead(h.run.confirm) } : {}), change_key: 'ask' };
    }
    if (loading.current) return { state: 'downloading', yours: loading.current.client.id === client.id, percent: loading.current.percent, change_key: 'dl' };
    const r = h.run;
    if (!r) {
      if (starting.current) return { state: 'running', stages: [], change_key: 'run' };
      const o = last.current;
      if (!o) return { state: 'idle', change_key: 'idle' };
      return o.state === 'succeeded' ? { state: o.state, message: o.title, change_key: 'done' } : { state: o.state, ...why(o.code), change_key: o.state };
    }
    const stages = r.stages.map((s) => ({ step: asData('app and chosen names', s.label, 200), ...(s.percent === null ? {} : { percent: s.percent }), ...(s.note ? { note: asData('app and board', s.note, 200) } : {}), ...(s.eta ? { time_left: s.eta } : {}) }));
    if (!r.result) {
      const at = r.stages.findIndex((s) => s.percent !== 100);
      if (r.confirm) return { state: 'waiting_for_person', yours: false, board_read: boardRead(r.confirm), stages, change_key: 'confirm' };
      if (q) return { state: 'preparing', yours: q.client.id === client.id, stages, note: tt('ai.preparing'), change_key: `prep${at}` };
      return { state: 'running', ...(h.aside ? { [h.aside.waits ? 'person_must' : 'note']: h.aside.text } : {}), job: asData('app and chosen names', r.title, 200), stages, keep: tt('run.keep'), ...(WIPES.includes(h.task ?? '') ? { to_stop: HINTS.stop } : {}), change_key: `run${at}${h.aside?.text ?? ''}` };
    }
    if (r.result.ok) return { state: 'succeeded', message: r.result.title, ...(r.result.text ? { checked: r.result.text } : {}), next: r.result.next ?? [], ...(h.task === 'windows' ? { good_to_know: HINTS.after_windows } : {}), change_key: 'ok' };
    const code = endedBy.current ?? codeOf(r.result.reason ?? r.result.title, r.result.detail);
    return { state: code === 'REFUSED_BY_PERSON' ? 'refused' : code === 'REQUEST_ENDED' ? 'ended' : 'failed', ...why(code), message: asData('app and tools', r.result.title), ...(r.result.detail ? { detail: asData('tools', r.result.detail) } : {}),
      partly_written: !!r.result.partly, change_key: 'failed' };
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
      ...(c.task === 'uefi' || c.task === 'uefi-keep' || (h.usesFresh && (c.task === 'windows' || c.task === 'armbian')) ? [() => api.prepareFirmware(b.id)] : []),
      ...(c.task === 'windows' ? [() => api.prepareWinpe()] : []),
      ...(c.task === 'armbian' && h.image ? [() => api.prepareArmbian(b.id, now.current.image!.id)] : []),
    ];
  };
  const download = (client: Client, c: Choice) => {
    const d: Download = { client, percent: 0, stop: false };
    loading.current = d;
    last.current = null;
    const off = api.onProgress((p) => { d.percent = p.total > 0 ? Math.min(100, Math.floor((p.bytes * 100) / p.total)) : 0; });
    loadingDone.current = (async () => {
      try {
        for (const get of files(c)) {
          if (d.stop) break;
          const s = await get();
          if ('error' in s) { ended(d.stop ? { state: 'ended', code: 'REQUEST_ENDED' } : { state: 'failed', code: codeOf(s.error) }); return; }
          // Only the cache was wanted; the job asks for the file again.
          await api.releaseServed(s.token);
        }
        ended(d.stop ? { state: 'ended', code: 'REQUEST_ENDED' } : { state: 'succeeded', title: words.current.t('ai.downloaded') });
      } catch (e) { ended({ state: 'failed', code: codeOf(String((e as Error)?.message ?? e)) }); } finally { off(); loading.current = null; }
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
        const p = progress(req.client);
        const pc = await api.ai?.computer().catch(() => null);
        return yes({ app: `Maskrom Studio ${api.version}`, computer: pc?.words ?? api.platform,
          ...(pc ? { ...(pc.freeBytes === null ? {} : { free_space_gb: Math.floor(pc.freeBytes / 1e9) }), internet: pc.online, ...(pc.windowsOnArm ? { help: HINTS.windows_on_arm } : {}), ...(pc.freeBytes !== null && pc.freeBytes < LOW_SPACE ? { help_space: HINTS.low_space } : {}) } : {}), language: words.current.lang, simple_mode: h.mode === 'simple', connected: await connected(h.board),
          ...(h.board ? { board_on_the_page: h.board.name } : {}), activity: p.state });
      }
      case 'boards': {
        const gate = h.releases?.windowsGate ?? BUILT_IN_GATE;
        return yes({ boards: SIMPLE_BOARDS.map((id) => {
          const b = woaBoard(id)!;
          return { id, name: b.name, chip: b.soc, looks: HINTS.looks[id], tasks: simpleTasks(b).map((x) => {
            const f = taskFacts(b, x)!;
            return { id: x, ...h.taskWords(b, x), open_on_this_computer: openHere(b, f, api.platform, api.rockusb ?? null, gate), board_in_flashing_mode: !!f.fn, person_must_choose: f.needs };
          }) };
        }), notes: HINTS.boards });
      }
      case 'steps': {
        const b = woaBoard(req.board as BoardId);
        if (!b || !SIMPLE_BOARDS.includes(b.id)) return no('UNKNOWN_BOARD');
        return yes({ board: b.name, ...h.steps(b.id), ...(b.maskromEntry === 'pads' ? { picture: tt('ai.steps.picture') } : {}),
          driver: tt(api.platform === 'win32' ? 'noboard.windows' : api.platform === 'linux' ? 'ai.steps.linux' : 'drivers.mac'),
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
        const both = [...new Map((['vendor', 'edge'] as const).flatMap((br) => { const s = simpleOffers(offers, br); return [...s.desktops, ...(s.cli ? [s.cli] : [])]; }).map((o) => [o.id, o])).values()];
        return yes({
          firmware: b.otherUefi ? (other ? { project: other.project, version: asData('release name', other.tag, 80), file: asData('file name', other.file, 120), size: formatBytes(other.size) } : null)
            : r.firmware && own ? { project: 'edk2-rk3576', version: asData('release name', r.firmware.tier.label, 80), kind: r.firmware.tier.used, file: asData('file name', own.file, 120), size: formatBytes(own.size) } : null,
          windows_tools: r.winpe ? { project: 'woa-rockchip', version: asData('release name', r.winpe.tier.label, 80), kind: r.winpe.tier.used, size: formatBytes(r.winpe.size) } : null,
          windows_itself: tt('win.get.text'),
          windows_file: windowsFile(b, words.current.lang),
          armbian: both.map((o) => ({ id: o.id, desktop: o.desktop ? asData('Armbian index', o.variant, 40) : null, kernel: asData('Armbian index', `${o.kernel} (${o.branch})`, 60), download: formatBytes(o.size), recommended: o.id === best })),
          ...(armbian && 'error' in armbian ? { armbian_problem: explain(codeOf(armbian.error), words.current.lang) } : {}),
          ...(r.problems.length ? { problems: r.problems.slice(0, 10).map((p) => asData('release lists', p, 300)) } : {}),
        });
      }
      case 'drives': {
        const all = namedDrives((await api.listDrives(4e9)).targets);
        return yes({ drives: all.map((x) => ({ id: driveId(x), name: asData('drive name', x.description, 80), size_bytes: x.size, size: formatBytes(x.size), kind: x.kind === 'sd' ? 'sd_card' : 'usb_drive', ...(lettersOf(x).length ? { drive_letters: lettersOf(x) } : {}), in_use_by_the_desktop: x.mountpoints.length > 0 })),
          note: tt('ai.drives.note') });
      }
      case 'log': return yes({ lines: (h.run?.log ?? []).slice(-req.lines).map((l) => asData('log', l, 400)) });
      case 'progress': return yes(progress(req.client));
      case 'withdraw':
        // Also after the click there is nothing left to take back: a write that runs is the person's.
        if (!asked.current) return h.run && !h.run.result ? no('WRITE_GOES_ON') : yes({ withdrawn: false, note: tt('ai.withdraw.none') });
        if (asked.current.client.id !== req.client.id) return no('APP_BUSY');
        takeBack('REQUEST_ENDED');
        return yes({ withdrawn: true });
      case 'dropped':
        if (asked.current?.client.id === req.client.id) takeBack('REQUEST_ENDED');
        if (loading.current?.client.id === req.client.id) await makeWay();
        return yes({});
      case 'plan': case 'download': case 'request': {
        while (!asked.current && now.current.run && !now.current.run.result && Date.now() - closing.current < 5000) await pause(50);
        if (isBusy()) return no('APP_BUSY');
        if (req.method === 'request' && refusals.current >= REFUSALS) return no('REQUESTS_OFF');
        // Reading the board takes the place of the page the person is about to press Start on.
        if (req.method === 'request' && atConfirm()) return no('APP_BUSY', asData('app', 'the person is using the pages'));
        planning.current = true;
        try {
          if (req.method === 'plan') {
            const p = await makePlan(req.choice);
            if ('ok' in p) return p;
            // The page a person needs next: the one with the file button, or the one that shows how to connect the board.
            if (p.moved) now.current.open(p.digest ? 3 : 2);
            return yes({ ...p.view, ...(p.digest ? { digest: p.digest } : {}) });
          }
          const p = await same(req.choice, req.digest);
          if ('ok' in p) return p;
          if (now.current.run) return no('APP_BUSY');
          if (req.method === 'download') { download(req.client, req.choice); return yes({ state: 'downloading' }); }
          const b = woaBoard(req.choice.board)!;
          if (now.current.usesBoard) { const bad = boardFault((await connected(b)).state as string); if (bad) return no(bad); }
          last.current = null;
          endedBy.current = null;
          const first = !!p.drive;
          setAsk({ client: req.client, choice: req.choice, digest: p.digest, rows: now.current.rows, erases: now.current.erases, drive: p.drive, phase: first ? 'ask' : 'prepare' });
          if (first) api.ai?.attention(); else go();
          return yes({ state: first ? 'waiting_for_person' : 'preparing', on_the_screen: tt('ai.see.ask'), ...(first ? {} : { note: tt('ai.preparing') }) });
        } finally { planning.current = false; }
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
      answerRef.current(req).catch((e: unknown) => no('APP_NOT_READY', asData('app', String((e as Error)?.message ?? e), 300))).then((a) => ai.reply(n, a));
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

  const element = (
    <>
      <AssistantBanner state={state} off={off} onAllow={() => { refusals.current = 0; setOff(false); }} />
      {ask && shown && <AskWindow key={lang} ask={ask} read={question ? (host.run!.confirm as { capacity?: number | null }).capacity ?? null : null} facts={question ? host.confirmFacts : null} fresh={question && !!(host.run!.confirm as { fresh?: unknown }).fresh} onStart={personStarts} onRefuse={personRefuses} />}
    </>
  );
  return { element, makeWay, asks: !!ask && ask.phase !== 'ask' };
}

/** The app's own window for what an assistant prepared. Every text is the app's; the assistant's name is given as its claim. */
function AskWindow({ ask, read, facts: said, fresh, onStart, onRefuse }: { ask: Request; read: number | null; facts: React.ReactNode; /** The board has no firmware to update: all of it is written anew, and `facts` says so in red. */ fresh: boolean; onStart: () => Promise<void>; onRefuse: () => void }) {
  const { t } = useI18n();
  const [ticked, setTicked] = useState(false);
  const [going, setGoing] = useState(false);
  // Time to read, and a click or Enter meant for something else must not land here as the window opens.
  const [armed, setArmed] = useState(false);
  const refuse = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { const id = setTimeout(() => setArmed(true), 2000); return () => clearTimeout(id); }, []);
  useEffect(() => { const id = setTimeout(() => refuse.current?.focus(), 100); return () => clearTimeout(id); }, []);
  const b = woaBoard(ask.choice.board)!;
  const facts = taskFacts(b, ask.choice.task)!;
  const storage = ask.drive
    ? t('ai.ask.storage.drive', { name: cleanText(ask.drive.description, 80), size: `${formatBytes(ask.drive.size)}, ${ask.drive.size} B`, device: ask.drive.device })
    : t(read === null ? 'ai.ask.storage.unknown' : 'ai.ask.storage.board', { storage: t(facts.storage === 'spinor' ? 'storage.spinor' : 'storage.emmc'), board: b.name, size: read === null ? '' : `${formatBytes(read)}, ${read} B` });
  const rows: Array<[string, string]> = [[t('ai.ask.storage'), storage], ...ask.rows];
  // "If the board has this firmware ..." is settled once the board was read: then only what is true for it is said.
  const settled = !!said && (ask.choice.task === 'upgrade' || (ask.choice.task === 'uefi-keep' && !b.otherUefi));
  return (
    <Modal isOpen onClose={() => { if (armed) onRefuse(); }} variant="medium" aria-labelledby="ai-ask-title" id="ai-ask">
      <ModalHeader title={t('ai.ask.title')} labelId="ai-ask-title" titleIconVariant="warning" />
      <ModalBody>
        <Stack hasGutter>
          <Content component="p">{t('ai.ask.text')}</Content>
          {!(settled && fresh) && <Alert isInline variant="danger" title={t('ai.ask.erased')} id="ai-ask-erased">{settled ? t('ai.ask.fwOnly') : ask.erases}{ask.drive?.mountpoints.length ? ` ${t('ai.ask.mounted', { list: ask.drive.mountpoints.map((m) => cleanText(m, 80)).join(', ') })}` : ''}</Alert>}
          {said && <><Content component="h3">{t('ai.ask.read')}</Content>{said}</>}
          <DescriptionList isHorizontal>
            {rows.map(([k, v]) => <DescriptionListGroup key={k}><DescriptionListTerm>{k}</DescriptionListTerm><DescriptionListDescription>{v}</DescriptionListDescription></DescriptionListGroup>)}
          </DescriptionList>
          <Content component="p" className="muted" id="ai-ask-who">{t('ai.ask.who', { name: ask.client.name })}</Content>
          <Checkbox id="ai-ask-understood" label={t('ai.ask.tick')} isChecked={ticked} onChange={(_e, v) => setTicked(v)} />
        </Stack>
      </ModalBody>
      <ModalFooter>
        {/* isTrusted: a click made by a script in the page does not count. */}
        <Button id="ai-ask-start" variant="danger" isDisabled={!ticked || !armed || going} onClick={(e) => { if (!e.nativeEvent.isTrusted || going) return; setGoing(true); void onStart(); }}>{t('s.start')}</Button>
        <Button id="ai-ask-refuse" ref={refuse} variant="secondary" onClick={onRefuse}>{t('ai.ask.refuse')}</Button>
        <Button id="ai-ask-stop" variant="link" onClick={() => { onRefuse(); void api.ai?.set(false); }}>{t('ai.stop')}</Button>
      </ModalFooter>
    </Modal>
  );
}

/** The first call of a program in this run of the app: nothing answers it before the person allows it. */
function AllowClient({ ask }: { ask: { key: string; name: string } }) {
  const { t } = useI18n();
  // Not under a click that was meant for something else.
  const [armed, setArmed] = useState(false);
  useEffect(() => { const id = setTimeout(() => setArmed(true), 1000); return () => clearTimeout(id); }, []);
  const say = (yes: boolean) => (e: React.MouseEvent) => { if (e.nativeEvent.isTrusted) void api.ai?.allow(ask.key, yes); };
  return (
    <PageSection aria-label={t('ai.settings')} className="update-notice" id="ai-allow">
      <Alert isInline variant="warning" title={t('ai.allow.title', { name: ask.name })}
        actionLinks={<><AlertActionLink id="ai-allow-yes" isDisabled={!armed} onClick={say(true)}>{t('ai.allow.yes', { name: ask.name })}</AlertActionLink>
          <AlertActionLink id="ai-allow-no" onClick={say(false)}>{t('ai.allow.no')}</AlertActionLink></>}>
        {t('ai.allow.text')}
      </Alert>
    </PageSection>
  );
}

const Calls = ({ state }: { state: AiState }) => (state.calls.length === 0 ? null
  : <List isPlain className="ai-calls">{state.calls.slice(-30).reverse().map((c, i) => <ListItem key={`${c.time}-${i}`}>{`${c.time.slice(11, 19)} ${c.client}: ${c.tool} ${c.args === '{}' ? '' : c.args} ${c.outcome}`}</ListItem>)}</List>);

/** On every page while something is connected: who, what it did, and Stop. */
function AssistantBanner({ state, off, onAllow }: { state: AiState | null; off: boolean; onAllow: () => void }) {
  const { t } = useI18n();
  const [calls, setCalls] = useState(false);
  if (state?.on && state.asks) return <AllowClient key={state.asks.key} ask={state.asks} />;
  if (!state?.on || (!state.clients.length && !off)) return null;
  const names = [...new Set(state.clients.map((c) => c.name))].join(', ');
  return (
    <PageSection aria-label={t('ai.settings')} className="update-notice" id="ai-banner">
      <Alert isInline variant="info" title={state.clients.length ? t('ai.on', { names }) : t('ai.requests.off')}
        actionLinks={<><AlertActionLink id="ai-stop" onClick={() => { void api.ai?.set(false); }}>{t('ai.stop')}</AlertActionLink><AlertActionLink id="ai-calls" onClick={() => setCalls(!calls)}>{t('ai.calls')}</AlertActionLink>
          {off && <AlertActionLink id="ai-requests-on" onClick={onAllow}>{t('ai.requests.allow')}</AlertActionLink>}</>}>
        {t('ai.on.text')}{off && state.clients.length ? ` ${t('ai.requests.off')}` : ''}
        {calls && <Calls state={state} />}
      </Alert>
    </PageSection>
  );
}

/** The section in Settings: the switch, what to give the assistant, and where the command line is. */
export function AssistantSettings({ open }: { open: boolean }) {
  const { t } = useI18n();
  const [info, setInfo] = useState<AiInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [calls, setCalls] = useState(false);
  const [clients, setClients] = useState<ClientEntry[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [byHand, setByHand] = useState(false);
  const look = () => { api.ai?.clients().then(setClients).catch(() => {}); };
  useEffect(() => {
    if (!open || !api.ai) return undefined;
    const ai = api.ai;
    look();
    ai.state().then(setInfo).catch(() => {});
    return ai.onState((s) => setInfo((cur) => (cur ? { ...cur, ...s } : cur)));
  }, [open]);
  if (!api.ai || !info) return null;
  const set = async (on: boolean) => { setError(null); const r = await api.ai!.set(on); if ('error' in r) setError(r.error); else setInfo(r); };
  const { command, args, env, cli, commands } = info.launcher;
  const add = async (c: ClientEntry) => { setFailed(await api.ai!.addToClient(c.id) ? null : c.id); look(); };
  return (
    <FormSection title={t('ai.settings')} titleElement="h3">
      <FormGroup fieldId="set-ai" label={t('ai.settings.label')} hasNoPaddingTop>
        <Switch id="set-ai" label={t('ai.settings.switch')} isChecked={info.on} onChange={(_e, v) => { void set(v); }} />
        <FormHelperText><HelperText><HelperTextItem variant={error ? 'error' : 'default'}>{error ?? t('ai.settings.help')}</HelperTextItem></HelperText></FormHelperText>
      </FormGroup>
      {info.on && (
        <>
          <FormGroup fieldId="ai-clients" label={t('ai.settings.clients')} id="ai-clients" role="group">
            <Stack hasGutter>
              {clients.filter((c) => c.state !== 'absent').map((c) => (
                <div key={c.id}>
                  <Button id={`ai-add-${c.id}`} variant="secondary" isDisabled={c.state === 'added' || c.state === 'unreadable'} onClick={() => { void add(c); }}>
                    {t(c.state === 'added' ? 'ai.settings.added' : c.state === 'other' ? 'ai.settings.renew' : 'ai.settings.add', { name: c.name })}</Button>
                  <HelperText><HelperTextItem variant={failed === c.id || c.state === 'unreadable' ? 'error' : 'default'}>
                    {t(failed === c.id || c.state === 'unreadable' ? 'ai.settings.add.failed' : c.id === 'chatgpt' ? (c.state === 'added' ? 'ai.settings.chatgpt.added' : 'ai.settings.chatgpt') : c.id === 'cursor' && c.state !== 'added' ? 'ai.settings.cursor' : c.state === 'added' ? 'ai.settings.added.help' : 'ai.settings.add.help', { name: c.name })}</HelperTextItem></HelperText>
                </div>
              ))}
              {clients.length > 0 && clients.every((c) => c.state === 'absent') && <Content component="p">{t('ai.settings.none', { names: clients.map((c) => c.name).join(', ') })}</Content>}
              {commands.map((c) => (
                <div key={c.name}>
                  <Content component="p">{t('ai.settings.command', { name: c.name })}</Content>
                  <CopyBlock text={c.command} />
                </div>
              ))}
            </Stack>
          </FormGroup>
          <ExpandableSection id="ai-config" toggleText={t('ai.settings.config')} isExpanded={byHand} onToggle={(_e, v) => setByHand(v)}>
            <CopyBlock text={JSON.stringify({ mcpServers: { 'maskrom-studio': { command, args, env } } }, null, 2)} />
            <HelperText><HelperTextItem>{t('ai.settings.config.help')}</HelperTextItem></HelperText>
          </ExpandableSection>
          <FormGroup fieldId="ai-cli" label={t('ai.settings.cli')} hasNoPaddingTop>
            <Content component="p" className="selectable">{cli}</Content>
            <FormHelperText><HelperText><HelperTextItem>{t('ai.settings.cli.help')}</HelperTextItem></HelperText></FormHelperText>
          </FormGroup>
          {info.calls.length > 0 && <ExpandableSection toggleText={t('ai.calls')} isExpanded={calls} onToggle={(_e, v) => setCalls(v)}><Calls state={info} /></ExpandableSection>}
        </>
      )}
    </FormSection>
  );
}
