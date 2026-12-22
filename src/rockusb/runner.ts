// A Runner (maskrom/sequence.ts) over Rockchip's Rockusb driver on Windows,
// in place of rkdeveloptool in WebAssembly. It takes the commands the app
// uses and answers with rkdeveloptool's lines, so the write flow is the same
// one as on Linux and macOS. Every command lists and opens the board anew,
// as rkdeveloptool does: the board that comes back after `db` is another
// Windows device. Nothing is tried again here; a failed command ends with
// exit code 1 and the reason, with the Windows error, in the log.

import type { ByteSink, ByteSource } from '../maskrom/rkcore';
import type { Runner } from '../maskrom/sequence';
import { factoryGpt, loaderBlock, SPARSE_MAGIC, sparsePieces } from './factory';
import { changeStorage, flashInfo, makerName, readLba, resetDevice, SECTOR, sendLoader, takesNewLoader, writeLba } from './protocol';
import { HelperGone, type Transport, type UsbDevice } from './transport';

/** Sectors per command, as rkflash and rkdeveloptool use with this driver. */
export const DEFAULT_BLOCK = 128;
export const MAX_BLOCK_SECTORS = 2048;

export interface RockusbOptions {
  log(line: string): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
  /** For the GUIDs of a new partition table. */
  random?(n: number): Uint8Array;
  /** Sectors per read or write command, for tests; 128 unless given. */
  blockSectors?: number;
}

const UBI = 0x23494255;

/**
 * The serial number in the Windows instance name; null without one (Windows then makes a name with "&").
 * Only for the log: a serial does not prove a running loader. Only an answer to rfi does.
 */
export function serialOf(d: UsbDevice): string | null {
  const last = d.instance.split('\\').pop() ?? '';
  return last && !last.includes('&') ? last : null;
}

const usable = (d: UsbDevice) => d.service.toLowerCase() === 'rockusb';
const hex4 = (n: number) => n.toString(16).padStart(4, '0');

export function createRockusbRunner(t: Transport, o: RockusbOptions): Runner {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => performance.now());
  const block = Math.min(MAX_BLOCK_SECTORS, Math.max(1, Math.floor(o.blockSectors ?? DEFAULT_BLOCK) || DEFAULT_BLOCK));
  const random = o.random ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));
  const files = new Map<string, Uint8Array>();
  const sources = new Map<string, ByteSource>();
  const sinks = new Map<string, ByteSink>();
  let next = 1;
  let shown = '';
  // Whether the board answered rfi since the last loader or reset: only then is anything read or written.
  let answered = false;
  const needsAnswer = () => { if (!answered) throw new Error('the loader on the board has not answered rfi, so nothing is read or written'); };

  const list = async (): Promise<UsbDevice[]> => {
    const all = await t.list();
    // Every device and its driver, whenever that changes: "no board" must never be all the log has.
    const line = all.length === 0 ? 'USB: Windows lists no device with vendor ID 2207.'
      : `USB: ${all.map((d) => `${hex4(d.vid)}:${hex4(d.pid)} ${serialOf(d) !== null ? 'with' : 'without'} a serial number, driver ${d.service || 'none'}`).join('; ')}`;
    if (line !== shown) { shown = line; o.log(line); }
    return all.filter(usable);
  };

  async function withBoard<T>(fn: () => Promise<T>): Promise<T> {
    const boards = await list();
    if (boards.length === 0) throw new Error('no board on the Rockusb driver');
    if (boards.length > 1) throw new Error('more than one board on the Rockusb driver');
    await t.open(boards[0].path);
    try { return await fn(); } finally {
      // After a crash of the helper there is nothing to close; the first error is the one to show.
      await t.close().catch(() => {});
    }
  }

  /** Data in blocks, timed: MB/s, and the time per block, in the log. */
  async function blocks(what: string, lba: number, sectors: number, one: (lba: number, n: number, index: number) => Promise<void>): Promise<void> {
    const from = now();
    let longest = 0;
    let done = 0;
    let count = 0;
    const summary = () => {
      const ms = Math.max(0.001, now() - from);
      const mb = (done * SECTOR) / 1e6;
      return `${mb.toFixed(1)} MB in ${(ms / 1000).toFixed(1)} s, ${((mb * 1000) / ms).toFixed(1)} MB/s; blocks of ${(block * SECTOR) / 1024} KiB, ${(ms / Math.max(1, count)).toFixed(2)} ms on average, ${longest.toFixed(1)} ms at most`;
    };
    while (done < sectors) {
      const n = Math.min(block, sectors - done);
      const at = now();
      try { await one(lba + done, n, done); } catch (e) {
        o.log(`${what}: stopped at sector ${lba + done} (${n * SECTOR} bytes asked), ${done * SECTOR} of ${sectors * SECTOR} bytes done before it.`);
        o.log(`${what}: ${summary()}.`);
        throw e;
      }
      longest = Math.max(longest, now() - at);
      done += n;
      count++;
    }
    // `done` grows only with a status from the board: anything else than the size asked for is a failure.
    if (done !== sectors) throw new Error(`${done} of ${sectors} sectors were confirmed by the board`);
    // The partition table, the samples and the 1 MiB pieces of the read-back need no line of their own.
    if (sectors * SECTOR > 1 << 20) o.log(`${what}: ${summary()}.`);
  }

  const num = (s: string | undefined): number => {
    if (s === undefined || !/^(0x[0-9a-f]+|\d+)$/i.test(s)) throw new Error(`"${s ?? ''}" is not a number`);
    const n = Number(s);
    if (n > 0xffffffff) throw new Error(`${s} is too large`);
    return n;
  };

  const commands: Record<string, (a: string[], say: (l: string) => void) => Promise<void>> = {
    // Always "Maskrom": with "Loader" the write flow would take the loader as running without asking (rfi).
    async ld(_a, say) {
      const boards = await list();
      if (boards.length === 0) { say('not found any devices!'); return; }
      boards.forEach((d, i) => say(`DevNo=${i + 1}\tVid=0x${d.vid.toString(16)},Pid=0x${d.pid.toString(16)},LocationID=${d.location || '?'}\tMaskrom`));
    },
    async db([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      answered = false;
      await withBoard(() => sendLoader(t, file, sleep));
      say('Downloading bootloader succeeded.');
      await sleep(1000); // rkdeveloptool waits here too
    },
    async rfi(_a, say) {
      answered = false;
      const f = await withBoard(() => flashInfo(t));
      answered = true;
      say('Flash Info:');
      say(`\tManufacturer: ${makerName(f.maker)}, value=${f.maker.toString(16).toUpperCase().padStart(2, '0')}`);
      say(`\tFlash Size: ${Math.floor(f.sectors / 2048)} MB`);
      say(`\tFlash Size: ${f.sectors} Sectors`);
    },
    async wl([where, path], say) {
      const lba = num(where);
      const src = sources.get(path);
      if (!src) throw new Error(`no such file: ${path}`);
      const sectors = Math.ceil(src.size / SECTOR);
      if (!Number.isSafeInteger(src.size) || sectors < 1) throw new Error(`the data to write has ${src.size} bytes`);
      needsAnswer();
      if (lba + sectors > 0x100000000) throw new Error('the data does not fit a 32-bit sector number');
      if (src.size >= 4) {
        const m = src.read(0, 4);
        const magic = new DataView(m.buffer, m.byteOffset, 4).getUint32(0, true);
        // rkdeveloptool erases before it writes one of these, for raw flash; no board here has that.
        if (magic === UBI) throw new Error('a UBI image cannot be written through the Rockusb driver');
        if (magic === SPARSE_MAGIC) {
          const pieces = sparsePieces(src);
          if (pieces.some((p) => lba + p.sector + p.sectors > 0x100000000)) throw new Error('the data does not fit a 32-bit sector number');
          await withBoard(async () => {
            for (const p of pieces) await blocks('Write (sparse image)', lba + p.sector, p.sectors, async (at, n, index) => { await writeLba(t, at, p.read(index * SECTOR, n * SECTOR)); });
          });
          say('Write LBA from file (100%)');
          return;
        }
      }
      await withBoard(() => blocks('Write', lba, sectors, async (at, n, index) => {
        const pos = index * SECTOR;
        const want = Math.min(n * SECTOR, src.size - pos);
        const got = src.read(pos, want);
        if (got.length !== want) throw new Error(`the image gave ${got.length} of ${want} bytes at ${pos}`);
        let data = got;
        if (want < n * SECTOR) { data = new Uint8Array(n * SECTOR); data.set(got); } // the last sector, filled with zeros
        await writeLba(t, at, data);
      }));
      say('Write LBA from file (100%)');
    },
    // The partition table of a factory image, from its parameter.txt: both copies.
    async gpt([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      needsAnswer();
      await withBoard(async () => {
        const disk = (await flashInfo(t)).sectors;
        const g = factoryGpt(new TextDecoder('latin1').decode(file), disk, random);
        await writeLba(t, 0, g.primary);
        await writeLba(t, disk - 33, g.backup);
      });
      say('Writing gpt succeeded.');
    },
    // The boot loader of a factory image, at sector 64.
    async ul([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      const data = loaderBlock(file);
      needsAnswer();
      await withBoard(async () => {
        if (!(await takesNewLoader(t))) throw new Error('the board does not take this kind of boot loader');
        await blocks('Boot loader', 64, data.length / SECTOR, (at, n, index) => writeLba(t, at, data.subarray(index * SECTOR, (index + n) * SECTOR)));
      });
      say('Upgrading loader succeeded.');
    },
    async rl([where, count, path], say) {
      const lba = num(where);
      const sectors = num(count);
      const sink = sinks.get(path);
      if (!sink) throw new Error(`no such file: ${path}`);
      if (sectors < 1) throw new Error('nothing to read');
      needsAnswer();
      await withBoard(() => blocks('Read', lba, sectors, async (at, n) => { sink.write((await readLba(t, at, n)).slice()); }));
      say('Read LBA to file (100%)');
    },
    async cs([code], say) {
      const n = num(code);
      needsAnswer();
      if (!(await withBoard(() => changeStorage(t, n)))) throw new Error(`storage ${n} is not available`);
      say('Change Storage OK.');
    },
    async rd(_a, say) {
      answered = false;
      await withBoard(() => resetDevice(t));
      say('Reset Device OK.');
    },
  };

  return {
    async run(args) {
      const lines: string[] = [];
      const say = (l: string) => { lines.push(l); };
      const c = Object.hasOwn(commands, args[0]) ? commands[args[0]] : null;
      const quiet = args[0] === 'ld'; // asked twice a second; list() logs what changed
      try {
        if (!c) throw new Error('this command is not available through the Rockusb driver');
        await c(args.slice(1), say);
        if (!quiet) for (const l of lines) o.log(l);
        return { code: 0, lines };
      } catch (e) {
        const line = `${args[0]} failed: ${String((e as Error)?.message ?? e)}`;
        lines.push(line);
        o.log(line);
        // Not "no board": the list itself failed, or there is no helper to ask any more.
        if (quiet || e instanceof HelperGone) throw e;
        return { code: 1, lines };
      }
    },
    mountSource(s) { const p = `source-${next++}`; sources.set(p, s); return p; },
    mountSink(s) { const p = `sink-${next++}`; sinks.set(p, s); return p; },
    writeFile(name, data) { files.set(name, data); return name; },
  };
}
