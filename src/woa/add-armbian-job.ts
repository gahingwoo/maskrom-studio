// "Add Armbian beside Windows": the job on the board (woa-worker.ts). The
// board shows its eMMC as a USB disk, started from the firmware's own menu.
// Over MaskROM the loader of these boards reads only the first 32 MiB, so
// neither Windows nor the backup partition table could be looked at there,
// and nothing written could be compared.
//
// First everything is read and checked, then the old tables and what lies in
// the firmware's slot are kept on the computer, then the person is asked.
// Each part is read back before the next one is written. When a part fails,
// what was there is put back, and the result says whether that worked.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { Ntfs, NtfsError } from '../repair/ntfs';
import { STORAGE, type DiskRequest } from '../usbdisk/contract';
import { UsbFailure } from '../usbdisk/fallback';
import type { OpenedDisk } from '../usbdisk/flow';
import { DISK_BLOCK, type Disk } from '../usbdisk/frames';
import { AddError, planAddArmbian, type AddPlan, type AddWrite } from './add-armbian';
import { SLOT_LBA, type ArmbianParts } from './armbian-hybrid';
import { checkArmbianOnce } from './armbian-once';
import type { WoaBoard } from './boards';
import { checkBoardFirmware } from './fresh-firmware';
import { parsePrimaryGpt, PRIMARY_SECTORS, SECTOR, TYPE_BASIC_DATA } from './gpt';
import { bytesSource } from './pieces';
import type { UsbHooks } from './usb-job';

/** What the page asks with. */
export interface AddSummary {
  kind: 'add-armbian';
  capacity: number;
  windows: { name: string; bytes: number };
  armbian: { index: number; firstLba: number; bytes: number; label: string };
  totalBytes: number;
}
/** `zh`: the reason in Chinese, for the sentences of add-armbian.ts. `room`: too little of it; the page says how to make some. `partly`: a table may be wrong. */
export type AddResult = { ok: true; written: number; capacity: number; summary: AddSummary; skipped?: true } | { ok: false; written: number; reason: string; zh?: string; detail?: string; room?: true; partly?: string };

export interface AddHooks {
  stage(s: 'detect' | 'probe' | 'confirm'): void;
  log(line: string): void;
  /** Keeps files on the computer; the reason when it fails. */
  keep(files: Array<{ name: string; data: Uint8Array }>, notes: string[]): Promise<string | null>;
  confirm(s: AddSummary): Promise<boolean>;
}

const NOTHING = 'Nothing was written.';
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Windows on the volume was shut down and wants no check. Throws AddError otherwise. */
export async function windowsAtRest(read: (at: number, n: number) => Promise<Uint8Array>, start: number, bytes: number): Promise<void> {
  let v: Ntfs, asleep: boolean, marked: boolean;
  try {
    v = await Ntfs.open(read, start, bytes);
    [asleep, marked] = [await v.hibernated(), await v.marked()];
  } catch (e) {
    if (!(e instanceof NtfsError)) throw e;
    throw new AddError('dirty', `The Windows file system could not be read through: ${e.message} ${NOTHING}`, `无法完整读取 Windows 文件系统：${e.message} 未写入任何内容。`);
  }
  if (asleep) throw new AddError('asleep', `Windows is asleep, not shut down. Start it and hold Shift while you choose Shut down. ${NOTHING}`, 'Windows 处于休眠状态，没有真正关机。请启动 Windows，按住 Shift 再选“关机”。未写入任何内容。');
  if (marked) throw new AddError('dirty', `Windows wants to check its disk. Start it, let the check finish and shut it down. ${NOTHING}`, 'Windows 需要检查磁盘。请启动 Windows，等检查完成后再关机。未写入任何内容。');
}

export async function addArmbian(o: { board: WoaBoard; armbian: ArmbianParts; label: string; desktop: boolean; usb: UsbHooks; hooks: AddHooks; random(n: number): Uint8Array; minBytes?: number }): Promise<AddResult> {
  const { board, usb, hooks } = o;
  const stop = (reason: string, detail?: string): AddResult => ({ ok: false, written: 0, reason: `${reason} ${NOTHING}`, ...(detail ? { detail } : {}) });
  hooks.stage('detect');
  let opened: OpenedDisk | null = null, stay = false;
  try {
    const info = await usb.look(board.id);
    if (info.storage !== STORAGE.emmc) return stop('The board shows another storage, not its eMMC. Choose the eMMC in the board\'s menu.');
    if (!info.canWrite) return stop('The board shows its storage read only. Start the USB disk mode again and let the computer write.');
    if (!/^\d{6}$/.test(info.code) || !(await usb.sameCode(info.code))) return stop('The number on the board\'s screen is another one: this is not the board you mean.');
    const request: DiskRequest = { token: info.token, boardId: board.id, storage: 'emmc', wholeDisk: info.wholeDisk };
    opened = await usb.open({ request, bytes: info.bytes, again: false });
    const { disk } = opened;
    hooks.stage('probe');
    const bytes = async (at: number, n: number) => {
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i += DISK_BLOCK) out.set(await disk.read(at + i, Math.min(DISK_BLOCK, n - i)), i);
      return out;
    };
    const read = (lba: number, n: number) => bytes(lba * SECTOR, n * SECTOR);
    const diskSectors = Math.floor(info.bytes / SECTOR);

    // The firmware: this board's, and one whose SPL starts what lies in the slot.
    const fw = await checkBoardFirmware(board, read, `Update the boot firmware first. ${NOTHING}`);
    if (!fw.ok) return { ok: false, written: 0, reason: fw.reason };
    const once = await checkArmbianOnce(board, read, 'slot');
    if (!once.ok) return { ok: false, written: 0, reason: once.reason };
    hooks.log(`Firmware on the eMMC: edk2-rk3576 ${fw.version ?? '(version not found)'}, ArmbianOnce/1 at byte 0x${once.offset.toString(16)}; not written.`);

    const head = await read(0, PRIMARY_SECTORS), tail = await read(diskSectors - 33, 33);
    const firstSectors: Record<number, Uint8Array> = {};
    try { for (const p of parsePrimaryGpt(head).partitions) if (p.firstLba < diskSectors) firstSectors[p.index] = await read(p.firstLba, 1); } catch { /* the plan says what is wrong with the table */ }
    const plan = planAddArmbian({ board, diskSectors, head, tail, firstSectors, armbian: o.armbian, slotBefore: await read(SLOT_LBA, o.armbian.fit.size / SECTOR), desktop: o.desktop, rand: o.random, ...(o.minBytes ? { minBytes: o.minBytes } : {}) });
    for (const p of parsePrimaryGpt(head).partitions) {
      if (p.type === TYPE_BASIC_DATA && String.fromCharCode(...firstSectors[p.index].subarray(3, 11)) === 'NTFS    ') await windowsAtRest(bytes, p.firstLba * SECTOR, (p.lastLba - p.firstLba + 1) * SECTOR);
    }
    const all = [plan.root, plan.slot, ...plan.backup, ...plan.primary];
    if (all.some((w) => info.protect.some((s) => w.lba * SECTOR < s.end && w.lba * SECTOR + w.source.size > s.start))) return stop('The firmware protects a place this job writes. Start the USB disk mode from the board\'s own menu.');

    const win = plan.windows, summary: AddSummary = { kind: 'add-armbian', capacity: info.bytes, windows: { name: win.name, bytes: (win.lastLba - win.firstLba + 1) * SECTOR },
      armbian: { index: plan.partition.index, firstLba: plan.partition.firstLba, bytes: plan.partition.bytes, label: o.label }, totalBytes: all.reduce((n, w) => n + w.source.size, 0) };
    const kept = await hooks.keep(plan.save, [
      'gpt-primary and gpt-backup: the two copies of the partition table, before Armbian was added.',
      `slot: what was at sector ${SLOT_LBA}, where Armbian's U-Boot goes, inside the firmware partition.`,
      'To put the table back: Partitions, "Import a table", gpt-primary-sectors-0-33.bin. The Armbian partition is gone then, Windows stays.']);
    if (kept !== null) return stop('The copy of the partition table could not be saved on this computer.', kept);
    hooks.stage('confirm');
    if (!(await hooks.confirm(summary))) return stop('Stopped before writing.');
    // The question can have been open for hours.
    if (!same(await read(0, PRIMARY_SECTORS), head) || !same(await read(diskSectors - 33, 33), tail)) return stop('The board\'s partition table is not the one shown any more. Start again.');

    const r = await writePlan(disk, plan, usb, hooks.log);
    if (!r.ok) { stay = !!r.partly; return r; }
    return { ok: true, written: r.written, capacity: info.bytes, summary, ...(r.skipped ? { skipped: true as const } : {}) };
  } catch (e) {
    if (e instanceof AddError) return { ok: false, written: 0, reason: e.en, zh: e.zh, ...(e.code === 'no-room' || e.code === 'not-at-end' ? { room: true as const } : {}) };
    const detail = String((e as Error)?.message ?? e);
    return stop('The board\'s USB disk could not be used.', e instanceof UsbFailure ? `${e.cause_}: ${detail}` : detail);
  } finally {
    // Nothing more to do on the board: it starts again. Not while one of its tables is wrong; that is the person's to decide.
    if (opened && !stay) try { await opened.disk.end('restart'); } catch (e) { hooks.log(`USB disk: end: ${(e as Error).message}`); }
    opened?.close();
  }
}

/** Writes the plan, each part read back before the next; puts back what was there when one fails. */
export async function writePlan(disk: Disk, plan: AddPlan, on: Pick<UsbHooks, 'stage' | 'progress' | 'skip'>, log: (line: string) => void): Promise<{ ok: true; written: number; skipped: boolean } | Extract<AddResult, { ok: false }>> {
  const total = [plan.root, plan.slot, ...plan.backup, ...plan.primary].reduce((n, w) => n + w.source.size, 0);
  let written = 0, skipped = false;
  /** Made while writing, so that the check does not read the source again. */
  const sums = new Map<AddWrite, string>();
  const put = async (w: AddWrite, count = true) => {
    const sum = sha256.create();
    for (let at = 0; at < w.source.size; at += DISK_BLOCK) {
      const d = w.source.read(at, Math.min(DISK_BLOCK, w.source.size - at));
      await disk.write(w.lba * SECTOR + at, d);
      sum.update(d);
      if (count) { written += d.length; on.progress('write', written, total); }
    }
    sums.set(w, bytesToHex(sum.digest()));
    // On the storage before anything that builds on it.
    await disk.flush();
  };
  const holds = async (w: AddWrite, show = false) => {
    const sum = sha256.create(), wanted = sums.get(w), bad = (at: number) => new Error(`${w.label} does not read back as written (sector ${w.lba + Math.floor(at / SECTOR)})`);
    for (let at = 0; at < w.source.size; at += DISK_BLOCK) {
      // Only the file system in the free space may be skipped (shared/verify.ts): it lies far behind the first 32 MiB.
      if (show && on.skip?.on) { skipped = true; return; }
      const n = Math.min(DISK_BLOCK, w.source.size - at), d = await disk.read(w.lba * SECTOR + at, n);
      if (wanted) sum.update(d); else if (!same(d, w.source.read(at, n))) throw bad(at);
      if (show) on.progress('check', at + n, w.source.size, true);
    }
    if (wanted && bytesToHex(sum.digest()) !== wanted) throw bad(0);
  };
  let step: 'root' | 'slot' | 'backup' | 'primary' = 'root';
  try {
    on.stage('write');
    await put(plan.root);
    on.stage('check');
    await holds(plan.root, true);
    step = 'slot';
    await put(plan.slot);
    await holds(plan.slot);
    for (step of ['backup', 'primary'] as const) {
      for (const w of plan[step]) await put(w);
      for (const w of plan[step]) await holds(w);
    }
    log(`Armbian added: ${written} bytes written. ${skipped ? 'The check of its file system was skipped; its boot loader and the partition tables read back equal.' : 'All read back and equal.'}`);
    return { ok: true, written, skipped };
  } catch (e) {
    const detail = String((e as Error)?.message ?? e);
    log(`Stopped in the step "${step}": ${detail}`);
    if (step === 'root') return { ok: false, written, reason: 'Writing Armbian failed. Only free space was written: Windows and the partition table are as they were. Run the task again.', detail };
    const failed = await putBack(plan, step, put, holds);
    if (failed === null) { log('What was there before is back: both partition tables and the firmware\'s slot.'); return { ok: false, written, reason: 'Adding Armbian failed. The old partition table is back on the board, and Windows is as it was. Run the task again.', detail }; }
    log(`Putting back failed: ${failed}`);
    // At every point of the writes above one of the two tables is whole and has every partition of Windows (add-armbian.ts).
    return { ok: false, written, partly: 'eMMC', detail: `${detail} / ${failed}`,
      reason: 'Adding Armbian failed, and the old partition table could not be put back. One complete copy of the table is still on the eMMC, and Windows itself was not written. Put the saved copy back before you use the board: Partitions, "Import a table".' };
  }
}

/** Null when everything is as before; else what went wrong. The table that is whole is never written before the other one is whole again. */
async function putBack(plan: AddPlan, step: 'slot' | 'backup' | 'primary', put: (w: AddWrite, count?: boolean) => Promise<void>, holds: (w: AddWrite) => Promise<void>): Promise<string | null> {
  const { head, tail, slot } = plan.old, at = (w: AddWrite, data: Uint8Array): AddWrite => ({ ...w, source: bytesSource(data) });
  const primary = [at(plan.primary[0], head.slice(2 * SECTOR)), at(plan.primary[1], head.slice(SECTOR, 2 * SECTOR))];
  const backup = [at(plan.backup[0], tail.slice(0, -SECTOR)), at(plan.backup[1], tail.slice(-SECTOR))];
  try {
    // The primary first: the new backup is whole while that one is not.
    if (step === 'primary') for (const w of primary) await put(w, false);
    if (step === 'primary') for (const w of primary) await holds(w);
    if (step !== 'slot') for (const w of backup) await put(w, false);
    await put(at(plan.slot, slot), false);
    for (const w of [...primary, ...backup, at(plan.slot, slot)]) await holds(w);
    return null;
  } catch (e) { return String((e as Error)?.message ?? e); }
}
