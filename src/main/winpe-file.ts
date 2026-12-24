// Writes the WinPE image made from the user's ISO (src/woa/winpe-local.ts)
// into a file: in pieces, so that the page stays alive and a cancel is heard.

import { createHash } from 'node:crypto';
import { closeSync, openSync, rmSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { diskFull, needSpace } from './files';
import { buildLocalWinpe, type LocalWinpeInput } from '../woa/winpe-local';

const STEP = 4 << 20;

export interface LocalWinpeFile { size: number; sha256: string; build: number; spBuild: number; offline: string[] }

export async function writeLocalWinpe(o: LocalWinpeInput & { out: string }, onProgress?: (bytes: number, total: number) => void, signal?: AbortSignal): Promise<LocalWinpeFile> {
  let fd: number | null = null;
  let done = false;
  try {
    const pe = buildLocalWinpe(o);
    // About 700 MB: said before the first byte, not as a write error in the middle.
    await needSpace(dirname(o.out), pe.image.size, 'the WinPE made from your ISO');
    fd = openSync(o.out, 'w');
    const hash = createHash('sha256');
    for (let at = 0; at < pe.image.size; at += STEP) {
      signal?.throwIfAborted();
      const b = pe.image.read(at, Math.min(STEP, pe.image.size - at));
      hash.update(b);
      for (let n = 0; n < b.length;) n += writeSync(fd, b, n, b.length - n);
      onProgress?.(at + b.length, pe.image.size);
      await new Promise((r) => setImmediate(r));
    }
    done = true;
    return { size: pe.image.size, sha256: hash.digest('hex'), build: pe.build, spBuild: pe.spBuild, offline: pe.offline };
  } catch (e) {
    throw diskFull(e, o.out);
  } finally {
    if (fd !== null) closeSync(fd);
    if (!done) rmSync(o.out, { force: true });
  }
}
