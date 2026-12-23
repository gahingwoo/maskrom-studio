// The messages between the app and the privileged disk helper: each has its
// length in front (rockusb/frames.ts frame and FrameReader), one request, then
// its answer. The helpers are helper/disk-session.ts (Linux), helper/windows/
// rawdisk.cpp and helper/macos/rawdisk.c --session.
//
//   O  open: 0 or 1 (whole disk), or 2 (only look), (8), disk bytes (64),
//      board ID (32), token (16 bytes), then the device's name. Answer: the
//      512 bytes of the info block. "Only look" compares nothing but the size
//      and opens nothing for writing: it is for a session started from the
//      board's own menu, whose token the app does not know yet.
//   W  write: offset (64), data
//   R  read: offset (64), length (32)
//   F  flush
//   E  end the session: 1 restart, 2 restart into MaskROM (8)
// All numbers little endian. The helper reads the info block itself on the
// handle it then writes to, compares token, board and size, takes the
// protected regions from it, and refuses a write into one or past the end.
// Reads and writes do not go through the system's cache.

import { answerData, UsbError } from '../rockusb/frames';
import { END, parseInfo, TOKEN_BYTES, type End, type Info } from './contract';

export const DISK_OP = { open: 0x4f, write: 0x57, read: 0x52, flush: 0x46, end: 0x45 } as const;
/** One write or read; the frames allow a little more. */
export const DISK_BLOCK = 1 << 20;

/** The step the helper names when the disk is not the one of this session, and when it is a disk of this computer. */
export const NOT_THIS_DISK = 'not the disk of this session';
export const SYSTEM_DISK = 'a disk this computer runs from';

export interface OpenRequest { device: string; bytes: number; board: number; token: Uint8Array; wholeDisk: boolean; look?: boolean }

const HEAD = 1 + 1 + 8 + 4 + TOKEN_BYTES;

export function encodeOpen(o: OpenRequest): Uint8Array {
  if (o.token.length !== TOKEN_BYTES) throw new Error(`the token has ${o.token.length} bytes`);
  const name = new TextEncoder().encode(o.device);
  const b = new Uint8Array(HEAD + name.length);
  const v = new DataView(b.buffer);
  b[0] = DISK_OP.open;
  b[1] = o.look ? 2 : o.wholeDisk ? 1 : 0;
  v.setBigUint64(2, BigInt(o.bytes), true);
  v.setUint32(10, o.board, true);
  b.set(o.token, 14);
  b.set(name, HEAD);
  return b;
}

export function decodeOpen(b: Uint8Array): OpenRequest {
  if (b.length <= HEAD) throw new Error('the open request is too short');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { wholeDisk: b[1] === 1, ...(b[1] === 2 ? { look: true } : {}), bytes: Number(v.getBigUint64(2, true)), board: v.getUint32(10, true), token: b.slice(14, HEAD), device: new TextDecoder().decode(b.subarray(HEAD)) };
}

/** Is this the answer of the session asked for? The C helpers compare the same fields. */
export function isSession(i: Info | null, o: Omit<OpenRequest, 'device'>): i is Info {
  return !!i && i.running && i.canWrite && i.boardId === o.board && i.bytes === o.bytes && i.blockSize === 512
    && i.wholeDisk === o.wholeDisk && o.token.some((x) => x !== 0) && o.token.every((x, k) => i.token[k] === x);
}

/** The disk of one session, as the writer uses it. */
export interface Disk {
  write(offset: number, data: Uint8Array): Promise<void>;
  read(offset: number, length: number): Promise<Uint8Array>;
  flush(): Promise<void>;
  end(how: End): Promise<void>;
}

export function openedInfo(answer: Uint8Array): Info {
  const i = parseInfo(answerData(answer));
  if (!i) throw new Error('the disk helper gave no info block');
  return i;
}

export function diskOver(ask: (request: Uint8Array) => Promise<Uint8Array>): Disk {
  const at = (op: number, offset: number, more: number) => {
    const b = new Uint8Array(9 + more);
    b[0] = op;
    new DataView(b.buffer).setBigUint64(1, BigInt(offset), true);
    return b;
  };
  return {
    async write(offset, data) { const b = at(DISK_OP.write, offset, data.length); b.set(data, 9); answerData(await ask(b)); },
    async read(offset, length) {
      const b = at(DISK_OP.read, offset, 4);
      new DataView(b.buffer).setUint32(9, length, true);
      const d = answerData(await ask(b));
      if (d.length !== length) throw new UsbError('read', 0, d.length);
      return d;
    },
    async flush() { answerData(await ask(Uint8Array.of(DISK_OP.flush))); },
    async end(how) { answerData(await ask(Uint8Array.of(DISK_OP.end, END[how]))); },
  };
}
