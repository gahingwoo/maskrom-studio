// "Repair Windows" against a made-up Windows on a real NTFS volume
// (fixtures/ntfs/make.sh). Whether Windows itself takes the changed registry
// is tested on Windows: scripts/repair-windows-ci.ps1.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BoardWindows, provePages, Refused, type Action } from '../src/repair/windows';
import { apply, plan, PatchFailed, type DiskIo } from '../src/repair/patch';
import { backwards } from '../src/repair/copy';
import { Ntfs, type File } from '../src/repair/ntfs';
import { journalTouches, readJournal } from '../src/repair/ntfs-journal';
import { headerSum, recoverHive } from '../src/repair/regf-log';
import { addKey, parseKey, removeKey, TASK_SERVICE } from '../src/repair/boot-task';
import { cleanDump, cleanText, privateNames } from '../src/repair/private';
import { driverVer, newer } from '../src/repair/drivers';
import { bcdText, cleanEdid, fatFiles, memoryMb } from '../src/repair/report-parts';
import { eventLines } from '../src/repair/evtx';
import { zip } from '../src/repair/zip-write';
import { unzip } from '../src/woa/zip';
import { FatVolume } from '../src/woa/fat32';
import { buildGpt, randomGuid, SECTOR, TYPE_BASIC_DATA } from '../src/woa/gpt';
import { dword, Hive, REG_BINARY, REG_DWORD, REG_SZ, regSz } from '../src/woa/regf';
import { dirtyHive, dump, edid, emptyHive, hiveLog, NEW, OLD, systemHive } from './repair-fixture';

const VOLUME = new Uint8Array(gunzipSync(readFileSync(new URL('./fixtures/ntfs/windows.ntfs.gz', import.meta.url))));
const START = 2048 * SECTOR;

function disk(volume = VOLUME) {
  const b = new Uint8Array(START + volume.length + (1 << 20));
  const g = buildGpt({ diskSectors: b.length / SECTOR, diskGuid: randomGuid((n) => new Uint8Array(n).fill(7)), keep: null,
    parts: [{ type: TYPE_BASIC_DATA, guid: randomGuid((n) => new Uint8Array(n).fill(9)), name: 'Windows', firstLba: 2048, lastLba: 2048 + volume.length / SECTOR - 1 } as never] }) as unknown as { primary: Uint8Array };
  b.set(g.primary);
  b.set(volume, START);
  const writes: Array<{ at: number; bytes: number }> = [];
  const io: DiskIo & { fail?: number } = {
    read: async (at, n) => { if (at % 512 || n % 512) throw new Error('not whole sectors'); return b.slice(at, at + n); },
    write: async (at, d) => { if (at % 512 || d.length % 512) throw new Error('not whole sectors'); if (io.fail === writes.length) { io.fail = undefined; throw new Error('pulled'); } writes.push({ at, bytes: d.length }); b.set(d, at); },
    flush: async () => {},
  };
  return { b, io, writes };
}
const quiet = () => {};
const start = async (io: DiskIo, service = 'maliwddm') => {
  const v = await Ntfs.open(io.read, START, VOLUME.length);
  const h = new Hive(await v.read((await v.file('Windows\\System32\\config\\SYSTEM'))!));
  return h.value(`ControlSet001\\Services\\${service}`, 'Start')?.data[0];
};
const refusal = async (p: Promise<unknown>) => p.then(() => 'no refusal', (e) => (e instanceof Refused ? e.reason : String(e)));
/** Writes over a file of the volume, as Windows would have left it. */
async function put(d: ReturnType<typeof disk>, path: string, data: Uint8Array) {
  const v = await Ntfs.open(d.io.read, START, VOLUME.length);
  const f = (await v.file(path))!;
  for (const p of v.places(f, 0, data.length)) d.b.set(data.subarray(p.from, p.from + p.bytes), p.at);
}
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAABAgMEBQYHCAkKCwwNDg8QERITFBUWFxgZGhscHR4f somebody@somewhere';

describe('the volume', () => {
  it('reads folders and files, small ones and ones in pieces', async () => {
    const v = await Ntfs.open(disk().io.read, START, VOLUME.length);
    expect((await v.list('Windows\\System32\\DriverStore\\FileRepository'))!.length).toBe(122);
    const f = (await v.file('windows\\SYSTEM32\\config\\system'))!;
    expect(f.runs.length).toBeGreaterThan(1);
    expect(Buffer.from(await v.read(f)).equals(Buffer.from(systemHive()))).toBe(true);
    expect((await v.file('Windows\\Panther\\setupact.log'))!.inline).not.toBeNull();
    expect(await v.file('Windows\\nothing')).toBeNull();
  });
});

/** Fills a file's record with one more attribute, so that the mark behind the last one takes the record's last 8 bytes. */
async function fillRecord(d: ReturnType<typeof disk>, path: string) {
  const v = await Ntfs.open(d.io.read, START, VOLUME.length);
  const { at, bytes } = (await v.file(path))!.records[0], b = d.b.slice(at, at + bytes), x = new DataView(b.buffer);
  const usa = x.getUint16(4, true), n = x.getUint16(6, true);
  for (let i = 1; i < n; i++) x.setUint16(i * 512 - 2, x.getUint16(usa + i * 2, true), true);
  let end = x.getUint16(20, true);
  while (x.getUint32(end, true) !== 0xffffffff) end += x.getUint32(end + 4, true);
  const size = bytes - 8 - end;
  b.fill(0, end);
  x.setUint32(end, 0x100, true); x.setUint32(end + 4, size, true); x.setUint16(end + 10, 24, true); x.setUint32(end + 16, size - 24, true); x.setUint16(end + 20, 24, true);
  x.setUint32(bytes - 8, 0xffffffff, true); x.setUint32(24, bytes, true);
  for (let i = 1; i < n; i++) { x.setUint16(usa + i * 2, x.getUint16(i * 512 - 2, true), true); x.setUint16(i * 512 - 2, x.getUint16(usa, true), true); }
  d.b.set(b, at);
}

describe('the version of a driver', () => {
  const STORE = 'Windows\\System32\\DriverStore\\FileRepository';
  type Inside = { vol: Ntfs; system: { hive: Hive } };
  it('is read from an INF whose file record is full to its last byte', async () => {
    const d = disk();
    await fillRecord(d, `${STORE}\\${NEW}\\maliwddm.inf`);
    const lines: string[] = [];
    const s = await (await BoardWindows.open(d.io, (l) => lines.push(l))).state();
    expect(s.drivers[0].version, lines.join('\n')).toMatchObject({ folder: NEW, version: '13.23.16.746' });
  });
  /** A Windows with the Wi-Fi driver: five packages of the INF, one of them in use. */
  const wifi = async (broken: string[] = []) => {
    const lines: string[] = [], w = await BoardWindows.open(disk().io, (l) => lines.push(l)), i = w as unknown as Inside;
    const folders = Array.from({ length: 5 }, (_x, n) => `bcmwlwifi.inf_arm64_${String(n).repeat(16)}`), key = 'ControlSet001\\Services\\bcmwlsdio';
    i.system.hive.setValue(key, 'Start', REG_DWORD, dword(3));
    i.system.hive.setValue(key, 'ImagePath', REG_SZ, regSz(`\\SystemRoot\\System32\\DriverStore\\FileRepository\\${folders[3]}\\bcmwlsdio.sys`));
    i.system.hive.setValue(key, 'Owners', 7, regSz('oem21.inf\0'));
    const list = i.vol.list.bind(i.vol), file = i.vol.file.bind(i.vol);
    i.vol.list = async (p) => { const x = await list(p); return p === STORE ? [...x!, ...folders.map((name) => ({ name, ref: 0, folder: true, size: 0, time: 0 }))] : x; };
    i.vol.file = async (p) => {
      const n = folders.findIndex((f) => p === `${STORE}\\${f}\\bcmwlwifi.inf`);
      if (n < 0 && p !== 'Windows\\INF\\oem21.inf') return file(p);
      if (broken.includes(n < 0 ? 'oem' : folders[n])) throw new Error('an attribute');
      const inline = new TextEncoder().encode(`; bcmwlwifi.inf\r\n${';'.repeat(5200)}\r\n[Version]\r\nDriverVer = 12/29/2026,8.45.38.${n < 0 ? 349 : n === 3 ? 349 : n}\r\n`);
      return { name: 'bcmwlwifi.inf', ref: 0, size: inline.length, written: inline.length, inline, runs: [], packed: false, records: [], lists: [] };
    };
    return { folders, lines, state: async () => (await w.state()).drivers.find((x) => x.service === 'bcmwlsdio')! };
  };
  it('is found for a service whose INF has another name, among several packages of it', async () => {
    const w = await wifi();
    expect(await w.state()).toMatchObject({ id: 'wifi', version: { folder: w.folders[3], version: '8.45.38.349' }, before: { version: '8.45.38.4' } });
  });
  it('comes from Windows\' copy of the INF when the package cannot be read, and the log says why when neither can', async () => {
    const all = await wifi(), w = await wifi([all.folders[3]]);
    expect((await w.state()).version).toEqual({ folder: w.folders[3], version: '8.45.38.349', date: '2026-12-29' });
    expect(w.lines.join('\n')).toContain(`${w.folders[3]}: an attribute`);
    const none = await wifi([all.folders[3], 'oem']);
    expect((await none.state()).version).toBeNull();
    expect(none.lines.join('\n')).toMatch(/bcmwlsdio: no version\. ImagePath names bcmwlwifi\.inf_arm64_3{16}; read: .*8\.45\.38\.4.*; in the store: /);
  });
});

describe('switching a driver off and on', () => {
  it('writes only sectors of the registry file, and comes back to the same start type', async () => {
    const d = disk();
    const before = d.b.slice();
    let w = await BoardWindows.open(d.io, quiet);
    const s = await w.state();
    expect(s).toMatchObject({ build: '22631.2428', registry: null, sshd: true, waiting: false });
    expect(s.drivers.map((x) => x.service)).toEqual(['maliwddm', 'rknpu']);
    expect(s.drivers[0]).toMatchObject({ on: true, version: { folder: NEW, version: '13.23.16.746' }, before: { folder: OLD, version: '13.2.1.10' }, kept: null });
    const c = await w.change({ do: 'driver', service: 'maliwddm', on: false });
    expect(d.writes).toEqual([]);
    expect(c.originals.map((o) => o.name)).toEqual(['SYSTEM', 'SYSTEM.LOG1']);
    w = await w.write(c);
    expect(await start(d.io)).toBe(4);
    expect((await w.state()).drivers[0].on).toBe(false);
    expect(d.writes.reduce((n, x) => n + x.bytes, 0)).toBeLessThanOrEqual(3 * 4096);
    // Outside the clusters of the file not a byte is different.
    const v = await Ntfs.open(d.io.read, START, VOLUME.length);
    const f = (await v.file('Windows\\System32\\config\\SYSTEM'))!;
    const mine = (at: number) => f.runs.some((r) => at >= r.at! && at < r.at! + r.bytes);
    let outside = 0;
    for (let i = 0; i < before.length; i++) if (before[i] !== d.b[i] && !mine(i)) outside++;
    expect(outside).toBe(0);
    await w.write(await w.change({ do: 'driver', service: 'maliwddm', on: true }));
    expect(await start(d.io)).toBe(3);
  });
  it('puts everything back when a write fails', async () => {
    const d = disk();
    const w = await BoardWindows.open(d.io, quiet);
    const c = await w.change({ do: 'back', service: 'maliwddm' });
    expect(c.pieces.length).toBeGreaterThan(2);
    const before = d.b.slice();
    d.io.fail = 2;
    const e = await w.write(c).catch((x) => x as PatchFailed);
    expect(e).toMatchObject({ restored: true });
    expect(Buffer.compare(before, d.b)).toBe(0);
  });
  it('undoes a change from its pieces, and not after Windows wrote there', async () => {
    const d = disk();
    const before = d.b.slice();
    const w = await BoardWindows.open(d.io, quiet);
    const c = await w.change({ do: 'driver', service: 'maliwddm', on: false });
    await w.write(c);
    const back = c.pieces.map((p) => ({ at: p.at, old: p.new, new: p.old })).reverse();
    await apply(d.io, back);
    expect(Buffer.compare(before, d.b)).toBe(0);
    await expect(apply(d.io, back)).rejects.toMatchObject({ restored: true, message: 'The disk changed since it was read.' });
  });
  it('takes back a change that broke off in the middle, and not a place with a third content', async () => {
    const d = disk();
    const before = d.b.slice();
    const w = await BoardWindows.open(d.io, quiet);
    const c = await w.change({ do: 'back', service: 'maliwddm' });
    // The first place is written, the second only its first sector, the rest is not.
    const [one, two] = c.pieces;
    d.b.set(one.new, one.at);
    d.b.set(two.new.subarray(0, 512), two.at);
    const cut = d.b.slice();
    const last = c.pieces[c.pieces.length - 1];
    d.b[last.at] ^= 0xff;
    await expect(apply(d.io, backwards(c.pieces), true)).rejects.toMatchObject({ restored: true, message: 'The disk changed since it was read.' });
    d.b[last.at] ^= 0xff;
    expect(Buffer.compare(cut, d.b), 'nothing was written').toBe(0);
    await apply(d.io, backwards(c.pieces), true);
    expect(Buffer.compare(before, d.b)).toBe(0);
  });
  it('refuses a driver that Windows needs to start, and one that is not ours', async () => {
    const w = await BoardWindows.open(disk().io, quiet);
    await expect(w.change({ do: 'driver', service: 'dwcsdhc', on: false })).rejects.toThrow('Not a driver of ours');
  });
});

describe('a Windows that was cut off', () => {
  const after = () => { const h = new Hive(systemHive()); h.setValue('ControlSet001\\Services\\maliwddm', 'Late', REG_DWORD, dword(77)); return h.bytes(); };
  it('puts the logs of the registry in first', async () => {
    const d = disk();
    const { file, log } = dirtyHive(systemHive(), after());
    expect(log.length).toBeLessThanOrEqual(65536);
    await put(d, 'Windows\\System32\\config\\SYSTEM', file);
    await put(d, 'Windows\\System32\\config\\SYSTEM.LOG1', log);
    const w = await BoardWindows.open(d.io, quiet);
    expect((await w.state()).registry).toBeNull();
    await w.write(await w.change({ do: 'driver', service: 'maliwddm', on: false }));
    const v = await Ntfs.open(d.io.read, START, VOLUME.length);
    const h = new Hive(await v.read((await v.file('Windows\\System32\\config\\SYSTEM'))!));
    expect(h.value('ControlSet001\\Services\\maliwddm', 'Late')?.data[0]).toBe(77);
    expect(h.value('ControlSet001\\Services\\maliwddm', 'Start')?.data[0]).toBe(4);
  });
  it('takes entries that follow each other from both logs, and nothing that is torn, old or missing', () => {
    const a = systemHive(), h = new Hive(a);
    h.setValue('ControlSet001\\Services\\maliwddm', 'Start', REG_DWORD, dword(4));
    const { file } = dirtyHive(a, h.bytes());
    const page = (at: number, x: number) => ({ at, data: file.slice(4096 + at, 8192 + at).fill(x, 4000) });
    const bins = new DataView(file.buffer).getUint32(40, true);
    const one = hiveLog(file, 10, [{ bins, pages: [page(4096, 1)] }, { bins, pages: [page(4096, 2)] }]);
    const two = hiveLog(file, 12, [{ bins, pages: [page(4096, 3)] }]);
    const r = recoverHive(file, [two, one]);
    expect(r.applied).toBe(3);
    expect(r.bytes[8192 + 4000]).toBe(3);
    const v = new DataView(r.bytes.buffer);
    expect([v.getUint32(4, true), v.getUint32(8, true), v.getUint32(508, true)]).toEqual([13, 13, headerSum(r.bytes)]);
    expect(() => recoverHive(file, [hiveLog(file, 20, [{ bins, pages: [page(4096, 3)] }]), one])).toThrow('do not fit together');
    const torn = one.slice(); torn[512 + 60] ^= 1;
    expect(() => recoverHive(file, [torn])).toThrow('do not have the missing part');
    expect(() => recoverHive(file, [])).toThrow('do not have the missing part');
    const head = file.slice(); head[20] ^= 1;
    expect(() => recoverHive(head, [one])).toThrow('damaged');
  });
  it('without a usable registry only the graphics driver is offered, by its file, and it comes back', async () => {
    const d = disk();
    await put(d, 'Windows\\System32\\config\\SYSTEM', dirtyHive(systemHive(), after()).file);
    let w = await BoardWindows.open(d.io, quiet);
    expect((await w.state()).drivers.map((x) => [x.service, x.on])).toEqual([['maliwddm', true]]);
    const before = d.b.slice();
    w = await w.write(await w.change({ do: 'driver', service: 'maliwddm', on: false }));
    expect((await w.state()).drivers[0]).toMatchObject({ on: false, byFile: true });
    expect(d.writes).toHaveLength(2);
    for (const a of [{ do: 'key-in', key: parseKey(KEY)! }, { do: 'driver', service: 'rknpu', on: false }] as Action[]) expect(await refusal(w.change(a))).toBe('registry');
    await w.write(await w.change({ do: 'driver', service: 'maliwddm', on: true }));
    expect(Buffer.compare(before, d.b)).toBe(0);
  });
  it('refuses a registry file whose clusters hold something else', async () => {
    const d = disk();
    const v = await Ntfs.open(d.io.read, START, VOLUME.length);
    const f = (await v.file('Windows\\System32\\config\\SYSTEM'))!;
    // The last bin that starts in one of the later pieces.
    const at = f.runs.slice(1).flatMap((r) => Array.from({ length: r.bytes / 4096 }, (_x, i) => r.at! + i * 4096)).filter((x) => new TextDecoder().decode(d.b.subarray(x, x + 4)) === 'hbin').pop()!;
    d.b.fill(0x55, at, at + 512);
    expect((await (await BoardWindows.open(d.io, quiet)).state()).registry).toBe('registry');
    expect(() => provePages(new Uint8Array(8192))).not.toThrow();
  });
});

describe('volumes that are left alone', () => {
  it('BitLocker, no Windows, a sleeping Windows, one that wants a check', async () => {
    const lock = disk(); lock.b.set(new TextEncoder().encode('-FVE-FS-'), START + 3);
    expect(await refusal(BoardWindows.open(lock.io, quiet))).toBe('bitlocker');
    const none = disk(); none.b.fill(0, START, START + 512);
    expect(await refusal(BoardWindows.open(none.io, quiet))).toBe('no-windows');
    expect(await refusal(BoardWindows.open({ ...none.io, read: async (_a, n) => new Uint8Array(n) }, quiet))).toBe('no-table');
    const sleeps = disk(); await put(sleeps, 'hiberfil.sys', new TextEncoder().encode('HIBR'));
    expect(await refusal(BoardWindows.open(sleeps.io, quiet))).toBe('sleeping');
    const dirty = disk();
    // $Volume is file record 3; its state is the attribute of type 0x70.
    const v = new DataView(dirty.b.buffer);
    const rec = START + Number(v.getBigUint64(START + 48, true)) * 4096 + 3 * 1024;
    for (let at = rec + v.getUint16(rec + 20, true); v.getUint32(at, true) !== 0xffffffff; at += v.getUint32(at + 4, true)) if (v.getUint32(at, true) === 0x70) dirty.b[at + v.getUint16(at + 20, true) + 10] |= 1;
    expect(await refusal(BoardWindows.open(dirty.io, quiet))).toBe('check');
  });
});

describe('the journal', () => {
  const PAGE = 4096;
  const fix = (b: Uint8Array, at: number) => { const v = new DataView(b.buffer, b.byteOffset, PAGE); v.setUint16(4, at, true); v.setUint16(6, 9, true); v.setUint16(at, 5, true); for (let i = 1; i < 9; i++) { v.setUint16(at + 2 * i, v.getUint16(i * 512 - 2, true), true); v.setUint16(i * 512 - 2, 5, true); } };
  /** A journal with one entry about these clusters. */
  function journal(o: { clean?: boolean; lsnHigh?: number; lcn: number; into: number; at?: number }) {
    const log = new Uint8Array(64 * PAGE).fill(0xff);
    for (const p of [0, 1]) {
      const b = log.subarray(p * PAGE, (p + 1) * PAGE).fill(0), v = new DataView(b.buffer, b.byteOffset, PAGE);
      b.set(new TextEncoder().encode('RSTR')); v.setUint32(16, PAGE, true); v.setUint32(20, PAGE, true); v.setUint16(24, 48, true);
      v.setBigUint64(48, 1000n, true); v.setUint16(48 + 12, o.clean ? 0xffff : 0, true); v.setUint32(48 + 16, 44, true); v.setBigUint64(48 + 24, BigInt(log.length), true); v.setUint16(48 + 38, 64, true);
      fix(b, 30 + 0 * 2 + 200);
    }
    const page = 10, at = o.at ?? 64;
    const b = log.subarray(page * PAGE, (page + 1) * PAGE).fill(0), v = new DataView(b.buffer, b.byteOffset, PAGE);
    b.set(new TextEncoder().encode('RCRD'));
    const lsn = (BigInt(o.lsnHigh ?? 9) << 20n) | BigInt((page * PAGE + at) / 8);
    v.setBigUint64(at, lsn, true); v.setUint32(at + 24, 40, true); v.setUint32(at + 32, 1, true);
    const c = at + 48;
    const next = log.subarray((page + 1) * PAGE, (page + 2) * PAGE).fill(0);
    next.set(new TextEncoder().encode('RCRD'));
    const put16 = (off: number, x: number) => { if (c + off < PAGE) v.setUint16(c + off, x, true); else new DataView(next.buffer, next.byteOffset).setUint16(64 + c + off - PAGE, x, true); };
    put16(14, 1); put16(20, o.into / 512); put16(32, o.lcn);
    fix(b, 40); fix(next, 40);
    return log;
  }
  const file = async () => { const v = await Ntfs.open(disk().io.read, START, VOLUME.length); return (await v.file('Windows\\System32\\config\\SYSTEM'))!; };
  const where = (f: File) => { const at = f.records[0].at - START; return { lcn: Math.floor(at / 4096), into: at % 4096 }; };

  it('stops a change when it has something newer about the file, and only then', async () => {
    const f = await file();
    const touches = (o: Parameters<typeof journal>[0]) => journalTouches(readJournal(journal(o), 4096, START)!, f);
    expect(touches(where(f))).toBe(true);
    // The head of the entry may go on in the next page.
    expect(touches({ ...where(f), at: PAGE - 56 })).toBe(true);
    expect(touches({ ...where(f), clean: true })).toBe(false);
    const w = where(f);
    expect(touches({ lcn: w.lcn, into: (w.into + 1024) % 4096 })).toBe(false);
    expect(touches({ lcn: (f.runs[1].at! - START) / 4096, into: 0 })).toBe(true);
    expect(touches({ lcn: 1, into: 0 })).toBe(false);
    // Times and sizes do not matter for a file that proves its contents by itself; the list of clusters does.
    const j = readJournal(journal(where(f)), 4096, START)!;
    const op = (n: number) => ({ ...j, changes: j.changes.map((c) => ({ ...c, op: n })) });
    expect([0x07, 0x0b, 0x09, 0x05].map((n) => journalTouches(op(n), f, { sizes: true }))).toEqual([false, false, true, true]);
    expect(journalTouches(op(0x0b), f)).toBe(true);
    // Older than what the record says about itself: it is in there already.
    const old = { ...f, records: f.records.map((r) => ({ ...r, lsn: 1n << 40n })) };
    expect(journalTouches(readJournal(journal(where(f)), 4096, START)!, old)).toBe(false);
  });
  it('is not guessed at when its form is not known', () => {
    expect(readJournal(new Uint8Array(64 * PAGE), 4096, 0)).toBeNull();
    expect(readJournal(new Uint8Array(64 * PAGE).fill(0xff), 4096, 0)).toEqual({ clean: true, changes: [] });
  });
});

describe('what Windows does itself at the next start', () => {
  it('is one service that deletes itself; a second one has to wait, and the first can be called off', async () => {
    const d = disk();
    let w = await BoardWindows.open(d.io, quiet);
    w = await w.write(await w.change({ do: 'back', service: 'maliwddm' }));
    expect(await start(d.io)).toBe(4);
    expect(await start(d.io, TASK_SERVICE)).toBe(2);
    expect((await w.state()).waiting).toBe(true);
    expect(await refusal(w.change({ do: 'key-in', key: parseKey(KEY)! }))).toBe('task-waits');
    w = await w.write(await w.change({ do: 'forget-task' }));
    expect((await w.state()).waiting).toBe(false);
    w = await w.write(await w.change({ do: 'key-in', key: parseKey(KEY)! }));
    expect((await w.state()).waiting).toBe(true);
  });
  it('an SSH key: only a public one, without its comment', () => {
    const k = parseKey(KEY)!;
    expect(k.kind).toBe('ssh-ed25519');
    for (const bad of ['', 'ssh-ed25519 AAAA', KEY.replace('ssh-ed25519', 'ssh-rsa'), `${KEY}\n${KEY}`, '-----BEGIN OPENSSH PRIVATE KEY-----', KEY.replace('IAAB', 'I&AB')]) expect(parseKey(bad)).toBeNull();
    for (const c of [addKey(k), removeKey(k)]) { expect(c).toContain('*S-1-5-32-544:F *S-1-5-18:F'); expect(c).toContain(`sc delete ${TASK_SERVICE}`); expect(c).not.toContain('somebody'); }
  });
});

describe('the logs', () => {
  it('has them all in one zip, and nothing personal', async () => {
    const w = await BoardWindows.open(disk().io, quiet);
    const files = await w.collect('0.5.0', () => {});
    const back = unzip(await zip(files), (x) => new Uint8Array(inflateRawSync(x)));
    expect(back.map((f) => f.path).sort()).toEqual(['LiveKernelReports.txt', 'LiveKernelReports/WATCHDOG_WATCHDOG-20261228-1.dmp', 'Logs/woa-stage.log', 'MaskromStudio/firstboot.log', 'Minidump/122426-1.dmp', 'Panther/setupact.log', 'Panther/setuperr.log', 'SrtTrail.txt',
      'about.txt', 'displays.txt', 'drivers.txt', ...back.filter((f) => f.path.startsWith('mali-log/')).map((f) => f.path).sort(), 'memory.txt', 'registry.txt', 'setupapi.dev.log']);
    expect(back.filter((f) => f.path.startsWith('mali-log/'))).toHaveLength(20);
    const all = back.map((f) => Buffer.from(f.data).toString('latin1')).join('\n');
    const wide = all.replace(/\0/g, '');
    for (const x of ['annie', 'ANNS-BOARD', 'Garden Shed', 'GARDEN SHED', 'Caf&e', 'Ann Example', '4C530001230815', 'secret-pw', 'topsecret', 'SERIAL-0815', 'EDIDSER', '45 44 49 44 53 45 52', '12 34 56 78']) { expect(all).not.toContain(x); expect(wide).not.toContain(x); }
    const get = (p: string) => new TextDecoder().decode(back.find((f) => f.path === p)!.data);
    expect(get('setupapi.dev.log')).toContain('ACPI\\RKCP7402\\1');
    expect(get('drivers.txt')).toContain('maliwddm: on, version 13.23.16.746 of 2026-12-22, before: version 13.2.1.10');
    expect(get('registry.txt')).toContain('Start = 3');
    expect(get('memory.txt')).toMatch(/^Memory: 4032 MB\r\npagefile\.sys: 1 MB/);
    expect(get('LiveKernelReports.txt')).toMatch(/9437184 {2}USBHUB3-20261228-2\.dmp/);
    expect(get('SrtTrail.txt')).toContain('Boot critical file is corrupt.');
    // "DELL U2720Q" stays.
    expect(get('displays.txt').replace(/\s+/g, ' ')).toContain('44 45 4c 4c 20 55 32 37 32 30 51');
  });
  it('a monitor\'s EDID stays readable without its serial number', () => {
    const x = cleanEdid(edid());
    expect(x.length).toBe(384);
    for (const at of [0, 128, 256]) expect(x.subarray(at, at + 128).reduce((n, y) => n + y, 0) % 256).toBe(0);
    expect(new TextDecoder('latin1').decode(x)).not.toContain('EDIDSER');
    expect([...x.subarray(12, 16)]).toEqual([0, 0, 0, 0]);
    expect(cleanEdid(edid().slice(0, 100))).toHaveLength(0);
  });
  it('the start entries as text, a device as the partition it means', () => {
    const h = new Hive(emptyHive(), { limit: 1 << 20 }), at = (o: string, e: string) => `Objects\\${o}\\Elements\\${e}`, guid = '01020304-0506-0708-090a-0b0c0d0e0f10', device = new Uint8Array(88);
    device.set([4, 3, 2, 1, 6, 5, 8, 7, 9, 10, 11, 12, 13, 14, 15, 16], 32);
    h.setValue(at('{1}', '11000001'), 'Element', REG_BINARY, device);
    h.setValue(at('{1}', '12000002'), 'Element', REG_SZ, regSz('\\Windows\\system32\\winload.efi'));
    h.setValue(at('{1}', '16000049'), 'Element', REG_BINARY, Uint8Array.of(1));
    expect(bcdText(new Hive(h.bytes()), [{ index: 3, guid, name: 'Windows' }])).toBe('{1}\r\n  device = partition 3 (Windows)\r\n  path = \\Windows\\system32\\winload.efi\r\n  testsigning = Yes');
    expect(bcdText(new Hive(h.bytes()), [])).toContain('device = no partition of this disk');
  });
  it('files of the EFI partition are read piece by piece', async () => {
    const raw = execFileSync('xz', ['-dc', fileURLToPath(new URL('./fixtures/winpe-small.img.xz', import.meta.url))], { maxBuffer: 1 << 30 }), fat = Number(raw.readBigUInt64LE(2 * SECTOR + 32)) * SECTOR;
    const whole = new FatVolume({ size: raw.length, read: (o: number, n: number) => raw.subarray(fat + o, fat + o + n) } as never), path = whole.listFiles('EFI')[0];
    const [a, b] = await fatFiles(async (o, n) => { const x = new Uint8Array(n); x.set(raw.subarray(o, o + n)); return x; }, fat, [path, 'EFI/not there']);
    expect(Buffer.from(a!).equals(Buffer.from(whole.readFile(path)))).toBe(true);
    expect(b).toBeNull();
  });
  it('the memory from what the installer wrote down', () => {
    expect(memoryMb('nothing')).toBeNull();
    expect(memoryMb('.Translated REG_RESOURCE_LIST 00000000000000000000000000000000000000000000')).toBeNull();
  });
  it('takes names, serial numbers and addresses out', () => {
    const names = privateNames(['bo', 'Administrator', 'x', null, '王小明', 'bo\0']);
    expect(names).toEqual(['王小明', 'bo']);
    expect(cleanText('DriverVersion = 13.2.1.10 at 10.0.0.7, 12/01/2026,13.2.1.10', [])).toBe('DriverVersion = 13.2.1.10 at <ip>, 12/01/2026,13.2.1.10');
    expect(cleanText('bo and bowl, 我是王小明的板, USB\\VID_1\\AB12 HID\\X\\7&1&0&1 AA:BB:CC:DD:EE:FF S-1-5-21-1-2-3-4', names))
      .toBe('<name> and bowl, 我是<name>的板, USB\\VID_1\\<serial> HID\\X\\7&1&0&1 <address> <sid>');
    expect(cleanText('SD\\DISK&Generic&A1&1.0\\4&15747b15&0&12abcdef&0', [])).toBe('SD\\DISK&Generic&A1&1.0\\4&15747b15&0&<serial>&0');
    const x = cleanDump(dump(), ['annie']);
    expect(x.length).toBe(dump().length);
    expect(new TextDecoder('latin1').decode(x)).toContain('C:\\Users\\xxxxx\\x.exe');
    expect(eventLines(new Uint8Array(10))).toEqual(['(not an event log)']);
  });
  it('reads and compares driver versions as Windows does', () => {
    expect(driverVer('x\r\nDriverVer = 1/2/2026,1.2.3.4 ; c')).toEqual({ version: '1.2.3.4', date: '2026-01-02' });
    expect(newer({ date: '2026-01-02', version: '1.0.0.0' }, { date: '2025-12-31', version: '9.0.0.0' })).toBe(true);
    expect(newer({ date: '2026-01-02', version: '1.10.0.0' }, { date: '2026-01-02', version: '1.9.0.0' })).toBe(true);
  });
});

it('a file never changes its size, and nothing goes into a hole', async () => {
  const v = await Ntfs.open(disk().io.read, START, VOLUME.length);
  const f = (await v.file('Windows\\System32\\config\\SYSTEM'))!;
  const old = await v.read(f);
  expect(() => plan(v, f, old, old.slice(512))).toThrow('size');
  expect(() => plan(v, { ...f, runs: f.runs.map((r) => ({ ...r, at: null })) }, old, old.map((x) => x ^ 1))).toThrow('hole');
  expect(plan(v, f, old, old)).toEqual([]);
});
