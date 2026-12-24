// Runs heavy-worker.ts: one thread for one piece of work, away from the main process, which draws the window's frame,
// answers the page and has to stay free. No Electron here, so the test uses it with its own bundle.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Heavy } from './heavy-worker';

let code: string | null = null;
/** `file`: the bundled worker, beside main.js. Read here and run as text: a thread cannot start from a file inside the app's archive on every system. */
export function heavy<K extends keyof Heavy>(name: K, args: Heavy[K]['in'], file = join(__dirname, 'heavy-worker.js')): Promise<Heavy[K]['out']> {
  code ??= readFileSync(file, 'utf8');
  return new Promise((done, fail) => {
    const w = new Worker(code!, { eval: true, workerData: { name, args } });
    w.once('message', (m: { out: Heavy[K]['out'] } | { error: string }) => { if ('error' in m) fail(new Error(m.error)); else done(m.out); void w.terminate(); });
    w.once('error', fail);
    w.once('exit', () => fail(new Error('The work was ended.')));
  });
}

/**
 * Says in the log when the main process did not answer for a second or more: then the window was frozen, by something
 * that belongs in heavy-worker.ts, or because the computer had no time for the app.
 */
export function watchLoop(log: (line: string) => void, o: { every?: number; least?: number; now?: () => number } = {}): () => void {
  const every = o.every ?? 500, least = o.least ?? 1000, now = o.now ?? (() => performance.now());
  let cpu = process.cpuUsage(), last = now();
  const id = setInterval(() => {
    const at = now(), late = at - last - every, used = process.cpuUsage(cpu);
    if (late >= least) log(`The app did not answer for ${(late / 1000).toFixed(1)} s (its own work: ${((used.user + used.system) / 1e6).toFixed(1)} s).`);
    last = at;
    cpu = process.cpuUsage();
  }, every);
  id.unref?.();
  return () => clearInterval(id);
}
