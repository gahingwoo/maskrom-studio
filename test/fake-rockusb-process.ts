// The simulated helper of test/fake-rockusb.ts as a process with the real
// one's stdin and stdout, for the tests of main/rockusb-helper.ts and of the
// whole app (scripts/electron-rockusb-e2e.mjs). Options as JSON in
// FAKE_ROCKUSB; PID_FILE gets a line per process started.
import { appendFileSync, closeSync, openSync, readFileSync, writeSync } from 'node:fs';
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
  /** The same for all of it: every 64 KiB page that was written, each with its number (8 bytes) in front. */
  savePages?: string;
}
const o = JSON.parse(process.env.FAKE_ROCKUSB ?? '{}') as FakeRockusbOptions & Extra;
if (process.env.PID_FILE) appendFileSync(process.env.PID_FILE, `${process.pid}\n`);
const board = new FakeRockusb(o);
if (o.image) board.store.write(0, new Uint8Array(readFileSync(o.image)));
const reader = new FrameReader((r) => {
  const isWrite = r[0] === OP.bulk && r[9 + 15] === 0x15;
  if (isWrite && board.writes + 1 === o.crashAtWrite) process.exit(5);
  if (isWrite && board.writes + 1 === o.stuckAtWrite) return;
  process.stdout.write(frame(board.answer(r)));
});
process.stdin.on('data', (d: Buffer) => reader.push(d));
process.stdin.on('end', () => {
  if (o.saveTo) {
    const f = openSync(o.saveTo, 'w');
    for (const [page, d] of board.store.pages) if (page < 8192) writeSync(f, d, 0, d.length, page * 65536);
    closeSync(f);
  }
  if (o.savePages) {
    const f = openSync(o.savePages, 'w');
    for (const [page, d] of board.store.pages) { const n = Buffer.alloc(8); n.writeDoubleLE(page); writeSync(f, n); writeSync(f, d); }
    closeSync(f);
  }
  if (!o.stubborn) process.exit(0);
});
if (o.stubborn) setInterval(() => {}, 1000);
