// The decompressed copy of a downloaded image, kept in the cache with a
// `<file>.sha256` beside it: "<sha256> <bytes> <sha256 of the download>".
// It is used again only for the very download it was made from, and only
// while it still has the bytes it had then. One noted without its download
// (0.4.1 and before) is made once more.

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { sha256File, type Progress } from './release-download';

export interface Kept { size: number; sha256: string }

export async function readKept(path: string, download: string, progress: Progress = () => {}): Promise<Kept | null> {
  try {
    const m = /^([0-9a-f]{64}) (\d+) ([0-9a-f]{64})$/.exec(readFileSync(`${path}.sha256`, 'utf8').trim());
    if (!m || m[3] !== download || statSync(path).size !== Number(m[2])) return null;
    return await sha256File(path, Number(m[2]), progress) === m[1] ? { size: Number(m[2]), sha256: m[1] } : null;
  } catch { return null; /* not there yet */ }
}

export function noteKept(path: string, k: Kept, download: string): void {
  writeFileSync(`${path}.sha256`, `${k.sha256} ${k.size} ${download}\n`);
}
