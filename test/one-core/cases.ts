// The cases: for every board and mode each task with nothing chosen and with
// everything chosen, then the choices that change what the app decides. A
// case is a set of choices (src/job) in a world (worlds.ts): app.ts makes
// them on the real page, job.test.ts asks the model.
import { windowsPlaces } from '../../src/shared/features';
import { hybridOnSd, WOA_BOARDS, woaBoard, type BoardId, type WoaBoard } from '../../src/woa/boards';
import { offered, pickBoard, pickTask, pickWindows, start, type Choices, type Mode, type Task } from '../../src/job';
import { defaultLanguage, windowsZoneFor } from '../../src/shared/windows-intl';
import { simpleOffers } from '../../src/woa/armbian-restore';
import { armbianKeepOffered, armbianTargets } from '../../src/woa/armbian-alone';
import { NO_TRIM } from '../../src/woa/trim';
import { factoryFile, FIRMWARE_FILE, offers, upgradeImage, windowsFile, world, type WorldId } from './worlds';

export interface Case { name: string; board: BoardId; world: WorldId; choices: Choices }
export const LOCALE = 'en-NZ', ZONE = 'Pacific/Auckland';

const recommended = (b: BoardId) => simpleOffers(offers(b)).recommended;
const NVME = '/dev/sdx', CARD = '/dev/sdy';

/** The task as the page has it before anything else is clicked. */
function begun(mode: Mode, b: WoaBoard, task: Task, w: WorldId): Choices {
  let c = pickTask(pickBoard(start(mode, windowsZoneFor(ZONE) ?? ''), world(w, b.id), b.id), task);
  if (w.startsWith('here')) c = { ...c, via: 'here' };
  if (task === 'armbian' || task === 'add-armbian') c = { ...c, armbian: recommended(b.id) };
  if (task === 'upgrade' && world(w, b.id).releases?.firmware?.boards[b.id]) c = { ...c, upgrade: upgradeImage('release') };
  return c;
}
const withFile = (c: Choices, b: WoaBoard, builds = [22631], size?: number): Choices => {
  // A small image for the TaishanPi 1M's 16 GB.
  const picked = pickWindows(c, windowsFile(b.soc, builds, size ?? (b.smallWindows ? 4e9 : 5e9)));
  return { ...picked, account: { ...picked.account, locale: defaultLanguage(LOCALE, ['en-US']) } };
};
const person = (c: Choices): Choices => (c.mode === 'advanced' ? { ...c, account: { ...c.account, user: 'ann', password: 'pw' }, password2: 'pw' } : c);

/** Everything the task needs, and the box ticked. */
function whole(mode: Mode, b: WoaBoard, task: Task, w: WorldId = 'usual'): Choices {
  const c = begun(mode, b, task, w);
  const drive = task === 'stick' || task === 'uefi-sd' || task === 'factory-card' || (task === 'armbian' && armbianTargets(b)[0] === 'drive') ? CARD : null;
  return { ...(task === 'windows' ? person(withFile(c, b)) : c), drive, disk: task === 'windows' && c.dest !== 'emmc' ? (c.dest === 'nvme' ? NVME : CARD) : null,
    factory: task === 'factory' || task === 'factory-card' ? factoryFile() : null, firmwareFile: b.otherUefi?.fromFile && (task === 'uefi' || task === 'uefi-keep') ? FIRMWARE_FILE : null, understood: !['upgrade', 'settings', 'partitions', 'usb-drive', 'add-armbian'].includes(task) };
}
/** Armbian beside Windows, complete. */
function both(mode: Mode, b: WoaBoard, dest: Choices['dest'], w: WorldId = 'usual'): Choices {
  return { ...whole(mode, b, 'windows', w), withArmbian: true, dest, disk: dest === 'emmc' ? null : NVME, sdDrive: hybridOnSd(b.hybrid) ? CARD : null, hybridImage: recommended(b.id), hybridDefault: 'windows' };
}

export function cases(): Case[] {
  const out: Case[] = [];
  const add = (board: WoaBoard, what: string, choices: Choices, w: WorldId = 'usual') => { out.push({ name: `${choices.mode} ${choices.task} ${what}${w === 'usual' ? '' : ` [${w}]`}`, board: board.id, world: w, choices }); };

  for (const b of WOA_BOARDS) {
    const modes: Mode[] = ['simple', 'advanced'];
    for (const mode of modes) {
      const tasks = offered({ ...start(mode), board: b.id }, world('usual', b.id)).filter((x) => x.on || x.task !== 'usb-drive').map((x) => x.task);
      for (const task of tasks) {
        const full = whole(mode, b, task);
        add(b, 'begun', begun(mode, b, task, 'usual'));
        add(b, 'whole', full);
        if (full.understood) add(b, 'not ticked', { ...full, understood: false });
        for (const w of ['no-lists', 'win32', 'win-arm', ...(b.firmwareStorage ? ['no-board-firmware'] : [])] as WorldId[]) {
          // Without its list a board has no card firmware to choose.
          if (offered({ ...start(mode), board: b.id }, world(w, b.id)).some((x) => x.task === task && x.on)) {
            add(b, 'whole', w === 'no-lists' || w === 'no-board-firmware' ? { ...full, upgrade: null } : full, w);
          }
        }
        if (task === 'upgrade') {
          add(b, 'nothing kept', { ...full, ...(mode === 'advanced' ? { keepSettings: false } : {}), settings: mode === 'advanced' ? { OsPickerTimeout: 7, AcpiSdioWifi: 1 } : {} });
          if (mode === 'advanced') add(b, 'from a file', { ...full, upgradeFrom: 'file', upgrade: upgradeImage('file') });
        }
        if (mode === 'advanced' && b.firmwareStorage && (task === 'uefi' || task === 'uefi-keep')) add(b, 'with settings', { ...full, settings: { DefaultBootOs: 5 } });
        if (task === 'factory' || task === 'factory-card') add(b, 'refused file', { ...full, factory: factoryFile('Not for this chip.') });
        if (task === 'armbian') {
          const targets = armbianTargets(b), first = targets[0];
          add(b, 'the maker\'s kernel', { ...full, armbian: 'Resolute_vendor_gnome' });
          if (first === 'emmc') add(b, 'image too big', { ...full, armbian: 'Resolute_vendor_kde-plasma' });
          else add(b, 'card too small for a later image', { ...full, armbian: 'Resolute_vendor_kde-plasma', understood: false });
          if (armbianKeepOffered(b, first)) {
            add(b, 'own firmware', { ...full, armbianBoot: 'replace' });
            add(b, 'old firmware', full, 'old-firmware');
            add(b, 'no Armbian default', full, 'no-armbian-default');
          }
          if (mode === 'advanced' && targets.length > 1) {
            add(b, 'onto a card', { ...full, armbianTo: 'drive', drive: CARD });
            add(b, 'onto no card', { ...full, armbianTo: 'drive', drive: null });
          }
          if (mode === 'advanced' && b.armbianSlot) {
            add(b, 'firmware not written', { ...full, freshFirmware: false });
            add(b, 'settings reset', { ...full, freshKeepSettings: false });
          }
        }
        if (task === 'usb-drive') { add(b, 'with changes', { ...full, driveChanges: true }); }
        if (task === 'windows') windows(b, mode);
        if (mode === 'advanced' && b.firmwareStorage) {
          for (const w of ['here', 'here-refused'] as WorldId[]) {
            if (offered({ ...start(mode), board: b.id, via: 'here' }, world(w, b.id)).some((x) => x.task === task && x.on)) add(b, 'on the board', { ...full, via: 'here' }, w);
          }
        }
      }
    }
  }
  function windows(b: WoaBoard, mode: Mode) {
    const full = whole(mode, b, 'windows');
    add(b, 'Windows 10', person(withFile(full, b, b.soc === 'RK3588' ? [22631] : [19045])));
    add(b, 'only 24H2', person(withFile(full, b, [26100])));
    add(b, 'several releases', person(withFile(full, b, [22000, 22631])));
    if (b.emmc) add(b, 'image too big', person(withFile(full, b, [22631], Math.max(...b.emmc.sizesGB) * 1e9)));
    add(b, 'not trimmed', { ...full, trim: NO_TRIM, tools: b.soc === 'RK3576' ? false : full.tools, charsiu: b.npu ? false : full.charsiu });
    add(b, 'no package', full, 'no-package');
    if (b.emmc) add(b, 'whole', full, 'usb-disk');
    if (b.firmwareStorage) add(b, 'whole', full, 'no-usb-disk');
    if (b.firmwareStorage) add(b, 'firmware without Windows', full, 'no-windows');
    if (b.ehciDownload) add(b, 'no USB driver', { ...full, ehci: false });
    if (b.id === 'tspi3m') add(b, 'closed again', full, 'win-closed');
    if (b.hybrid) {
      const dests: Array<Choices['dest']> = mode === 'simple' ? [b.emmc ? 'emmc' : 'nvme'] : b.windowsTargets.filter((d) => (b.hybrid === 'one-emmc' ? d === 'emmc' : b.hybrid === 'nvme-and-sd' ? d === 'nvme' : d !== 'sd'));
      for (const dest of dests) {
        const two = both(mode, b, dest);
        add(b, `and Armbian, ${dest}`, two);
        add(b, `and Armbian first, ${dest}`, { ...two, hybridDefault: 'armbian' });
        add(b, `and Armbian, ${dest}, no default`, { ...two, hybridDefault: null, understood: false });
        if (hybridOnSd(b.hybrid)) add(b, `and Armbian, ${dest}, no card`, { ...two, sdDrive: null });
        if (b.hybrid === 'one-emmc') {
          add(b, 'and Armbian, more room', { ...two, armbianGb: '26' });
          add(b, 'and Armbian, too little room', { ...two, armbianGb: '3', understood: false });
          add(b, 'and Armbian, no number', { ...two, armbianGb: 'x', understood: false });
        }
        if (mode === 'advanced') {
          add(b, `and Armbian, ${dest}, no image`, { ...two, hybridImage: null, understood: false });
          add(b, `and Armbian, ${dest}, no list at boot`, { ...two, pickerSecs: '0' });
          add(b, `and Armbian, ${dest}, 99 s`, { ...two, pickerSecs: '99' });
          if (dest === 'emmc' && b.firmwareStorage) add(b, `and Armbian, ${dest}, firmware not written`, { ...two, freshFirmware: false });
        }
      }
      add(b, 'and Armbian', { ...full, withArmbian: false }, 'old-firmware');
      add(b, 'and Armbian', both(mode, b, dests[0], 'no-armbian-default'), 'no-armbian-default');
    }
    if (mode === 'simple') return;
    for (const dest of windowsPlaces(b, { platform: 'linux' })) {
      const at = { ...full, dest, disk: dest === 'emmc' ? null : dest === 'nvme' ? NVME : CARD };
      if (dest !== full.dest) { add(b, `to ${dest}`, at); add(b, `to ${dest}, no drive`, { ...at, disk: null }); }
      if (dest !== 'board-nvme') {
        add(b, `to ${dest}, sizes`, { ...at, layout: 'custom', winGb: b.emmc && b.emmc.bytes < 40e9 && dest === 'emmc' ? '32' : '40', rest: 'exfat', dataLabel: 'Files', linuxGb: '5' }, 'usual');
        if (dest !== 'emmc' || (b.emmc && b.emmc.bytes > 40e9)) {
          add(b, `to ${dest}, wrong sizes`, { ...at, layout: 'custom', winGb: '9999', rest: 'ntfs', understood: false });
          add(b, `to ${dest}, no number`, { ...at, layout: 'custom', winGb: 'x', understood: false });
        }
      }
      if (b.firmwareStorage && dest !== 'board-nvme') {
        for (const w of ['win32', 'win32-build'] as WorldId[]) add(b, `built here, ${dest}`, { ...at, method: 'host' }, w);
      }
    }
    add(b, 'Windows asks', { ...full, skipSetup: false, account: { ...full.account, user: '', password: '' }, password2: '' });
    add(b, 'no user', { ...full, account: { ...full.account, user: '' }, understood: false });
    add(b, 'two passwords', { ...full, password2: 'other', understood: false });
    add(b, 'wrong key', { ...full, sshKey: 'nonsense', understood: false });
    add(b, 'looks for updates', { ...full, skipUpdates: false });
    add(b, 'no SSH, own drivers', { ...full, ssh: false, drivers: { token: 'd', name: 'mine', files: 3, bytes: 1000, infs: 1 } });
    if (b.hybrid && b.firmwareStorage) add(b, 'optional driver', { ...full, optionalDrivers: ['rkisp'] });
    if (b.hybrid && b.firmwareStorage) add(b, 'older package', { ...full, driverRelease: '0.5.0' });
    if (b.firmwareStorage === 'emmc') {
      add(b, 'firmware not written', { ...full, freshFirmware: false });
      add(b, 'settings reset', { ...full, freshKeepSettings: false });
    }
  }
  return out.filter((x) => possible(x));
}

/** Left out: an eMMC with no room for a second size (the page does not offer it), and a file nothing in it can be installed from. */
function possible(x: Case): boolean {
  const b = woaBoard(x.board)!;
  return !(x.choices.layout === 'custom' && x.choices.dest === 'emmc' && (b.emmc?.bytes ?? 0) < 40e9);
}
