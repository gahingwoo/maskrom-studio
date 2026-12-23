// The simulated TaishanPi of test/fake-rockusb.ts as the app's USB helper
// process, which writes down every command that changes the board. This is
// what the checks believe, not what the app or its tools say about it.
// BOARD_OPTIONS: FakeRockusbOptions and `image` (what is on the eMMC before),
// `absent`, `slowWrites`. BOARD_JOURNAL: one JSON line per write and reset.
import { appendFileSync, readFileSync } from 'node:fs';
import { FakeRockusb, type FakeRockusbOptions } from '../fake-rockusb';
import { FrameReader, frame, OP } from '../../src/rockusb/frames';

const o = JSON.parse(process.env.BOARD_OPTIONS ?? '{}') as FakeRockusbOptions & { image?: string; absent?: boolean; slowWrites?: boolean };
const note = (e: object) => appendFileSync(process.env.BOARD_JOURNAL!, `${JSON.stringify({ t: Date.now(), ...e })}\n`);
const board = new FakeRockusb(o);
if (o.absent) board.present = false;
if (o.image) board.store.write(0, new Uint8Array(readFileSync(o.image)));
note({ op: 'helper' });
let last: Promise<void> = Promise.resolve();
const reader = new FrameReader((r) => {
  last = last.then(async () => {
    const op = r[0] === OP.bulk ? r[9 + 15] : -1;
    const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
    // Anything but reads and questions, also what the simulated board does not know (erase commands).
    if (op === 0x15) note({ op: 'write', lba: v.getUint32(9 + 17, false), sectors: v.getUint16(9 + 22, false) });
    else if (op === 0xff) note({ op: 'reset' });
    else if (op >= 0 && ![0x00, 0x01, 0x14, 0x1a, 0x1b, 0x2a, 0x2b, 0xaa].includes(op)) note({ op: 'write', command: op });
    if (op === 0x15 && o.slowWrites) await new Promise((d) => setTimeout(d, 40));
    process.stdout.write(frame(board.answer(r)));
  });
});
process.stdin.on('data', (d: Buffer) => reader.push(new Uint8Array(d)));
process.stdin.on('end', () => process.exit(0));
