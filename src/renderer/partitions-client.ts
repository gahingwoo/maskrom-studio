// Runs one job of the Partitions page in its worker and answers the
// worker's questions: what to keep on the computer, the pieces of a backup,
// and the confirmation, which the page gives.
import type { BoardId, WoaBoard } from '../woa/boards';
import type { Answer, PartsJob, PartsPlan, PartsResult } from '../partitions/job';
import type { PartsEvent, PartsRequest } from '../partitions/partition-worker';
import { api } from './common';
import { startWorker } from './start-worker';

export interface PartsRun { done: Promise<PartsResult>; confirm(a: Answer, backup?: string): void; /** `partly`: a write had begun on this storage. */ cancel(partly: string | null): void }
export interface PartsOn {
  log(line: string): void;
  stage(s: Extract<PartsEvent, { type: 'stage' }>['stage']): void;
  progress(what: 'read' | 'write' | 'check', done: number, total: number): void;
  planned(p: PartsPlan): void;
  /** Where the partition table and the UEFI settings were kept. */
  kept(path: string): void;
  backedUp(f: { path: string; sha256: string }): void;
}

/** `backup`: the token of the opened backup file (a backup job; a write opens its own with the confirmation). */
export function runParts(board: WoaBoard, job: PartsJob, on: PartsOn, o: { files?: Array<{ url: string; size: number }>; backup?: string } = {}): PartsRun {
  let worker: Worker | null = null;
  let token = o.backup ?? null;
  let ended = false;
  let resolve!: (r: PartsResult) => void;
  const done = new Promise<PartsResult>((r) => { resolve = r; });
  const end = (r: PartsResult) => {
    if (ended) return;
    ended = true;
    worker?.terminate();
    // A backup that was not closed is not whole: nothing of it stays.
    if (token) { api.backupAbort(token); token = null; }
    resolve(r);
  };
  const post = (m: PartsRequest) => worker?.postMessage(m);
  const failed = (e: unknown) => end({ ok: false, written: 0, reason: String((e as Error)?.message ?? e) });
  const hear = async (m: PartsEvent) => {
    if (ended) return;
    if (m.type === 'log') on.log(m.line);
    else if (m.type === 'stage') on.stage(m.stage);
    else if (m.type === 'progress') on.progress(m.what, m.done, m.total);
    else if (m.type === 'planned') on.planned(m.plan);
    else if (m.type === 'result') end(m.result);
    else if (m.type === 'keep') {
      const r = await api.saveBeforeWrite(board.id, m.files, m.notes);
      if ('path' in r) on.kept(r.path);
      post({ type: 'parts-kept', path: 'path' in r ? r.path : null, ...('error' in r ? { error: r.error } : {}) });
    } else if (m.type === 'save') post({ type: 'parts-saved', error: token ? await api.backupWrite(token, m.data) : 'The backup file is closed.' });
    else if (m.type === 'save-end') {
      const r = token ? await api.backupEnd(token, true) : { error: 'The backup file is closed.' };
      token = null;
      if ('path' in r) on.backedUp(r);
      post({ type: 'parts-saved', error: 'error' in r ? r.error : null });
    }
  };
  (async () => {
    const loader = await api.getLoader(board.loader, { board: board.id as BoardId, fn: 'partitions' });
    if (ended) return;
    if ('error' in loader) { end({ ok: false, written: 0, reason: loader.error }); return; }
    worker = new Worker(api.testWorker ?? 'partition-worker.js', { type: 'module' });
    worker.onmessage = (e: MessageEvent<PartsEvent>) => { hear(e.data).catch(failed); };
    worker.onerror = (e) => failed(new Error(e.message || 'The MaskROM writer stopped.'));
    const at = (p: string) => new URL(p, document.baseURI).href;
    startWorker(worker, { type: 'parts-start', job, moduleUrl: at('wasm/rkdeveloptool.js'), wasmUrl: at('wasm/rkdeveloptool.wasm'), loaderUrl: loader.url, loaderMode: loader.loaderMode,
      ...(o.files ? { files: o.files } : {}) } satisfies PartsRequest);
  })().catch(failed);
  return {
    done,
    confirm(answer, backup) { if (backup) token = backup; post({ type: 'parts-confirm', answer }); },
    cancel(partly) { end({ ok: false, written: 0, reason: 'Cancelled.', ...(partly ? { partly } : {}) }); },
  };
}
