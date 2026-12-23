// A Runner (maskrom/sequence.ts) over Rockchip's Rockusb driver on Windows,
// in place of rkdeveloptool in WebAssembly. It takes the commands the app
// uses and answers with rkdeveloptool's lines, so the write flow is the same
// one as on Linux and macOS. Nothing is tried again here; a failed command
// ends with exit code 1 and the reason, with the Windows error, in the log.
//
// A board in MaskROM gets the loader and nothing else (serialOf). The board is
// opened when it first answers rfi and stays open until the
// reset: unplugging breaks the handles, so another board cannot slip in
// between the plan and the write. After any failure the board is opened
// again only if it is the same one (USB ID, port, flash), and before the
// first write its flash and its partition table must be what was read.

import type { ByteSink, ByteSource } from '../maskrom/rkcore';
import type { Runner } from '../maskrom/sequence';
import { factoryGpt, SPARSE_MAGIC, sparsePieces } from './factory';
import { capability, changeStorage, chipInfo, flashInfo, type FlashInfo, loaderEntries, makerName, readLba, resetDevice, SECTOR, sendLoader, TO_MASKROM, writeLba } from './protocol';
import { HelperGone, type Transport, type UsbDevice } from './transport';

/** Sectors per command, as rkflash and rkdeveloptool use with this driver. */
export const DEFAULT_BLOCK = 128;
export const MAX_BLOCK_SECTORS = 2048;

export interface RockusbOptions {
  /** The USB product ID of the chosen board's chip; any other board is refused. */
  pid: number;
  log(line: string): void;
  sleep?(ms: number): Promise<void>;
  now?(): number;
  /** For the GUIDs of a new partition table. */
  random?(n: number): Uint8Array;
  /** Sectors per read or write command, for tests; 128 unless given. */
  blockSectors?: number;
}

const UBI = 0x23494255;
const TABLE_SECTORS = 34;

/**
 * The serial number in the Windows instance name; null without one (Windows then makes a name with "&").
 *
 * Without one the board is in MaskROM: its boot ROM has no serial number, and the USB version in its device
 * descriptor is the same as the loader's (rkflash, RKScan.cpp). The boot ROM answers the two loader requests and
 * nothing else. A command on the bulk pipes fails there with Windows error 31, and after that, on a TaishanPi 3M,
 * the loader request timed out too. So such a board is never asked anything. With a serial number it may be:
 * only an answer to rfi proves that the loader runs.
 */
export function serialOf(d: UsbDevice): string | null {
  const last = d.instance.split('\\').pop() ?? '';
  return last && !last.includes('&') ? last : null;
}

/**
 * Rockchip's Loader mode: the maker's U-Boot runs, not a loader this app sent. By the USB version in the device
 * descriptor, as rkdeveloptool does: odd (0x0201, 0x0301) in Loader mode, even in MaskROM and in the loader for it
 * (Rockchip's U-Boot, f_rockusb.c). Without the descriptor every serial number but that loader's counts as Loader mode:
 * then the board is asked, never just written.
 */
export function inLoaderMode(d: UsbDevice): boolean {
  const version = /\bdescriptor bcdUSB ([0-9a-f]{4})\b/i.exec(d.details)?.[1];
  if (version) return (parseInt(version, 16) & 1) === 1;
  const serial = serialOf(d);
  return serial !== null && serial.toUpperCase() !== 'ROCKCHIP';
}

/** The board or its driver is left in a state only unplugging ends; the page shows how (messages.ts stuck.*). */
export const STUCK = 'The board does not answer over USB any more. Unplug it from power and from this computer, put it into MaskROM mode again, connect it and try again.';

/** No further command can work until the board was unplugged. */
export class BoardStuck extends Error {
  constructor(why: string) { super(`${STUCK} (${why})`); }
}

/** Not a failed command but the wrong board: the job ends here, whatever it was doing. */
export class WrongBoard extends Error {}

export interface RockusbRunner extends Runner {
  /** Whether a write command was sent to the board. */
  wrote(): boolean;
  /** Why no further command can work (wrong or changed board, helper gone), or null. */
  fault(): string | null;
}

const usable = (d: UsbDevice) => d.service.toLowerCase() === 'rockusb';
const hex4 = (n: number) => n.toString(16).padStart(4, '0');

export function createRockusbRunner(t: Transport, o: RockusbOptions): RockusbRunner {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => performance.now());
  o.log(`USB: Rockchip's Rockusb driver, ${new Date().toISOString()}.`);
  const block = Math.min(MAX_BLOCK_SECTORS, Math.max(1, Math.floor(o.blockSectors ?? DEFAULT_BLOCK) || DEFAULT_BLOCK));
  const random = o.random ?? ((n: number) => crypto.getRandomValues(new Uint8Array(n)));
  const files = new Map<string, Uint8Array>();
  const sources = new Map<string, ByteSource>();
  const sinks = new Map<string, ByteSink>();
  let next = 1;
  let shown = '';
  /** The board whose handles are open. */
  let open: UsbDevice | null = null;
  /** What the board was when it first answered rfi; null until then, and nothing is read or written before. */
  let who: { location: string; flash: FlashInfo } | null = null;
  /** Sectors 0 to 33 as last read: the plan was made from them. */
  let table: Uint8Array | null = null;
  let checked = false; // before the first write
  let wrote = false;
  let fault: string | null = null;
  /** Set when a command to a board with a serial number failed before the loader was sent: nothing may follow it. */
  let spoiled: string | null = null;
  let loaderSent = false;
  const began = now();
  const step = (line: string) => o.log(`USB +${((now() - began) / 1000).toFixed(3)} s: ${line}`);
  const shownDevices = new Set<string>();
  const noted = new Set<string>();
  t.note = (line) => { if (!noted.has(line)) { noted.add(line); o.log(`USB: ${line}.`); } };
  const needsAnswer = () => { if (!who) throw new Error('the loader on the board has not answered rfi, so nothing is read or written'); };

  const list = async (): Promise<UsbDevice[]> => {
    const all = await t.list();
    // Every device and its driver, whenever that changes: "no board" must never be all the log has.
    const line = all.length === 0 ? 'USB: Windows lists no device with vendor ID 2207.'
      : `USB: ${all.map((d) => `${hex4(d.vid)}:${hex4(d.pid)} ${serialOf(d) !== null ? 'with' : 'without'} a serial number, driver ${d.service || 'none'}`).join('; ')}`;
    if (line !== shown) { shown = line; o.log(line); }
    for (const d of all) {
      const more = `${d.path}, instance ${d.instance || '?'}, at ${d.location || '?'}${d.details ? `, ${d.details}` : ''}`;
      if (!shownDevices.has(more)) { shownDevices.add(more); step(`device ${more}`); }
    }
    return all.filter(usable);
  };

  const theOne = (boards: UsbDevice[]): UsbDevice => {
    if (boards.length === 0) throw new Error('no board on the Rockusb driver');
    if (boards.length > 1) throw new Error('more than one board on the Rockusb driver');
    if (boards[0].pid !== o.pid) {
      throw new WrongBoard(`The connected board has the USB ID 2207:${hex4(boards[0].pid)}, the chosen one 2207:${hex4(o.pid)}. Connect the board you chose.`);
    }
    return boards[0];
  };

  const close = async () => {
    open = null;
    // After a crash of the helper there is nothing to close; the first error is the one to show.
    await t.close().catch(() => {});
  };

  const changed = (what: string) => new WrongBoard(`The connected board is not the one that was read before (${what}). Start again.`);
  const sameFlash = (a: FlashInfo, b: FlashInfo) => JSON.stringify(a) === JSON.stringify(b);

  /** Opens the board, and asks it who it is when that is known already. */
  async function reach(): Promise<void> {
    if (open) return;
    const d = theOne(await list());
    if (who && d.location !== who.location) throw changed(`USB port ${d.location || '?'}, before ${who.location || '?'}`);
    // Not in MaskROM: the open itself is harmless, but only a command can follow it here.
    if (serialOf(d) === null && !inLoaderMode(d)) throw new Error('the board is in MaskROM mode, which takes only the loader; nothing was sent');
    await t.open(d.path);
    step(`opened ${d.instance}`);
    open = d;
    if (!who) return;
    const f = await flashInfo(t);
    if (!sameFlash(f, who.flash)) throw changed(`${f.sectors} sectors, before ${who.flash.sectors}`);
  }

  /** Work with the open board. Any failure closes it, and the next command has to open and ask it again. */
  async function onBoard<T>(fn: () => Promise<T>): Promise<T> {
    try {
      await reach();
      return await fn();
    } catch (e) {
      await close();
      throw e;
    }
  }

  /** Before the first write: the flash and the partition table are still what the plan was made from. */
  async function beforeWriting(): Promise<void> {
    if (!checked) {
      const f = await flashInfo(t);
      if (!sameFlash(f, who!.flash)) throw changed(`${f.sectors} sectors, before ${who!.flash.sectors}`);
      if (table) {
        const now = await readLba(t, 0, TABLE_SECTORS);
        if (!now.every((x, i) => x === table![i])) throw changed('another partition table');
      }
      checked = true;
    }
    wrote = true;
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
    // "Loader" only for Loader mode, which maskrom/loader-mode.ts asks first. The loader this app sends says
    // "Maskrom", as on the RK3576: with "Loader" the write flow would take it as running without asking (rfi).
    async ld(_a, say) {
      const boards = await list();
      if (open && !boards.some((d) => d.path === open!.path)) await close();
      if (boards.length === 0) { say('not found any devices!'); return; }
      if (boards.length === 1) theOne(boards);
      boards.forEach((d, i) => say(`DevNo=${i + 1}\tVid=0x${d.vid.toString(16)},Pid=0x${d.pid.toString(16)},LocationID=${d.location || '?'}\t${inLoaderMode(d) ? 'Loader' : 'Maskrom'}`));
    },
    async db([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      loaderEntries(file); // a bad file is not the board's fault
      await close();
      if (spoiled !== null) throw new BoardStuck(spoiled);
      const d = theOne(await list());
      try {
        await t.open(d.path);
        step(`opened ${d.instance} for the loader`);
        let from = 0;
        await sendLoader(t, file, sleep, (e, sent) => {
          const what = `loader request 0x${e.request.toString(16)}, ${e.data.length} bytes`;
          if (sent === null) { from = now(); step(what); } else step(`${what}: ${sent} sent in ${(now() - from).toFixed(0)} ms${e.delayMs ? `, then ${e.delayMs} ms` : ''}`);
        });
        loaderSent = true;
      } catch (e) {
        if (e instanceof HelperGone) throw e;
        spoiled = `db: ${String((e as Error)?.message ?? e)}`;
        throw new BoardStuck(spoiled);
      } finally { await close(); } // the board comes back as another Windows device
      say('Downloading bootloader succeeded.');
      await sleep(1000); // rkdeveloptool waits here too
    },
    async rfi(_a, say) {
      let asked: UsbDevice | null = null;
      let f: FlashInfo;
      const from = now();
      try { f = await onBoard(() => { asked = open; return flashInfo(t); }); } catch (e) {
        // Whatever has the serial number does not run our loader, and the failed command may have blocked it.
        // In Loader mode a missing command is an answer, and MaskROM mode comes after a restart.
        if (asked && !inLoaderMode(asked) && !loaderSent && !who) spoiled = `rfi: ${String((e as Error)?.message ?? e)}`;
        throw e;
      }
      step(`rfi answered in ${(now() - from).toFixed(0)} ms`);
      // Over handles that stayed open it is the same board, though `cs` may have selected other storage.
      if (who && !sameFlash(f, who.flash)) { table = null; checked = false; }
      who = { location: open!.location, flash: f };
      say('Flash Info:');
      say(`\tManufacturer: ${makerName(f.maker)}, value=${f.maker.toString(16).toUpperCase().padStart(2, '0')}`);
      say(`\tFlash Size: ${Math.floor(f.sectors / 2048)} MB`);
      say(`\tFlash Size: ${f.sectors} Sectors`);
    },
    // In rkdeveloptool's words. Asked before rfi: they say nothing about which board it is.
    async rci(_a, say) {
      const d = await onBoard(() => chipInfo(t));
      say(`Chip Info: ${[...d].map((x) => ` ${x.toString(16).toUpperCase()}`).join('')}`);
    },
    async rcb(_a, say) {
      const d = await onBoard(() => capability(t));
      say(`Capability:${[...d].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join(' ')} `);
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
          await onBoard(async () => {
            await beforeWriting();
            for (const p of pieces) await blocks('Write (sparse image)', lba + p.sector, p.sectors, async (at, n, index) => { await writeLba(t, at, p.read(index * SECTOR, n * SECTOR)); });
          });
          say('Write LBA from file (100%)');
          return;
        }
      }
      await onBoard(async () => { await beforeWriting(); await blocks('Write', lba, sectors, async (at, n, index) => {
        const pos = index * SECTOR;
        const want = Math.min(n * SECTOR, src.size - pos);
        const got = src.read(pos, want);
        if (got.length !== want) throw new Error(`the image gave ${got.length} of ${want} bytes at ${pos}`);
        let data = got;
        if (want < n * SECTOR) { data = new Uint8Array(n * SECTOR); data.set(got); } // the last sector, filled with zeros
        await writeLba(t, at, data);
      }); });
      say('Write LBA from file (100%)');
    },
    // The partition table of a factory image, from its parameter.txt: both copies.
    async gpt([path], say) {
      const file = files.get(path);
      if (!file) throw new Error(`no such file: ${path}`);
      needsAnswer();
      await onBoard(async () => {
        const disk = who!.flash.sectors;
        const g = factoryGpt(new TextDecoder('latin1').decode(file), disk, random);
        await beforeWriting();
        await writeLba(t, 0, g.primary);
        await writeLba(t, disk - 33, g.backup);
      });
      say('Writing gpt succeeded.');
    },
    async rl([where, count, path], say) {
      const lba = num(where);
      const sectors = num(count);
      const sink = sinks.get(path);
      if (!sink) throw new Error(`no such file: ${path}`);
      if (sectors < 1) throw new Error('nothing to read');
      needsAnswer();
      const first = lba === 0 && sectors >= TABLE_SECTORS && !wrote ? new Uint8Array(TABLE_SECTORS * SECTOR) : null;
      await onBoard(() => blocks('Read', lba, sectors, async (at, n) => {
        const d = (await readLba(t, at, n)).slice();
        if (first && at < TABLE_SECTORS) first.set(d.subarray(0, (TABLE_SECTORS - at) * SECTOR), at * SECTOR);
        sink.write(d);
      }));
      if (first) table = first;
      say('Read LBA to file (100%)');
    },
    async cs([code], say) {
      const n = num(code);
      needsAnswer();
      table = null;
      if (!(await onBoard(() => changeStorage(t, n)))) throw new Error(`storage ${n} is not available`);
      say('Change Storage OK.');
    },
    async rd([code], say) {
      const sub = code === undefined ? 0 : num(code);
      if (sub === TO_MASKROM) {
        // Its loader may have no rfi, so that is not asked for here, nor when the board is opened again.
        if (!inLoaderMode(theOne(await list()))) throw new Error('the board is not in Loader mode');
        who = null;
      } else if (sub === 0) needsAnswer();
      else throw new Error(`reset subcode ${sub} is not used`);
      try { await onBoard(() => resetDevice(t, sub)); } finally { who = null; table = null; checked = false; loaderSent = false; await close(); }
      say('Reset Device OK.');
    },
  };

  return {
    wrote: () => wrote,
    fault: () => fault,
    async run(args) {
      noted.clear();
      const lines: string[] = [];
      const say = (l: string) => { lines.push(l); };
      const c = Object.hasOwn(commands, args[0]) ? commands[args[0]] : null;
      const quiet = args[0] === 'ld'; // asked twice a second; list() logs what changed
      const from = now();
      const ended = (code: number) => { if (!quiet) step(`${args[0]}: exit code ${code} after ${(now() - from).toFixed(0)} ms`); };
      try {
        if (!c) throw new Error('this command is not available through the Rockusb driver');
        await c(args.slice(1), say);
        if (!quiet) for (const l of lines) o.log(l);
        ended(0);
        return { code: 0, lines };
      } catch (e) {
        const line = `${args[0]} failed: ${String((e as Error)?.message ?? e)}`;
        lines.push(line);
        o.log(line);
        ended(1);
        // Not "no board": the list itself failed, or there is no helper to ask any more.
        if (e instanceof WrongBoard || e instanceof HelperGone || e instanceof BoardStuck) fault = String((e as Error).message);
        if (quiet || fault !== null) throw e;
        return { code: 1, lines };
      }
    },
    mountSource(s) { const p = `source-${next++}`; sources.set(p, s); return p; },
    mountSink(s) { const p = `sink-${next++}`; sinks.set(p, s); return p; },
    writeFile(name, data) { files.set(name, data); return name; },
  };
}
