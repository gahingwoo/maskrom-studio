// The folders a job works in, and clearing them away: after the job, also a failed or stopped one, and at the
// app's start for a run that was ended from outside. No Electron here; main.ts passes the folders.

import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** The log of a Windows build that failed, for a report; everything else of it goes. */
const KEEP = 'host-build.log';
const HOUR = 3600e3;

/**
 * Windows built on this PC (<data>/host-build): the virtual disk (as big as the installed Windows), the drivers
 * and the answer file, which may hold the password. False when something is still in use: the next start tries again.
 * `idle`: only when nothing in it changed for an hour, since a build goes on when the app is killed.
 */
export function clearHostBuild(dir: string, o: { keepLog?: boolean; idle?: boolean } = {}, now = Date.now()): boolean {
  let names: string[];
  try { names = readdirSync(dir); } catch { return true; }
  const changed = (n: string) => { try { return statSync(join(dir, n)).mtimeMs; } catch { return 0; } };
  if (o.idle && names.some((n) => now - changed(n) < HOUR)) return false;
  let all = true;
  for (const n of names) {
    if (o.keepLog && n === KEEP) continue;
    // Windows lets a disk go a moment after it was detached.
    try { rmSync(join(dir, n), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { all = false; }
  }
  return all;
}

/** What jobs make in the temp folder: job files (the setup, with the password), sockets, the writer out of an AppImage, a ROCK 4D firmware. */
const JOB_TEMP = /^maskrom-studio-((job|disk|spi)-)?[A-Za-z0-9]{6}$/;
/**
 * At the start: the job folders a killed app left in the temp folder. Only those an hour old, for a writer that
 * is still at work (it reads its files when it starts). Returns the paths removed.
 */
export function cleanJobTemps(tmp: string, now = Date.now()): string[] {
  let names: string[];
  try { names = readdirSync(tmp); } catch { return []; }
  const removed: string[] = [];
  for (const n of names) {
    if (!JOB_TEMP.test(n)) continue;
    const p = join(tmp, n);
    try {
      if (now - statSync(p).mtimeMs < HOUR) continue;
      rmSync(p, { recursive: true, force: true });
      removed.push(p);
    } catch { /* another user's, or in use */ }
  }
  return removed;
}
