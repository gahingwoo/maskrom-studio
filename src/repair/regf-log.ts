// A registry hive that was in use when the power went off: the newest changes
// are only in its log files (SYSTEM.LOG1, SYSTEM.LOG2). This does what Windows
// does when it loads such a hive: takes the log entries that follow the hive's
// state, checks them, and writes their pages over the hive. Format: the
// description of msuhanov/regf ("new format", Windows 8.1 and later).

const BINS = 4096;
const SECTOR = 512;
/** "HvLE" */
const ENTRY = 0x454c7648;
const REGF = 0x66676572;

export class HiveRefused extends Error {}

/** The checksum in a hive's header. */
export function headerSum(h: Uint8Array): number {
  const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
  let x = 0;
  for (let i = 0; i < 508; i += 4) x ^= v.getUint32(i, true);
  x >>>= 0;
  return x === 0 ? 1 : x === 0xffffffff ? 0xfffffffe : x;
}

/** Marvin32 with the seed the registry uses, as [low, high]. */
export function marvin32(d: Uint8Array): [number, number] {
  let lo = 0x7a4e55c5 | 0, hi = 0x82ef4d88 | 0;
  const rol = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  const mix = (w: number) => {
    lo = (lo + w) | 0;
    hi ^= lo; lo = rol(lo, 20);
    lo = (lo + hi) | 0; hi = rol(hi, 9);
    hi ^= lo; lo = rol(lo, 27);
    lo = (lo + hi) | 0; hi = rol(hi, 19);
  };
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let i = 0;
  for (; i + 4 <= d.length; i += 4) mix(v.getUint32(i, true));
  let last = 0x80;
  for (let k = d.length - 1; k >= i; k--) last = (last << 8) | d[k];
  mix(last); mix(0);
  return [lo >>> 0, hi >>> 0];
}

interface Entry { seq: number; bins: number; pages: Array<{ at: number; data: Uint8Array }> }

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const isRegf = (b: Uint8Array) => b.length >= SECTOR && view(b).getUint32(0, true) === REGF;

function readLog(log: Uint8Array): Entry[] {
  const out: Entry[] = [];
  if (!isRegf(log)) return out;
  const v = view(log);
  if (headerSum(log) !== v.getUint32(508, true)) return out;
  let want = v.getUint32(4, true);
  for (let at = SECTOR; at + 40 <= log.length;) {
    const size = v.getUint32(at + 4, true), n = v.getUint32(at + 20, true), seq = v.getUint32(at + 12, true), bins = v.getUint32(at + 16, true);
    // The rest of a log is left over from before: its sequence numbers do not follow.
    if (v.getUint32(at, true) !== ENTRY || seq !== want || size % SECTOR || size < SECTOR || at + size > log.length || bins % 4096 || 40 + n * 8 > size) break;
    const e = log.subarray(at, at + size);
    const [a, b] = marvin32(e.subarray(40)), [c, d] = marvin32(e.subarray(0, 32));
    if (a !== v.getUint32(at + 24, true) || b !== v.getUint32(at + 28, true) || c !== v.getUint32(at + 32, true) || d !== v.getUint32(at + 36, true)) break;
    const pages: Entry['pages'] = [];
    let data = 40 + n * 8;
    let good = true;
    for (let i = 0; i < n; i++) {
      const to = v.getUint32(at + 40 + i * 8, true), len = v.getUint32(at + 44 + i * 8, true);
      if (data + len > size || to + len > bins) { good = false; break; }
      pages.push({ at: to, data: e.subarray(data, data + len) });
      data += len;
    }
    if (!good) break;
    out.push({ seq, bins, pages });
    want = (want + 1) >>> 0;
    at += size;
  }
  return out;
}

/**
 * The hive as Windows would see it after loading it, closed: both sequence numbers equal and its checksum right.
 * A hive that was closed comes back as it is. Throws HiveRefused when the logs do not lead to one certain state.
 */
export function recoverHive(file: Uint8Array, logs: Uint8Array[]): { bytes: Uint8Array; applied: number } {
  if (file.length < BINS * 2 || !isRegf(file)) throw new HiveRefused('This is not a registry hive.');
  const v = view(file);
  if (headerSum(file) !== v.getUint32(508, true)) throw new HiveRefused('The header of the registry hive is damaged.');
  const first = v.getUint32(4, true), second = v.getUint32(8, true);
  if (first === second) return { bytes: file, applied: 0 };
  // Each log goes on where the other one ended.
  const all = logs.map(readLog).filter((l) => l.length).sort((a, b) => a[0].seq - b[0].seq);
  let last = -1;
  const take: Entry[] = [];
  for (const l of all) for (const e of l) {
    if (e.seq < second) continue;
    if (last >= 0 && e.seq !== last + 1) throw new HiveRefused('The two logs of the registry hive do not fit together.');
    take.push(e);
    last = e.seq;
  }
  if (!take.length) {
    const has = logs.map((l) => { const e = readLog(l); return e.length ? `${e[0].seq} to ${e[e.length - 1].seq}` : isRegf(l) ? `nothing usable from ${view(l).getUint32(4, true)}` : `no log in ${l.length} bytes`; });
    throw new HiveRefused(`The registry hive was not closed, and its logs do not have the missing part (hive ${second}, ${first}; logs ${has.join('; ') || 'none'}).`);
  }
  const bins = take[take.length - 1].bins;
  const out = new Uint8Array(Math.max(file.length, BINS + Math.max(...take.map((e) => e.bins))));
  out.set(file);
  for (const e of take) for (const p of e.pages) out.set(p.data, BINS + p.at);
  const o = view(out);
  o.setUint32(4, last + 1, true);
  o.setUint32(8, last + 1, true);
  o.setUint32(40, bins, true);
  o.setUint32(508, headerSum(out), true);
  return { bytes: out, applied: take.length };
}
