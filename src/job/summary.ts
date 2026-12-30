// The rows of the last page: a few for everybody, or all of them.

import { formatBytes, sizeWords } from '../shared/format';
import type { ArmbianChoice, EditionInfo, ReleaseTier } from '../shared/ipc';
import { UNSURE_RELEASES, versionLabel } from '../shared/windows-version';
import { distroWords, variantWords } from '../woa/armbian-restore';
import type { WindowsTarget } from '../woa/boards';
import { FEATURE_KEYS } from '../woa/firmware-features';
import { anyTrim, TRIM_KEYS } from '../woa/trim';
import { ESP_MIB, GiB, MiB, MSR_MIB } from '../woa/windows-layout';
import { byLayout, driveName, erasedExactly, erasedShort, firmwareText, storageWord, targetOf } from './erased';
import type { Facts } from './facts';
import { either, join, m, type Msg, type Text } from './say';
import type { Choices, Task, World } from './types';

/** The third: the question mark beside the name (renderer/help.tsx). */
export type Row = [name: Text, value: Text, help?: 'storage' | 'readBack'];

/** An image whose files do not tell its release: "24H2 to 26H2"; null when they do. */
export function unsure(e: EditionInfo): Msg | null {
  const r = e.sure || e.build === null ? undefined : UNSURE_RELEASES[e.build];
  return r ? m(e.build === 22621 ? 'win.unsure.two' : 'win.unsure', { windows: e.build! < 22000 ? '10' : '11', from: r[0], to: r[1] }) : null;
}
/** "Windows 11 23H2 (22631)". */
export function versionText(e: EditionInfo): Text {
  const u = unsure(e);
  return u ? [u, ` (${e.build})`] : e.version ? versionLabel(e.version) : [e.release ?? m('win.preview'), ` (${e.build ?? '?'})`];
}
/** "the eMMC, an SD card or an NVMe drive". */
export const whereWords = (targets: WindowsTarget[]): Text => either(targets.map((k) => m(`where.${k}`)));
export const kindOfImage = (o: { desktop: boolean; variant: string }): Text => (o.desktop ? m('restore.desktop', { name: variantWords(o.variant) }) : m(o.variant === 'server' ? 'restore.server' : 'restore.minimal'));
const imageWords = (a: ArmbianChoice): Text => [kindOfImage(a), `, ${distroWords(a.distro)}`];
/** How a file of this computer was checked. */
const localRow = (f: Facts): Row[] => (f.localImage ? [[m('local.source'), m(`local.checked.${f.localImage.local!.checked ?? 'none'}`)]] : []);
const branchWords = (branch: string): Text => ({ key: `restore.branch.${branch}`, or: branch });
const tierWord = (tier: ReleaseTier): Text => (tier.used === 'stable' ? '' : [' (', m(`tier.${tier.used}`), ')']);
const notChosen = m('review.notChosen'), unavailable = m('review.unavailable');

/** The default system of a board with two, and how it gets into the board's settings. */
function defaultSystem(c: Choices, f: Facts): Text {
  if (!c.hybridDefault) return notChosen;
  const name = c.hybridDefault === 'armbian' ? 'Armbian' : 'Windows';
  if (!f.bootValues || !f.settingsWritten) return m('review.hybrid.default.none', { name });
  const secs = f.settingsWritten.OsPickerTimeout;
  return m(secs === undefined ? 'review.hybrid.default.value.notimeout' : secs === 0 ? 'review.hybrid.default.value.nolist' : 'review.hybrid.default.value', { name, secs: secs ?? 0 });
}

/** The disk after the install: partition and size. */
export function layoutRows(f: Facts): Row[] {
  const GB = (n: number) => `${(n / GiB).toFixed(1)} GB`;
  const rest = m('layout.size.rest'), windows = m('layout.part.windows');
  const rows: Row[] = [...(f.dest === 'emmc' ? [[m('layout.part.firmware'), m('layout.size.kept', { size: '64 MiB' })] as Row] : []), [m('layout.part.esp'), '260 MiB'], [m('layout.part.msr'), '16 MiB']];
  if (f.hybridEmmc) {
    const win = f.freeBytes && !Number.isNaN(f.armbianBytes) ? f.freeBytes - (ESP_MIB + MSR_MIB) * MiB - f.armbianBytes : null;
    return [...rows, [windows, win !== null && win > 0 ? GB(win) : rest], [m('layout.part.armbian'), Number.isNaN(f.armbianBytes) ? '?' : GB(f.armbianBytes)]];
  }
  if (!f.layout) return [...rows, [windows, rest]];
  const p = f.layoutPlan;
  if (!p || 'problem' in p) return rows;
  const free = p.unallocatedBytes - p.linuxReserveBytes;
  return [...rows, [windows, GB(p.windowsBytes)],
    ...(p.data ? [[m('layout.part.data', { fs: p.data.fs === 'ntfs' ? 'NTFS' : 'exFAT', label: p.data.label }), GB(p.data.bytes)] as Row] : []),
    ...(p.linuxReserveBytes > 0 ? [[m('layout.part.linux'), GB(p.linuxReserveBytes)] as Row] : []),
    ...(free >= 512 * MiB ? [[m('layout.part.free'), GB(free)] as Row] : [])];
}

/** How what was written is checked, in the same words on the page, in the window and for an assistant. */
export function checkedHow(c: Choices, f: Facts): Text {
  if (f.task === 'usb-drive') return m('ud.checked');
  if (f.adds) return m(f.skipRest ? 'add.checked.skip' : 'add.checked');
  if (f.task === 'upgrade') return m('review.upgrade.checked');
  if (f.fn && (f.task === 'uefi' || f.task === 'uefi-keep')) return m(f.board?.spi ? 'review.checked.fw.spi' : 'review.checked.fw.maskrom');
  if (!f.fn || f.windowsToDrive || f.driveTask) return m(f.skipRest ? 'cf.checked.skip' : 'cf.checked.full');
  const usb = f.usbDisk && c.writeWay === 'auto', built = f.task === 'windows' && !f.staged;
  // Over MaskROM (woa-worker.ts): with a new firmware, and for a whole image, all of the first 32 MiB; else the partition
  // table. What lies behind is only sampled, and the loader of most boards answers those samples with filler.
  const maskrom: Text[] = [m(f.fresh || f.restoreTask ? 'cf.checked.head' : 'cf.checked.table'), ' ', m('cf.checked.rest'),
    ...(f.task === 'windows' && !built ? [' ', m('cf.checked.windows')] : []), ...(f.hybridEmmc ? [' ', m('cf.checked.armbian')] : [])];
  const dism: Text[] = built ? [m('review.checked.host.disk'), ' '] : [];
  if (usb) return [...dism, m(f.skipRest ? 'cf.checked.usb.skip' : 'cf.checked.usb'), ' ', ...maskrom];
  return [...dism, ...maskrom, ...(f.usbDisk ? [' ', m('cf.checked.useUsb')] : [])];
}

/** The release the driver package comes from. */
export const driverLabel = (f: Facts): Text => (f.driverRelease ? (f.driverRelease.kind === 'ci' ? m('drv.name.ci', { label: f.driverRelease.label, date: f.driverRelease.date ?? '' }) : f.driverRelease.label)
  : f.releases?.winpe?.tier.label ?? '');

/** The UEFI settings written with the firmware. */
function settingsRow(c: Choices, f: Facts): Row[] {
  if (!f.flash) return [];
  const lines = f.options!.filter((o) => c.settings[o.id] !== undefined).map((o): Text => {
    const v = c.settings[o.id];
    const hit = o.values.find((x) => x.value === v);
    return [{ name: o.prompt }, ': ', hit ? { name: hit.label } : o.type === 'checkbox' ? m(v ? 'uefi.value.on' : 'uefi.value.off') : String(v)];
  });
  return [[m('review.uefiSettings'), join(lines, '; ')]];
}

/** What the release's image for the board supports. */
export function firmwareFeatures(f: Facts): Text | null {
  const known = f.releases?.firmware?.features;
  const fs = f.board ? known?.boards[f.board.id]?.features : undefined;
  if (!fs) return null;
  const on: Text[] = [], off: Text[] = [], no: Text[] = [];
  for (const k of FEATURE_KEYS) { const v = fs[k]; if (v) (v.built ? (v.default === 'off' ? off : on) : no).push(m(`feature.${k}`)); }
  const list = (xs: Text[]) => join(xs, m('fwFeatures.sep'));
  return [join([on.length ? list(on) : m('fwFeatures.nothing'), ...(off.length ? [m('fwFeatures.off', { list: list(off) })] : []), ...(no.length ? [m('fwFeatures.no', { list: list(no) })] : [])], m('fwFeatures.partSep')),
    known?.from === 'builtin' ? m('fwFeatures.builtin') : ''];
}

/** What opening the storage as a USB drive means for the board. */
export const happens = (changes: boolean): Msg => m(changes ? 'ud.what.changes' : 'ud.what.read');

/** The tasks Simple mode has no words of its own for. */
const ADVANCED_NAMES: Partial<Record<Task, string>> = { stick: 'task.stick', 'uefi-sd': 'task.uefiSd', settings: 'task.settings', partitions: 'task.partitions', 'add-armbian': 'task.addArmbian' };

/** Simple mode's Confirm page, and what an assistant is told. */
export function shortSummary(c: Choices, w: World, f: Facts): Row[] {
  const { board, task } = f;
  if (!board || !task) return [];
  // The firmware update has one name, on the eMMC or the SPI NOR flash; another project's firmware has its two.
  const target = board.otherUefi || task === 'uefi' || (task === 'uefi-keep' && !board.spi) ? targetOf(f) : null;
  const word = task === 'uefi-keep' ? 'upgrade' : task;
  const from = task === 'windows' ? c.windows?.fileName : f.factoryTask ? c.factory?.fileName : task === 'armbian' || f.adds ? f.armbian?.file
    : task === 'upgrade' ? c.upgrade && `edk2-rk3576 ${c.upgrade.version ?? c.upgrade.origin}`
      : board.otherUefi && target ? f.other ? `${f.other.project} ${f.other.tag} (${f.other.file})` : f.firmwareFile?.file
        : (target || task === 'uefi-keep') && f.firmware ? `edk2-rk3576 ${f.firmwareTag} (${f.firmware.file})`
          : task === 'uefi-sd' ? f.cardFirmware?.file : task === 'stick' ? f.releases?.winpe?.file : '';
  const both = f.hybridImage;
  return [
    [m('s.confirm.board'), { board: board.name }],
    [m('s.confirm.what'), target ? firmwareText(board, target, 'label') : m(f.hybrid ? 's.what.both' : ADVANCED_NAMES[task] ?? `s.what.${word}`)],
    task === 'usb-drive' ? [m('ud.happens'), happens(c.driveChanges)] : [m('s.confirm.file'), from ?? ''],
    ...(task === 'windows' && f.edition ? [[m('s.confirm.version'), [f.edition.name, ', ', versionText(f.edition)]] as Row] : []),
    ...(task === 'windows' ? [[m('s.confirm.where'), m(`s.where.${f.dest}`), 'storage'] as Row] : []),
    ...(both ? [
      [m('s.confirm.armbian'), { spaced: both.local ? m('local.confirm', { file: both.file, where: m(f.hybridSd ? 's.where.card' : 's.where.emmc.short') }) : m('s.confirm.armbian.value', { what: imageWords(both), kernel: both.kernel, branch: branchWords(both.branch), where: m(f.hybridSd ? 's.where.card' : 's.where.emmc.short') }) }] as Row,
      [m('review.hybrid.default'), defaultSystem(c, f)] as Row] : []),
    ...localRow(f),
    ...(f.keepOffered ? [[m('armbian.boot'), [m(f.keep ? 'armbian.boot.keep' : f.armbianTo === 'drive' ? 'armbian.boot.card' : 'armbian.boot.replace'),
      ...(f.keepSd ? ['. ', m('armbian.boot.keep.windows')] : [])]] as Row] : []),
    // The storage is named in the first line of the question; what it is, is explained here.
    task === 'windows' && !f.hybridSd ? [m('s.confirm.erased'), erasedShort(c, w, f), 'storage'] : [m('s.confirm.erased'), erasedShort(c, w, f)],
    [m('s.confirm.checked'), checkedHow(c, f)],
    ...(task === 'windows' ? [[m('review.updates'), m('review.updates.off')] as Row] : []),
    ...(task === 'windows' ? [[m('s.confirm.time'), m(f.windowsToDrive ? 's.time.windows.drive' : 's.time.windows')] as Row]
      : task === 'armbian' && f.armbian ? [[m('s.confirm.time'), f.localImage ? m('cf.time.bar') : m('s.time.armbian', { size: sizeWords(f.armbian.size) })] as Row] : []),
    ...(ADVANCED_NAMES[task] ? [] : [[m('s.confirm.after'), [target ? firmwareText(board, target, 'done') : m(task === 'windows' && f.windowsToDrive ? 's.after.windows.drive' : f.keepSd ? 's.after.armbianKeepSd' : f.keep ? 's.after.armbianKeep'
      : f.driveTask && !f.factoryTask ? 's.after.armbianCard' : `s.after.${word}`, { board: board.name }),
    ...(f.hybrid ? [' ', m(f.hybridSd ? 's.after.armbian.card' : 's.after.armbian.emmc')] : [])]] as Row]),
  ];
}

function windowsRows(c: Choices, w: World, f: Facts): Row[] {
  const board = f.board!, { edition: e, releases: r, dest } = f;
  const emmc = dest === 'emmc', none = m('review.trim.none');
  const label = driverLabel(f);
  const trimmed = TRIM_KEYS.filter((k) => f.trim[k] && !(f.win10 && k === 'classicMenu')).map((k) => m(`trim.${k}`));
  const then = f.hybridSd ? [' ', m('review.then.armbian.sd')] : f.hybrid ? [' ', m('review.then.armbian')] : [];
  return [
    [m('review.windows'), e ? m('review.windows.value', { edition: e.name, version: versionText(e), build: `${e.build}${e.spBuild ? `.${e.spBuild}` : ''}`, file: c.windows!.fileName }) : notChosen],
    [m('review.winpe'), r?.winpe && f.winpe ? [`woa-rockchip ${r.winpe.tier.label} (${f.winpe.file})`, tierWord(r.winpe.tier)] : unavailable],
    [m('review.setup'), f.skipSetup ? m('review.setup.skip', { user: c.account.user, auto: c.account.autoLogonAlways ? m('review.setup.auto') : '' }) : m('review.setup.oobe')],
    ...(f.skipSetup ? [[m('review.intl'), m('review.intl.value', { locale: c.account.locale || m('setup.locale.none'), keyboard: c.account.keyboard || c.account.locale || m('setup.locale.none'),
      zone: c.account.timeZone || m('setup.timezone.none') })] as Row] : []),
    [m('review.updates'), m(f.skipUpdates ? 'review.updates.off' : 'review.updates.on')],
    [m('review.ssh'), c.ssh ? m('review.ssh.on', { key: c.sshKey.trim() ? m('review.ssh.key') : '' }) : m('review.ssh.off')],
    [m('review.drivers'), [m(f.packageThere ? 'review.drivers.package' : 'review.drivers.value', { label, file: f.driverRelease?.file ?? r?.winpe?.drivers?.file ?? '', extra: c.drivers ? m('review.drivers.extra', { name: c.drivers.name }) : '' }),
      f.driverNotice === 'warn' ? m('review.drivers.win10') : '', f.optionalDrivers.length ? m('review.drivers.optional', { list: f.optionalDrivers.join(', ') }) : '',
      f.ehciAsked ? m(f.ehci ? 'review.drivers.ehci' : 'review.drivers.ehci.off') : '']],
    [m('review.trim'), anyTrim(f.trim) ? join(trimmed, '; ') : none],
    [m('review.tools'), f.tools ? m('tools.on') : none],
    [m('review.charsiu'), f.charsiu ? m('review.charsiu.on', { tag: r?.charsiu?.tag ?? '' }) : none],
    [m('review.target'), m(`review.target.${dest}.${f.method}`)],
    ...(f.hybrid ? [[m('review.armbian'), f.hybridImage?.local ? f.hybridImage.file : f.hybridImage ? m('review.armbian.value', { what: imageWords(f.hybridImage), version: f.hybridImage.version, kernel: f.hybridImage.kernel }) : notChosen] as Row,
      ...localRow(f), [m('review.hybrid.default'), defaultSystem(c, f)] as Row] : []),
    ...(f.staged ? [[m('layout.label'), f.diskBytes ? join(layoutRows(f).map(([k, v]) => [k, ': ', v]), '; ') : m(f.dest === 'board-nvme' ? 'layout.preview.board' : 'layout.preview.later')] as Row] : []),
    ...(f.freshPossible ? [[m('review.fresh'), f.fresh ? m('review.fresh.on', { tag: f.firmwareTag, file: f.firmware?.file ?? '' }) : m('review.fresh.off')] as Row] : []),
    ...(f.fresh ? [[m('review.fresh.settings'), [m(f.freshKeep ? 'review.fresh.settings.keep' : 'review.fresh.settings.reset'), ...(f.hybrid && f.settingsWritten ? [' ', m('review.fresh.settings.boot')] : [])]] as Row] : []),
    [m('review.erased'), erasedExactly(c, w, f)!],
    ...(dest === 'board-nvme' ? [[m('review.erased.boardNvme.label'), m('review.erased.boardNvme', { board: board.name })] as Row] : []),
    ...(f.hybridSd ? [[m('review.erased.sd.label'), c.sdDrive ? m('review.erased.disk', { drive: driveName(w, c.sdDrive)! }) : m('review.sd.choose')] as Row,
      [m('review.hybrid.check'), f.fresh && f.hybridSdEmmc ? m('review.hybrid.check.fresh') : m('review.hybrid.check.value', { board: board.name })] as Row] : []),
    ...(f.staged ? [
      [m('review.written'), [m(emmc ? 'review.written.windows' : `review.written.windows.${dest}`, { size: c.windows ? formatBytes(c.windows.imageSize + 560e6) : '' }), f.onBoard || !emmc ? '' : m('review.written.maskrom')]] as Row,
      [m('review.checked'), f.skipRest && (!emmc || f.onBoard) ? m('cf.checked.skip') : !emmc ? m('review.checked.disk') : f.onBoard ? m('review.checked.here') : checkedHow(c, f)] as Row,
      [m('review.then'), [m(emmc ? 'review.then.windows' : dest === 'board-nvme' ? 'review.then.windows.board-nvme' : 'review.then.windows.disk'), ...then]] as Row,
    ] : [
      [m('review.checked'), emmc ? checkedHow(c, f) : m('review.checked.host.disk')] as Row,
      ...(f.hybridSd ? [[m('review.then'), m('review.then.armbian.sd')] as Row] : []),
    ]),
  ];
}

/** Everything: Advanced mode's Review page. */
export function fullSummary(c: Choices, w: World, f: Facts): Row[] {
  const { board, task, releases: r } = f;
  if (!board || !task) return [];
  const checked = m('review.checked'), written = m('review.written'), then = m('review.then'), erased = m('review.erased');
  const erasedRow: Row = [erased, erasedExactly(c, w, f) ?? ''];
  const a = f.armbian;
  const armbian = (what: string): Text => (a?.local && !a.version ? [a.file, '. ', m(what)] : a ? [m('review.restore.armbian', { what: imageWords(a), version: a.version, kernel: a.kernel, branch: a.branch, file: a.file }), '. ', m(what)] : unavailable);
  const p = c.factory;
  const factory = (what: string, vars?: Record<string, Text>): Text => (p ? [m('review.restore.factory', { file: p.fileName, chip: p.chip, model: p.model, version: p.version }), '. ', m(what, vars)] : notChosen);
  const features = firmwareFeatures(f);
  const featureRow: Row[] = features ? [[m('review.fwFeatures'), features]] : [];
  const target = targetOf(f);
  const rows = ((): Row[] => {
    if (task === 'windows') return windowsRows(c, w, f);
    if (task === 'upgrade') return [
      [m('review.firmware'), c.upgrade ? [c.upgrade.version ?? m('upgrade.noVersion'), ` (${c.upgrade.origin})`] : notChosen],
      [written, m('review.upgrade.written')],
      [m('review.upgrade.kept'), m(c.keepSettings ? 'review.upgrade.kept.keep' : 'review.upgrade.kept.reset')],
      ...settingsRow(c, f), [checked, m('review.upgrade.checked')], [then, m('review.upgrade.then')]];
    if (task === 'settings') return [
      [m('review.settings.read'), m(board.spi ? 'review.settings.read.spinor' : 'review.settings.read.emmc')],
      [m('review.settings.list'), f.options ? m('review.settings.list.value', { tag: w.settings?.tag ?? '?', n: f.options.length }) : r && f.firmwareUnknown ? m('list.wait') : w.settings?.why ? { said: w.settings.why } : { said: '' }],
      [written, m('review.settings.written')], [checked, m('review.settings.checked')]];
    if (task === 'partitions') return [
      [m('review.settings.read'), m('review.parts.read', { storage: storageWord(f) })], [written, m('review.parts.written')], [checked, m('review.parts.checked')]];
    if (task === 'usb-drive') return [
      [m('ud.happens'), happens(c.driveChanges)], [written, m('ud.fw.maybe')], [checked, m('ud.checked')], [then, m('s.after.usb-drive')]];
    if (f.driveTask) return [
      [written, task === 'armbian' ? armbian('review.drive.written.armbian') : task === 'factory-card' ? factory('review.drive.written.factory')
        : board.more && f.other ? m('review.drive.written.more', { project: f.other.project, tag: f.other.tag, file: f.other.file })
          : f.cardFirmware ? m('review.drive.written.uefi', { tag: f.firmwareTag, file: f.cardFirmware.file }) : unavailable],
      ...(task === 'uefi-sd' ? featureRow : []),
      ...(f.keepOffered ? [[m('armbian.boot'), f.keep ? [m('armbian.boot.keep'), '. ', m('armbian.boot.keep.windows')] : m('armbian.boot.card')] as Row] : []),
      ...(f.keepSd ? [[m('review.hybrid.default'), m('review.keepSd.default')] as Row, [m('review.hybrid.check'), m('review.keepSd.check', { board: board.name })] as Row] : []),
      erasedRow, [checked, m(f.skipRest ? 'cf.checked.skip' : 'review.stick.checked')],
      [then, f.keepSd ? m('review.keepSd.then') : task === 'factory-card' ? m(`sd.factory.${board.id}`) : m(`sd.boot.${board.sdBoot}.${task === 'armbian' ? 'armbian' : 'uefi'}`, { board: board.name })]];
    if (f.keep) return [
      [written, armbian('review.keep.written')],
      [m('review.fresh'), f.fresh ? m('review.fresh.on.armbian', { tag: f.firmwareTag, file: f.firmware?.file ?? '' }) : m('review.fresh.off')],
      ...(f.fresh ? [[m('review.fresh.settings'), [m(f.freshKeep ? 'review.fresh.settings.keep' : 'review.fresh.settings.reset'), ' ', m('review.fresh.settings.boot')]] as Row] : []),
      [m('review.hybrid.default'), m('review.keep.default')],
      [m('review.hybrid.check'), f.fresh ? m('review.keep.check.fresh') : m('review.keep.check', { board: board.name })],
      erasedRow, [checked, checkedHow(c, f)], [then, m('review.keep.then')]];
    if (f.adds) return [
      [written, armbian('add.written')], [m('add.room'), m('add.room.value')], erasedRow, [checked, checkedHow(c, f)], [then, m('add.then')]];
    if (f.restoreTask) return [
      [written, task === 'armbian' ? armbian('review.restore.written.armbian') : factory('review.restore.written.factory', { n: p?.partitions.filter((x) => x.lba !== null).length ?? 0 })],
      erasedRow, [checked, checkedHow(c, f)], [then, m(task === 'armbian' ? 'review.restore.then.armbian' : 'review.restore.then.factory')]];
    if (task === 'stick') return [
      [written, r?.winpe ? m('review.stick.written', { tag: r.winpe.tier.label, file: r.winpe.file }) : unavailable], erasedRow, [checked, m(f.skipRest ? 'cf.checked.skip' : 'review.stick.checked')]];
    if (board.otherUefi) return [
      [m('review.firmware'), f.other ? `${f.other.project} ${f.other.tag}, ${f.other.file}` : f.firmwareFile ? `${f.firmwareFile.file}, SHA-256 ${f.firmwareFile.sha256}` : f.fileAsked ? notChosen : unavailable],
      [written, task === 'uefi-keep' ? m(byLayout(board, 'review.fw.parts')) : m('review.fw.whole', { lba: 0 })],
      erasedRow, [checked, m('review.checked.fw.maskrom')], [then, firmwareText(board, target!, 'done')]];
    return [
      [m('review.firmware'), f.firmware ? [`edk2-rk3576 ${f.firmwareTag}, ${f.firmware.file}`, tierWord(r!.firmware!.tier)] : unavailable],
      ...(f.firmware ? featureRow : []),
      [written, target!.slice ? m('review.fw.slice', { a: target!.slice[0], b: target!.slice[1], lba: target!.lba }) : m('review.fw.whole', { lba: target!.lba })],
      erasedRow, ...settingsRow(c, f),
      [checked, m(f.onBoard ? 'review.checked.fw.here' : board.spi ? 'review.checked.fw.spi' : 'review.checked.fw.maskrom')],
      [then, firmwareText(board, target!, 'done')]];
  })();
  return [[m('review.board'), m(f.onBoard ? 'review.board.here' : f.adds ? 'add.board' : 'review.board.maskrom', { board: board.name })], ...rows, ...(task === 'armbian' || f.adds ? localRow(f) : [])];
}
