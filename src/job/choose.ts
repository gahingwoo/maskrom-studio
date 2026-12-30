// What a choice changes besides itself. Today each mode has rules of its own
// for this (docs/dev/one-core.md); these are the ones both will use. A choice
// that still fits is kept, one that was made for another board or place is
// not, and changing how much is shown changes nothing.

import { isLocalImage, type WindowsChoice } from '../shared/ipc';
import { feature, shown, windowsPlaces } from '../shared/features';
import { armbianTargets } from '../woa/armbian-alone';
import { simpleOffers, type ArmbianOffer } from '../woa/armbian-restore';
import { hasUefi, woaBoard, type BoardId, type WindowsTarget, type WoaBoard } from '../woa/boards';
import { PICKER_TIMEOUT_DEFAULT } from '../woa/boot-choice';
import { DEFAULT_SETUP } from '../woa/setup-files';
import { branchOf, SIMPLE_ARMBIAN_GB, simpleWindowsTarget } from '../woa/simple-mode';
import { anyTrim, RECOMMENDED_TRIM, TRIM_KEYS } from '../woa/trim';
import { facts, here } from './facts';
import { hasTask } from './offered';
import type { Choices, Mode, StepId, Task, World } from './types';

/** Nothing chosen yet, every option at what the app recommends. */
export function start(mode: Mode, timeZone = ''): Choices {
  return {
    mode, board: null, via: 'maskrom', task: null,
    windows: null, edition: null, factory: null, upgrade: null, upgradeFrom: 'release', firmwareFile: null, armbian: null, otherBoardOk: null, armbianBoot: 'keep',
    dest: 'emmc', armbianTo: 'emmc', disk: null, sdDrive: null, drive: null,
    withArmbian: false, hybridImage: null, hybridDefault: null, armbianGb: String(SIMPLE_ARMBIAN_GB), pickerSecs: String(PICKER_TIMEOUT_DEFAULT),
    method: 'stage', skipSetup: true, account: { user: '', password: '', computerName: '', locale: '', keyboard: '', timeZone, autoLogonAlways: false }, password2: '',
    ssh: DEFAULT_SETUP.ssh, sshKey: '', layout: 'whole', winGb: '', rest: 'unallocated', dataLabel: 'Data', linuxGb: '0', trim: RECOMMENDED_TRIM,
    skipUpdates: true, tools: true, charsiu: DEFAULT_SETUP.charsiuDesktop === true, ehci: true, drivers: null, driverRelease: null, optionalDrivers: [],
    freshFirmware: true, freshKeepSettings: true, keepSettings: true, settings: {}, driveChanges: false,
    writeWay: 'auto', usbShown: false, skipCheck: false, understood: false,
  };
}

/** The place the app recommends for Windows on the board. */
const place = (b: WoaBoard, w: World, withArmbian: boolean): WindowsTarget => simpleWindowsTarget(b, withArmbian && !!b.hybrid, windowsPlaces(b, here(w))) ?? 'emmc';

export function pickBoard(c: Choices, w: World, id: BoardId): Choices {
  if (id === c.board) return c;
  const b = woaBoard(id)!;
  const withArmbian = c.withArmbian && shown(feature('windows-armbian', id, here(w)));
  const fits = c.mode === 'advanced' && windowsPlaces(b, here(w)).includes(c.dest);
  // The editions were checked for the old board's chip: 24H2 and later run only on some.
  const windows = c.windows?.soc === b.soc ? c.windows : null;
  return {
    ...c, board: id, via: c.mode === 'advanced' && w.here?.boardId === id ? c.via : 'maskrom', withArmbian,
    task: c.task && hasTask({ ...c, via: 'maskrom' }, w, b, c.task, c.task === 'usb-drive') ? c.task : null,
    windows, edition: windows ? c.edition : null, factory: null, upgrade: null, upgradeFrom: 'release', firmwareFile: null, armbian: null, hybridImage: null, hybridDefault: null,
    dest: fits ? c.dest : place(b, w, withArmbian), armbianTo: armbianTargets(b)[0] ?? 'emmc', method: hasUefi(b) ? c.method : 'stage',
    // What is erased is chosen anew for another board.
    disk: null, sdDrive: null, drive: null, settings: {}, usbShown: false, skipCheck: false, understood: false,
  };
}

export function pickTask(c: Choices, task: Task): Choices {
  if (task === c.task) return c;
  const b = c.board ? woaBoard(c.board)! : null;
  return {
    ...c, task, drive: null, understood: false,
    // A package is checked for the eMMC or for a card.
    factory: null,
    ...(task === 'windows' && b && !b.windowsTargets.includes(c.dest) ? { dest: simpleWindowsTarget(b, c.withArmbian && !!b.hybrid) ?? 'emmc', disk: null } : {}),
  };
}

/** Armbian's images are there: one that is neither among them nor a file of this computer is no choice, and Armbian's own recommendation stands in for it (beside Windows in Simple mode only). */
export function choicesFor(c: Choices, offers: ArmbianOffer[]): Choices {
  const there = (id: string | null) => (id && (isLocalImage(id) || (c.mode === 'simple' ? branchOf(offers, id) !== null : offers.some((o) => o.id === id))) ? id : null);
  const best = simpleOffers(offers).recommended;
  return { ...c, armbian: there(c.armbian) ?? best, hybridImage: there(c.hybridImage) ?? (c.mode === 'simple' ? best : null) };
}

/**
 * Windows Pro among the editions: by the image's EditionID, which is "Professional" in every language, and by
 * the name only when no edition says its EditionID (a Chinese image calls it "Windows 11 专业版").
 */
export function proEdition<E extends { name: string; editionId?: string }>(list: E[]): E | undefined {
  const byId = list.find((e) => e.editionId?.toLowerCase() === 'professional');
  if (byId || list.some((e) => e.editionId)) return byId;
  return list.find((e) => (/\bpro\b/i.test(e.name) && !/workstation|education/i.test(e.name)) || /专业版|專業版/.test(e.name));
}

/** The edition preselected: Pro of a release that has run on these boards, else the first that can be installed. */
export function pickWindows(c: Choices, windows: WindowsChoice): Choices {
  const can = windows.editions.filter((e) => !e.refuse);
  const tested = can.filter((e) => e.version?.tested === 'tested');
  // The RK3588 is better off with 24H2 and later (windows-version.ts versionNotes).
  const newer = windows.soc === 'RK3588' ? can.filter((e) => (e.build ?? 0) >= 26100) : [];
  const list = newer.length ? newer : tested.length ? tested : can;
  return { ...c, windows, edition: (proEdition(list) ?? list[0])?.index ?? null, understood: false };
}

/** Simple or Advanced: every choice stays. What Simple mode then does not show is in hiddenChoices(). Only an Armbian image Simple mode has no way to choose goes: one from this computer, a pre-release beside the images of Armbian's list, and one with a kernel it does not offer. A board Simple mode does not have (`boards`) goes with its task. */
export const setMode = (c: Choices, mode: Mode, offers: ArmbianOffer[] = [], boards: BoardId[] | null = null): Choices => {
  const gone = (id: string | null) => (mode === 'simple' && c.mode !== 'simple' && (isLocalImage(id) || (offers.some((o) => o.id === id) && branchOf(offers, id) === null)) ? null : id);
  const known = mode !== 'simple' || !c.board || !boards || boards.includes(c.board);
  return { ...c, ...(known ? {} : { board: null, task: null, firmwareFile: null }), mode, armbian: gone(c.armbian), hybridImage: gone(c.hybridImage), understood: false };
};

export type HiddenId = 'task' | 'here' | 'place' | 'method' | 'account' | 'ssh' | 'ssh-key' | 'layout' | 'trim' | 'updates' | 'drivers' | 'driver-release' | 'optional-drivers'
  | 'picker-time' | 'fresh-firmware' | 'fresh-settings' | 'keep-settings' | 'settings' | 'upgrade-file';

/** Choices away from what the app recommends that Simple mode has no control for: to be named there, never applied in silence. */
export function hiddenChoices(c: Choices, w: World): Array<{ id: HiddenId; step: StepId }> {
  const f = facts({ ...c, mode: 'advanced' }, w);
  const { board, task } = f;
  if (!board || !task) return [];
  const windows = task === 'windows', on = (id: HiddenId, step: StepId, yes: unknown) => (yes ? [{ id, step }] : []);
  const someTrim = anyTrim(c.trim) && TRIM_KEYS.some((k) => c.trim[k] !== RECOMMENDED_TRIM[k]);
  return [
    ...on('task', 'task', !hasTask({ ...c, mode: 'simple', via: 'maskrom' }, w, board, task)),
    ...on('here', 'board', f.onBoard),
    ...on('place', 'storage', (windows && c.dest !== place(board, w, c.withArmbian)) || (task === 'armbian' && f.armbianTo !== armbianTargets(board)[0])),
    ...on('method', 'options', windows && f.method === 'host'),
    ...on('account', 'options', windows && c.skipSetup && c.account.user),
    ...on('ssh', 'options', windows && c.ssh !== DEFAULT_SETUP.ssh), ...on('ssh-key', 'options', windows && c.ssh && c.sshKey.trim()),
    ...on('layout', 'options', windows && f.layout), ...on('trim', 'options', windows && someTrim), ...on('updates', 'options', windows && !c.skipUpdates),
    ...on('drivers', 'options', windows && c.drivers), ...on('driver-release', 'options', windows && c.driverRelease && c.driverRelease !== f.driverAuto.tag),
    ...on('optional-drivers', 'options', f.optionalDrivers.length), ...on('picker-time', 'options', f.hybrid && c.pickerSecs !== String(PICKER_TIMEOUT_DEFAULT)),
    ...on('fresh-firmware', 'options', f.freshPossible && !c.freshFirmware), ...on('fresh-settings', 'options', f.fresh && !c.freshKeepSettings),
    ...on('keep-settings', 'options', task === 'upgrade' && !c.keepSettings), ...on('settings', 'options', f.flash), ...on('upgrade-file', 'file', task === 'upgrade' && c.upgradeFrom === 'file'),
  ];
}

/** Everything hiddenChoices() names at what the app recommends again; the rest stays. */
export function recommend(c: Choices, w: World): Choices {
  const d = start('simple', c.account.timeZone), b = c.board ? woaBoard(c.board)! : null;
  const task = b && c.task && hasTask({ ...c, mode: 'simple' }, w, b, c.task) ? c.task : null;
  const dest = b ? place(b, w, c.withArmbian) : c.dest;
  return { ...c, task, via: 'maskrom', dest, ...(dest === c.dest ? {} : { disk: null }), armbianTo: b ? armbianTargets(b)[0] ?? 'emmc' : c.armbianTo, method: d.method, skipSetup: d.skipSetup, account: { ...d.account, locale: c.account.locale }, password2: '',
    ssh: d.ssh, sshKey: '', layout: d.layout, trim: anyTrim(c.trim) ? d.trim : c.trim, skipUpdates: true, drivers: null, driverRelease: null, optionalDrivers: [], pickerSecs: d.pickerSecs, freshFirmware: true, freshKeepSettings: true, keepSettings: true, settings: {},
    ...(c.upgradeFrom === 'file' ? { upgradeFrom: 'release' as const, upgrade: null } : {}), understood: false };
}
