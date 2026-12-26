// The files of the Partitions page: backups written piece by piece as the
// board is read, and the files chosen to be written. No Electron here, so the
// tests can load it; main.ts asks where a file goes and hands the path in.
//
// A backup is written under a temporary name beside the chosen one and gets
// that name only when it is complete and its SHA-256 is the one of the bytes
// read. With it goes NAME.sha256, in the format of sha256sum; a file chosen
// for writing that has one beside it must match it.

import { createHash, randomBytes, type Hash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { formatBytes } from '../shared/format';
import type { PartitionFile } from '../shared/ipc';
import { sha256OfFile } from './local-image';
import { freeBytes } from './save-image';

const words = (e: unknown) => ((e as NodeJS.ErrnoException)?.code === 'ENOSPC' ? 'The disk is full.' : String((e as Error)?.message ?? e));

/** A name for the save dialog, from a partition's own name. */
export function backupName(name: unknown): string {
  const s = String(name).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[.-]+/, '').slice(0, 100);
  return s || 'backup.img';
}

export class BackupFile {
  private fd: number;
  private tmp: string;
  private h: Hash = createHash('sha256');
  private size = 0;
  private open = true;

  private constructor(private path: string, private want: number) {
    this.tmp = join(dirname(path), `.${basename(path)}.${randomBytes(4).toString('hex')}.part`);
    this.fd = openSync(this.tmp, 'wx');
  }

  /** `want`: the bytes it will hold. */
  static async create(path: string, want: number, free: (dir: string) => Promise<number> = freeBytes): Promise<BackupFile | { error: string }> {
    const dir = dirname(path);
    const room = await free(dir).catch(() => Infinity);
    if (room < want) return { error: `There is not enough free space in ${dir}: the backup needs ${formatBytes(want)}, ${formatBytes(room)} is free.` };
    try { return new BackupFile(path, want); } catch (e) { return { error: words(e) }; }
  }

  write(data: Uint8Array): string | null {
    if (!this.open) return 'The backup file is closed.';
    try {
      for (let at = 0; at < data.length;) at += writeSync(this.fd, data, at);
      this.h.update(data);
      this.size += data.length;
      return null;
    } catch (e) { this.abort(); return words(e); }
  }

  /** `sum`: also write NAME.sha256. */
  async finish(sum = true): Promise<{ path: string; sha256: string } | { error: string }> {
    if (!this.open) return { error: 'The backup file is closed.' };
    if (this.size !== this.want) { const n = this.size; this.abort(); return { error: `The backup holds ${n} of ${this.want} bytes, so it was not kept.` }; }
    try {
      fsyncSync(this.fd);
      closeSync(this.fd);
      this.open = false;
      const sha256 = this.h.digest('hex');
      // What is on the disk now, not what was sent to it.
      if (await sha256OfFile(this.tmp, () => {}) !== sha256) throw new Error('The backup file does not read back as it was written.');
      renameSync(this.tmp, this.path);
      if (sum) writeFileSync(`${this.path}.sha256`, `${sha256}  ${basename(this.path)}\n`);
      return { path: this.path, sha256 };
    } catch (e) { this.abort(); return { error: words(e) }; }
  }

  abort(): void {
    if (this.open) { this.open = false; try { closeSync(this.fd); } catch { /* closed */ } }
    rmSync(this.tmp, { force: true });
  }
}

/** The checksum in NAME.sha256, or null without a usable one. */
export function storedSum(path: string): string | null {
  const f = `${path}.sha256`;
  if (!existsSync(f) || statSync(f).size > 4096) return null;
  return /^([0-9a-f]{64})(?:\s|$)/i.exec(readFileSync(f, 'utf8').trim())?.[1].toLowerCase() ?? null;
}

/** Where the files are that were written together, and the partition each went to; by board. */
export type KeptFiles = Record<string, Array<{ path: string; part: string }>>;
/** So many files at once; the longest tables of these boards have fewer partitions. */
export const MAX_FILES = 32;

/** What the settings file holds, as far as it can be used. A path is only looked at when the person asks for the file again. */
export function cleanKeptFiles(x: unknown): KeptFiles {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
  return Object.fromEntries(Object.entries(x).flatMap(([board, list]) => {
    const files = (Array.isArray(list) ? list : []).filter((f): f is { path: string; part: string } => typeof f?.path === 'string' && isAbsolute(f.path)
      && typeof f.part === 'string' && f.part.length <= 72).slice(0, MAX_FILES).map(({ path, part }) => ({ path, part }));
    return /^[a-z0-9-]{1,40}$/.test(board) && files.length ? [[board, files]] : [];
  }));
}
export const isThere = (path: string): boolean => { try { return statSync(path).isFile(); } catch { return false; } };

/** Enough of the start for what the page says about the file (partitions/content.ts LOOK_SECTORS). */
const HEAD = 136 * 512;

export async function describeFile(path: string, onBytes: (done: number, total: number) => void, signal?: AbortSignal): Promise<Omit<PartitionFile, 'token'> | { error: string }> {
  const name = basename(path);
  try {
    const st = statSync(path);
    if (!st.isFile()) return { error: `${name} is not a file that can be read.` };
    if (st.size === 0) return { error: `${name} is empty.` };
    const head = new Uint8Array(Math.min(HEAD, st.size));
    const fd = openSync(path, 'r');
    try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
    const want = storedSum(path);
    if (want !== null) {
      const got = await sha256OfFile(path, (n) => onBytes(n, st.size), signal);
      if (got !== want) return { error: `${name} does not match its checksum in ${name}.sha256: it was changed or damaged. It is not written.` };
    }
    return { name, size: st.size, head, checked: want !== null };
  } catch (e) { return { error: words(e) }; }
}
