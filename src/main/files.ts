// Room on the disk, and renames that Windows refuses for a moment. No
// Electron here, so the tests use it.

import { mkdirSync, renameSync } from 'node:fs';
import { formatBytes } from '../shared/format';
import { freeBytes } from './save-image';

/** Stops before a download or an unpacking that cannot fit. Where the system cannot tell the free space, it goes ahead. */
export async function needSpace(dir: string, need: number, what: string, free: (dir: string) => Promise<number> = freeBytes): Promise<void> {
  mkdirSync(dir, { recursive: true });
  const have = await free(dir).catch(() => Infinity);
  if (have < need) {
    throw new Error(`There is not enough free space in ${dir}: ${what} needs ${formatBytes(need)}, ${formatBytes(have)} is free. Free some space and try again. Nothing was written.`);
  }
}

/** A full disk in words; any other error as it is. */
export const diskFull = (e: unknown, path: string): unknown => ((e as NodeJS.ErrnoException)?.code === 'ENOSPC'
  ? new Error(`The disk that holds ${path} is full. Free some space and try again.`) : e);

/**
 * renameSync, tried again on Windows while another program (a virus scanner
 * looking at the file just written) has it open: Windows refuses the rename then.
 */
export async function moveFile(from: string, to: string, o: { platform?: string; tries?: number; waitMs?: number; rename?: (a: string, b: string) => void } = {}): Promise<void> {
  const rename = o.rename ?? renameSync;
  const tries = (o.platform ?? process.platform) === 'win32' ? o.tries ?? 40 : 1;
  for (let i = 1; ; i++) {
    try { rename(from, to); return; } catch (e) {
      if (i >= tries || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, o.waitMs ?? 500));
    }
  }
}
