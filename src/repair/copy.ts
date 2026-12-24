// The copy of a change that is kept on the computer (change.undo): which disk,
// which places, what was there and what was written. It puts a change back
// as long as nothing else has written to those places since, also when the
// change was written only in part.

import type { Piece } from './patch';

export interface Kept { disk: string; what: string[]; pieces: Piece[] }

const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const bytes = (s: unknown) => Uint8Array.from(atob(String(s)), (c) => c.charCodeAt(0));

export const encodeKept = (k: Kept): Uint8Array => new TextEncoder().encode(JSON.stringify({ format: 'maskrom-studio-undo', version: 1, disk: k.disk, what: k.what,
  pieces: k.pieces.map((p) => ({ at: p.at, old: b64(p.old), new: b64(p.new) })) }));

/** Null when the file is not such a copy. */
export function decodeKept(file: Uint8Array): Kept | null {
  try {
    const o = JSON.parse(new TextDecoder().decode(file)) as Record<string, unknown>;
    if (o.format !== 'maskrom-studio-undo' || o.version !== 1 || typeof o.disk !== 'string' || !Array.isArray(o.pieces) || !o.pieces.length) return null;
    const pieces = (o.pieces as Array<Record<string, unknown>>).map((p) => ({ at: Number(p.at), old: bytes(p.old), new: bytes(p.new) }));
    if (pieces.some((p) => !Number.isSafeInteger(p.at) || p.at < 34 * 512 || p.at % 512 || !p.old.length || p.old.length % 512 || p.old.length !== p.new.length)) return null;
    return { disk: o.disk, what: (Array.isArray(o.what) ? o.what : []).map(String), pieces };
  } catch { return null; }
}

/** The way back: the last place first. */
export const backwards = (pieces: Piece[]): Piece[] => pieces.map((p) => ({ at: p.at, old: p.new, new: p.old })).reverse();
