// The worker's side of the disk session: one message to open the disk, then
// the frames of usbdisk/frames.ts, over the port the page gave it. The other
// side is main/usb-disk.ts.

import type { OpenedDisk } from './flow';
import { UsbFailure, type Cause } from './fallback';
import { diskOver, openedInfo } from './frames';
import type { DiskRequest, Info } from './contract';

export interface OpenMessage { open: { token: Uint8Array; boardId: string; wholeDisk: boolean; bytes: number; again: boolean } }
/** A session started from the board's menu: which disk is it, and what does its firmware say? `any`: also one started by a request. */
export interface LookMessage { look: { boardId: string; any?: boolean } }
export type ToMain = OpenMessage | LookMessage | { frame: Uint8Array } | { close: true };
export type FromMain =
  /** The helper's answer to the open or the look: the info block. */
  | { opened: Uint8Array }
  | { failed: { cause: Cause; detail: string } }
  | { answer: Uint8Array }
  | { tell: string }
  | { log: string };

interface PortLike { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null }

export function openOver(port: PortLike, log: (l: string) => void, tell: (key: string) => void) {
  let waiting: { resolve(m: FromMain): void; reject(e: Error): void } | null = null;
  let dead: UsbFailure | null = null;
  port.onmessage = (e) => {
    const m = e.data as FromMain;
    if ('log' in m) { log(m.log); return; }
    if ('tell' in m) { tell(m.tell); return; }
    const w = waiting;
    waiting = null;
    if ('failed' in m) { dead = new UsbFailure(m.failed.cause, m.failed.detail); w?.reject(dead); return; }
    w?.resolve(m);
  };
  const ask = (m: ToMain) => new Promise<FromMain>((resolve, reject) => {
    if (dead) { reject(dead); return; }
    if (waiting) { reject(new Error('a disk request is still running')); return; }
    waiting = { resolve, reject };
    port.postMessage(m);
  });
  const look = async (boardId: string, any = false): Promise<Info> => {
    dead = null;
    const m = await ask({ look: { boardId, ...(any ? { any } : {}) } });
    if (!('opened' in m)) throw new UsbFailure('no-disk', 'no answer to the look');
    return openedInfo(m.opened);
  };
  const open = async (o: { request: DiskRequest; bytes: number; again: boolean }): Promise<OpenedDisk> => {
    dead = null;
    const { token, boardId, wholeDisk } = o.request;
    const m = await ask({ open: { token, boardId, wholeDisk, bytes: o.bytes, again: o.again } });
    if (!('opened' in m)) throw new UsbFailure('no-disk', 'no answer to the open request');
    return {
      disk: diskOver(async (frame) => { const a = await ask({ frame }); if (!('answer' in a)) throw new Error('no answer'); return a.answer; }),
      info: openedInfo(m.opened),
      close: () => port.postMessage({ close: true } satisfies ToMain),
    };
  };
  return { open, look };
}
