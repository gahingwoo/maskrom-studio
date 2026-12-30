// What the app can do, in one list, and whether it can be done for this board
// on this computer now. docs/dev/features.md says how to switch something.
//
//   offered = wired AND switched on
//
//   wired:       the code supports the board. Derived from its entry in woa/boards.ts, never listed a second time.
//   switched on: the built-in default, and over it what the release catalog says (catalog/features.json).
//
// Pages, the command line, the assistant and the main process ask feature() and nothing else.

import { boardUsb } from '../usbdisk/contract';
import { driveBoard } from '../usbdisk/drive';
import { armbianKeepOffered, armbianKeepsFirmware, armbianTargets } from '../woa/armbian-alone';
import { ARMBIAN_RESTORE } from '../woa/armbian-restore';
import { firmwareTargets, hasUefi, MORE_BOARDS, WOA_BOARDS, woaBoard, type BoardId, type WindowsTarget, type WoaBoard } from '../woa/boards';
import { BUILT_IN_GATE, MASKROM_FUNCTIONS, maskromOff, oneLine, WINDOWS_OPEN, windowsGate, type MaskromFunction, type TestMode, type WindowsGate } from './maskrom-host';
import { compareVersions } from './update';

interface Definition {
  /** As the page says it in a sentence, between quotation marks. */
  name: { en: string; 'zh-CN': string };
  /** Whether the code supports the board; 'app': the feature has nothing to do with the chosen board. */
  wired: 'app' | ((b: WoaBoard) => boolean);
  /**
   * In the app, but not for everybody yet: off and not mentioned until the catalog switches it on. 'all', or the boards
   * it is so for. What is not named here is on, except on Windows, where shared/maskrom-host.ts WINDOWS_OPEN says which.
   */
  unreleased?: 'all' | readonly BoardId[];
}
const def = (en: string, zh: string, wired: Definition['wired'], unreleased?: Definition['unreleased']): Definition => ({ name: { en, 'zh-CN': zh }, wired, ...(unreleased ? { unreleased } : {}) });
/** Windows on the boards of the group: not for everybody yet, on the eMMC or on a drive. */
const MORE: readonly BoardId[] = MORE_BOARDS.map((b) => b.id);
const onEmmc = (b: WoaBoard) => !!b.emmc && b.windowsTargets.includes('emmc');
const firmware = (id: string) => (b: WoaBoard) => firmwareTargets(b).some((x) => x.id === id);
const keepsArmbian = (b: WoaBoard) => armbianTargets(b).some((to) => armbianKeepOffered(b, to));

/** Every feature by its id. An id never changes and is never used again: catalogs that are out name it. */
export const FEATURES = {
  'windows-emmc': def('Install Windows', '安装 Windows', onEmmc, MORE),
  'windows-built': def('Windows built on this PC', '在这台电脑上装好 Windows', (b) => onEmmc(b) && hasUefi(b)),
  'windows-drive': def('Windows on a card or drive', '把 Windows 装到卡或硬盘', (b) => b.windowsTargets.some((x) => x !== 'emmc'), ['tspi4m', ...MORE]),
  'windows-armbian': def('Windows and Armbian together', '同时安装 Windows 和 Armbian', (b) => !!b.hybrid && !!ARMBIAN_RESTORE[b.id], ['tspi4m']),
  'add-armbian': def('Add Armbian beside Windows', '在 Windows 旁边加装 Armbian', (b) => b.hybrid === 'one-emmc' && armbianKeepsFirmware(b), ['tspi4m']),
  'winpe-stick': def('WinPE USB stick', 'WinPE U 盘', (b) => hasUefi(b) && !!b.emmc),
  firmware: def('Boot firmware, whole image', '启动固件，完整映像', firmware('uefi')),
  'firmware-keep': def('Boot firmware, the system stays', '启动固件，保留系统', firmware('uefi-keep')),
  upgrade: def('Update the boot firmware', '更新启动固件', (b) => b.firmwareStorage === 'emmc'),
  settings: def('UEFI settings', 'UEFI 设置', hasUefi),
  'firmware-card': def('Boot firmware on an SD card', '把启动固件写到 SD 卡', (b) => hasUefi(b) || !!b.more?.media.includes('sd')),
  armbian: def('Armbian over the whole eMMC', '用 Armbian 覆盖整个 eMMC', (b) => armbianTargets(b).includes('emmc')),
  'armbian-keep': def('Armbian with the UEFI firmware kept', '安装 Armbian 并保留 UEFI 固件', keepsArmbian),
  'armbian-card': def('Armbian on a card or drive', '把 Armbian 写到卡或硬盘', (b) => armbianTargets(b).includes('drive')),
  factory: def('Write an update.img', '刷入 update.img', (b) => !!b.emmc && (!!b.factoryPage || !!b.other)),
  'factory-card': def('Factory system on an SD card', '把出厂系统写到 SD 卡', (b) => armbianTargets(b).length > 0 && !!b.factoryCard),
  partitions: def('Partitions', '分区', (b) => !b.more),
  'usb-drive': def('Use the board as a USB drive', '把开发板当 U 盘用', (b) => driveBoard(b.id)),
  /** The faster way for Windows and Armbian; without it they go over MaskROM. */
  'usb-write': def('Writing over USB 3', '通过 USB 3 写入', (b) => boardUsb(b.id).on),
  /** Not a job but a state: maskrom-host.ts. */
  'loader-mode': def('Loader mode', 'Loader 模式', () => true),
  /** Skip the check of what was written, but for the first 32 MiB (shared/verify.ts). */
  'skip-check': def('Skip the check after writing', '跳过写入后的校验', 'app'),
  'repair-windows': def('Repair Windows on the board', '修复板子上的 Windows', 'app'),
  /** On the page of `repair-windows`; and an install leaves the package on the board. Boards that take another board's drivers have none of their own to update. */
  'repair-update-drivers': def('Update the drivers of the Windows on the board', '更新板子上 Windows 的驱动', (b) => !b.other && !b.driversFrom && b.windowsTargets.length > 0, 'all'),
  /** What the entries of woa/boards.ts OTHER_BOARDS have: `partitions` and `factory`. */
  'other-boards': def('Other Rockchip boards', '其他瑞芯微板子', 'app', 'all'),
  /** The group "More boards" (woa/more-boards.ts), by board: without it nothing else of these boards is there. They have `firmware`, `firmware-keep` and `firmware-card`. */
  'more-boards': def('More boards', '更多开发板', (b) => !!b.more, 'all'),
} satisfies Record<MaskromFunction, Definition> & Record<string, Definition>;

export type FeatureId = keyof typeof FEATURES;
export const FEATURE_IDS = Object.keys(FEATURES) as FeatureId[];
const DEFINITIONS: Record<FeatureId, Definition> = FEATURES;
const MASKROM: readonly string[] = MASKROM_FUNCTIONS;

export type Platform = 'windows' | 'macos' | 'linux';
export const PLATFORMS: readonly Platform[] = ['windows', 'macos', 'linux'];
/** Of node's process.platform. */
export const platformOf = (p: string): Platform => (p === 'win32' ? 'windows' : p === 'darwin' ? 'macos' : 'linux');

/** One entry of catalog/features.json that is for this version of the app. */
export interface FeatureRule {
  feature: FeatureId;
  /** null: all of them. */
  boards: readonly BoardId[] | null;
  platforms: readonly Platform[] | null;
  on: boolean;
  /** For the page, as plain text. */
  reason: { en: string; 'zh-CN': string } | null;
  /** The last version the entry is for: a later one has what is off here. */
  max: string | null;
  /** From a copy of an earlier start: it may lift what another entry closed, and opens nothing by itself. */
  saved?: true;
}
/** `windows`: catalog/windows-maskrom.json, which 0.5.0 and 0.5.1 read. `rules` goes first. */
export interface FeatureGate { rules: FeatureRule[]; windows: WindowsGate }
export const BUILT_IN_FEATURES: FeatureGate = { rules: [], windows: BUILT_IN_GATE };

/** What feature() has to know: job/types.ts World has it all. */
export interface Here {
  /** process.platform, as shown. */
  platform: string;
  /** Windows' way to a board; null on Windows on Arm, which has none, and on the other systems, which need none. */
  rockusb?: { test: TestMode } | null;
  gate?: FeatureGate | null;
}

export interface FeatureState {
  /**
   * - open: it can be done.
   * - closed: it is shown and says why not.
   * - hidden: not for everybody yet, so nothing mentions it.
   * - none: the board does not have it.
   */
  state: 'open' | 'closed' | 'hidden' | 'none';
  /** Why it is closed: the catalog said so, it was never opened on Windows, or Windows on Arm, which cannot reach a board. */
  by: 'catalog' | 'windows' | 'arm' | null;
  reason: { en: string; 'zh-CN': string } | null;
  /** What has it: this version and later ones (`already`), or only the ones after it. */
  works: { version: string; already: boolean } | null;
}
const state = (s: FeatureState['state'], more: Partial<FeatureState> = {}): FeatureState => ({ state: s, by: null, reason: null, works: null, ...more });

/** The one question: can this be done for this board, here and now? `board` is null for a feature of the app itself. */
export function feature(id: FeatureId, board: BoardId | null, here: Here): FeatureState {
  const d = DEFINITIONS[id], b = board ? woaBoard(board) : undefined;
  if (d.wired !== 'app' && (!b || !d.wired(b))) return state('none');
  if (b?.other && feature('other-boards', null, here).state !== 'open') return state('hidden');
  if (b?.more && id !== 'more-boards' && feature('more-boards', b.id, here).state !== 'open') return state('hidden');
  const gate = here.gate ?? BUILT_IN_FEATURES, on = platformOf(here.platform), test = here.rockusb?.test ?? null;
  const maskrom = MASKROM.includes(id) && b ? id as MaskromFunction : null;
  // Of the group's boards only what can be done here is there: they have no job that was promised.
  if (maskrom && on === 'windows' && !here.rockusb) return b?.more ? state('hidden') : state('closed', { by: 'arm' });
  // A test build and a developer's switch go before everything that is published.
  if (maskrom && on === 'windows' && test && !maskromOff(here.platform, maskrom, b!.id, test, BUILT_IN_GATE.open)) return state('open');
  const secret = d.unreleased === 'all' || (!!b && !!d.unreleased?.includes(b.id));
  const mine = gate.rules.filter((r) => r.feature === id && (r.boards === null || (!!b && r.boards.includes(b.id))) && (r.platforms === null || r.platforms.includes(on)));
  const off = mine.find((r) => !r.on);
  if (off) return secret ? state('hidden') : state('closed', { by: 'catalog', reason: off.reason, works: off.max ? { version: off.max, already: false } : null });
  if (mine.some((r) => !r.saved)) return state('open');
  if (maskrom && on === 'windows') {
    const closed = mine.length ? undefined : gate.windows.closed.find((x) => x.fn === maskrom && x.board === b!.id);
    if (closed) return secret ? state('hidden') : state('closed', { by: 'catalog', reason: closed.reason, works: closed.fixedIn ? { version: closed.fixedIn, already: true } : null });
    if ((mine.length ? WINDOWS_OPEN : gate.windows.open)[maskrom].includes(b!.id)) return state('open');
    return secret || b?.more ? state('hidden') : state('closed', { by: 'windows' });
  }
  return state(secret ? 'hidden' : 'open');
}
/** It is there for the person, open or with the reason why not. */
export const shown = (s: FeatureState): boolean => s.state === 'open' || s.state === 'closed';
/** Where Windows can go on the board, without the places that are not for everybody yet. */
export const windowsPlaces = (b: WoaBoard, here: Here): WindowsTarget[] => b.windowsTargets.filter((x) => shown(feature(x === 'emmc' ? 'windows-emmc' : 'windows-drive', b.id, here)));

// --- the catalog -----------------------------------------------------------------------

const isFeature = (x: unknown): x is FeatureId => typeof x === 'string' && Object.hasOwn(FEATURES, x);
const isBoard = (x: unknown): x is BoardId => typeof x === 'string' && !!woaBoard(x);
const isPlatform = (x: unknown): x is Platform => (PLATFORMS as readonly unknown[]).includes(x);
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const KEYS = ['feature', 'boards', 'platforms', 'minVersion', 'maxVersion', 'on', 'reason'];
const MAX_RULES = 500;
const listOf = <T>(x: unknown, is: (y: unknown) => y is T): T[] | null => (Array.isArray(x) && x.length > 0 ? x.filter(is) : null);

/** Everything about one entry that the app does not understand; with one of them the entry counts for nothing. */
function faults(e: unknown): string[] {
  if (!isObject(e)) return ['it is not an object'];
  const out: string[] = [], all = <T>(x: unknown, is: (y: unknown) => y is T) => Array.isArray(x) && x.length > 0 && x.every(is);
  for (const k of Object.keys(e)) if (!KEYS.includes(k)) out.push(`"${k}" is not known`);
  if (!isFeature(e.feature)) out.push(`no feature "${String(e.feature)}"`);
  if (e.boards !== 'all' && !all(e.boards, isBoard)) out.push('"boards" must be "all" or a list of boards');
  if (e.platforms !== undefined && !all(e.platforms, isPlatform)) out.push(`"platforms" must be a list of ${PLATFORMS.join(', ')}`);
  for (const k of ['minVersion', 'maxVersion']) if (e[k] !== undefined && !(typeof e[k] === 'string' && VERSION.test(e[k]))) out.push(`${k} is not a version`);
  if (typeof e.on !== 'boolean') out.push('"on" must be true or false');
  return out;
}

/** A board that a later version of the app knows must not keep an entry from the boards this one knows. */
const known = (e: unknown): unknown => (isObject(e) && Array.isArray(e.boards) ? { ...e, boards: e.boards.some(isBoard) ? listOf(e.boards, isBoard) : e.boards } : e);

/**
 * catalog/features.json for this version of the app. Nothing in it can stop the app or open more than it says: a file
 * that is not one gives no rules, and an entry with anything unknown in it counts for nothing, so what is built in stays.
 * `saved`: a copy of an earlier start. What it closed stays closed without a network; what it opened is not remembered.
 */
export function featureRules(raw: unknown, version: string, saved = false): FeatureRule[] {
  if (!isObject(raw) || !Array.isArray(raw.features) || raw.features.length > MAX_RULES) return [];
  return raw.features.map(known).flatMap((e): FeatureRule[] => {
    if (faults(e).length) return [];
    const x = e as { feature: FeatureId; boards: 'all' | BoardId[]; platforms?: Platform[]; minVersion?: string; maxVersion?: string; on: boolean; reason?: unknown };
    if ((x.minVersion && compareVersions(version, x.minVersion) < 0) || (x.maxVersion && compareVersions(version, x.maxVersion) > 0)) return [];
    const said = isObject(x.reason) ? x.reason : {}, en = oneLine(said.en), zh = oneLine(said['zh-CN']);
    return [{ feature: x.feature, boards: x.boards === 'all' ? null : x.boards, platforms: x.platforms ?? null, on: x.on,
      reason: en || zh ? { en: en || zh, 'zh-CN': zh || en } : null, max: x.maxVersion ?? null, ...(saved ? { saved: true as const } : {}) }];
  });
}

/** Both files of the catalog, as they are. */
export interface RawGate { features?: unknown; windowsMaskrom?: unknown }
export function featureGate(raw: unknown, version: string, saved = false): FeatureGate {
  const r: RawGate = isObject(raw) ? raw : {}, old = isObject(r.windowsMaskrom) ? r.windowsMaskrom : {};
  return { rules: featureRules(r.features, version, saved), windows: windowsGate(saved ? { closed: old.closed } : old, version) };
}

/** What is wrong with catalog/features.json. The app ignores what it does not know; the one file it comes from must not have it. */
export function featureProblems(raw: unknown): string[] {
  if (!isObject(raw) || Object.keys(raw).join() !== 'features' || !Array.isArray(raw.features)) return ['it must have "features" (a list), and nothing else'];
  if (raw.features.length > MAX_RULES) return [`more than ${MAX_RULES} entries`];
  const seen = new Map<string, number>();
  return raw.features.flatMap((e: unknown, i) => {
    const out = faults(e);
    if (!out.length && isObject(e)) {
      const d = DEFINITIONS[e.feature as FeatureId], boards = e.boards === 'all' ? null : e.boards as BoardId[];
      if (d.wired === 'app' && boards) out.push('this feature has no boards: use "all"');
      for (const b of boards ?? []) if (typeof d.wired === 'function' && !d.wired(woaBoard(b)!)) out.push(`the ${b} does not have ${String(e.feature)}: the catalog cannot give it to a board`);
      if (e.on && boards === null && d.unreleased && d.unreleased !== 'all') out.push(`it would open ${d.unreleased.join(', ')} too: name the boards`);
      if (typeof e.minVersion === 'string' && typeof e.maxVersion === 'string' && compareVersions(e.minVersion, e.maxVersion) > 0) out.push('minVersion is later than maxVersion');
      for (const l of ['en', 'zh-CN']) {
        const text = isObject(e.reason) ? e.reason[l] : undefined;
        if (e.on ? e.reason !== undefined : typeof text !== 'string' || !text || oneLine(text) !== text) out.push(e.on ? 'an entry that opens has no reason' : `the reason in ${l} must be one short line`);
      }
      const at = JSON.stringify({ ...e, on: null, reason: null });
      if (seen.has(at)) out.push(`the same as entry ${seen.get(at)}`);
      seen.set(at, i + 1);
    }
    return [...new Set(out)].map((x) => `entry ${i + 1}: ${x}`);
  });
}

// --- the table for people ----------------------------------------------------------------

/** Boards by features, for docs/dev/features.md (test/features.test.ts): the built-in state on Linux and macOS, and on Windows. */
export function featureTable(): string {
  const cell = (id: FeatureId, b: BoardId) => {
    const s = (platform: string) => feature(id, b, { platform, rockusb: { test: null } }).state, unix = s('linux'), win = s('win32');
    return unix === 'none' ? '' : unix === 'hidden' ? 'off' : win === 'open' ? 'on' : 'on, not Windows';
  };
  const ofBoards = (x: FeatureId) => { const { wired } = DEFINITIONS[x]; return wired !== 'app' && WOA_BOARDS.some(wired); };
  const ids = FEATURE_IDS.filter(ofBoards);
  return [`| Feature | ${WOA_BOARDS.map((b) => b.id).join(' | ')} |`, `|---|${WOA_BOARDS.map(() => '---|').join('')}`,
    ...ids.map((id) => `| \`${id}\` | ${WOA_BOARDS.map((b) => cell(id, b.id)).join(' | ')} |`), '',
    '| Feature of the app | Built in |', '|---|---|',
    ...FEATURE_IDS.filter((x) => !ofBoards(x)).map((id) => `| \`${id}\` | ${DEFINITIONS[id].unreleased ? 'off' : 'on'} |`)].join('\n');
}
