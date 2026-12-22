// The privileged side of a write to the board while it is a USB disk, on
// Linux (Windows: helper/windows/rawdisk.cpp, macOS: helper/macos/rawdisk.c
// --session). It takes the requests of usbdisk/frames.ts and trusts none of
// them: the disk is looked up again, a disk of this computer is refused
// whatever it holds, the proofs are compared on the descriptor that is then
// written to, and a write into a protected range or past the end is refused.

import { closeSync, constants, fsyncSync, openSync, readSync, writeSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fail, ok } from '../rockusb/frames';
import { decodeOpen, DISK_BLOCK, DISK_OP, NOT_THIS_DISK, SYSTEM_DISK, type OpenRequest } from '../usbdisk/frames';

export interface SessionDeps {
  /** May this device be written at all: a whole USB disk that is not part of this computer. Its size in bytes, or why not. */
  check(device: string): Promise<{ bytes: number } | { refuse: string }>;
  /** Unmount what the desktop mounted from it. */
  unmount(device: string): Promise<void>;
  open(device: string): number;
  /** Drop what the kernel cached, so that a read comes from the disk. */
  dropCache(device: string): void;
  eject(device: string): string | null;
}

const errno = (e: unknown): number => Math.abs(Number((e as { errno?: number })?.errno ?? 5));
const EINVAL = 22;

export class DiskSession {
  private fd: number | null = null;
  private now: OpenRequest | null = null;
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
        case DISK_OP.eject: return this.eject();
        default: return fail('unknown operation', EINVAL);
      }
    } catch (e) {
      return fail(`${{ [DISK_OP.open]: 'open', [DISK_OP.write]: 'write', [DISK_OP.read]: 'read', [DISK_OP.flush]: 'flush', [DISK_OP.eject]: 'eject' }[r[0] as 0x4f] ?? 'request'}: ${(e as Error).message}`, errno(e));
    }
  }

  close(): void {
    if (this.fd !== null) { try { closeSync(this.fd); } catch { /* the disk may be gone */ } }
    this.fd = null;
    this.now = null;
  }

  private async open(o: OpenRequest): Promise<Uint8Array> {
    this.close();
    if (o.proofs.length === 0 || o.proofs.every((p) => p.bytes.length < 16)) return fail('open: no proof was asked for', EINVAL);
    const c = await this.deps.check(o.device);
    if ('refuse' in c) return fail(`${SYSTEM_DISK}, or not a disk to write to: ${c.refuse}`, 1);
    if (c.bytes !== o.bytes) return fail(NOT_THIS_DISK, 0);
    // Proven before anything is unmounted, on a descriptor that cannot write; and again on the one that can.
    const look = openSync(o.device, constants.O_RDONLY);
    try { if (!this.proven(look, o)) return fail(NOT_THIS_DISK, 0); } finally { closeSync(look); }
    await this.deps.unmount(o.device);
    const fd = this.deps.open(o.device);
    if (!this.proven(fd, o)) { closeSync(fd); return fail(NOT_THIS_DISK, 0); }
    this.fd = fd;
    this.now = o;
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, 512, true);
    return ok(b);
  }

  private proven(fd: number, o: OpenRequest): boolean {
    return o.proofs.every((p) => {
      // Whole sectors: a raw disk takes nothing else.
      const from = Math.floor(p.offset / 512) * 512;
      const b = this.readAt(fd, from, Math.ceil((p.offset + p.bytes.length - from) / 512) * 512);
      return p.bytes.every((x, i) => b[p.offset - from + i] === x);
    });
  }

  private readAt(fd: number, offset: number, length: number): Uint8Array {
    const b = new Uint8Array(length);
    for (let got = 0; got < length;) {
      const n = readSync(fd, b, got, length - got, offset + got);
      if (n === 0) throw new Error('the disk ended');
      got += n;
    }
    return b;
  }

  private within(offset: number, length: number): string | null {
    if (!this.now || this.fd === null) return 'no disk is open';
    if (length <= 0 || length > DISK_BLOCK || offset % 512 || length % 512) return 'not whole sectors, or too much at once';
    if (offset < 0 || offset + length > this.now.bytes) return 'past the end of the disk';
    return null;
  }

  private write(offset: number, d: Uint8Array): Uint8Array {
    const bad = this.within(offset, d.length)
      ?? (this.now!.protect.some((p) => offset < p.end && offset + d.length > p.start) ? 'a region the firmware protects' : null);
    if (bad) return fail(`write refused: ${bad}`, EINVAL);
    for (let done = 0; done < d.length;) done += writeSync(this.fd!, d, done, d.length - done, offset + done);
    return ok();
  }

  private read(offset: number, length: number): Uint8Array {
    const bad = this.within(offset, length);
    return bad ? fail(`read refused: ${bad}`, EINVAL) : ok(this.readAt(this.fd!, offset, length));
  }

  private flush(): Uint8Array {
    if (this.fd === null) return fail('flush: no disk is open', EINVAL);
    fsyncSync(this.fd);
    this.deps.dropCache(this.now!.device);
    return ok();
  }

  private eject(): Uint8Array {
    if (this.fd === null) return fail('eject: no disk is open', EINVAL);
    const device = this.now!.device;
    fsyncSync(this.fd);
    this.close();
    const why = this.deps.eject(device);
    return why ? fail(`eject: ${why}`, 5) : ok();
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
    // O_EXCL on a block device: refused while anything on it is mounted or used, and nothing can mount it after.
    open: (device) => openSync(device, constants.O_RDWR | constants.O_EXCL),
    dropCache: (device) => { const why = run('blockdev', ['--flushbufs', device]); if (why) throw new Error(why); },
    eject: (device) => run('eject', ['-s', device]) && run('udisksctl', ['power-off', '--no-user-interaction', '-b', device]),
  };
}
