// Made-up disks must not take the app's time or memory: a journal, a hive and an event log that multiply.
import { describe, expect, it } from 'vitest';
import { readJournal } from '../src/repair/ntfs-journal';
import { eventLines } from '../src/repair/evtx';
import { Hive } from '../src/woa/regf';
import { plain } from '../src/repair/windows';
import { emptyHive } from './repair-fixture';

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** The update sequence of a page of 8 sectors. */
function usa(b: Uint8Array, at: number): void {
  const v = view(b);
  v.setUint16(4, at, true); v.setUint16(6, 9, true); v.setUint16(at, 0x4242, true);
  for (let i = 1; i <= 8; i++) { v.setUint16(at + i * 2, v.getUint16(i * 512 - 2, true), true); v.setUint16(i * 512 - 2, 0x4242, true); }
}

/** A journal with an entry every `step` bytes, each for as many clusters as fit. */
function journal(pages: number, step: number): Uint8Array {
  const log = new Uint8Array(pages * 4096);
  for (const p of [0, 4096]) {
    const b = log.subarray(p, p + 4096), v = view(b);
    b.set([0x52, 0x53, 0x54, 0x52]); v.setUint32(16, 4096, true); v.setUint32(20, 4096, true); v.setUint16(24, 0x40, true);
    v.setBigUint64(0x40, 1n, true); v.setUint32(0x40 + 16, 30, true); v.setUint16(0x40 + 38, 64, true);
    usa(b, 30);
  }
  for (let p = 2 * 4096; p < log.length; p += 4096) {
    const b = log.subarray(p, p + 4096), v = view(b);
    b.fill(0xff); b.set([0x52, 0x43, 0x52, 0x44]);
    for (let at = 64; at + 64 <= 4096; at += step) {
      v.setBigUint64(at, BigInt((p + at) / 8), true); v.setUint32(at + 24, 1 << 20, true); v.setUint32(at + 32, 1, true);
    }
    usa(b, 40);
  }
  return log;
}

describe('a journal that names more changes than a disk has', () => {
  it('is read while it is small', () => {
    const j = readJournal(journal(16, 2048), 4096, 0);
    expect(j?.clean).toBe(false);
    expect(j!.changes.length).toBeGreaterThan(0);
  });
  it('is not known when the changes pass the limit', () => {
    // 62 pages, 63 entries each, 512 clusters each: 2 million changes.
    const log = journal(64, 64);
    expect(readJournal(log, 4096, 0, 100_000)).toBeNull();
    expect(readJournal(log, 4096, 0, 3_000_000)!.changes.length).toBeGreaterThan(100_000);
  }, 60000);
});

describe('an event log whose templates hold templates', () => {
  it('ends, and says that the event is not readable', () => {
    const N = 40; // 40^7 tokens without the limit
    const f = new Uint8Array(4096 + 65536);
    f.set(new TextEncoder().encode('ElfFile'));
    const c = f.subarray(4096), v = view(c);
    c.set(new TextEncoder().encode('ElfChnk'));
    v.setUint32(48, 65536, true);
    const rec = 512, defAt = (i: number) => 2048 + i * 4096, size = N * 14 + 1;
    v.setUint32(rec, 0x2a2a, true); v.setUint32(rec + 4, 64, true);
    const tok = (at: number, def: number) => { c[at] = 0x0c; v.setUint32(at + 6, def, true); v.setUint32(at + 10, 0, true); };
    tok(rec + 24, defAt(0));
    for (let d = 0; d < 8; d++) {
      v.setUint32(defAt(d) + 20, d < 7 ? size : 1, true);
      if (d < 7) for (let i = 0; i < N; i++) tok(defAt(d) + 24 + i * 14, defAt(d + 1));
    }
    const started = Date.now();
    const lines = eventLines(f);
    expect(Date.now() - started).toBeLessThan(20000);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('(not readable)');
  }, 60000);
});

describe('a hive whose list of lists names one list again and again', () => {
  it('is refused at the count the key gives', () => {
    const N = 600, R = 60000, ROOM = 4096 * 60; // 36 million entries without the limit
    const h = new Hive(emptyHive());
    for (let i = 0; i < N; i++) h.createKey(`K\\s${i}`);
    const b = h.bytes().slice();
    const big = new Uint8Array(b.length + ROOM);
    big.set(b);
    const v = view(big);
    const end = 4096 + v.getUint32(40, true);
    let k = -1;
    for (let at = 4096; at < end; at += 8) if (v.getUint16(at + 4, true) === 0x6b6e && v.getUint16(at + 4 + 72, true) === 1 && big[at + 4 + 76] === 0x4b) { k = at + 4; break; }
    expect(k).toBeGreaterThan(0);
    const list = v.getUint32(k + 28, true);
    const leaf = v.getUint16(list + 4096 + 4, true) === 0x6972 ? v.getUint32(list + 4096 + 8, true) : list;
    const bin = end;
    big.set([0x68, 0x62, 0x69, 0x6e], bin); v.setUint32(bin + 4, bin - 4096, true); v.setUint32(bin + 8, ROOM, true);
    const cell = bin + 32;
    v.setInt32(cell, -(ROOM - 32), true); v.setUint16(cell + 4, 0x6972, true); v.setUint16(cell + 6, R, true);
    for (let i = 0; i < R; i++) v.setUint32(cell + 8 + i * 4, leaf, true);
    // Not a cell: reading on past the count would end here, with other words.
    v.setUint32(cell + 8 + 2 * 4, 0x7ffffff0, true);
    v.setUint32(k + 28, cell - 4096, true); v.setUint32(40, end + ROOM - 4096, true);
    let x = 0;
    for (let i = 0; i < 508; i += 4) x ^= v.getUint32(i, true);
    v.setUint32(508, x >>> 0, true);
    expect(() => new Hive(big).keys('K')).toThrow(/count of keys/);
  }, 60000);
});

describe('a file name of the board in the archive of a report', () => {
  it('stays inside its folder', () => {
    expect(plain('setupact.log')).toBe('setupact.log');
    expect(plain('Microsoft-Windows-Kernel-PnP-Configuration.txt')).toBe('Microsoft-Windows-Kernel-PnP-Configuration.txt');
    expect(plain('Microsoft-Windows-Ntfs/../../../evil.txt')).toBe('Microsoft-Windows-Ntfs_.._.._.._evil.txt');
    expect(plain('..\\..\\x.log')).toBe('__.._x.log');
    expect(plain('..')).toBe('_');
    expect(plain('a\u202eb\nc:d.dmp')).toBe('a_b_c_d.dmp');
    for (const n of ['../x', '..', '/etc/passwd', 'C:\\x', 'a/b']) expect(plain(n)).not.toMatch(/[\\/:]|^\.\.?$/);
  });
});
