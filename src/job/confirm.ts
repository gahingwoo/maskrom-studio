// The one question before a write (renderer/confirm.tsx shows it): on the
// last page from what was chosen, and in the window once more from what the
// board said.

import { formatBytes, sizeWords } from '../shared/format';
import type { ArmbianChoice } from '../shared/ipc';
import { versionNotes } from '../shared/windows-version';
import type { Lost } from '../woa/before-write';
import { hasUefi, type WindowsTarget, type WoaBoard } from '../woa/boards';
import type { InstallAudit } from '../woa/install-audit';
import { MiB } from '../woa/windows-layout';
import { partName, whatIsThere } from '../renderer/confirm-facts';
import type { BoardRead, FirmwarePart } from './board-read';
import { byLayout, driveName, erasedShort, storageWord } from './erased';
import type { Facts } from './facts';
import { join, m, the, type Msg, type Text } from './say';
import { checkedHow, driverLabel, fullSummary, happens, kindOfImage, shortSummary, versionText, whereWords, type Row } from './summary';
import type { Choices, World } from './types';

export interface Question {
  board: Text;
  /** The storage, its size once it is known: "eMMC, 62.0 GB". */
  where: Text;
  /** Instead of the first line, when what happens depends on what the board has. */
  title: Text | null;
  /** Instead of "Start writing?" and of the name "Installed", for a job that is not about writing. */
  ask?: Text;
  installsAs?: Text;
  /** What is on it now and will be gone; for a firmware update, what stays. */
  lost: Text;
  /** False when nothing of the person's is erased. */
  erases: boolean;
  installs: Text;
  /** Files a program named, the Windows ISO and an Armbian image: the whole path, and what the program calls itself. */
  files?: Array<{ what: 'windows' | 'armbian'; path: string; by: string }>;
  time: Text;
  /** What could change the person's mind. */
  warnings: Text[];
  tick: Text;
  /** Under "Details". */
  more: Row[];
  /** The system table has to be chosen by hand in the firmware's Setup (TaishanPi 1M). */
  byHand: boolean;
}

const GB = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
const parts = (ps: Array<{ name: string; bytes: number }>, size: (n: number) => string) => ps.map((p) => `${partName(p.name)} (${size(p.bytes)})`).join(', ');
const lostText = (l: Lost): Text => (l.table === 'gpt' || l.table === 'mbr' ? (l.partitions.length ? parts(l.partitions, formatBytes) : m('s.fresh.found.table.empty')) : m(l.table === 'damaged' ? 'confirm.lost.damaged' : 'confirm.lost.none'));
const capacity = (n: number | null): Text => (n ? GB(n) : m('confirm.storage.unknown'));
const bootText = (b: { variables: string[]; skipped: string | null }): Text => (b.skipped ? m('confirm.boot.skipped', { why: b.skipped }) : b.variables.length ? m('confirm.boot.value', { vars: b.variables.join(', ') }) : m('confirm.boot.same'));

function firmwareRows(b: WoaBoard, f: FirmwarePart | undefined): Row[] {
  if (f?.mode === 'fresh') return [
    [m('confirm.fresh'), m('confirm.fresh.value', { next: f.next ?? '?', size: formatBytes(f.bytes), installed: f.installed ? m('confirm.fresh.installed', { v: f.installed }) : m('confirm.fresh.none') })],
    [m('confirm.fresh.settings'), f.settings === 'kept' ? m('confirm.fresh.settings.kept') : f.why ? m('confirm.fresh.settings.default.why', { why: f.why }) : m('confirm.fresh.settings.default')]];
  return [[m('confirm.kept'), b.otherUefi ? (f ? m(byLayout(b, 'confirm.kept.checked.other'), { v: f.installed || b.otherUefi.project }) : m(byLayout(b, 'confirm.kept.value.other')))
    : f ? m('confirm.kept.checked', { v: f.installed || '?' }) : m('confirm.kept.value')]];
}

/** What the board said, all of it. */
export function readRows(b: WoaBoard, r: BoardRead, f: Facts): Row[] {
  if (r.kind === 'usb-drive') return [[m('confirm.storage'), capacity(r.capacity)], ...(r.firmware ? [
    [m('ud.fw.old'), m('confirm.upgrade.versions.value', { installed: r.firmware.installed ?? m('upgrade.noVersion'), next: r.firmware.next ?? m('upgrade.noVersion') })],
    [m('review.upgrade.kept'), r.firmware.backup ? m('confirm.upgrade.kept', { path: r.firmware.backup }) : m('confirm.upgrade.none')]] as Row[] : [])];
  if (r.kind === 'add-armbian') return [[m('confirm.storage'), capacity(r.capacity)], [m('add.windows'), m('add.windows.value', { name: r.windows.name || '?', size: GB(r.windows.bytes) })],
    [m('confirm.armbian'), m('add.goes', { size: GB(r.armbian.bytes), lba: r.armbian.firstLba, n: r.armbian.index, file: r.armbian.label })], [m('confirm.sent'), formatBytes(r.totalBytes)]];
  const lost: Row[] = r.lost ? [[m('confirm.lost'), lostText(r.lost)]] : [];
  const usb: Row[] = 'usb' in r && r.usb ? [[m('way.label'), m('confirm.usb')]] : [];
  const removed = (ps: Array<{ name: string; bytes: number }>): Row => [m('confirm.removed'), ps.length ? parts(ps, GB) : r.lost && r.lost.table !== 'gpt' ? lostText(r.lost) : m('confirm.removed.none')];
  const applied = (xs: string[] | undefined): Row[] => (xs?.length ? [[m('review.uefiSettings'), xs.join(', ')]] : []);
  const storage = m('confirm.storage'), write = m('confirm.write'), sent = (n: number): Row => [m('confirm.sent'), formatBytes(n)];
  switch (r.kind) {
    case 'upgrade': return [
      [m('confirm.upgrade.emmc'), [`${r.manufacturer ?? '?'}, `, ...(r.capacity ? [`${GB(r.capacity)} (${r.capacity / 512} `, m('confirm.sectors'), ')'] : [m('confirm.storage.unknown')])]],
      [m('confirm.upgrade.versions'), m('confirm.upgrade.versions.value', { installed: r.installed ?? m('upgrade.noVersion'), next: r.next ?? m('upgrade.noVersion') })],
      [write, m('confirm.upgrade.write', { lba: r.lba, size: formatBytes(r.bytes) })],
      [m('review.upgrade.kept'), r.settings === 'kept' ? m('confirm.upgrade.kept', { path: r.backup ?? '' }) : m(r.settings === 'none' ? 'confirm.upgrade.none' : 'review.upgrade.kept.reset')],
      ...applied(r.applied)];
    case 'whole': return [[write, m('confirm.restore.whole', { label: f.armbian?.file ?? r.label, size: formatBytes(r.bytes) })], ...lost, [storage, capacity(r.capacity)], [m('review.erased'), m(hasUefi(b) ? 'review.restore.erased' : 'review.restore.erased.linux')], ...usb];
    case 'armbian-keep': return [...firmwareRows(b, r.firmware), removed(r.removed),
      [m('confirm.armbian'), m('confirm.keep.armbian', { size: GB(r.armbian.bytes), lba: r.armbian.firstLba, file: r.armbian.label })],
      [m('confirm.boot'), bootText({ ...r.boot, skipped: null })], sent(r.totalBytes), ...usb];
    case 'factory': return [[write, m('confirm.restore.factory', { n: r.partitions.length, model: r.model, version: r.version, size: formatBytes(r.bytes) })],
      [m('restore.factory.parts'), r.partitions.map((p) => `${p.name} @ ${p.lba}`).join(', ')], ...lost, [storage, capacity(r.capacity)], [m('review.erased'), m('review.restore.erased')]];
    case 'stage': return [...firmwareRows(b, r.firmware), removed(r.removed),
      [m('confirm.windowsGets'), r.chosen && r.layout ? m('confirm.windowsGets.chosen', { size: GB(r.windowsBytes), win: GB(r.layout.windowsBytes),
        data: r.layout.data ? m('confirm.layout.data', { size: GB(r.layout.data.bytes), fs: r.layout.data.fs === 'ntfs' ? 'NTFS' : 'exFAT', label: r.layout.data.label }) : '',
        free: r.layout.unallocatedBytes >= 512 * MiB ? m('confirm.layout.free', { size: GB(r.layout.unallocatedBytes) }) : '' }) : m('confirm.windowsGets.value', { size: GB(r.windowsBytes) })],
      ...(r.armbian ? [[m('confirm.armbian'), m('confirm.armbian.value', { size: GB(r.armbian.bytes), file: r.armbian.label })] as Row] : []),
      ...(r.boot ? [[m('confirm.boot'), bootText(r.boot)] as Row] : []),
      ...(r.acpi ? [[m('confirm.boot'), m(`confirm.acpi.${r.acpi.state}`, r.acpi.state === 'by-hand' ? { why: r.acpi.why } : {})] as Row] : []),
      ...(r.clock === 'limit' || r.clock === 'custom' ? [[m('confirm.clock'), m('confirm.clock.value')] as Row] : []), sent(r.totalBytes), ...usb];
    default: return [
      [write, m('confirm.write.value', { target: r.target, size: formatBytes(r.bytes), lba: r.lba })],
      [storage, r.capacity && r.spi ? [m('storage.spinor'), `, ${formatBytes(r.capacity)}`] : capacity(r.capacity)],
      ...(r.spi ? [[m('confirm.spi.next'), r.spi.next ?? m('confirm.spi.unknown')], [m('confirm.spi.settings'), m(`confirm.spi.settings.${r.spi.settings}`)]] as Row[] : []),
      ...(r.settings ? [[m('confirm.spi.settings'), r.settings.kept ? m('confirm.uefi.settings.kept', { a: r.settings.first, b: r.settings.last }) : m('confirm.uefi.settings.reset')] as Row] : []),
      // A GPT's partitions are the ones dropped; any other table, or none, is named here.
      ...(r.lost && r.lost.table !== 'gpt' ? lost : []), ...(r.dropped.length ? [[m('confirm.dropped'), parts(r.dropped, GB)] as Row] : []), ...applied(r.applied)];
  }
}

/** What this Windows still lacks on the board, as sentences. */
export function windowsNotes(b: WoaBoard, f: Facts, targets: WindowsTarget[]): Msg[] {
  const e = f.edition;
  return e ? versionNotes(e.version, targets, b.soc).map((k) => m(k, { version: versionText(e), board: b.name, where: whereWords(f.places) })) : [];
}

/** The storage shown to the person as a USB drive: nothing is erased, and the firmware is written only when the board's own cannot do it. */
function openQuestion(c: Choices, w: World, f: Facts, storage: Text, read: Extract<BoardRead, { kind: 'usb-drive' }> | null): Question {
  const changes = read?.changes ?? c.driveChanges, how = happens(changes), first = read?.firmware ?? null;
  const said = ['review.board', 'ud.happens', 's.confirm.board', 's.confirm.erased'];
  const page = (f.advanced ? fullSummary(c, w, f) : shortSummary(c, w, f)).filter(([k]) => !said.includes((k as Msg).key));
  return {
    board: { board: f.board!.name }, where: read?.capacity ? [storage, `, ${GB(read.capacity)}`] : storage, title: null, ask: m('ud.ask'), installsAs: m('ud.happens'), lost: erasedShort(c, w, f), erases: false,
    installs: first ? [m('ud.fw.first', { next: first.next ?? f.firmwareTag }), ' ', how] : how, time: m(first ? 'cf.time.short' : 'ud.time'), warnings: changes ? [m('ud.warn')] : [],
    tick: m(first ? 'cf.tick.fw' : changes ? 'ud.tick.changes' : 'ud.tick.read', { what: storage }),
    more: read ? [...readRows(f.board!, read, f), [m('cf.checked'), checkedHow(c, f), 'readBack']] : [...page, ...(f.advanced ? [] : [[m('review.written'), m('ud.fw.maybe')] as Row])], byHand: false,
  };
}

/** `read`: what the board said; null on the last page, before it was asked. `audit`: what the install leaves out. Null for a job that writes nothing by itself. */
export function question(c: Choices, w: World, f: Facts, read: BoardRead | null = null, audit: InstallAudit | null = null): Question | null {
  const { board, task } = f;
  if (!board || !task || task === 'settings' || task === 'partitions') return null;
  const word = storageWord(f), simple = !f.advanced, storage = word.key === 'storage.emmc' ? m('storage.board') : word, later = m('s.erase.card.later');
  if (task === 'usb-drive') return openQuestion(c, w, f, storage, read?.kind === 'usb-drive' ? read : null);
  const oneDrive = f.driveTask || task === 'stick', nvmeInBoard = f.windowsToDrive && f.dest === 'board-nvme';
  const cards: Text[] = [...(f.windowsToDrive ? [driveName(w, c.disk) ?? m(`s.erase.drive.${f.dest}`)] : []), ...(f.hybridSd ? [driveName(w, c.sdDrive) ?? later] : []), ...(oneDrive ? [driveName(w, c.drive) ?? later] : [])];
  const onBoard = !f.windowsToDrive && !oneDrive;
  const size = read?.capacity ? (read.kind === 'firmware' && read.spi ? formatBytes(read.capacity) : GB(read.capacity)) : null;
  const own: Text[] = onBoard ? [size ? [storage, `, ${size}`] : storage] : nvmeInBoard ? [m('cf.board.nvme')] : [];

  const keeps = task === 'upgrade' || task === 'uefi-keep', firmware = keeps || task === 'uefi' || task === 'uefi-sd';
  const there = !read || read.kind === 'upgrade' || read.kind === 'usb-drive' || read.kind === 'add-armbian' ? null : read.kind === 'stage' || read.kind === 'armbian-keep' ? read.removed : read.lost ? read.lost.partitions : read.kind === 'firmware' ? read.fresh?.found.partitions ?? read.dropped : null;
  // A firmware write that finds its firmware leaves everything else alone; a fresh install (Simple mode) does not.
  const replaces = read ? read.kind === 'upgrade' || (read.kind === 'firmware' && keeps && !read.fresh && !read.dropped.length) : keeps;
  const names = there ? whatIsThere(there) : [];
  // Short: the exact words, with what stays, are under "Details".
  const lost: Text = f.adds ? m('add.keeps') : !read ? (f.installsOrUpdates ? erasedShort(c, w, f) : replaces ? m('cf.now.fw') : nvmeInBoard ? m('cf.lost.board') : m(cards.length || task === 'windows' || f.keep ? 'cf.lost' : 'cf.lost.all'))
    : replaces ? m('cf.now.fw') : read.kind === 'firmware' && read.spi ? m('s.fresh.erased.spi')
      : [names.length ? m('cf.now', { names: names.join(', ') }) : m(there?.length ? 'cf.now.any' : 'cf.now.empty'), ...(f.hybridSd ? [' ', m('s.erase.card', { card: driveName(w, c.sdDrive) ?? '' })] : [])];

  const minutes = (n: number) => m('cf.time.write', { n: Math.max(2, Math.round(n / 12e6 / 60)) });
  const bytes = read && 'totalBytes' in read ? read.totalBytes : read && 'bytes' in read ? read.bytes : null;
  const bar = m('cf.time.bar');
  const time: Text = firmware ? m(task === 'uefi-sd' ? 'cf.time.bar' : 'cf.time.short')
    : task === 'windows' ? [f.fn && !f.windowsToDrive && c.windows ? minutes(bytes ?? c.windows.imageSize + 560e6) : bar, ...(f.method === 'host' && f.windowsToDrive ? [] : [' ', m('cf.time.windows')])]
      : (task === 'armbian' || f.adds) && f.armbian ? [...(read || f.localImage ? [] : [m('cf.time.download', { size: sizeWords(f.armbian.size) }), ' ']), !f.driveTask && (bytes ?? f.armbian.imageBytes) ? minutes((bytes ?? f.armbian.imageBytes)!) : bar]
        : bytes && !f.driveTask ? minutes(bytes) : bar;

  const from = (what: Text, file: string | undefined): Text => (file ? m('cf.from', { what, file }) : what);
  const linux = (x: ArmbianChoice): Text => x.local && !x.version ? m('local.image') : [`Armbian ${x.version}, `, kindOfImage(x)];
  const notChosen = m('review.notChosen'), next = read?.kind === 'firmware' ? read.fresh?.next ?? read.spi?.next : read?.kind === 'upgrade' ? read.next : null;
  const installs: Text = task === 'windows' ? join([f.edition ? from([f.edition.name, ', ', { brief: versionText(f.edition) }], c.windows?.fileName) : notChosen, ...(f.hybridImage ? [from(linux(f.hybridImage), f.hybridImage.local ? f.hybridImage.file : undefined)] : [])], '; ')
    : task === 'armbian' || f.adds ? (f.armbian ? from(linux(f.armbian), f.armbian.file) : notChosen)
      : f.factoryTask ? (c.factory ? from(`${c.factory.model} ${c.factory.version}`, c.factory.fileName) : notChosen)
        : task === 'stick' ? `WinPE ${f.releases?.winpe?.tier.label ?? ''}`
          : board.otherUefi ? (f.other ? from(`${f.other.project} ${f.other.tag}`, f.other.file) : f.firmwareFile ? f.firmwareFile.file : f.fileAsked ? notChosen : m('review.unavailable'))
            : task === 'upgrade' ? `edk2-rk3576 ${next ?? c.upgrade?.version ?? c.upgrade?.origin ?? ''}` : from(`edk2-rk3576 ${next ?? f.firmwareTag}`, task === 'uefi-sd' ? f.cardFirmware?.file : f.firmware?.file);

  const chosen = [f.windowsToDrive ? c.disk : null, f.hybridSd ? c.sdDrive : null, oneDrive ? c.drive : null];
  const mounted = w.drives.filter((x) => chosen.includes(x.device)).flatMap((x) => x.mountpoints);
  const without = audit?.leftOut.filter((x) => x.why === 'no-driver' || x.why === 'firmware-none') ?? [];
  const found = read?.kind === 'firmware' ? read.fresh?.found : undefined;
  const byHand = read?.kind === 'stage' && read.acpi?.state === 'by-hand';
  const warnings: Text[] = [
    ...(found ? [found.other ? m('s.fresh.other', { storage, other: found.other, board: board.name }) : m(found.badSettings ? 's.fresh.badSettings' : 's.fresh.none', { storage })] : []),
    ...(f.localImage?.local?.otherBoard ? [m('local.other', { file: f.localImage.file, other: f.localImage.local.otherBoard, board: board.name })] : []),
    ...(f.localImage && !f.localImage.local!.checked ? [m('local.checked.none')] : []),
    // Which version is the better one is said where the file is chosen.
    ...(task === 'windows' ? windowsNotes(board, f, [f.dest]).filter((x) => x.key !== 'ver.note.rk3588') : []),
    ...(task === 'windows' && f.driverNotice === 'warn' ? [m('drv.win10.warn.title', { label: driverLabel(f) })] : []),
    ...(audit?.leftOut.filter((x) => x.why === 'freezes').map((x) => m('audit.why.freezes', { what: m(x.what), detail: x.detail })) ?? []),
    ...(without.length > 2 ? [m('cf.drivers.more', { n: without.length })] : without.length ? [m('cf.drivers.missing', { list: join(without.map((x) => m(x.what)), ', ') })] : []),
    ...(byHand ? [m('confirm.acpi.title')] : []), ...(mounted.length ? [m('cf.mounted', { list: mounted.join(', ') })] : [])];

  const named = [...(task === 'windows' && c.windows?.named ? [{ what: 'windows' as const, ...c.windows.named }] : []), ...(f.localImage?.local?.named ? [{ what: 'armbian' as const, ...f.localImage.local.named }] : [])]
    .map(({ what, path, by }) => ({ what, path, by }));
  const place = m(c.dest === 'nvme' && f.windowsToDrive || task === 'stick' ? 'cf.drive' : 'cf.card');
  const places: Text[] = [...(onBoard ? [the(storage)] : []), ...(f.windowsToDrive ? [place] : []), ...(nvmeInBoard ? own : []), ...(f.hybridSd && !(f.windowsToDrive && place.key === 'cf.card') ? [m('cf.card')] : []), ...(oneDrive ? [place] : [])];
  // The first lines say these already.
  const said = simple ? ['s.confirm.board', 's.confirm.what', 's.confirm.file', 's.confirm.version', 's.confirm.time', ...(f.hybridSd ? [] : ['s.confirm.where'])] : ['review.board'];
  const page = (simple ? shortSummary(c, w, f) : fullSummary(c, w, f)).filter(([k]) => !said.includes((k as Msg).key));
  return {
    board: { board: board.name }, where: join(nvmeInBoard ? [...cards, ...own] : [...own, ...cards], ', '), title: !read && f.installsOrUpdates ? m('s.erase.depends.title') : null, lost, erases: !replaces && !f.adds, installs, ...(named.length ? { files: named } : {}), time, warnings,
    tick: f.adds ? m('add.tick') : m(replaces ? 'cf.tick.fw' : 'cf.tick', { what: join(places, { name: { en: ' and ', zh: '\u548c' } }) }),
    more: read ? [...readRows(board, read, f), [m('cf.checked'), checkedHow(c, f), 'readBack']] : page.map((x): Row => (['review.checked', 's.confirm.checked'].includes((x[0] as Msg).key) ? [x[0], x[1], 'readBack'] : x)),
    byHand,
  };
}
