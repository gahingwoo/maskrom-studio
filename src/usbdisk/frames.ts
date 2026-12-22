// The messages between the app and the privileged disk helper: each has its
// length in front (rockusb/frames.ts frame and FrameReader), one request, then
// its answer. The helpers are helper/disk-session.ts (Linux), helper/windows/
// rawdisk.cpp and helper/macos/rawdisk.c --session.
//
//   O  open: disk bytes (64), number of proofs (32), each offset (64), length
//      (32) and bytes; number of protected ranges (32), each first and last
//      byte + 1 (64, 64); then the device's name. Answer: block size (32).
//   W  write: offset (64), data
//   R  read: offset (64), length (32)
//   F  flush, and drop what the computer has cached of the disk
//   E  eject
// All numbers little endian. The helper compares the proofs on the handle it
// then writes to, and refuses a write into a protected range or past the end.

import { answerData, UsbError } from '../rockusb/frames';
import type { Proof } from './contract';

export const DISK_OP = { open: 0x4f, write: 0x57, read: 0x52, flush: 0x46, eject: 0x45 } as const;
/** One write or read; the frames allow a little more. */
export const DISK_BLOCK = 1 << 20;

/** The step the helper names when the disk is not the one of this session, and when it is a disk of this computer. */
export const NOT_THIS_DISK = 'not the disk of this session';
export const SYSTEM_DISK = 'a disk this computer runs from';

export interface OpenRequest { device: string; bytes: number; proofs: Proof[]; protect: Array<{ start: number; end: number }> }

export function encodeOpen(o: OpenRequest): Uint8Array {
  const name = new TextEncoder().encode(o.device);
  const size = 1 + 8 + 4 + o.proofs.reduce((n, p) => n + 12 + p.bytes.length, 0) + 4 + 16 * o.protect.length + name.length;
  const b = new Uint8Array(size);
  const v = new DataView(b.buffer);
  let at = 0;
  const u32 = (n: number) => { v.setUint32(at, n, true); at += 4; };
  const u64 = (n: number) => { v.setBigUint64(at, BigInt(n), true); at += 8; };
  b[at++] = DISK_OP.open;
  u64(o.bytes);
  u32(o.proofs.length);
  for (const p of o.proofs) { u64(p.offset); u32(p.bytes.length); b.set(p.bytes, at); at += p.bytes.length; }
  u32(o.protect.length);
  for (const r of o.protect) { u64(r.start); u64(r.end); }
  b.set(name, at);
  return b;
}

export function decodeOpen(b: Uint8Array): OpenRequest {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 1;
  const need = (n: number) => { if (at + n > b.length) throw new Error('the open request is too short'); };
  const u32 = () => { need(4); const n = v.getUint32(at, true); at += 4; return n; };
  const u64 = () => { need(8); const n = Number(v.getBigUint64(at, true)); at += 8; return n; };
  const bytes = u64();
  const proofs: Proof[] = [];
  for (let n = u32(); n > 0; n--) { const offset = u64(); const len = u32(); need(len); proofs.push({ offset, bytes: b.slice(at, at + len) }); at += len; }
  const protect: OpenRequest['protect'] = [];
  for (let n = u32(); n > 0; n--) protect.push({ start: u64(), end: u64() });
  return { bytes, proofs, protect, device: new TextDecoder().decode(b.subarray(at)) };
}

/** The disk of one session, as the writer uses it. */
export interface Disk {
  write(offset: number, data: Uint8Array): Promise<void>;
  read(offset: number, length: number): Promise<Uint8Array>;
  flush(): Promise<void>;
  eject(): Promise<void>;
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
    async eject() { answerData(await ask(Uint8Array.of(DISK_OP.eject))); },
  };
}
