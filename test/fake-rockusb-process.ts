// The simulated helper of test/fake-rockusb.ts as a process with the real
// one's stdin and stdout, for the tests of main/rockusb-helper.ts and of the
// whole app (scripts/electron-rockusb-e2e.mjs). Options as JSON in
// FAKE_ROCKUSB; PID_FILE gets a line per process started.
import { createHash, type Hash } from 'node:crypto';
import { appendFileSync, closeSync, fstatSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { FakeRockusb, type FakeRockusbOptions } from './fake-rockusb';
import { FrameReader, frame, OP } from '../src/rockusb/frames';

interface Extra {
  /** Exit with code 5 at this write command. */
  crashAtWrite?: number;
  /** Never answer this write command. */
  stuckAtWrite?: number;
  /** Do not end when stdin closes. */
  stubborn?: boolean;
  /** A file for the start of the storage, sector 0. */
  image?: string;
  /** Where the first 512 MiB of the storage go when the helper ends, holes and all. */
  saveTo?: string;
  /** Also at every restart of the board. */
  saveAtReset?: boolean;
  /**
   * The same for all of it: every 64 KiB page that was written, each with its number (8 bytes) in front. Saved when the
   * board restarts, before that is answered, and when nothing was asked for a moment: on Windows the helper is killed as
   * soon as the app closes, and a file saved only then can be cut off. It is there whole or not at all.
   */
  savePages?: string;
  /**
   * What the board took, a JSON object per line: every run of write commands that follow one another (`writing` as it
   * starts, `wrote` at its end: first sector,
   * commands, bytes, blocks that are not empty, SHA-256), how it was told to end, the saving, and the exit code,
   * unless it was killed. scripts/lib/kept-storage.mjs reads it.
   */
  log?: string;
}
const o = JSON.parse(process.env.FAKE_ROCKUSB ?? '{}') as FakeRockusbOptions & Extra;
if (process.env.PID_FILE) appendFileSync(process.env.PID_FILE, `${process.pid}\n`);
const board = new FakeRockusb(o);
if (o.image) board.store.write(0, new Uint8Array(readFileSync(o.image)));
const began = Date.now();
const say = (x: Record<string, unknown>) => { if (o.log) appendFileSync(o.log, `${JSON.stringify({ ms: Date.now() - began, at: new Date().toISOString(), ...x })}\n`); };
let run: { lba: number; next: number; commands: number; bytes: number; filled: number; hash: Hash } | null = null;
let total = 0, commands = 0;
const endRun = () => { if (run) say({ wrote: { lba: run.lba, sectors: run.next - run.lba, commands: run.commands, bytes: run.bytes, filled: run.filled, sha256: run.hash.digest('hex') } }); run = null; };
if (o.log) {
  say({ start: process.pid, image: o.image ?? null });
  const EMPTY = Buffer.alloc(1 << 16);
  for (const store of board.stores.values()) {
    const take = store.write.bind(store);
    store.write = (at, d) => {
      take(at, d);
      if (!run || run.next !== at / 512) { endRun(); say({ writing: at / 512 }); run = { lba: at / 512, next: at / 512, commands: 0, bytes: 0, filled: 0, hash: createHash('sha256') }; }
      run.next += d.length / 512; run.commands++; run.bytes += d.length; run.hash.update(d);
      for (let i = 0; i < d.length; i += 65536) { const p = d.subarray(i, i + 65536); if (Buffer.compare(p, EMPTY.subarray(0, p.length))) run.filled++; }
      total += d.length; commands++;
    };
  }
  for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(s, () => { say({ signal: s }); process.exit(9); });
  process.on('exit', (code) => say({ exit: code }));
}
const save = () => {
  if (!o.saveTo) return;
  const f = openSync(o.saveTo, 'w');
  for (const [page, d] of board.store.pages) if (page < 8192) writeSync(f, d, 0, d.length, page * 65536);
  closeSync(f);
};
let taken = 0, savedAt = -1, idle: NodeJS.Timeout | undefined;
for (const store of board.stores.values()) { const take = store.write.bind(store); store.write = (at, d) => { take(at, d); taken++; }; }
const savePages = () => {
  clearTimeout(idle);
  if (!o.savePages || savedAt === taken) return;
  endRun();
  say({ saving: board.store.pages.size });
  const f = openSync(`${o.savePages}.part`, 'w');
  for (const [page, d] of board.store.pages) { const n = Buffer.alloc(8); n.writeDoubleLE(page); writeSync(f, n); writeSync(f, d); }
  const size = fstatSync(f).size;
  closeSync(f);
  renameSync(`${o.savePages}.part`, o.savePages);
  savedAt = taken;
  say({ saved: size });
};
const reader = new FrameReader((r) => {
  const isWrite = r[0] === OP.bulk && r[9 + 15] === 0x15;
  if (isWrite && board.writes + 1 === o.crashAtWrite) process.exit(5);
  if (isWrite && board.writes + 1 === o.stuckAtWrite) return;
  const resets = board.resets;
  const a = board.answer(r);
  if (board.resets > resets) { endRun(); say({ reset: board.resets, commands, bytes: total }); }
  if (board.resets > resets) { if (o.saveAtReset) save(); savePages(); }
  clearTimeout(idle);
  if (o.savePages) idle = setTimeout(savePages, 300);
  process.stdout.write(frame(a));
});
process.stdin.on('data', (d: Buffer) => reader.push(d));
process.stdin.on('end', () => {
  endRun();
  say({ stdin: 'closed', commands, bytes: total });
  save();
  savePages();
  if (!o.stubborn) process.exit(0);
});
if (o.stubborn) setInterval(() => {}, 1000);
