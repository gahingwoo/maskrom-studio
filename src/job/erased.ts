// What a job erases, in two lengths: one or two sentences for a person who
// does not know what a partition is, and the exact places. The question
// before Start is made from the same facts.

import { sizeWords } from '../shared/format';
import type { WebflashTarget } from '../web/webflash/boards';
import { firmwareTargets, hasUefi, type WoaBoard } from '../woa/boards';
import type { Facts } from './facts';
import { m, type Msg, type Text } from './say';
import type { Choices, World } from './types';

/** Words of a board's firmware choice: the English is in the board list, the dictionary has the others. */
export function firmwareText(b: WoaBoard, target: Pick<WebflashTarget, 'id'>, field: 'label' | 'note' | 'erases' | 'done'): Msg {
  const key = `fw.${b.id}.${target.id}.${field}`;
  if (field === 'label') return { key, or: m(`fw.${target.id}.label`) };
  return { key, en: (firmwareTargets(b).find((x) => x.id === target.id)?.[field] as string | undefined) ?? '' };
}
export const targetOf = (f: Facts) => (f.board && (f.task === 'uefi' || f.task === 'uefi-keep') ? firmwareTargets(f.board).find((x) => x.id === f.task) ?? null : null);

/** A drive by its name, size and device: two readers of one maker have the same name. */
export function driveName(w: World, device: string | null): string | null {
  const x = w.drives.find((y) => y.device === device);
  return x ? `${x.description} (${sizeWords(x.size)}, ${x.device})` : device;
}
/** Another project's firmware by its layout (woa/other-uefi.ts). */
export const byLayout = (b: WoaBoard | null, key: string): string => (b?.otherUefi?.layout === 'rk3588' ? `${key}.rk3588` : key);

/** In short, for everybody. */
export function erasedShort(c: Choices, w: World, f: Facts): Text {
  const { board, task, dest } = f;
  const later = m('s.erase.card.later');
  if (task === 'windows') {
    const first = f.windowsToDrive ? m(dest === 'board-nvme' ? 's.erase.installer' : 's.erase.drive', { drive: driveName(w, c.disk) ?? m(`s.erase.drive.${dest}`) }) : m('s.erase.windows');
    return [first, ...(dest === 'board-nvme' && board ? [' ', m('s.erase.boardNvme', { board: board.name })] : []),
      ...(f.hybridSd ? [' ', m('s.erase.card', { card: driveName(w, c.sdDrive) ?? later })] : [])];
  }
  // The tasks only Advanced mode shows, for an assistant or a page that shows them in short one day.
  if (f.adds) return m('add.keeps');
  if (task === 'usb-drive') return m(c.driveChanges ? 'ud.keep.changes' : 'ud.keep');
  if (task === 'settings' || task === 'partitions') return m('s.erase.none.title');
  if (task === 'stick' || task === 'uefi-sd') return c.drive ? m('review.stick.erased', { drive: driveName(w, c.drive)! }) : m(task === 'stick' ? 'review.stick.choose' : 'review.drive.choose');
  if (f.driveTask) return m(f.factoryTask ? 's.erase.card.factory' : 's.erase.card', { card: driveName(w, c.drive) ?? later });
  const target = targetOf(f);
  if (task === 'upgrade') return m('s.erase.upgrade');
  if (task === 'uefi-keep' && board?.spi) return m('s.erase.upgrade.spi');
  if (board && target) return firmwareText(board, target, 'erases');
  return m(f.keep ? 's.erase.armbianKeep' : board && !hasUefi(board) ? 's.erase.all.linux' : 's.erase.all');
}

/** Exactly, for the summary with everything in it; null for a job that erases nothing. */
export function erasedExactly(c: Choices, w: World, f: Facts): Text | null {
  const { board, task, dest } = f;
  if (!board || !task) return null;
  if (task === 'windows') {
    if (dest === 'emmc') return m(f.fresh ? 'review.erased.fresh' : board.otherUefi ? byLayout(board, 'review.erased.windows.other') : 'review.erased.windows');
    return c.disk ? m('review.erased.disk', { drive: driveName(w, c.disk)! }) : m('review.disk.choose');
  }
  if (f.driveTask) return c.drive ? m('review.stick.erased', { drive: driveName(w, c.drive)! }) : m('review.drive.choose');
  if (f.keep) return m('review.keep.erased');
  if (f.adds) return m('add.keeps');
  if (f.restoreTask) return m(hasUefi(board) ? 'review.restore.erased' : 'review.restore.erased.linux');
  if (task === 'stick') return c.drive ? m('review.stick.erased', { drive: driveName(w, c.drive)! }) : m('review.stick.choose');
  const target = targetOf(f);
  return target ? firmwareText(board, target, 'erases') : null;
}

const GB = (n: number) => `${(n / 1e9).toFixed(1)} GB`;
export const storageWord = (f: Facts): Msg => m(f.task !== 'windows' && f.board?.firmwareStorage === 'spinor' ? 'storage.spinor' : 'storage.emmc');

/** What happens when Start is pressed on the page that shows everything. */
export function beforeStart(c: Choices, w: World, f: Facts): { title: Msg; text: Text } | null {
  const { board, task } = f;
  if (!board || !task) return null;
  const later = m('s.erase.card.later');
  const drive = driveName(w, c.drive) ?? later, disk = driveName(w, c.disk) ?? m(`s.erase.drive.${c.dest === 'emmc' ? 'sd' : c.dest}`), card = driveName(w, c.sdDrive) ?? later;
  const ask = (name: string, vars?: Record<string, Text>, text = `ask.${name}.text`) => ({ title: m(`ask.${name}.title`), text: m(text, vars) });
  if (f.driveTask) return ask('drive', { drive }, f.keepSd ? 'ask.keepSd.text' : 'ask.drive.text');
  if (f.keep) return ask('keep');
  if (f.adds) return ask('add');
  if (f.restoreTask) return ask('restore');
  if (task === 'stick') return ask('stick');
  if (f.hybridSdEmmc) return ask('hybridSd.emmc', { board: board.name, card });
  if (f.hybridSd) return ask('hybridSd', { board: board.name, drive: disk, card });
  if (f.windowsToDrive) return ask('disk', { drive: disk });
  if (task === 'windows' && f.method === 'host') return ask('host');
  if (!f.onBoard) return ask('connect');
  const e = w.here?.emmc;
  return { title: m('ask.here.title', { storage: storageWord(f) }), text: [
    ...(e && (task === 'windows' || board.firmwareStorage === 'emmc') ? [`${e.model}, ${e.device}, ${GB(e.bytes)}. `] : []),
    ...(task === 'windows' ? [m('ask.here.windows')] : []), m('ask.here.password')] };
}
