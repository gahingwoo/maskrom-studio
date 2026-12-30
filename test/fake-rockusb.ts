// A pretend Windows USB helper with a board behind it, for the tests: it
// takes the requests of src/rockusb/frames.ts and answers as the helper would
// with the Rockusb driver. The board checks what a real one checks (the
// loader's CRC and its short last piece, the command blocks), and in MaskROM
// mode it fails bulk commands with Windows error 31, as rkflash's notes say,
// and after one of those every loader request times out (error 121) until the
// board was unplugged, as on a TaishanPi 3M on 2026-12-23.
// It shows what the code does, not what the driver or a board does.
import { fail, HELLO, ok, OP } from '../src/rockusb/frames';
import { crcCcitt } from '../src/rockusb/protocol';

const SECTOR = 512;
const PAGE = 1 << 16;
const ZEROS = new Uint8Array(PAGE);
const isZero = (d: Uint8Array) => Buffer.compare(d, ZEROS) === 0;

export class FakeStore {
  pages = new Map<number, Uint8Array>();
  constructor(public size: number) {}
  write(at: number, d: Uint8Array) {
    for (let done = 0; done < d.length;) {
      const page = Math.floor((at + done) / PAGE);
      const off = (at + done) % PAGE;
      const n = Math.min(PAGE - off, d.length - done);
      // A whole page of zeros reads the same without one: gigabytes of them cost no memory.
      if (n === PAGE && isZero(d.subarray(done, done + n))) { this.pages.delete(page); done += n; continue; }
      let p = this.pages.get(page);
      if (!p) { p = new Uint8Array(PAGE); this.pages.set(page, p); }
      p.set(d.subarray(done, done + n), off);
      done += n;
    }
  }
  read(at: number, length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let done = 0; done < length;) {
      const off = (at + done) % PAGE;
      const n = Math.min(PAGE - off, length - done);
      const p = this.pages.get(Math.floor((at + done) / PAGE));
      if (p) out.set(p.subarray(off, off + n), done);
      done += n;
    }
    return out;
  }
}

export interface FakeRockusbOptions {
  pid?: number;
  storages?: Record<number, number>;
  current?: number;
  service?: string;
  /** The loader runs already (an earlier try). */
  loader?: boolean;
  /** Rockchip's Loader mode: the maker's U-Boot runs, with a serial number of its own and bcdUSB 0x0201. */
  loaderMode?: boolean;
  /** Loader mode without a serial number: Windows makes the same name as in MaskROM mode. */
  noSerial?: boolean;
  /** The helper could not read the device descriptor. */
  noDescriptor?: boolean;
  /** The chip as the loader names it ('' for zeros), the first two capability bytes, the commands the loader lacks. */
  chip?: string;
  capability?: [number, number];
  lacks?: number[];
  /** What reset with subcode 3 brings: MaskROM mode unless given; the same Loader again; or no Rockchip device. */
  resetTo?: 'maskrom' | 'loader' | 'away';
  /** After that reset: on another USB port, away for this many lists, and then listed this many times before it has its driver and before it opens. */
  comesBack?: { port?: number; after?: number; noDriver?: number; noOpen?: number };
  /** The serial number says loader, but nothing answers rfi, and a new loader does not help. */
  dead?: boolean;
  /** rfi fails this many times after the loader. */
  slowLoader?: number;
  /** Not on the bus for this many lists after the loader. */
  awayFor?: number;
  /** The board is unplugged after this many write commands. */
  unplugAfter?: number;
  /** This write command (from 1) sends only part of its data. */
  shortWrite?: number;
  /** This write command never ends: the helper's timeout. */
  hangWrite?: number;
  /** Writes are checked by this instead of kept. */
  onWrite?: (lba: number, data: Uint8Array) => void;
  /** Answer every read with 0xCC from this byte on. */
  fillerFrom?: number;
  /** Answer reads from this byte on with other data than was written. */
  wrongFrom?: number;
  /** Fail this many reads that start at this sector. */
  badRead?: { lba: number; times: number };
  /** The status byte of write or read commands, and the residue of all. */
  writeStatus?: number;
  readStatus?: number;
  residue?: number;
  /** The first rfi times out and its answer comes after all, in front of the next command's (a driver that keeps it). */
  lateInfo?: boolean;
}

export class FakeRockusb {
  stores = new Map<number, FakeStore>();
  current: number;
  loader: boolean;
  present = true;
  resets = 0;
  /** Resets with subcode 3, not counted in `resets`. */
  toMaskromResets = 0;
  /** In Loader mode now. */
  loaderMode: boolean;
  writes = 0;
  /** Loader requests that arrived whole, with a right CRC: [0x471 or 0x472, bytes]. */
  received: Array<[number, number]> = [];
  requests: string[] = [];
  private open = false;
  /** The handles belong to a device that has left. */
  private stale = false;
  /** A bulk command reached the boot ROM: nothing works until the board was unplugged. */
  blocked = false;
  private late: Uint8Array | null = null;
  port = 4;
  private away = 0;
  private slow = 0;
  private bare = 0;
  private shut = 0;
  private parts: Uint8Array[] = [];

  constructor(public opts: FakeRockusbOptions = {}) {
    for (const [c, size] of Object.entries(opts.storages ?? { 1: 62008590336 })) this.stores.set(Number(c), new FakeStore(size));
    this.current = opts.current ?? Number(Object.keys(opts.storages ?? { 1: 0 })[0]);
    this.loaderMode = !!opts.loaderMode;
    this.loader = !!opts.loader || this.loaderMode;
  }

  /** Unplugged and plugged in again, or another board in its place: open handles are dead either way. */
  replug(): void { this.stale = this.open; this.blocked = false; }

  get store(): FakeStore { return this.stores.get(this.current)!; }

  exchange = async (r: Uint8Array): Promise<Uint8Array> => this.answer(r);

  answer(r: Uint8Array): Uint8Array {
    const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
    const enc = new TextEncoder();
    switch (r[0]) {
      case OP.hello: return ok(enc.encode(HELLO));
      case OP.list: {
        this.requests.push('list');
        if (this.away > 0) { this.away--; return ok(); }
        if (!this.present) return ok();
        const bare = this.bare > 0;
        if (bare) this.bare--; else if (this.shut > 0) this.shut--;
        const pid = (this.opts.pid ?? 0x350e).toString(16);
        const inst = this.loaderMode && !this.opts.noSerial ? 'C3D9B8674F4B94F6' : (this.loader && !this.loaderMode) || this.opts.dead ? 'ROCKCHIP' : '5&1A60D403&0&1';
        const descriptor = this.opts.noDescriptor ? '' : `, descriptor bcdUSB ${this.loaderMode ? '0201' : '0200'} bcdDevice 0100`;
        return ok(enc.encode(`\\\\?\\usb#vid_2207&pid_${pid}#${inst.toLowerCase()}#{a5dcbf10}\t${bare ? '' : this.opts.service ?? 'Rockusb'}\tUSB\\VID_2207&PID_${pid.toUpperCase()}\\${inst}\tPort_#000${this.port}.Hub_#0002\tdriver Fuzhou Rockchip 5.14.0.0${descriptor}\n`));
      }
      case OP.open: this.requests.push('open'); if (!this.present || this.bare > 0 || this.shut > 0) return fail('open the device', 2); this.open = true; this.stale = false; return ok();
      case OP.close: this.requests.push('close'); this.open = false; return ok();
      case OP.vendor: this.requests.push('vendor'); return this.open ? this.vendor(v.getUint16(5, true), r.slice(7)) : fail('loader request: no board is open', 6);
      case OP.bulk: this.requests.push('bulk'); return this.open ? this.bulk(r.subarray(9, 40), r.subarray(40), v.getUint32(5, true)) : fail('command: no board is open', 6);
      default: return fail('unknown operation', 1);
    }
  }

  private vendor(request: number, d: Uint8Array): Uint8Array {
    if (!this.present || this.stale) return fail('loader request', 433);
    if (d.length > 4096) return fail('loader request', 87);
    if (this.blocked) return fail(`loader request 0x${request.toString(16)}`, 121);
    this.parts.push(d);
    if (d.length < 4096) {
      // A short piece ends the transfer: data and its CRC, or the one zero after a full last piece.
      const all = new Uint8Array(this.parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of this.parts) { all.set(p, at); at += p.length; }
      this.parts = [];
      const whole = d.length === 1 && (all.length - 1) % 4096 === 0 ? all.subarray(0, all.length - 1) : all;
      const body = whole.subarray(0, whole.length - 2);
      if (crcCcitt(body) !== ((whole[whole.length - 2] << 8) | whole[whole.length - 1])) return fail(`loader request 0x${request.toString(16)}`, 31);
      this.received.push([request, body.length]);
      if (request === 0x472 && !this.opts.dead) { this.loader = true; this.away = this.opts.awayFor ?? 0; this.slow = this.opts.slowLoader ?? 0; }
    }
    const n = new Uint8Array(4);
    new DataView(n.buffer).setUint32(0, d.length, true);
    return ok(n);
  }

  private bulk(cbw: Uint8Array, out: Uint8Array, inLength: number): Uint8Array {
    if (!this.present || this.stale) return fail('send the command', 433);
    const v = new DataView(cbw.buffer, cbw.byteOffset, cbw.byteLength);
    if (!this.loader || this.opts.dead) {
      const first = !this.blocked;
      this.blocked = true;
      return fail(first ? 'send the command; resetting the pipes failed with Windows error 1460' : 'send the command', 31);
    }
    const lba = v.getUint32(17, false);
    const bytes = v.getUint16(22, false) * SECTOR;
    const done = (data: Uint8Array = new Uint8Array(0), status = 0) => {
      const a = new Uint8Array(13 + data.length);
      const s = new DataView(a.buffer);
      s.setUint32(0, 0x53425355, true);
      s.setUint32(4, v.getUint32(4, true), true);
      s.setUint32(8, this.opts.residue ?? 0, true);
      a[12] = status;
      a.set(data, 13);
      return ok(a);
    };
    // As the helper passes on a status that comes in place of the data.
    if (this.opts.lacks?.includes(cbw[15])) return done(undefined, 1);
    switch (cbw[15]) {
      case 0x1b: {
        const b = new Uint8Array(16);
        const name = this.opts.chip ?? ({ 0x350a: '3568', 0x350b: '3588' } as Record<number, string>)[this.opts.pid ?? 0] ?? '3576';
        b.set([...name].reverse().map((c) => c.charCodeAt(0)));
        return done(b);
      }
      case 0x1a: {
        if (this.slow > 0) { this.slow--; return fail('receive the data', 1460); }
        const f = new Uint8Array(11);
        const w = new DataView(f.buffer);
        w.setUint32(0, this.store.size / SECTOR, true);
        w.setUint16(4, 1024, true);
        f[6] = 4; f[8] = 40; f[10] = 1;
        if (this.opts.lateInfo) { this.opts.lateInfo = false; this.late = done(f); return fail('receive the data', 1460); }
        // The answer that came too late is what this command receives.
        if (this.late) { const l = this.late; this.late = null; return l; }
        return done(f);
      }
      case 0x15: {
        this.writes++;
        if (out.length !== bytes || bytes === 0) return fail('command: not allowed', 87);
        if (this.opts.unplugAfter !== undefined && this.writes > this.opts.unplugAfter) { this.present = false; return fail('send the data', 433, 4096); }
        if (this.writes === this.opts.shortWrite) return fail('send the data', 0, bytes - 512);
        if (this.writes === this.opts.hangWrite) return fail('send the data', 1460, 0);
        if ((lba * SECTOR) + bytes > this.store.size) return done(undefined, 1);
        if (this.opts.onWrite) this.opts.onWrite(lba, out); else this.store.write(lba * SECTOR, out);
        return done(undefined, this.opts.writeStatus ?? 0);
      }
      case 0x14: {
        if (inLength !== bytes || bytes === 0) return fail('command: not allowed', 87);
        const at = lba * SECTOR;
        const bad = this.opts.badRead;
        if (bad && bad.lba === lba && bad.times > 0) { bad.times--; return fail('receive the data', 31); }
        if (this.opts.wrongFrom !== undefined && at >= this.opts.wrongFrom) return done(new Uint8Array(bytes).fill(0x11));
        return done(this.opts.fillerFrom !== undefined && at >= this.opts.fillerFrom ? new Uint8Array(bytes).fill(0xcc) : this.store.read(at, bytes), this.opts.readStatus ?? 0);
      }
      case 0x2a: if (this.stores.has(cbw[16])) this.current = cbw[16]; return done();
      case 0x2b: { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, (1 << this.current) >>> 0, true); return done(b); }
      case 0xaa: return done(Uint8Array.of(...(this.opts.capability ?? (this.loaderMode ? [0x15, 0x07] : [0, 1])), 0, 0, 0, 0, 0, 0));
      case 0xff:
        if (cbw[16] === 3) {
          this.toMaskromResets++;
          this.stale = true;
          this.away = this.opts.comesBack?.after ?? 2;
          this.port = this.opts.comesBack?.port ?? this.port;
          this.bare = this.opts.comesBack?.noDriver ?? 0;
          this.shut = this.opts.comesBack?.noOpen ?? 0;
          if (this.opts.resetTo === 'away') this.present = false;
          if ((this.opts.resetTo ?? 'maskrom') === 'maskrom') { this.loaderMode = false; this.loader = false; this.current = Number([...this.stores.keys()][0]); } // the app's loader starts on the eMMC
          return done();
        }
        this.resets++; this.loader = false; return done();
      default: return fail('command: not allowed', 87);
    }
  }
}
