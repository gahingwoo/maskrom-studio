// A Runner that watches over a write, for rkdeveloptool in WebAssembly:
// around the write flow (sequence.ts, woa/maskrom-regions.ts), which stays as
// it is.
//
// - Only a board with the USB ID of the chosen board's chip is used. ld names
//   the ID; another chip's loader may be running already, and then nothing
//   in the flow would stop the write.
// - rkdeveloptool opens the board anew for every command, so another board
//   could be there after the confirmation. Before the first write it is asked
//   again: still one board, the right chip, the same storage, and the same
//   partition table as when the plan was made.
// - A command that gets no answer ends: WebUSB has no timeouts, so without
//   this a loader that hangs would keep the job waiting for ever. While data
//   moves the time starts again.
// - It knows whether a write command was sent, so that a failure after that
//   can say what it leaves behind (woa/before-write.ts outcome).
//
// From roxora-os/imager src/maskrom/checked-runner.ts at 24e07cc (GPL-2.0-or-later);
// the partition table is added here.

import type { ByteSink } from './rkcore';
import { parseFlashSize, parseList, STUCK, type Runner } from './sequence';

export interface WatchedRunner extends Runner {
  /** Whether a write command was sent to the board. */
  wrote(): boolean;
  /** Why no further command may run (wrong or changed board), or null. */
  fault(): string | null;
}

/** The commands that write to the storage. */
const WRITES = new Set(['wl', 'gpt', 'ul']);
const TABLE_SECTORS = 34;
const TABLE_BYTES = TABLE_SECTORS * 512;
const usbId = (pid: number) => `2207:${pid.toString(16).padStart(4, '0')}`;

/** The USB product IDs in the output of ld. */
export function listedPids(lines: string[]): number[] {
  return lines.flatMap((l) => {
    const m = /DevNo=\d+.*\bPid=0x([0-9a-f]+)/i.exec(l);
    return m ? [parseInt(m[1], 16)] : [];
  });
}

/** Longer than an eMMC takes to clean up, and as long as the USB helper of Windows and the USB disk mode wait. */
export const NO_ANSWER_MS = 60_000;

/** Starts the reason when the board is on USB but cannot be opened; the page has help for it. */
export const HELD = 'The board is connected, but another program or a virtual machine is using it.';

/** ld does not list a board that cannot be opened, so the job ends with "No board"; the browser's own list still has it. */
export async function sayWhoHolds<R extends { ok: boolean; reason?: string }>(r: R, pid: number,
  usb = (navigator as unknown as { usb?: { getDevices(): Promise<Array<{ vendorId: number; productId: number }>> } }).usb): Promise<R> {
  if (r.ok || !r.reason?.startsWith('No board in MaskROM mode was found')) return r;
  const there = (await usb?.getDevices().catch(() => []) ?? []).some((d) => d.vendorId === 0x2207 && d.productId === pid);
  return there ? { ...r, reason: `${HELD} Close that program and try again. Nothing was written.` } : r;
}

/** Passes everything on and keeps the first 34 sectors. */
class Head implements ByteSink {
  bytes = new Uint8Array(TABLE_BYTES);
  have = 0;
  constructor(private to: ByteSink | null) {}
  write(c: Uint8Array): void {
    if (this.have < TABLE_BYTES) this.bytes.set(c.subarray(0, TABLE_BYTES - this.have), this.have);
    this.have += c.length;
    this.to?.write(c);
  }
}

/** `pid`: the USB product ID of the chosen board's chip (woa/boards.ts maskromPid). */
export function checkedRunner(tool: Runner, pid: number, noAnswerMs = NO_ANSWER_MS): WatchedRunner {
  let wrote = false;
  let fault: string | null = null;
  /** The storage as rfi last named it, since the last cs; null when it did not answer. */
  let storage: string | null = null;
  /** Sectors 0 to 33 as last read from that storage: the plan was made from them. */
  let table: Uint8Array | null = null;
  const sinks = new Map<string, Head>();
  const stop = (why: string): never => { fault = why; throw new Error(why); };
  /** Time without an answer or data, counted in steps: a computer that slept does not add its night. */
  let quiet = 0;
  const every = Math.min(1000, noAnswerMs / 10);
  const r: Runner = {
    async run(args) {
      quiet = 0;
      let timer: ReturnType<typeof setInterval> | undefined;
      const silent = new Promise<null>((resolve) => { timer = setInterval(() => { quiet += every; if (quiet >= noAnswerMs) resolve(null); }, every); });
      try {
        return await Promise.race([tool.run(args), silent]) ?? stop(`${STUCK} (${args[0]}: no answer in ${Math.round(noAnswerMs / 1000)} s)`);
      } finally { clearInterval(timer); }
    },
    mountSource: (s) => tool.mountSource({ size: s.size, read: (at, n) => { const d = s.read(at, n); quiet = 0; return d; } }),
    mountSink: (s) => tool.mountSink({ write: (c) => { quiet = 0; s.write(c); } }),
    writeFile: (n, d) => tool.writeFile(n, d),
  };
  const mountSink = (to: ByteSink | null) => { const h = new Head(to); const path = r.mountSink(h); sinks.set(path, h); return path; };

  const ask = async (args: string[]) => {
    const res = await r.run(args);
    if (args[0] === 'ld') {
      const pids = listedPids(res.lines);
      if (pids.length === 1 && pids[0] !== pid) {
        stop(`The connected board has the USB ID ${usbId(pids[0])}, the chosen one ${usbId(pid)}. Connect the board you chose.`);
      }
    } else if (args[0] === 'rfi') {
      storage = res.code === 0 && parseFlashSize(res.lines) !== null ? res.lines.join('\n') : null;
    } else if (args[0] === 'cs') {
      storage = null;
      table = null;
    }
    return res;
  };

  /** Null when the first write may go on; else ld's answer, when the board is gone. */
  const beforeWriting = async () => {
    const planned = storage;
    const list = await ask(['ld']);
    const mode = parseList(list.lines);
    // The flow asks ld once more and says that the board was disconnected.
    if (mode === 'none') return { code: 1, lines: list.lines };
    if (mode === 'several') stop('More than one Rockchip device is connected. Leave only the board you want to write.');
    await ask(['rfi']);
    if (planned === null || storage === null) stop('The board did not report the size of its storage.');
    if (storage !== planned) stop('The connected board is not the one that was read before (another storage). Start again.');
    if (table) {
      const before = table;
      let now: Uint8Array | null = null;
      // The first rl after another command sometimes fails (woa/maskrom-regions.ts Probe.read).
      for (let i = 0; i < 3 && !now; i++) {
        const path = mountSink(null);
        const res = await r.run(['rl', '0', String(TABLE_SECTORS), path]);
        const h = sinks.get(path)!;
        sinks.delete(path);
        if (res.code === 0 && h.have >= TABLE_BYTES) now = h.bytes;
      }
      if (!now) stop('The partition table could not be read again before the first write.');
      else if (now.some((x, i) => x !== before[i])) stop('The connected board is not the one that was read before (another partition table). Start again.');
    }
    return null;
  };

  return {
    wrote: () => wrote,
    fault: () => fault,
    async run(args) {
      if (fault !== null) throw new Error(fault);
      if (WRITES.has(args[0]) && !wrote) {
        const gone = await beforeWriting();
        if (gone) return gone;
        wrote = true;
      }
      const res = await ask(args);
      if (args[0] === 'rl') {
        const h = sinks.get(args[3]);
        sinks.delete(args[3]);
        if (h && !wrote && res.code === 0 && Number(args[1]) === 0 && Number(args[2]) >= TABLE_SECTORS && h.have >= TABLE_BYTES) table = h.bytes;
      }
      return res;
    },
    mountSource: (s) => r.mountSource(s),
    mountSink: (s) => mountSink(s),
    writeFile: (n, d) => r.writeFile(n, d),
  };
}
