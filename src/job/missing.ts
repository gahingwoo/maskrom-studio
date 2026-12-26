// What still has to be done before Start, on which step and with which
// control. One list for both modes, the assistant and the command line; the
// first entry is the reason the page gives.

import { formatBytes } from '../shared/format';
import { isLocalImage } from '../shared/ipc';
import { maskromOff } from '../shared/maskrom-host';
import type { Facts } from './facts';
import { m, type Msg, type Text } from './say';
import type { Choices, StepId, World } from './types';

export type MissingId = 'board' | 'task' | 'off' | 'lists' | 'disk' | 'sd-drive' | 'fresh-firmware' | 'emmc-refused' | 'no-windows' | 'other-firmware' | 'winpe' | 'drivers'
  | 'windows-file' | 'image-too-big' | 'hybrid-image' | 'hybrid-default' | 'picker-time' | 'account' | 'password' | 'ssh-key' | 'layout' | 'hybrid-check' | 'hybrid-size'
  | 'upgrade' | 'armbian' | 'armbian-too-big' | 'armbian-other-board' | 'armbian-parts' | 'factory-file' | 'factory-refused' | 'boot-settings' | 'drive' | 'stick' | 'mtd' | 'firmware' | 'firmware-file' | 'no-usb-drive' | 'tick';

export interface Missing {
  id: MissingId;
  step: StepId;
  /** What settles it: a control's id on the pages (without the "s-" Simple mode's have), or null when nothing on them does. */
  control: string | null;
  say: Text;
}

/**
 * Where today's pages stop for it: 'next' keeps the page's Next button off, 'start' only the last page's Start.
 * The two columns differ without a reason (docs/dev/one-core.md); the pages stop there until they use this table.
 */
const STOPS: Record<MissingId, { simple: 'next' | 'start'; advanced: 'next' | 'start' }> = {
  'no-usb-drive': { simple: 'next', advanced: 'start' },
  board: { simple: 'next', advanced: 'next' }, task: { simple: 'next', advanced: 'next' },
  lists: { simple: 'next', advanced: 'start' }, 'other-firmware': { simple: 'next', advanced: 'start' }, firmware: { simple: 'next', advanced: 'start' }, 'firmware-file': { simple: 'next', advanced: 'next' },
  'hybrid-default': { simple: 'next', advanced: 'start' }, 'ssh-key': { simple: 'start', advanced: 'next' },
  'windows-file': { simple: 'next', advanced: 'next' }, 'image-too-big': { simple: 'next', advanced: 'next' },
  'hybrid-image': { simple: 'next', advanced: 'next' }, 'hybrid-check': { simple: 'next', advanced: 'next' }, 'hybrid-size': { simple: 'next', advanced: 'next' },
  account: { simple: 'start', advanced: 'next' }, password: { simple: 'start', advanced: 'next' }, layout: { simple: 'start', advanced: 'next' },
  upgrade: { simple: 'next', advanced: 'next' }, armbian: { simple: 'next', advanced: 'next' }, 'armbian-too-big': { simple: 'next', advanced: 'next' }, 'armbian-other-board': { simple: 'next', advanced: 'next' }, 'armbian-parts': { simple: 'next', advanced: 'next' }, 'factory-file': { simple: 'next', advanced: 'next' }, 'factory-refused': { simple: 'next', advanced: 'next' },
  off: { simple: 'start', advanced: 'start' }, disk: { simple: 'next', advanced: 'start' }, 'sd-drive': { simple: 'next', advanced: 'start' }, drive: { simple: 'next', advanced: 'start' }, stick: { simple: 'start', advanced: 'start' },
  'fresh-firmware': { simple: 'start', advanced: 'start' }, 'emmc-refused': { simple: 'start', advanced: 'start' }, 'no-windows': { simple: 'start', advanced: 'start' }, winpe: { simple: 'start', advanced: 'start' },
  drivers: { simple: 'start', advanced: 'start' }, 'picker-time': { simple: 'start', advanced: 'start' }, 'boot-settings': { simple: 'start', advanced: 'start' }, mtd: { simple: 'start', advanced: 'start' }, tick: { simple: 'start', advanced: 'start' },
};
export const stopsNext = (x: Missing, mode: Choices['mode']): boolean => STOPS[x.id][mode] === 'next';

/** Which words say why the MaskROM part is off on this computer. */
export function offNote(f: Facts, w: World): string {
  // Built on this computer is off, but the board may install it itself: said instead of naming other systems.
  const stagedOpen = !!f.board && !maskromOff(w.platform, 'windows-emmc', f.board.id, w.rockusb?.test, f.gate.open);
  // The ROCK 4D's Armbian card: only the part on the board is off, the card alone can be written.
  return !f.closed && f.keepSd ? 'maskrom.off.card' : f.closed ? 'maskrom.closed' : f.fn === 'windows-built' && stagedOpen ? 'maskrom.off.built' : 'maskrom.off';
}
export function offText(f: Facts, w: World): Msg {
  const note = offNote(f, w);
  return w.rockusb || note === 'maskrom.off.card' ? m(note, { board: f.board?.name ?? '' }) : m('maskrom.off.arm');
}

/** The choice needs a release list that is not there; the app tries again by itself. */
function listsMissing(f: Facts, c: Choices): boolean {
  const { task, board } = f;
  if (!board) return false;
  return (task === 'windows' && (!f.releases?.winpe || f.firmwareUnknown || f.otherUnknown)) || (task === 'stick' && !f.releases?.winpe)
    || (f.keep && f.keepUnknown) || (task === 'upgrade' && f.firmwareUnknown && !c.upgrade)
    || ((task === 'uefi' || task === 'uefi-keep' || task === 'uefi-sd') && (board.otherUefi ? f.otherUnknown : f.firmwareUnknown));
}

export function missing(c: Choices, w: World, f: Facts): Missing[] {
  const out: Missing[] = [];
  const add = (when: unknown, id: MissingId, step: StepId, control: string | null, text: Text) => { if (when) out.push({ id, step, control, say: text }); };
  const { board, task } = f;
  add(!board, 'board', 'board', 'board', m('board.lead'));
  add(!task, 'task', 'task', 'task', m('task.lead', { board: board?.name ?? '' }));
  if (!board || !task) return out;
  const project = board.otherUefi?.project ?? '';
  const freshFirmware = () => add(f.fresh && !f.firmware, 'fresh-firmware', 'options', f.advanced ? 'fresh-on' : null, m('why.fresh.noFirmware', { tag: f.firmwareTag }));
  const bootSettings = () => add(f.keep && !f.settingsWritten, 'boot-settings', 'options', 'armbian-boot', m('why.keep.boot'));
  const refused = () => add(f.onBoard && w.here?.emmcRefusal, 'emmc-refused', 'storage', null, { said: w.here?.emmcRefusal ?? '' });
  const local = f.localImage?.local;
  // A file of this computer: its name says another board, or it is not made up as this way needs it.
  const localImage = (step: StepId, control: string) => {
    add(local?.otherBoard && c.otherBoardOk !== f.localImage!.id, 'armbian-other-board', step, control, m('why.local.board'));
    add(f.armbianPartsProblem, 'armbian-parts', 'options', f.keep ? 'armbian-boot' : 'hybrid-image', m('why.local.parts'));
  };
  const armbian = () => {
    add(!f.armbian, 'armbian', 'file', 'armbian-image', m(isLocalImage(c.armbian) ? 'why.hybrid.pick' : 'why.restore.armbian'));
    localImage('file', 'armbian-image');
    add(f.armbianTooBig, 'armbian-too-big', 'file', 'armbian-image', m('why.restore.armbian'));
  };

  const factory = () => {
    add(!c.factory, 'factory-file', 'file', 'factory-file', m('why.restore.factory'));
    add(c.factory?.refuse, 'factory-refused', 'file', 'factory-file', m('why.restore.factory'));
  };

  add(f.off, 'off', 'connect', null, offText(f, w));
  add(listsMissing(f, c), 'lists', 'task', 'list-retry', m('list.why'));

  if (task === 'windows') {
    add(f.windowsToDrive && !c.disk, 'disk', 'storage', 'disk', m('review.disk.choose'));
    add(f.hybridSd && (!c.sdDrive || c.sdDrive === c.disk), 'sd-drive', 'storage', 'sd-drive', m('review.sd.choose'));
    freshFirmware();
    refused();
    add(f.noWindows, 'no-windows', 'task', null, m('why.noWindows', { board: board.name, tag: f.firmwareTag }));
    add(f.otherMissing, 'other-firmware', 'task', null, m('task.windows.noFw', { project, board: board.name }));
    add(!f.releases?.winpe, 'winpe', 'task', 'list-retry', m('why.winpe'));
    add(f.releases?.winpe && f.noPackage, 'drivers', 'options', 'driver-release', m('why.drivers'));
    add(!f.edition, 'windows-file', 'file', 'windows-file', m('why.windows'));
    add(f.edition && f.imageTooBig, 'image-too-big', 'file', 'windows-file', f.imageTooBig && m('win.tooBig',
      { board: board.name, have: formatBytes(c.windows!.imageSize), max: formatBytes(f.imageTooBig.bytes), emmc: f.imageTooBig.emmcGB }) || '');
    add(f.hybrid && !c.hybridImage, 'hybrid-image', 'options', 'hybrid-image', m('why.hybrid.pick'));
    add(f.hybrid && !c.hybridDefault, 'hybrid-default', 'options', 'hybrid-default', m('why.hybrid.default'));
    add(f.hybrid && f.boot?.timeout && f.pickerTimeout === null, 'picker-time', 'options', 'hybrid-timeout', m('why.hybrid.timeout', { min: f.boot?.timeout?.min ?? 0, max: f.boot?.timeout?.max ?? 0 }));
    if (f.hybrid) localImage('options', 'hybrid-image');
    const setup = m('why.setup');
    add(f.accountWrong, 'account', 'options', 'acc-user', setup);
    add(f.passwordsDiffer, 'password', 'options', 'acc-password2', setup);
    add(f.sshKeyWrong, 'ssh-key', 'options', 'ssh-key', setup);
    add(f.layoutWrong, 'layout', 'options', 'layout-win', setup);
    add(f.hybrid && c.hybridImage && !f.hybridImage, 'hybrid-check', 'options', 'hybrid-image', isLocalImage(c.hybridImage) ? m('why.hybrid.pick') : setup);
    add(f.hybrid && f.armbianSizeWrong, 'hybrid-size', 'options', 'hybrid-size', setup);
  } else if (task === 'upgrade') {
    add(!c.upgrade, 'upgrade', 'file', 'upgrade', m('why.upgrade'));
  } else if (f.driveTask) {
    if (task === 'armbian') armbian();
    if (task === 'factory-card') factory();
    bootSettings();
    add(!c.drive, 'drive', 'storage', 'stick', m('review.drive.choose'));
  } else if (f.keep) {
    freshFirmware();
    armbian();
    bootSettings();
  } else if (task === 'armbian' || f.adds) {
    armbian();
  } else if (task === 'factory') {
    factory();
  } else if (task === 'stick') {
    add(!c.drive, 'stick', 'storage', 'stick', m('why.stick'));
  } else if (task === 'usb-drive') {
    add(!f.driveOpen, 'no-usb-drive', 'task', null, m(f.firmwareUnknown ? 'list.wait' : 'ud.later'));
  } else if (task === 'uefi' || task === 'uefi-keep') {
    if (f.fileAsked) add(!f.firmwareFile, 'firmware-file', 'task', 'fw-file', m('why.firmware.file', { project }));
    else if (board.otherUefi) add(!f.other, 'firmware', 'task', 'list-retry', m('why.firmware.other', { project }));
    else {
      add(f.onBoard && board.firmwareStorage === 'spinor' && !w.here?.mtd.length, 'mtd', 'storage', null, m('why.mtd'));
      if (board.firmwareStorage === 'emmc') refused();
      add(!f.firmware, 'firmware', 'task', 'list-retry', m('why.firmware'));
    }
  }
  add(f.erases && !c.understood, 'tick', 'confirm', 'understood', m('review.tick'));
  return out;
}
