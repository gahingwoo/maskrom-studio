// A pretend privileged disk helper with a pretend board behind it, for
// scripts/electron-usb-disk-e2e.mjs. The board comes up as a disk only when
// the request is on its storage, as the pretend MaskROM side saved it.
// With `shown` the board shows its disk by itself, as from its own menu: a list of { lba, file } is on it, and `dump`
// ([lba, sectors] each) is saved at the end.
// FAKE_USB_DISK: { storage, bytes, board, report, badWrites } or { shown, dump, bytes, board, report }.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { FakeStore } from './fake-rockusb';
import { infoBlock, TOKEN } from './fake-usb-disk';
import { crc32 } from '../src/woa/gpt';
import { fail, FrameReader, frame, ok } from '../src/rockusb/frames';
import { DISK_OP } from '../src/usbdisk/frames';
import { PLACE } from '../src/usbdisk/contract';
import type { BoardId } from '../src/woa/boards';

const o = JSON.parse(process.env.FAKE_USB_DISK!) as { storage: string; bytes: number; board: BoardId; report: string; badWrites?: boolean; /** Reads from this byte on take so long, in ms each. */ slow?: { from: number; ms: number }; /** This byte comes back wrong. */ badRead?: number; shown?: Array<{ lba: number; file: string }>; dump?: Array<[number, number]> };
appendFileSync(`${o.report}.starts`, 'x');
const store = new FakeStore(o.bytes);
let info: Uint8Array | null = null;
let end = 0;
let writes = 0;
let far = 0;
const come = () => {
  if (info) return true;
  if (o.shown) {
    for (const w of o.shown) store.write(w.lba * 512, new Uint8Array(readFileSync(w.file)));
    info = infoBlock({ board: o.board, bytes: o.bytes, token: TOKEN, link: 5000, flags: 3, protect: [], code: '123456' });
    return true;
  }
  let s: Buffer;
  try { s = readFileSync(o.storage); } catch { return false; }
  const r = s.subarray(PLACE, PLACE + 512);
  if (r.toString('latin1', 0, 8) !== 'USBDAUTO' || r.readUInt32LE(508) !== crc32(r.subarray(0, 508))) return false;
  store.write(0, new Uint8Array(s));
  const whole = (r.readUInt32LE(16) & 2) !== 0;
  info = infoBlock({ board: o.board, bytes: o.bytes, token: new Uint8Array(r.subarray(24, 40)), link: 5000, flags: 11 | (whole ? 4 : 0), protect: whole ? [] : undefined });
  return true;
};
const answer = (r: Uint8Array): Uint8Array => {
  if (!come() || end) return fail('the device is gone', 1167);
  const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
  const at = r.length >= 9 ? Number(v.getBigUint64(1, true)) : 0;
  switch (r[0]) {
    case DISK_OP.open: return ok(info!.slice(0, 512));
    case DISK_OP.write:
      writes++;
      if (o.badWrites) return fail('write', 1117);
      store.write(at, r.slice(9));
      if (at < o.bytes / 2) far = Math.max(far, at + r.length - 9);
      return ok();
    case DISK_OP.read: {
      const n = v.getUint32(9, true), d = store.read(at, n);
      if (o.slow && at >= o.slow.from && writes > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, o.slow.ms);
      if (o.badRead !== undefined && writes > 0 && o.badRead >= at && o.badRead < at + n) d[o.badRead - at] ^= 1;
      return ok(d);
    }
    case DISK_OP.flush: return ok();
    case DISK_OP.end:
      end = r[1];
      for (const [i, [lba, n]] of (o.dump ?? []).entries()) writeFileSync(`${o.report}.${i}`, store.read(lba * 512, n * 512));
      writeFileSync(o.report, JSON.stringify({ end, writes, far, sha256: createHash('sha256').update(store.read(0, far)).digest('hex') }));
      return ok();
    default: return fail('unknown', 1);
  }
};
const reader = new FrameReader((r) => { process.stdout.write(frame(answer(r))); });
process.stdin.on('data', (d: Buffer) => reader.push(d));
process.stdin.on('end', () => process.exit(0));
