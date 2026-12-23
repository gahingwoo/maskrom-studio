/// <reference lib="webworker" />
// The worker of the page "Repair Windows" (renderer/repair-view.tsx): it has
// the disk session (usbdisk/port.ts) as long as the page is open.

import { openOver } from '../usbdisk/port';
import type { BoardId } from '../woa/boards';
import { RepairSession, type Answer, type RepairAsk } from './session';

export type RepairRequest =
  | { type: 'repair-start'; boardId: BoardId; usb?: { port: MessagePort } }
  | { type: 'repair-ask'; ask: RepairAsk }
  | { type: 'repair-code'; same: boolean }
  | { type: 'repair-kept'; error: string | null };
export type RepairEvent =
  | { type: 'log'; line: string }
  /** A message key: what the person has to do or wait for. */
  | { type: 'tell'; key: string }
  | { type: 'code'; code: string }
  | { type: 'progress'; done: number; total: number }
  | { type: 'keep'; files: Array<{ name: string; data: Uint8Array }>; notes: string[] }
  | { type: 'answer'; answer: Answer };

const post = (m: RepairEvent) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
let waiting: ((m: RepairRequest) => void) | null = null;
const wait = (m: RepairEvent) => new Promise<RepairRequest>((r) => { waiting = r; post(m); });
let session: RepairSession | null = null;

self.addEventListener('message', async (ev: MessageEvent<RepairRequest>) => {
  const m = ev.data;
  if (m.type === 'repair-code' || m.type === 'repair-kept') { const w = waiting; waiting = null; w?.(m); return; }
  if (m.type === 'repair-start') {
    if (!m.usb) { post({ type: 'answer', answer: { ok: false, fault: 'usb' } }); return; }
    const usb = openOver(m.usb.port, (line) => post({ type: 'log', line }), (key) => post({ type: 'tell', key }));
    session = new RepairSession(m.boardId, { look: (b) => usb.look(b, true), open: usb.open }, {
      log: (line) => post({ type: 'log', line }),
      sameCode: async (code) => { const a = await wait({ type: 'code', code }); return a.type === 'repair-code' && a.same; },
      progress: (done, total) => post({ type: 'progress', done, total }),
      keep: async (files, notes) => { const a = await wait({ type: 'keep', files, notes }); return a.type === 'repair-kept' ? a.error : 'no answer'; },
    });
    post({ type: 'answer', answer: await session.open() });
    return;
  }
  post({ type: 'answer', answer: session ? await session.ask(m.ask) : { ok: false, fault: 'usb' } });
});
