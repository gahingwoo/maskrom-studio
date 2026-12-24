// The NTFS journal ($LogFile) after a power cut. It holds changes to the
// volume's own tables that may not have reached them yet, never the contents
// of ordinary files; Windows carries them out at the next start. So the
// contents of a file may be written over, if the list of the file's clusters
// that we read from its record is the last word. That is what is looked for
// here: a journal entry newer than the record that changes the record, its
// attribute list, or a cluster of the file. The journal itself is never
// changed and never carried out.

import { fixup, type File, type Run } from './ntfs';

const PAGE = 4096;
const HEAD = 0x30;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const magic = (b: Uint8Array) => new TextDecoder('latin1').decode(b.subarray(0, 4));

interface Restart { lsn: bigint; clean: boolean; seqBits: number; data: number; bytes: number }

function restart(page: Uint8Array): Restart | null {
  if (magic(page) !== 'RSTR') return null;
  const b = page.slice();
  const v = view(b);
  if (v.getUint32(20, true) !== PAGE || v.getUint32(16, true) !== PAGE || !fixup(b)) return null;
  const at = v.getUint16(24, true);
  if (at + 48 > PAGE) return null;
  return { lsn: v.getBigUint64(at, true), clean: v.getUint16(at + 12, true) === 0xffff || (v.getUint16(at + 14, true) & 2) !== 0,
    seqBits: v.getUint32(at + 16, true), bytes: Number(v.getBigUint64(at + 24, true)), data: v.getUint16(at + 38, true) };
}

/** A change that the journal has for a place on the disk. */
interface Change { lsn: bigint; at: number; bytes: number; /** What is done to it (redo operation). */ op: number }

export interface Journal {
  /** Everything in it was carried out. */
  clean: boolean;
  changes: Change[];
}

/**
 * More than a journal of Windows holds (at most 256 MiB is read, with entries of 88 bytes and more). One made up to have
 * an entry every 8 bytes, each for 512 clusters, would take all memory: it is not known here.
 */
const MAX_ENTRIES = 4_000_000, MAX_CHANGES = 8_000_000;

/** Reads the whole journal. Null when it is not in a form that is known here; then nothing may be changed. `most`: for the tests. */
export function readJournal(log: Uint8Array, cluster: number, volume: number, most = MAX_CHANGES): Journal | null {
  if (log.length < 16 * PAGE) return null;
  if (log.subarray(0, 2 * PAGE).every((x) => x === 0xff)) return { clean: true, changes: [] };
  const r = [restart(log.subarray(0, PAGE)), restart(log.subarray(PAGE, 2 * PAGE))].filter((x) => x !== null).sort((a, b) => (a.lsn < b.lsn ? 1 : -1))[0];
  if (!r || r.seqBits < 20 || r.seqBits > 60 || r.data < 48 || r.data > 512) return null;
  if (r.clean) return { clean: true, changes: [] };
  const offsetBits = BigInt(64 - r.seqBits);
  /** An entry's number holds its place in the file: that tells an entry from anything else. */
  const placeOf = (lsn: bigint) => Number((lsn & ((1n << offsetBits) - 1n)) << 3n);

  // Pages by the place they stand for: the newest ones are written to a place at the front first.
  const pages = new Map<number, { b: Uint8Array; newest: bigint }>();
  const starts = (b: Uint8Array): Array<{ at: number; lsn: bigint; place: number }> => {
    const v = view(b), out = [];
    for (let at = r.data; at + HEAD <= PAGE; at += 8) {
      const lsn = v.getBigUint64(at, true), type = v.getUint32(at + 32, true);
      if (!lsn || (type !== 1 && type !== 2)) continue;
      const place = placeOf(lsn);
      if (place % PAGE === at && place < log.length) out.push({ at, lsn, place: place - at });
    }
    return out;
  };
  const found: Array<{ b: Uint8Array; at: number; lsn: bigint; place: number }> = [];
  for (let p = 2 * PAGE; p + PAGE <= log.length; p += PAGE) {
    const b = log.slice(p, p + PAGE);
    // A page torn by the power cut is the end of the journal: Windows does not carry it out either.
    if (magic(b) !== 'RCRD' || !fixup(b)) continue;
    const s = starts(b);
    const place = s.length ? s[0].place : p;
    const newest = s.reduce((x, e) => (e.lsn > x ? e.lsn : x), 0n);
    const had = pages.get(place);
    if (!had || newest > had.newest) pages.set(place, { b, newest });
    for (const e of s) found.push({ b, ...e });
    if (found.length > MAX_ENTRIES) return null;
  }

  const changes: Change[] = [];
  const first = [...pages.keys()].sort((a, b) => a - b)[0] ?? 0;
  for (const e of found) {
    const v = view(e.b);
    const length = v.getUint32(e.at + 24, true);
    if (v.getUint32(e.at + 32, true) !== 1 || length < 32 || length > 1 << 20) continue;
    // Only the head of the entry is needed; it may go on in the next page.
    const want = Math.min(length, 32 + 8 * 512);
    const d = new Uint8Array(want);
    let got = Math.min(want, PAGE - e.at - HEAD);
    d.set(e.b.subarray(e.at + HEAD, e.at + HEAD + got));
    for (let place = e.place + PAGE; got < want; place += PAGE) {
      const next = pages.get(place) ?? (place + PAGE > log.length ? pages.get(first) : undefined);
      if (!next) break;
      const n = Math.min(want - got, PAGE - r.data);
      d.set(next.b.subarray(r.data, r.data + n), got);
      got += n;
    }
    const w = view(d);
    const op = w.getUint16(0, true);
    const lcns = w.getUint16(14, true), into = w.getUint16(20, true) * 512;
    for (let i = 0; i < lcns && 32 + 8 * i + 8 <= got; i++) {
      const lcn = Number(w.getBigUint64(32 + 8 * i, true));
      const at = volume + lcn * cluster;
      // Where in the first cluster the change begins is known; how far it goes is not needed so exactly.
      if (changes.length >= most) return null;
      changes.push(i === 0 ? { lsn: e.lsn, at: at + into, bytes: Math.max(512, cluster - into), op } : { lsn: e.lsn, at, bytes: cluster, op });
    }
  }
  return { clean: false, changes };
}

const meets = (a: { at: number; bytes: number }, b: { at: number; bytes: number }) => a.at < b.at + b.bytes && b.at < a.at + a.bytes;

/** Operations on a record that leave the lists of clusters alone: a small value in place (times), new sizes, nothing. */
const HARMLESS = new Set([0x00, 0x07, 0x0b]);

/**
 * Whether the journal has something newer than what was read about this file, so that its list of clusters may be old.
 * `sizes`: new times and sizes are fine, for a file that is only read, by contents that prove themselves.
 */
export const journalTouches = (j: Journal, f: File, o: { sizes?: boolean } = {}): boolean => newerChanges(j, f, o).length > 0;

/** The entries that journalTouches means. */
export function newerChanges(j: Journal, f: File, o: { sizes?: boolean } = {}): Change[] {
  if (j.clean) return [];
  const newest = f.records.reduce((x, r) => (r.lsn > x ? r.lsn : x), 0n);
  const places = (runs: Run[]) => runs.filter((r) => r.at !== null).map((r) => ({ at: r.at!, bytes: r.bytes }));
  const rest = [...places(f.lists), ...places(f.runs)];
  return j.changes.filter((c) => !(o.sizes && HARMLESS.has(c.op)) && (f.records.some((r) => c.lsn > r.lsn && c.at >= r.at && c.at < r.at + r.bytes)
    || (c.lsn > newest && rest.some((p) => meets(c, p)))));
}
