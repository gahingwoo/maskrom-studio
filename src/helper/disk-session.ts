// The privileged side of a write to the board while it is a USB disk, on
// Linux (Windows: helper/windows/rawdisk.cpp, macOS: helper/macos/rawdisk.c
// --session). It takes the requests of usbdisk/frames.ts and trusts none of
// them: the disk is looked up again, a disk of this computer is refused
// whatever it holds, the firmware's answer is read on the descriptor that is
// then written to, and a write into a protected range or past the end is
// refused.

import { closeSync, constants, fsyncSync, openSync, readSync, writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fail, ok } from '../rockusb/frames';
import { commandBlock, END, parseInfo, PLACE, PLACE_BYTES, type End, type Span } from '../usbdisk/contract';
import { decodeOpen, DISK_BLOCK, DISK_OP, isSession, NOT_THIS_DISK, SYSTEM_DISK, type OpenRequest } from '../usbdisk/frames';

export interface SessionDeps {
  /** May this device be written at all: a whole USB disk that is not part of this computer. Its size in bytes, or why not. */
  check(device: string): Promise<{ bytes: number } | { refuse: string }>;
  /** Unmount what the desktop mounted from it. */
  unmount(device: string): Promise<void>;
  open(device: string, write: boolean): number;
}

const errno = (e: unknown): number => Math.abs(Number((e as { errno?: number })?.errno ?? 5));
const EINVAL = 22;
const NAMES: Record<number, string> = { [DISK_OP.open]: 'open', [DISK_OP.write]: 'write', [DISK_OP.read]: 'read', [DISK_OP.flush]: 'flush', [DISK_OP.end]: 'end' };

/**
 * A buffer the kernel takes for transfers past its cache (O_DIRECT). Node does not say where a buffer lies in
 * memory, but it never moves, so the places in it are tried with a read until one is taken.
 */
export function directBuffer(fd: number, bytes = DISK_BLOCK): Uint8Array {
  const all = new Uint8Array(bytes + 4096);
  let last: unknown;
  // A large block starts 16 bytes into a page.
  for (let i = 0; i < 256; i++) {
    const at = (4080 + 16 * i) % 4096;
    const b = all.subarray(at, at + bytes);
    try { readSync(fd, b, 0, 4096, 0); return b; } catch (e) { last = e; if ((e as { code?: string }).code !== 'EINVAL') throw e; }
  }
  throw last;
}

export class DiskSession {
  private fd: number | null = null;
  private now: OpenRequest | null = null;
  private protect: Span[] = [];
  private buf: Uint8Array = new Uint8Array(0);
  constructor(private deps: SessionDeps) {}

  /** One request, its answer. Never throws. */
  async handle(r: Uint8Array): Promise<Uint8Array> {
    const v = new DataView(r.buffer, r.byteOffset, r.byteLength);
    try {
      switch (r[0]) {
        case DISK_OP.open: return await this.open(decodeOpen(r));
        case DISK_OP.write: return this.write(Number(v.getBigUint64(1, true)), r.subarray(9));
        case DISK_OP.read: return this.read(Number(v.getBigUint64(1, true)), v.getUint32(9, true));
        case DISK_OP.flush: return this.flush();
        case DISK_OP.end: return this.end(r[1]);
        default: return fail('unknown operation', EINVAL);
      }
    } catch (e) {
      return fail(`${NAMES[r[0]] ?? 'request'}: ${(e as Error).message}`, errno(e));
    }
  }

  close(): void {
    if (this.fd !== null) { try { closeSync(this.fd); } catch { /* the disk may be gone */ } }
    this.fd = null;
    this.now = null;
  }

  private async open(o: OpenRequest): Promise<Uint8Array> {
    this.close();
    const c = await this.deps.check(o.device);
    if ('refuse' in c) return fail(`${SYSTEM_DISK}, or not a disk to write to: ${c.refuse}`, 1);
    if (c.bytes !== o.bytes) return fail(NOT_THIS_DISK, 0);
    // Proven before anything is unmounted, on a descriptor that cannot write; and again on the one that can.
    const look = this.deps.open(o.device, false);
    try {
      const seen = this.answer(look, o);
      if (!seen) return fail(NOT_THIS_DISK, 0);
      if (o.look) return ok(seen);
    } finally { closeSync(look); }
    await this.deps.unmount(o.device);
    const fd = this.deps.open(o.device, true);
    let info: Uint8Array | null = null;
    try { info = this.answer(fd, o); } finally { if (!info) closeSync(fd); }
    if (!info) return fail(NOT_THIS_DISK, 0);
    this.fd = fd;
    this.now = o;
    this.protect = parseInfo(info)!.protect;
    return ok(info);
  }

  /** The info block when it is the one of this session. */
  private answer(fd: number, o: OpenRequest): Uint8Array | null {
    this.buf = directBuffer(fd);
    for (let i = 0; i < 3; i++) {
      // Something else first: a read that goes on where the last one ended gives what is stored there.
      this.readAt(fd, 0, 4096);
      const b = this.readAt(fd, PLACE, PLACE_BYTES).slice(0, 512);
      const info = parseInfo(b);
      if (info && (o.look || isSession(info, o))) return b;
      if (info) return null; // the firmware answered: another session, or one that cannot be written
    }
    return null;
  }

  private readAt(fd: number, offset: number, length: number): Uint8Array {
    for (let got = 0; got < length;) {
      const n = readSync(fd, this.buf, got, length - got, offset + got);
      if (n === 0) throw new Error('the disk ended');
      got += n;
    }
    return this.buf.subarray(0, length);
  }

  private within(offset: number, length: number): string | null {
    if (!this.now || this.fd === null) return 'no disk is open';
    if (length <= 0 || length > DISK_BLOCK || offset % 512 || length % 512) return 'not whole sectors, or too much at once';
    if (offset < 0 || offset + length > this.now.bytes) return 'past the end of the disk';
    return null;
  }

  private put(offset: number, d: Uint8Array): void {
    this.buf.set(d);
    for (let done = 0; done < d.length;) done += writeSync(this.fd!, this.buf, done, d.length - done, offset + done);
  }

  private write(offset: number, d: Uint8Array): Uint8Array {
    const bad = this.within(offset, d.length)
      ?? (this.protect.some((p) => offset < p.end && offset + d.length > p.start) ? 'a region the firmware protects' : null);
    if (bad) return fail(`write refused: ${bad}`, EINVAL);
    this.put(offset, d);
    return ok();
  }

  private read(offset: number, length: number): Uint8Array {
    const bad = this.within(offset, length);
    return bad ? fail(`read refused: ${bad}`, EINVAL) : ok(this.readAt(this.fd!, offset, length));
  }

  private flush(): Uint8Array {
    if (this.fd === null) return fail('flush: no disk is open', EINVAL);
    fsyncSync(this.fd);
    return ok();
  }

  /** The descriptor stays open: closing it would make the desktop look at the new partitions and mount them. */
  private end(what: number): Uint8Array {
    const how = (Object.keys(END) as End[]).find((k) => END[k] === what);
    if (this.fd === null || !how) return fail('end: no disk is open', EINVAL);
    fsyncSync(this.fd);
    this.put(PLACE, commandBlock(how, this.now!.token));
    return ok();
  }
}

const run = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return r.status === 0 ? null : (r.error?.message ?? `${cmd}: ${r.stderr.trim() || `exit status ${r.status}`}`);
};

/** The real ones on Linux. */
export async function linuxDeps(): Promise<SessionDeps> {
  const drivelist = await import('drivelist');
  const { withDiskFacts } = await import('../main/linux-disks');
  const { isOfferedTarget } = await import('../shared/targets');
  type Info = import('../shared/targets').DriveInfo;
  const look = async () => withDiskFacts(await drivelist.list() as unknown as Info[]);
  return {
    async check(device) {
      if (!/^\/dev\/sd[a-z]+$/.test(device)) return { refuse: `${device} is not a USB disk` };
      const all = await look();
      const d = all.find((x) => x.device === device);
      if (!d) return { refuse: `${device} is no longer connected` };
      if (!d.isUSB) return { refuse: `${device} is not on USB` };
      if (!isOfferedTarget(device, all, { platform: 'linux', internal: false })) return { refuse: `${device} is a system disk, in use or read-only` };
      return { bytes: d.size ?? 0 };
    },
    async unmount(device) {
      for (const m of (await look()).find((x) => x.device === device)?.allMounts ?? []) {
        const why = run('umount', [m]);
        if (why) throw new Error(why);
      }
    },
    // O_DIRECT: past the kernel's cache, so that a read is one the firmware sees and gives what is on the disk.
    // O_EXCL on a block device: refused while anything on it is mounted or used, and nothing can mount it after.
    open: (device, write) => openSync(device, constants.O_DIRECT | (write ? constants.O_RDWR | constants.O_EXCL : constants.O_RDONLY)),
  };
}
