// A pretend board in USB disk mode, as docs/USB-DISK-AUTO.md of
// gahingwoo/edk2-extras describes it, and a pretend privileged helper in
// front of it. In memory; no real disk is involved anywhere.

import { crc32 } from '../src/woa/gpt';
import { fail, ok } from '../src/rockusb/frames';
import { BOARD_IDS, commandBlock, parseInfo, PLACE, PLACE_BYTES, type End, type Span } from '../src/usbdisk/contract';
import { decodeOpen, DISK_OP, isSession, NOT_THIS_DISK } from '../src/usbdisk/frames';
import type { Helper } from '../src/main/usb-disk';
import type { BoardId } from '../src/woa/boards';

export const S = 512;
export const TOKEN = Uint8Array.from({ length: 16 }, (_x, i) => 0x10 + i);
export const REGIONS: Partial<Record<BoardId, Span[]>> = {
  tspi4m: [{ start: 34 * S, end: 2047 * S }, { start: 2048 * S, end: 18432 * S }],
  tspi3m: [{ start: 34 * S, end: 16383 * S }, { start: 16384 * S, end: 65536 * S }],
};

export function infoBlock(o: { board: BoardId; bytes?: number; flags?: number; link?: number; token?: Uint8Array; protect?: Span[]; blockSize?: number; takes?: number; storage?: number; code?: string }): Uint8Array {
  const b = new Uint8Array(PLACE_BYTES);
  const v = new DataView(b.buffer);
  const t = (s: string, at: number) => b.set(new TextEncoder().encode(s), at);
  const protect = o.protect ?? REGIONS[o.board]!;
  t('USBDINFO', 0);
  [1, BOARD_IDS[o.board], o.takes ?? 1, o.flags ?? 0, o.storage ?? (o.bytes ? 1 : 0), o.link ?? 0].forEach((x, i) => v.setUint32(8 + 4 * i, x, true));
  v.setBigUint64(32, BigInt(o.bytes ?? 0), true);
  v.setUint32(40, o.blockSize ?? (o.bytes ? 512 : 0), true);
  v.setUint32(44, protect.length, true);
  protect.forEach((p, i) => { v.setBigUint64(48 + 16 * i, BigInt(p.start), true); v.setBigUint64(56 + 16 * i, BigInt(p.end), true); });
  if (o.token) b.set(o.token, 112);
  if (o.code) t(o.code, 144);
  t('Board', 160);
  t('test', 192);
  v.setUint32(508, crc32(b.subarray(0, 508)), true);
  return b;
}

/** The card of a firmware whose FIT starts with `head`, sectors 60 to 63. */
export function card(board: BoardId, fitAt: number, head: Uint8Array, protect?: Span[]): Uint8Array {
  const b = infoBlock({ board, protect }).slice(0, 2048);
  const v = new DataView(b.buffer);
  v.setBigUint64(256, BigInt(fitAt), true);
  v.setUint32(264, 4096, true);
  v.setUint32(268, crc32(head.subarray(0, 4096)), true);
  v.setUint32(508, crc32(b.subarray(0, 508)), true);
  return b;
}

export class FakeDisk {
  data: Uint8Array;
  ended: End | null = null;
  present = true;
  writes = 0;
  opens = 0;
  helpers = 0;
  /** Break something at the n-th write. */
  onWrite: ((n: number, offset: number) => Uint8Array | void) | null = null;
  info: Uint8Array;
  order: number[] = [];
  flushes: number[] = [];

  constructor(public o: { board: BoardId; bytes: number; token?: Uint8Array; link?: number; wholeDisk?: boolean; protect?: Span[] }) {
    this.data = new Uint8Array(o.bytes);
    this.info = infoBlock({ board: o.board, bytes: o.bytes, token: o.token ?? TOKEN, link: o.link ?? 5000, flags: 1 | 2 | (o.wholeDisk ? 4 : 0) | 8, protect: o.wholeDisk ? [] : o.protect ?? REGIONS[o.board] });
  }

  helper(): Helper {
    this.helpers++;
    let open = false;
    const gone = () => fail('the device is gone', 1167);
    return {
      close: () => { open = false; },
      ask: async (r) => {
        if (!this.present || this.ended) return gone();
        const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
        if (r[0] === DISK_OP.open) {
          this.opens++;
          if (!isSession(parseInfo(this.info), decodeOpen(r))) return fail(NOT_THIS_DISK, 0);
          open = true;
          return ok(this.info.slice(0, 512));
        }
        if (!open) return fail('no disk is open', 6);
        if (r[0] === DISK_OP.write) {
          const at = Number(v.getBigUint64(1, true));
          const d = r.slice(9);
          if (parseInfo(this.info)!.protect.some((p) => at < p.end && at + d.length > p.start)) throw new Error(`the app wrote into a protected region at ${at}`);
          this.writes++;
          const bad = this.onWrite?.(this.writes, at);
          if (bad) return bad;
          if (!this.present) return gone();
          this.data.set(d, at);
          this.order.push(at);
          return ok();
        }
        if (r[0] === DISK_OP.read) {
          const at = Number(v.getBigUint64(1, true));
          return ok(this.data.slice(at, at + v.getUint32(9, true)));
        }
        if (r[0] === DISK_OP.flush) { this.flushes.push(this.writes); return ok(); }
        if (r[0] === DISK_OP.end) {
          this.ended = r[1] === 2 ? 'maskrom' : 'restart';
          commandBlock(this.ended, TOKEN);
          return ok();
        }
        return fail('unknown', 1);
      },
    };
  }

  drive(device = '/dev/sdz') {
    return { device, description: 'Rockchip USB Disk eMMC', size: this.o.bytes, isUSB: true, isSystem: false, isRemovable: true, isReadOnly: false, isCard: false, isVirtual: false, mountpoints: [], busType: 'USB', raw: device, error: null };
  }
}
