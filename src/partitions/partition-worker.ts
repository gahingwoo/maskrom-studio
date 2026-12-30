/// <reference lib="webworker" />
// Dedicated worker for one job of the Partitions page (job.ts), over the
// WASM rkdeveloptool or, on Windows, the Rockusb helper, as woa-worker.ts.

import { createRunner } from '../maskrom/runner';
import { checkedRunner, sayWhoHolds } from '../maskrom/checked-runner';
import { prepareLoaderMode } from '../maskrom/loader-mode';
// maskrom/worker.ts also listens for its own 'start' message; this worker never sends one.
import { xhrSource } from '../maskrom/worker';
import { createRockusbRunner } from '../rockusb/runner';
import { HelperTransport, portExchange } from '../rockusb/transport';
import { loaderModeJob } from '../woa/before-write';
import { woaBoard } from '../woa/boards';
import { runPartsJob, type Answer, type PartsHooks, type PartsJob, type PartsPlan, type PartsResult } from './job';

export type PartsRequest =
  | { type: 'parts-start'; moduleUrl: string; wasmUrl: string; loaderUrl: string; job: PartsJob;
      /** The files to write, one for each item of the job. */
      files?: Array<{ url: string; size: number }>;
      reconnectTimeout?: number; rockusb?: { port: MessagePort; blockSectors: number };
      /** As woa-worker.ts: whether a board in Loader mode may be used on Windows. */
      loaderMode?: boolean }
  | { type: 'parts-confirm'; answer: Answer }
  | { type: 'parts-kept'; path: string | null; error?: string }
  | { type: 'parts-saved'; error: string | null };

export type PartsEvent =
  | { type: 'log'; line: string }
  | { type: 'stage'; stage: Parameters<PartsHooks['stage']>[0] }
  | { type: 'progress'; what: 'read' | 'write' | 'check'; done: number; total: number }
  | { type: 'planned'; plan: PartsPlan }
  /** Keep these on the computer (answered with parts-kept). */
  | { type: 'keep'; files: Array<{ name: string; data: Uint8Array }>; notes: string[] }
  /** The next piece of the backup (answered with parts-saved, which also keeps the board from running ahead of the disk). */
  | { type: 'save'; data: Uint8Array }
  /** The backup is whole (answered with parts-saved). */
  | { type: 'save-end' }
  | { type: 'result'; result: PartsResult };

const post = (m: PartsEvent) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
let waiting: { type: string; resolve(m: PartsRequest): void } | null = null;
/** Posts a question and waits for the answer of this type; one at a time. */
const ask = <T extends PartsRequest['type']>(m: PartsEvent, type: T) => new Promise<Extract<PartsRequest, { type: T }>>((resolve) => {
  waiting = { type, resolve: resolve as (m: PartsRequest) => void };
  post(m);
});

self.addEventListener('message', async (ev: MessageEvent<PartsRequest>) => {
  const m = ev.data;
  if (m.type !== 'parts-start') {
    if (waiting && waiting.type === m.type) { const w = waiting; waiting = null; w.resolve(m); }
    return;
  }
  try {
    const log = (line: string) => post({ type: 'log', line });
    const board = woaBoard(m.job.boardId);
    if (!board) throw new Error(`unknown board ${m.job.boardId}`);
    const loader = new Uint8Array(await (await fetch(m.loaderUrl)).arrayBuffer());
    const wasm = async () => {
      const imported = await import(/* @vite-ignore */ m.moduleUrl);
      return createRunner(imported.default ?? imported.createRKDevelopToolModule, { log, locateFile: (p) => (p.endsWith('.wasm') ? m.wasmUrl : p) });
    };
    const runner = m.rockusb
      ? createRockusbRunner(new HelperTransport(portExchange(m.rockusb.port, log)), { log, blockSectors: m.rockusb.blockSectors, pid: board.maskromPid })
      : checkedRunner(await wasm(), board.maskromPid);
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    // A board in Loader mode is asked first which chip and storage it has, as for every other job.
    const ready = await prepareLoaderMode(runner, {
      ...loaderModeJob(board, m.job.kind, !!m.rockusb && m.loaderMode !== true, !!m.rockusb),
      ...(m.reconnectTimeout ? { returnTimeout: m.reconnectTimeout } : {}),
    }, { stage: (stage) => post({ type: 'stage', stage }), log, sleep });
    if ('stop' in ready) { post({ type: 'result', result: { ok: false, written: 0, reason: ready.stop, ...(ready.detail ? { detail: ready.detail } : {}) } }); return; }
    let last = '';
    const result = await runPartsJob(runner, m.job, {
      loader, random: (n) => crypto.getRandomValues(new Uint8Array(n)),
      ...(m.files ? { sources: m.files.map((f) => xhrSource(f.url, f.size)) } : {}),
      ...(m.reconnectTimeout ? { reconnectTimeout: m.reconnectTimeout } : {}),
      keep: async (files, notes) => { const a = await ask({ type: 'keep', files, notes }, 'parts-kept'); return { path: a.path, ...(a.error ? { error: a.error } : {}) }; },
      confirm: async (plan) => (await ask({ type: 'planned', plan }, 'parts-confirm')).answer,
      save: async (data) => (await ask({ type: 'save', data }, 'parts-saved')).error,
      saveEnd: async () => (await ask({ type: 'save-end' }, 'parts-saved')).error,
    }, {
      stage: (stage) => post({ type: 'stage', stage }),
      progress: (what, done, total) => {
        const key = `${what} ${Math.floor((done * 1000) / Math.max(1, total))}`;
        if (key !== last) { last = key; post({ type: 'progress', what, done, total }); }
      },
      log, sleep,
    });
    post({ type: 'result', result: m.rockusb ? result : await sayWhoHolds(result, board.maskromPid) });
  } catch (e) {
    post({ type: 'result', result: { ok: false, written: 0, reason: 'The MaskROM writer could not start.', detail: String((e as Error)?.message ?? e) } });
  }
});
