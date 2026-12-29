// One visit of the page "Repair Windows" to a board: the disk is opened once,
// then asked for one thing after the other. No browser parts here, so that
// the tests run it against a pretend disk.

import type { Info } from '../usbdisk/contract';
import { SECTOR } from '../usbdisk/contract';
import { UsbFailure } from '../usbdisk/fallback';
import type { OpenedDisk } from '../usbdisk/flow';
import { DISK_BLOCK } from '../usbdisk/frames';
import { STORAGE, type StorageKind } from '../usbdisk/contract';
import { parsePrimaryGpt } from '../woa/gpt';
import type { BoardId } from '../woa/boards';
import { backwards, decodeKept, encodeKept } from './copy';
import { apply, PatchFailed, type DiskIo } from './patch';
import { BoardWindows, Refused, type Action, type Change, type Reason, type WindowsState } from './windows';
import { zip } from './zip-write';

/** `update`: this session knows the board, the firmware said which it is. */
export type RepairAsk = Exclude<Action, { do: 'update' }> | Omit<Extract<Action, { do: 'update' }>, 'board'> | { do: 'logs'; app: string } | { do: 'undo' } | { do: 'undo-file'; file: Uint8Array } | { do: 'end' };

/** repair.no.<reason> on the page; the rest is English and goes below it. */
export type Fault = Reason | 'read-only' | 'other-board' | 'usb' | 'not-kept' | 'not-a-copy' | 'other-disk' | 'failed-restored' | 'failed-partly' | 'failed';
export interface Answer { ok: boolean; fault?: Fault; detail?: string; state?: WindowsState; /** The zip of the logs. */ zip?: Uint8Array; /** A change can be put back. */ undo?: boolean }

export interface SessionHooks {
  log(line: string): void;
  sameCode(code: string): Promise<boolean>;
  progress(done: number, total: number): void;
  /** Saves files on the computer; the reason when it fails. Nothing is written to the board before. */
  keep(files: Array<{ name: string; data: Uint8Array }>, notes: string[]): Promise<string | null>;
}
export interface UsbSide { look(board: string): Promise<Info>; open(o: { request: { token: Uint8Array; boardId: BoardId; storage: StorageKind; wholeDisk: boolean }; bytes: number; again: boolean }): Promise<OpenedDisk> }

export class RepairSession {
  private opened: OpenedDisk | null = null;
  private windows: BoardWindows | null = null;
  private disk = '';
  private last: Change | null = null;
  constructor(private board: BoardId, private usb: UsbSide, private h: SessionHooks) {}

  async open(): Promise<Answer> {
    try {
      const info = await this.usb.look(this.board);
      if (!info.canWrite) return { ok: false, fault: 'read-only' };
      if (!/^\d{6}$/.test(info.code) || !(await this.h.sameCode(info.code))) return { ok: false, fault: 'other-board' };
      const storage = (Object.keys(STORAGE) as StorageKind[]).find((k) => STORAGE[k] === info.storage) ?? 'emmc';
      this.opened = await this.usb.open({ request: { token: info.token, boardId: this.board, storage, wholeDisk: info.wholeDisk }, bytes: info.bytes, again: false });
      const io = this.io();
      try { this.disk = parsePrimaryGpt(await io.read(0, 34 * SECTOR)).diskGuid; } catch { /* BoardWindows says it */ }
      this.windows = await BoardWindows.open(io, this.h.log);
      return await this.now();
    } catch (e) { return this.fault(e); }
  }

  /** One thing the page asks for. */
  async ask(a: RepairAsk): Promise<Answer> {
    try {
      if (a.do === 'end') {
        await this.opened!.disk.flush();
        await this.opened!.disk.end('restart');
        this.close();
        return { ok: true };
      }
      if (a.do === 'undo-file') {
        const k = decodeKept(a.file);
        if (!k) return { ok: false, fault: 'not-a-copy' };
        if (k.disk !== this.disk) return { ok: false, fault: 'other-disk' };
        await this.back(k.pieces, k.what);
        return await this.now();
      }
      if (!this.windows) return { ok: false, fault: 'no-windows' };
      if (a.do === 'logs') return { ok: true, zip: await zip(await this.windows.collect(a.app, this.h.progress)) };
      if (a.do === 'undo') {
        if (!this.last) return await this.now();
        await this.back(this.last.pieces, this.last.what);
        this.last = null;
        return await this.now();
      }
      const c = await this.windows.change(a.do === 'update' ? { ...a, board: this.board } : a);
      const notes = [`Before a change to Windows on the board (${this.board}), ${new Date().toISOString()}`, ...c.what.map((w) => `Change: ${w}`),
        'change.undo puts it back: "Repair Windows on the board", "Use a kept copy". The other files are the originals, whole.'];
      const no = await this.h.keep([{ name: 'change.undo', data: encodeKept({ disk: this.disk, what: c.what, pieces: c.pieces }) }, ...c.originals], notes);
      if (no !== null) return { ok: false, fault: 'not-kept', detail: no };
      this.windows = await this.windows.write(c, (done, total) => this.h.progress(Math.round(done / 1e6), Math.round(total / 1e6)));
      this.last = { ...c, fresh: undefined };
      return await this.now();
    } catch (e) { return this.fault(e); }
  }

  close(): void { this.opened?.close(); this.opened = null; this.windows = null; }

  private async back(pieces: Change['pieces'], what: string[]): Promise<void> {
    await apply(this.io(), backwards(pieces), true);
    this.h.log(`Put back: ${what.join('; ')}`);
    this.windows = await BoardWindows.open(this.io(), this.h.log);
  }

  private async now(): Promise<Answer> { return { ok: true, state: await this.windows!.state(), undo: !!this.last }; }

  private io(): DiskIo {
    const d = this.opened!.disk;
    return {
      flush: () => d.flush(),
      write: (at, data) => d.write(at, data),
      read: async (at, length) => {
        if (length <= DISK_BLOCK) return d.read(at, length);
        const out = new Uint8Array(length);
        for (let i = 0; i < length; i += DISK_BLOCK) out.set(await d.read(at + i, Math.min(DISK_BLOCK, length - i)), i);
        return out;
      },
    };
  }

  private fault(e: unknown): Answer {
    const detail = String((e as Error)?.message ?? e);
    this.h.log(`Stopped: ${detail}`);
    if (e instanceof Refused) return { ok: false, fault: e.reason, ...(detail !== e.reason ? { detail } : {}) };
    if (e instanceof PatchFailed) return { ok: false, fault: detail.startsWith('The disk changed') ? 'started-since' : e.restored ? 'failed-restored' : 'failed-partly', detail };
    if (e instanceof UsbFailure) return { ok: false, fault: 'usb', detail: `${e.cause_}: ${detail}` };
    return { ok: false, fault: 'failed', detail };
  }
}
