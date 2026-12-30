// Getting an image onto this computer: download it, check it against the
// release, and for Maskrom decompress it (rkdeveloptool writes files as
// they are; RKDevelopTool-GUI decompresses first for the same reason).

import { app, net } from 'electron';
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { diskFull, needSpace } from './files';
import { unpack } from './image-source';
import { httpsOnly } from './https-fetch';
import { ChosenFile, type FileMark } from '../helper/file-mark';
import { downloadReleaseFile, type FetchFn, type Progress, type ReleaseFile } from './release-download';

export type { Progress, ReleaseFile } from './release-download';

/**
 * A release file in the cache, downloaded if needed (an image in parts part
 * after part), always checked against the catalog's sha256 before it is used.
 */
export function fetchImage(img: ReleaseFile, cacheDir: string, progress: Progress, signal?: AbortSignal, fetchFn: FetchFn = httpsOnly((url, init) => net.fetch(url, init), () => !app.isPackaged)): Promise<string> {
  return downloadReleaseFile(img, cacheDir, progress, signal, fetchFn);
}

export { detectCompression, type Compression } from './image-source';

/**
 * Decompress to a plain image next to the cache, hashing as it goes (image-source.ts unpack). Returns the path and the
 * SHA-256 of the decompressed bytes. `end`: how much of the image is wanted, from its first 34 sectors; the rest is not
 * unpacked. A disk without the room for it is said before the first byte.
 */
export async function decompress(path: string, outDir: string, progress: Progress, signal?: AbortSignal, expected?: number, end?: (head: Uint8Array) => number | null):
  Promise<{ path: string; size: number; sha256: string }> {
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, `maskrom-${randomBytes(6).toString('hex')}.img`);
  const packed = statSync(path).size;
  let total = expected ?? packed, told = 0;
  try {
    const r = await unpack(path, out, {
      ...(signal ? { signal } : {}), ...(end ? { end } : {}), ...(expected ? { expected } : {}),
      room: async (bytes) => { total = bytes; await needSpace(outDir, bytes, 'the unpacked image'); },
      // Not for every piece: the page would get tens of thousands of messages.
      progress: (bytes) => { const now = Date.now(); if (now - told < 100 && bytes < total) return; told = now; progress({ stage: 'decompress', bytes, total: Math.max(total, bytes) }); },
    });
    return { path: out, ...r };
  } catch (e) {
    rmSync(out, { force: true });
    throw diskFull(e, outDir);
  }
}

/**
 * Files the renderer's Maskrom worker may read, by token. The worker reads
 * them through app://local/file/<token> with Range requests.
 */
const served = new Map<string, { path: string; size: number; chosen?: ChosenFile }>();

export function serveFile(path: string): { token: string; size: number } {
  const token = randomBytes(16).toString('hex');
  const size = statSync(path).size;
  served.set(token, { path, size });
  return { token, size };
}

/** A file the user chose: the one that was checked, kept open until the token is given back. */
export async function serveChosen(path: string, mark: FileMark): Promise<{ token: string; size: number }> {
  const chosen = await ChosenFile.open(path, mark);
  const token = randomBytes(16).toString('hex');
  served.set(token, { path, size: mark.size, chosen });
  return { token, size: mark.size };
}

/** Serve a file under a fixed token (tests only). */
export function serveFileAs(token: string, path: string): void {
  served.set(token, { path, size: statSync(path).size });
}

export function servedFile(token: string) {
  return served.get(token);
}

export function forgetFile(token: string, remove: boolean): void {
  const f = served.get(token);
  served.delete(token);
  f?.chosen?.close().catch(() => {});
  if (f && remove) rmSync(f.path, { force: true });
}
