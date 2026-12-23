// The saved release lists (woa/release-source.ts) in one JSON file of the
// user data folder: what the app starts with when GitHub cannot be reached.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Saved, Store } from '../woa/release-source';

/** Files of releases that are gone are not kept for ever. */
const MAX_ENTRIES = 200;

export interface FileStore extends Store {
  /** Writes what changed; never throws, a full disk must not stop the app. */
  flush(): void;
}

export function releaseStore(path: string): FileStore {
  let all: Record<string, Saved> | null = null;
  let changed = false;
  const read = (): Record<string, Saved> => {
    if (all) return all;
    all = {};
    try {
      const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, Saved>;
      for (const [url, s] of Object.entries(raw)) {
        if (s && typeof s.text === 'string' && typeof s.time === 'string') all[url] = { text: s.text, time: s.time, ...(typeof s.etag === 'string' ? { etag: s.etag } : {}) };
      }
    } catch { /* none yet, or damaged: as if there were none */ }
    return all;
  };
  return {
    get: (url) => read()[url] ?? null,
    set(url, s) { read()[url] = s; changed = true; },
    flush() {
      if (!changed) return;
      changed = false;
      const newest = Object.entries(read()).sort((a, b) => b[1].time.localeCompare(a[1].time)).slice(0, MAX_ENTRIES);
      try {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(`${path}.new`, JSON.stringify(Object.fromEntries(newest)));
        renameSync(`${path}.new`, path);
      } catch (e) { console.log(`The release lists could not be saved: ${String((e as Error)?.message ?? e)}`); }
    },
  };
}
