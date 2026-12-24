// Is a file the user chose still the one that was checked? A Windows ISO or a factory image is read once when it is
// chosen, and again when it is written, perhaps much later and by another process (the elevated writer). In between a
// download manager or the user can put another file in its place.
//
// The mark: the file's ID, size and modification time, and the SHA-256 of its first and last MiB, which also tells
// a change that put size and time back. A change in the middle that does so is not seen. Who opens the file compares
// the file it has open, not the path, and reads from that one only: replacing the path later changes nothing.

import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, read, readSync, statfsSync } from 'node:fs';
import { basename } from 'node:path';
import { open, type FileHandle } from 'node:fs/promises';
import type { ReadStream } from 'node:fs';
import { changedText } from '../shared/file-changed';

/**
 * FAT and exFAT have no file IDs: Linux makes one up when it reads the file's entry, and another one after it has
 * dropped the entry from memory. There the ID says nothing, and the other marks have to do. USB sticks with ISOs
 * are mostly exFAT. MSDOS_SUPER_MAGIC and EXFAT_SUPER_MAGIC of linux/magic.h; other systems keep their IDs.
 */
const NO_IDS = [0x4d44, 0x2011bab0];
const fsType = (fd: number): number | null => {
  if (process.platform !== 'linux') return null;
  try { return statfsSync(`/proc/self/fd/${fd}`).type; } catch { return null; }
};
export const hasIds = (type: number | null): boolean => type === null || !NO_IDS.includes(type);

/** Strings, for the job file; `id` is empty where files have none. */
export interface FileMark { id: string; size: number; time: string; ends: string }

export class FileChanged extends Error {}

const END = 1 << 20;

function stat(fd: number, ids: boolean): Omit<FileMark, 'ends'> {
  const s = fstatSync(fd, { bigint: true });
  return { id: ids ? `${s.dev}:${s.ino}` : '', size: Number(s.size), time: String(s.mtimeNs) };
}

function ends(fd: number, size: number): string {
  const h = createHash('sha256');
  const n = Math.min(END, size);
  for (const at of size > END ? [0, size - n] : [0]) {
    const b = Buffer.alloc(n);
    let got = 0;
    while (got < n) {
      const k = readSync(fd, b, got, n - got, at + got);
      if (k === 0) break;
      got += k;
    }
    h.update(b.subarray(0, got));
  }
  return h.digest('hex');
}

/** `ids`: only for the tests. */
export function markOf(fd: number, ids = hasIds(fsType(fd))): FileMark {
  const s = stat(fd, ids);
  return { ...s, ends: ends(fd, s.size) };
}

/** Without `whole` only ID, size and time, for every read of a long write. */
export function differs(fd: number, mark: FileMark, whole = true): boolean {
  const s = stat(fd, mark.id !== '');
  return s.id !== mark.id || s.size !== mark.size || s.time !== mark.time || (whole && ends(fd, s.size) !== mark.ends);
}

/** differs(), whole, with the reads off the thread that asks: a USB stick may take a second for them. */
export async function differsLater(fd: number, mark: FileMark): Promise<boolean> {
  if (differs(fd, mark, false)) return true;
  const h = createHash('sha256');
  const n = Math.min(END, mark.size);
  for (const at of mark.size > END ? [0, mark.size - n] : [0]) {
    const b = Buffer.alloc(n);
    for (let got = 0; got < n;) {
      const k = await new Promise<number>((done, fail) => { read(fd, b, got, n - got, at + got, (e, x) => (e ? fail(e) : done(x))); });
      if (k === 0) return true;
      got += k;
    }
    h.update(b);
  }
  return h.digest('hex') !== mark.ends || differs(fd, mark, false);
}

/** checkFile() with differsLater(). */
export async function checkFileLater(path: string, mark: FileMark): Promise<void> {
  const f = await open(path, 'r');
  try { if (await differsLater(f.fd, mark)) throw new FileChanged(changedText(basename(path))); } finally { await f.close(); }
}

/** Throws FileChanged when the file at the path is not the one marked; a file that is gone throws what opening it does. */
export function checkFile(path: string, mark: FileMark): void {
  const fd = openSync(path, 'r');
  try { if (differs(fd, mark)) throw new FileChanged(changedText(basename(path))); } finally { closeSync(fd); }
}

/** A chosen file kept open for a job that reads it through app://local/file. */
export class ChosenFile {
  private constructor(readonly path: string, readonly mark: FileMark, private readonly file: FileHandle) {}

  static async open(path: string, mark: FileMark): Promise<ChosenFile> {
    const file = await open(path, 'r');
    if (!await differsLater(file.fd, mark)) return new ChosenFile(path, mark, file);
    await file.close();
    throw new FileChanged(changedText(basename(path)));
  }

  /** What is wrong with the open file, or null. */
  problem(whole = true): string | null {
    return differs(this.file.fd, this.mark, whole) ? changedText(basename(this.path)) : null;
  }

  /** The same, with the reads off this thread. */
  async problemLater(): Promise<string | null> { return await differsLater(this.file.fd, this.mark) ? changedText(basename(this.path)) : null; }

  stream(start: number, end: number): ReadStream {
    return this.file.createReadStream({ start, end, autoClose: false });
  }

  close(): Promise<void> { return this.file.close(); }
}
