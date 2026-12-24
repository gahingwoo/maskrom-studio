// The files a Windows install gets besides the image, 450 MB with drivers and Chrome, on their way to the program that
// writes them. They are too large for a message or a JSON text: to the page's worker they go one after the other over
// app://local/extras/<token>/<n>, to the writer with administrator rights as one file beside its job (helper/board-write.ts).
import { createHash, randomBytes } from 'node:crypto';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { StagedFile } from '../woa/install-extras';

/** Held until the page gives the token back, or the next job takes the place: one job runs at a time. */
let held: { token: string; files: StagedFile[] } | null = null;

export function holdExtras(files: StagedFile[]): { token: string; files: Array<{ path: string; url: string; size: number }> } {
  const token = randomBytes(16).toString('hex');
  held = { token, files };
  return { token, files: files.map((f, i) => ({ path: f.path, url: `app://local/extras/${token}/${i}`, size: f.data.length })) };
}
export const dropExtras = (token: string): void => { if (held?.token === token) held = null; };

const PIECE = 1 << 20;
function* pieces(d: Uint8Array): Generator<Uint8Array> { for (let i = 0; i < d.length; i += PIECE) yield d.subarray(i, i + PIECE); }

/** "<token>/<n>" as a stream in small pieces, so that other work comes between; null when it is not there. */
export function extraAt(name: string): { size: number; body: Readable } | null {
  const m = /^([0-9a-f]{32})\/(\d{1,6})$/.exec(name);
  const f = m && held?.token === m[1] ? held.files[Number(m[2])] : undefined;
  return f ? { size: f.data.length, body: Readable.from(pieces(f.data)) } : null;
}

export interface PackedExtras { file: string; sha256: string; list: Array<{ path: string; size: number }> }
/** All of them in one file, with its SHA-256 for the writer. */
export async function packExtras(files: StagedFile[], file: string): Promise<PackedExtras> {
  const h = createHash('sha256');
  const f = await open(file, 'wx', 0o600);
  try {
    for (const x of files) for (const p of pieces(x.data)) { h.update(p); await f.write(p); }
  } finally { await f.close(); }
  return { file, sha256: h.digest('hex'), list: files.map((x) => ({ path: x.path, size: x.data.length })) };
}
