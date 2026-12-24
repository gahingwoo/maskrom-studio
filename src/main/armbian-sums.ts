// The SHA-256 of what of an unpacked Armbian image goes beside Windows on one
// eMMC: its root partition and its U-Boot. Over MaskROM the computer cannot
// read them back, so WinPE on the board compares them with these before it
// changes anything (woa/stage-scripts.ts :checkarmbian). No Electron here.

import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { readSync } from 'node:fs';
import { ARMBIAN_FIT_LBA, HybridError, readArmbianImage, type ArmbianSums } from '../woa/armbian-hybrid';
import { SECTOR } from '../woa/gpt';
import type { ByteSource } from '../woa/pieces';

const CHUNK = 4 << 20;

/** Null for an image that cannot go beside Windows: the write says why. */
export async function armbianSums(path: string, onBytes: (done: number, total: number) => void, signal?: AbortSignal): Promise<ArmbianSums | null> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const image: ByteSource = { size, read: (at, n) => { const b = new Uint8Array(n); if (readSync(file.fd, b, 0, n, at) !== n) throw new Error('The Armbian image could not be read.'); return b; } };
    let parts;
    try { parts = readArmbianImage(image); } catch (e) { if (e instanceof HybridError) return null; throw e; }
    const total = parts.fit.size + parts.root.size, buf = Buffer.allocUnsafe(CHUNK);
    let done = 0;
    const sum = async (from: number, bytes: number) => {
      const h = createHash('sha256');
      for (let at = 0; at < bytes;) {
        signal?.throwIfAborted();
        const { bytesRead } = await file.read(buf, 0, Math.min(CHUNK, bytes - at), from + at);
        if (!bytesRead) throw new Error('The Armbian image is shorter than its partition table says.');
        h.update(buf.subarray(0, bytesRead));
        at += bytesRead;
        onBytes(done += bytesRead, total);
      }
      return h.digest('hex');
    };
    return { fit: await sum(ARMBIAN_FIT_LBA * SECTOR, parts.fit.size), root: await sum(parts.rootOffset, parts.root.size) };
  } finally { await file.close(); }
}
