// The way to a board on Windows (src/rockusb) against a simulated driver
// (test/fake-rockusb.ts): the bytes sent, the Runner's commands, and the
// app's unchanged write flow over it. Nothing here ran on Windows.
import { describe, expect, it } from 'vitest';
import { FakeRockusb, type FakeRockusbOptions } from './fake-rockusb';
import { syntheticLoader } from './synthetic-loader';
import { synthSparse } from './update-fixture';
import { createRockusbRunner } from '../src/rockusb/runner';
import { commandBlock, crcCcitt, flashInfo, loaderEntries, sendLoader, vendorPieces } from '../src/rockusb/protocol';
import { HelperGone, HelperTransport, portExchange, type PortAnswer } from '../src/rockusb/transport';
import { FrameReader, frame, isRequest, MAX_FRAME } from '../src/rockusb/frames';
import { parseFlashSize, parseList } from '../src/maskrom/sequence';
import { writeRegions, type RegionHooks, type RegionJob } from '../src/woa/maskrom-regions';
import { bytesSource, type ByteSource } from '../src/woa/pieces';
import { planWhole } from '../src/woa/restore-plan';
import { keepEmmc, outcome } from '../src/woa/before-write';
import { isSparse, sparseSources } from '../src/rockusb/factory';
import { buildGpt } from '../src/woa/gpt';
import { rockusbStatus } from '../src/shared/maskrom-detect';

const MiB = 1 << 20;
const GiB = 1024 * MiB;
const loader = syntheticLoader();
const setup = (o: FakeRockusbOptions & { want?: number } = {}, blockSectors?: number) => {
  const board = new FakeRockusb(o);
  const log: string[] = [];
  const runner = createRockusbRunner(new HelperTransport(board.exchange), { log: (l) => log.push(l), sleep: async () => {}, pid: o.want ?? o.pid ?? 0x350e, ...(blockSectors ? { blockSectors } : {}) });
  return { board, runner, log };
};
const fill = (n: number, v: number) => new Uint8Array(n).fill(v);

describe('the loader over vendor requests', () => {
  it('has the CRC of rkdeveloptool', () => {
    expect(crcCcitt(new Uint8Array(0))).toBe(0xffff);
    for (const text of ['1', '123456789', 'loader'.repeat(100)]) expect(crcCcitt(new TextEncoder().encode(text))).toBe(crcByHand([...new TextEncoder().encode(text)]));
  });
  it('cuts into 4096 bytes and always ends with a short piece', () => {
    for (const [size, pieces] of [[10, [12]], [4093, [4095]], [4094, [4096, 1]], [4095, [4096, 2]], [4096, [4096, 2]], [8190, [4096, 4096, 1]], [8191, [4096, 4096, 2]], [8192, [4096, 4096, 2]]] as Array<[number, number[]]>) {
      expect(vendorPieces(fill(size, 7)).map((p) => p.length), String(size)).toEqual(pieces);
    }
  });
  it('puts a zero between 4095 bytes and their CRC, and one after 4094', () => {
    const a = vendorPieces(fill(4095, 7));
    expect(a[0][4095]).toBe(0);
    expect((a[1][0] << 8) | a[1][1]).toBe(crcCcitt(a[0]));
    const b = vendorPieces(fill(4094, 7));
    expect((b[0][4094] << 8) | b[0][4095]).toBe(crcCcitt(fill(4094, 7)));
    expect([...b[1]]).toEqual([0]);
  });
  it('reads the entries of the loader the app builds, and refuses a damaged one', () => {
    const e = loaderEntries(loader);
    expect(e.map((x) => x.request)).toEqual([0x471, 0x471, 0x472]); // the head, the DDR code, the usbplug
    expect(e[1].delayMs).toBe(1);
    const bad = loader.slice();
    bad[5000] ^= 1;
    expect(() => loaderEntries(bad)).toThrow(/checksum/);
    expect(() => loaderEntries(new Uint8Array(200))).toThrow(/not a Rockchip loader/);
  });
  it('is taken by a board that checks the CRC', async () => {
    const { board, runner } = setup();
    runner.writeFile('loader.bin', loader);
    expect((await runner.run(['db', 'loader.bin'])).code).toBe(0);
    expect(board.received.map((x) => x[0])).toEqual([0x471, 0x471, 0x472]);
    expect(board.loader).toBe(true);
  });
});

/** crc.cpp's CRC_Calculate, written out again on bits. */
function crcByHand(bytes: number[]): number {
  let crc = 0xffff;
  for (const bit of bytes.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (b >> i) & 1))) {
    const top = crc >> 15;
    crc = (crc * 2) % 65536;
    if (top !== bit) crc ^= 0x1021;
  }
  return crc;
}

describe('commands', () => {
  it('has rkdeveloptool\'s command block', () => {
    const b = commandBlock({ code: 0x15, lba: 0x01020304, sectors: 128, length: 65536 }, 0x11223344);
    expect(Buffer.from(b).toString('hex')).toBe('5553424344332211000001000000' + '0a' + '1500' + '01020304' + '00' + '0080' + '00000000000000');
    expect(() => commandBlock({ code: 0x15, lba: 0x100000000, sectors: 1, length: 512 }, 1)).toThrow(/does not fit/);
    expect(() => commandBlock({ code: 0x15, lba: 0, sectors: 65536, length: 512 }, 1)).toThrow(/does not fit/);
  });
  it('answers in the words the write flow reads', async () => {
    const { runner, log } = setup({ loader: true });
    expect(parseList((await runner.run(['ld'])).lines)).toBe('maskrom');
    expect(parseFlashSize((await runner.run(['rfi'])).lines)).toBe(62008590336);
    expect(log.join('\n')).toMatch(/2207:350e with a serial number, driver Rockusb/);
  });
  it('writes and reads back, the last sector filled with zeros', async () => {
    const { board, runner } = setup({ loader: true });
    await runner.run(['rfi']);
    const data = Uint8Array.from({ length: 200_001 }, (_, i) => i * 7);
    expect((await runner.run(['wl', '64', runner.mountSource(bytesSource(data))])).code).toBe(0);
    expect(board.writes).toBe(4); // 391 sectors, 128 at a time
    const got: Uint8Array[] = [];
    expect((await runner.run(['rl', '64', '391', runner.mountSink({ write: (c) => got.push(c) })])).code).toBe(0);
    const all = Buffer.concat(got);
    expect(all.length).toBe(391 * 512);
    expect(all.subarray(0, data.length).equals(Buffer.from(data))).toBe(true);
    expect(all.subarray(data.length).every((x) => x === 0)).toBe(true);
  });
  it('logs the speed and the time per block, with the block size asked for', async () => {
    const { board, runner, log } = setup({ loader: true }, 256);
    await runner.run(['rfi']);
    await runner.run(['wl', '0', runner.mountSource(bytesSource(fill(2 * MiB, 1)))]);
    expect(board.writes).toBe(16);
    expect(log.find((l) => l.startsWith('Write: '))).toMatch(/^Write: 2\.1 MB in [\d.]+ s, [\d.]+ MB\/s; blocks of 128 KiB, [\d.]+ ms on average, [\d.]+ ms at most\.$/);
  });
  it('selects a storage and says when it is not there', async () => {
    const { board, runner } = setup({ loader: true, storages: { 1: 64 * MiB, 9: 16 * MiB }, current: 1 });
    await runner.run(['rfi']);
    expect((await runner.run(['cs', '9'])).code).toBe(0);
    expect(board.current).toBe(9);
    const r = await runner.run(['cs', '2']);
    expect(r).toMatchObject({ code: 1, lines: ['cs failed: storage 2 is not available'] });
  });
  it('refuses what it cannot do right', async () => {
    const { board, runner } = setup({ loader: true });
    await runner.run(['rfi']);
    const ubi = new Uint8Array(1024);
    new DataView(ubi.buffer).setUint32(0, 0x23494255, true);
    expect((await runner.run(['wl', '0', runner.mountSource(bytesSource(ubi))])).lines[0]).toMatch(/UBI/);
    expect((await runner.run(['wl', '0', runner.mountSource(bytesSource(new Uint8Array(0)))])).lines[0]).toMatch(/has 0 bytes/);
    expect((await runner.run(['wl', '-1', runner.mountSource(bytesSource(fill(512, 1)))])).lines[0]).toMatch(/not a number/);
    expect((await runner.run(['wl', '4294967295', runner.mountSource(bytesSource(fill(1024, 1)))])).lines[0]).toMatch(/32-bit sector/);
    expect((await runner.run(['constructor'])).lines[0]).toMatch(/not available/);
    expect(board.writes).toBe(0);
  });
});

describe('large images', () => {
  /** A source of any size whose every sector holds its own number. */
  const numbered = (size: number, endsAt = Infinity): ByteSource => ({
    size,
    read(pos, length) {
      const d = new Uint8Array(Math.max(0, Math.min(length, endsAt - pos)));
      const v = new DataView(d.buffer);
      for (let o = 0; o + 8 <= d.length; o += 512) v.setFloat64(o, (pos + o) / 512, true);
      return d;
    },
  });
  // Writes of 1 MiB so the test is quick; the numbers are the same with 64 KiB.
  const run = async (size: number, lba: number, endsAt?: number) => {
    let next = lba;
    let wrong = 0;
    const s = setup({ loader: true, storages: { 1: 64 * GiB }, onWrite: (at, d) => {
      const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      if (at !== next) wrong++;
      for (let o = 0; o < d.length; o += 512 * 256) if (v.getFloat64(o, true) !== at - lba + o / 512) wrong++;
      next = at + d.length / 512;
    } }, 2048);
    await s.runner.run(['rfi']);
    const r = await s.runner.run(['wl', String(lba), s.runner.mountSource(numbered(size, endsAt))]);
    return { ...s, r, sectors: next - lba, wrong };
  };
  it('writes 2 GiB and 4 GiB and more, every sector where it belongs', async () => {
    for (const size of [2 * GiB + 512, 4 * GiB + 3 * 512]) {
      const { r, sectors, wrong } = await run(size, 0);
      expect(r.code).toBe(0);
      expect(sectors * 512).toBe(size);
      expect(wrong).toBe(0);
    }
  });
  it('writes at an offset past 2 GiB, and past 2^31 sectors', async () => {
    const { r, sectors, wrong } = await run(5 * MiB, (3 * GiB) / 512);
    expect([r.code, sectors * 512, wrong]).toEqual([0, 5 * MiB, 0]);
    expect(commandBlock({ code: 0x15, lba: 0xfffffff0, sectors: 16, length: 8192 }, 1)[17]).toBe(0xff);
  });
  it('fails when the source ends early, never "done"', async () => {
    const { r, sectors, log } = await run(2 * GiB + 8 * MiB, 0, 2 * GiB + 512);
    expect(r.code).toBe(1);
    expect(r.lines.join()).toMatch(/the image gave 512 of 1048576 bytes at 2147483648/);
    expect(sectors * 512).toBe(2 * GiB);
    expect(log.join('\n')).toMatch(/2147483648 of 2155872256 bytes done before it/);
  });
});

const hooks = (log: string[], stages: string[] = []): RegionHooks => ({
  stage: (s) => stages.push(s), progress: () => {}, log: (l) => log.push(l), sleep: async () => {}, cancelled: () => false,
});
const job = (more: Partial<RegionJob> = {}): RegionJob => ({
  loader, readHead: true, spotCheck: true, checkHeadBytes: 32 * MiB, resetAfter: true, reconnectTimeout: 5000,
  plan: async () => ({ summary: null, regions: [{ lba: 0, source: bytesSource(fill(3 * MiB + 512, 0x5a)), label: 'The image' }] }),
  confirm: async () => true, ...more,
});

describe('the app\'s write flow over it', () => {
  it('sends the loader, waits for the board, writes, compares and resets', async () => {
    const { board, runner, log } = setup({ awayFor: 3, slowLoader: 2 });
    const stages: string[] = [];
    const r = await writeRegions(runner, job(), hooks(log, stages));
    expect(r).toMatchObject({ ok: true, capacity: 62008590336, written: 3 * MiB + 512, checks: { headBytes: 3 * MiB + 512, matched: 3 } });
    expect(stages).toEqual(['detect', 'loader', 'reconnect', 'probe', 'confirm', 'write', 'check', 'check', 'reset']);
    expect(board.resets).toBe(1);
  });
  it('does so for the USB IDs of the other chips', async () => {
    for (const pid of [0x350a, 0x350b]) {
      const { board, runner, log } = setup({ pid });
      expect(await writeRegions(runner, job(), hooks(log)), pid.toString(16)).toMatchObject({ ok: true });
      expect(board.received.length).toBe(3);
    }
  });
  it('writes Armbian\'s whole image on a TaishanPi 4M (2207:350b): start, end of the eMMC, samples past 32 MiB', async () => {
    const { board, runner, log } = setup({ pid: 0x350b });
    // An old backup partition table, as Windows or the factory system leaves it.
    board.store.write(62008590336 - 33 * 512, fill(33 * 512, 0x45));
    const image = new Uint8Array(40 * MiB);
    for (let i = 0; i < image.length; i += 512) new DataView(image.buffer).setUint32(i, i + 1);
    const r = await writeRegions(runner, { loader, readHead: false, spotCheck: true, resetAfter: true, checkHeadBytes: 32 * MiB, plan: async (p) => planWhole(bytesSource(image), 'The Armbian image', p.capacity), confirm: async () => true }, hooks(log));
    expect(r).toMatchObject({ ok: true });
    expect(Buffer.from(board.store.read(0, 40 * MiB)).equals(Buffer.from(image))).toBe(true);
    expect(board.store.read(62008590336 - 33 * 512, 33 * 512).every((x) => x === 0)).toBe(true);
  });
  it('goes on with a loader that answers, without sending it again', async () => {
    const { board, runner, log } = setup({ loader: true });
    expect(await writeRegions(runner, job(), hooks(log))).toMatchObject({ ok: true });
    expect(board.received).toEqual([]);
  });
  // As a TaishanPi 3M did on a tester's PC on 2026-12-23: rfi in MaskROM fails with error 31, and then the loader
  // request times out with error 121.
  it('a board in MaskROM gets the loader and no other command', async () => {
    const { board, runner, log } = setup();
    expect(await writeRegions(runner, job(), hooks(log))).toMatchObject({ ok: true });
    expect(board.requests.slice(0, board.requests.indexOf('vendor')).filter((x) => x === 'bulk')).toEqual([]);
    const text = log.join('\n');
    expect(text).toMatch(/rfi failed: the board is in MaskROM mode, which takes only the loader; nothing was sent/);
    expect(text).toMatch(/USB \+\d+\.\d{3} s: device \\\\\?\\usb#vid_2207&pid_350e#5&1a60d403&0&1.*driver Fuzhou Rockchip 5\.14\.0\.0/);
    expect(text).toMatch(/USB \+\d+\.\d{3} s: loader request 0x471, \d+ bytes: \d+ sent in \d+ ms/);
    expect(text).toMatch(/USB \+\d+\.\d{3} s: db: exit code 0 after \d+ ms/);
    expect(text).toMatch(/USB \+\d+\.\d{3} s: rfi answered in \d+ ms/);
  });
  it('the simulated board blocks after a bulk command in MaskROM, as the real one, until it is unplugged', async () => {
    const { board } = setup();
    const t = new HelperTransport(board.exchange);
    const [d] = await t.list();
    await t.open(d.path);
    await expect(flashInfo(t)).rejects.toThrow(/resetting the pipes failed with Windows error 1460: Windows error 31/);
    // Closing and opening again, as the app did, does not help.
    await t.close();
    await t.open(d.path);
    await expect(sendLoader(t, loader, async () => {})).rejects.toThrow(/loader request 0x471: Windows error 121 \(timeout\), 0 bytes/);
    board.replug();
    await t.open(d.path);
    await sendLoader(t, loader, async () => {});
    expect(board.received.length).toBe(3);
  });
  it('a serial number without an answer: the loader is not sent after it, and the user is told to unplug', async () => {
    const { board, runner, log } = setup({ dead: true });
    const r = await writeRegions(runner, job(), hooks(log));
    expect(r.ok).toBe(false);
    expect(board.received).toEqual([]);
    expect(board.requests).not.toContain('vendor');
    expect(board.writes).toBe(0);
    expect(outcome(r, 'eMMC', runner)).toMatchObject({ ok: false, reason: expect.stringMatching(/^The board does not answer over USB any more\. Unplug it.*Nothing was written\.$/) });
  });
  it('a loader request that fails: the user is told to unplug, and nothing follows', async () => {
    const { board, runner, log } = setup();
    board.blocked = true; // left so by another program
    const r = await writeRegions(runner, job(), hooks(log));
    expect(outcome(r, 'eMMC', runner)).toMatchObject({ ok: false, reason: expect.stringMatching(/^The board does not answer over USB any more\..*0x471: Windows error 121/) });
    expect(board.requests.filter((x) => x === 'vendor').length).toBe(1);
    expect(board.requests).not.toContain('bulk');
  });
  it('waits until rfi answers, not only until the board is listed', async () => {
    const { board, runner, log } = setup({ slowLoader: 30 });
    expect(await writeRegions(runner, job({ reconnectTimeout: 20000 }), hooks(log))).toMatchObject({ ok: true });
    expect(board.received.length).toBe(3);
  });
  it('names an unplugged board, with the Windows error in the log', async () => {
    const { runner, log } = setup({ unplugAfter: 5 });
    const r = await writeRegions(runner, job(), hooks(log));
    expect(r).toMatchObject({ ok: false, reason: 'The board was disconnected. The eMMC is only partly written: run the same write again.' });
    expect(log.join('\n')).toMatch(/stopped at sector 640 \(65536 bytes asked\), 327680 of 3146240 bytes done before it/);
    expect(log.join('\n')).toMatch(/wl failed: send the data: Windows error 433 \(no such device\), 4096 bytes transferred/);
  });
  it('fails on a short write and on a write that times out, and writes nothing more', async () => {
    for (const [o, words] of [[{ shortWrite: 3 }, /no Windows error, 65024 bytes transferred/], [{ hangWrite: 3 }, /Windows error 1460 \(timeout\), 0 bytes transferred/]] as const) {
      const { board, runner, log } = setup(o);
      const r = await writeRegions(runner, job(), hooks(log));
      expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/^Writing The image failed/) });
      expect(log.join('\n')).toMatch(words);
      expect(board.writes).toBe(3);
    }
  });
  it('says so when a board is on another driver', async () => {
    const { runner, log } = setup({ service: 'WinUSB' });
    expect(await writeRegions(runner, job(), hooks(log))).toMatchObject({ ok: false, reason: 'No board in MaskROM mode was found.' });
    expect(log.join('\n')).toMatch(/driver WinUSB/);
  });
  it('a helper that is gone is an error of its own, not "no board"', async () => {
    const runner = createRockusbRunner(new HelperTransport(async () => { throw new HelperGone('The USB helper stopped (exit code 5).'); }), { log: () => {}, pid: 0x350e });
    expect(await writeRegions(runner, job(), hooks([]))).toMatchObject({ ok: false, reason: 'rkdeveloptool stopped with an error.', detail: 'The USB helper stopped (exit code 5).' });
  });
});

describe('only the chosen board, and only the one that was read', () => {
  const table = (name: string, last = 60000) => buildGpt({ diskSectors: 62008590336 / 512, diskGuid: '11111111-2222-3333-4444-555555555555', keep: null, parts: [
    { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '66666666-7777-8888-9999-aaaaaaaaaaaa', firstLba: 16384, lastLba: last, name }] }).primary;

  it('refuses a board with another chip before anything is sent to it', async () => {
    const { board, runner, log } = setup({ pid: 0x350b, want: 0x350e });
    const r = await writeRegions(runner, job(), hooks(log));
    expect(r.ok).toBe(false);
    expect(outcome(r, 'eMMC', runner, true)).toMatchObject({ reason: 'The connected board has the USB ID 2207:350b, the chosen one 2207:350e. Connect the board you chose. Nothing was written.' });
    expect([board.received.length, board.writes, board.requests.includes('open')]).toEqual([0, 0, false]);
  });

  const swapped = async (swap: (b: FakeRockusb) => void) => {
    const { board, runner, log } = setup();
    board.store.write(0, table('first'));
    const r = await writeRegions(runner, job({ confirm: async () => { swap(board); return true; } }), hooks(log));
    return { r: outcome(r, 'eMMC', runner, true), board, log: log.join('\n') };
  };
  it('stops when the board is swapped while the confirmation is open: same serial, same size', async () => {
    // The other board's loader runs too, so only the broken handles and the partition table tell them apart.
    const { r, board } = await swapped((b) => { b.replug(); b.store.write(0, table('second')); });
    expect(r).toMatchObject({ ok: false, reason: 'Writing The image failed (rkdeveloptool exit 1). Nothing was written.' });
    expect(r.partly).toBeUndefined();
    expect(board.writes).toBe(0);
  });
  it('stops when the partition table changed under open handles', async () => {
    const { r, board } = await swapped((b) => b.store.write(0, table('second')));
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/not the one that was read before \(another partition table\)\. Start again\. Nothing was written\.$/) });
    expect(board.writes).toBe(0);
  });
  it('writes to the same board when nothing changed', async () => {
    const { r, board } = await swapped(() => {});
    expect(r.ok).toBe(true);
    expect(board.requests.filter((x) => x === 'open').length).toBe(2); // the loader, and once for the whole job
  });

  it('after a failure asks the board again, and goes on only with the same one', async () => {
    for (const [change, words] of [
      [(b: FakeRockusb) => { b.port = 5; }, /USB port Port_#0005/], [(b: FakeRockusb) => { b.stores.get(1)!.size = 31 * GiB; }, /65011712 sectors, before 121110528/], [() => {}, null],
    ] as Array<[(b: FakeRockusb) => void, RegExp | null]>) {
      const { board, runner } = setup({ loader: true, badRead: { lba: 100, times: 1 } });
      const read = () => runner.run(['rl', '100', '1', runner.mountSink({ write: () => {} })]);
      await runner.run(['rfi']);
      expect((await read()).code).toBe(1);
      change(board);
      if (words) await expect(read()).rejects.toThrow(words); else expect((await read()).code).toBe(0);
    }
  });
});

describe('what counts as success', () => {
  it('is status 0 alone, for writes and for reads', async () => {
    for (const status of [1, 2, 7]) {
      const { runner, log } = setup({ loader: true, writeStatus: status });
      await runner.run(['rfi']);
      expect((await runner.run(['wl', '0', runner.mountSource(bytesSource(fill(512, 1)))])).code, `write ${status}`).toBe(1);
      expect(log.join('\n')).toMatch(status === 2 ? /a phase error/ : status === 1 ? /a failure/ : /status 7/);
      const b = setup({ loader: true, readStatus: status });
      await b.runner.run(['rfi']);
      expect((await b.runner.run(['rl', '100', '1', b.runner.mountSink({ write: () => {} })])).code, `read ${status}`).toBe(1);
    }
  });
  it('a residue is named in the log, once per command', async () => {
    const { runner, log } = setup({ loader: true, residue: 5 });
    await runner.run(['rfi']);
    expect((await runner.run(['wl', '0', runner.mountSource(bytesSource(fill(MiB, 1)))])).code).toBe(0);
    expect(log.filter((l) => /write: the board's status has a residue of 5 bytes/.test(l)).length).toBe(1);
  });
  it('an answer that comes too late is not taken for the next one', async () => {
    const { runner, log } = setup({ loader: true, lateInfo: true });
    expect((await runner.run(['rfi'])).code).toBe(1);
    expect((await runner.run(['rfi'])).code).toBe(1); // it received the first one's answer
    expect(log.join('\n')).toMatch(/status does not belong to this command/);
    expect(parseFlashSize((await runner.run(['rfi'])).lines)).toBe(62008590336);
  });
  it('wrong or unreadable samples past 32 MiB fail the job, 0xCC does not', async () => {
    const big = { lba: 0, source: bytesSource(fill(40 * MiB, 0x5a)), label: 'The image' };
    const run = async (o: FakeRockusbOptions) => {
      const { runner, log } = setup(o, 2048);
      const r = await writeRegions(runner, job({ plan: async () => ({ summary: null, regions: [big] }) }), hooks(log));
      return outcome(r, 'eMMC', runner, true);
    };
    expect(await run({ wrongFrom: 33 * MiB })).toMatchObject({ ok: false, partly: 'eMMC', reason: expect.stringMatching(/^1 of 3 samples do not read back as written/) });
    expect(await run({ badRead: { lba: 40 * 2048 - 128, times: 9 } })).toMatchObject({ ok: false, partly: 'eMMC' });
    expect(await run({ fillerFrom: 33 * MiB })).toMatchObject({ ok: true, checks: { filler: 1, unsure: 0 } });
  });
  it('unplugged in the first region: the storage may be only partly written', async () => {
    const { runner, log } = setup({ unplugAfter: 1 });
    const r = outcome(await writeRegions(runner, job(), hooks(log)), 'eMMC', runner, true);
    expect(r).toMatchObject({ ok: false, reason: 'The board was disconnected. The eMMC is only partly written: run the same write again.', partly: 'eMMC', written: 0 });
  });
  it('a sparse partition is compared unpacked', async () => {
    const image = bytesSource(synthSparse(0xdd));
    expect(isSparse(image)).toBe(true);
    const runs = sparseSources(image);
    expect(runs.map((x) => [x.sector, x.source.size])).toEqual([[0, 16384], [96, 16384]]);
    expect([...runs[1].source.read(2, 4)]).toEqual([3, 4, 1, 2]);
    const { runner, log } = setup({}, 2048);
    const at = 40 * 2048;
    const r = await writeRegions(runner, job({ plan: async () => ({ summary: null, regions: runs.map((x) => ({ lba: at + x.sector, source: x.source, label: 'userdata' })) }) }), hooks(log));
    expect(outcome(r, 'eMMC', runner, true)).toMatchObject({ ok: true, checks: { matched: 4, samples: 4 } });
  });
});

describe('the partition table before a write', () => {
  const run = async (times: number) => {
    const { board, runner, log } = setup({ badRead: { lba: 0, times } });
    board.store.write(0, fill(512, 0));
    const lost: unknown[] = [];
    const r = await writeRegions(runner, job({ plan: async (p) => {
      const k = await keepEmmc('tspi3m', p, (l) => log.push(l));
      if ('stop' in k) return k;
      lost.push(k.lost.table, k.backup.files.map((f) => f.name));
      return { summary: null, regions: [{ lba: 0, source: bytesSource(fill(MiB, 0x5a)), label: 'The image' }] };
    } }), hooks(log));
    return { r, lost, board };
  };
  it('is read again when the first read fails', async () => {
    const { r, lost } = await run(1);
    expect(r.ok).toBe(true);
    expect(lost).toEqual(['none', ['gpt-sectors-0-33.bin']]);
  });
  it('and nothing is written when it cannot be read: it is not taken for an empty eMMC', async () => {
    const { r, lost, board } = await run(99);
    expect(r).toMatchObject({ ok: false, reason: 'Reading the eMMC failed at sector 0, so what is on it is not known. Nothing was written.' });
    expect([lost, board.writes]).toEqual([[], 0]);
  });
});

describe('the messages', () => {
  it('survive any cut of the stream', () => {
    const list = [Uint8Array.of(1), fill(70000, 3), Uint8Array.of(9, 9, 9)];
    const stream = Buffer.concat(list.map(frame));
    for (const step of [1, 3, 4096, 65536, stream.length]) {
      const got: Uint8Array[] = [];
      const r = new FrameReader((f) => got.push(f));
      for (let i = 0; i < stream.length; i += step) r.push(new Uint8Array(stream.subarray(i, i + step)));
      expect(got.map((g) => Buffer.from(g).toString('hex'))).toEqual(list.map((g) => Buffer.from(g).toString('hex')));
    }
    expect(() => new FrameReader(() => {}).push(Uint8Array.of(255, 255, 255, 255))).toThrow(/a message of/);
  });
  it('lets only known operations through', () => {
    expect(isRequest(Uint8Array.of(0x4c))).toBe(true);
    expect(isRequest(Uint8Array.of(0x58))).toBe(false);
    expect(isRequest(new Uint8Array(0))).toBe(false);
    expect(isRequest(new Uint8Array(MAX_FRAME + 1))).toBe(false);
    expect(isRequest('L')).toBe(false);
  });
  it('one at a time over the port, and all fail once the helper is gone', async () => {
    const port = { sent: [] as unknown[], onmessage: null as ((e: MessageEvent) => void) | null, postMessage(m: unknown) { this.sent.push(m); } };
    const say = (m: PortAnswer) => port.onmessage!({ data: m } as MessageEvent);
    const log: string[] = [];
    const ask = portExchange(port, (l) => log.push(l));
    const a = ask(Uint8Array.of(0x4c));
    await expect(ask(Uint8Array.of(0x4c))).rejects.toThrow(/still running/);
    say({ log: 'words' });
    say({ answer: Uint8Array.of(0) });
    expect(await a).toEqual(Uint8Array.of(0));
    const b = ask(Uint8Array.of(0x4c));
    say({ gone: 'stopped' });
    await expect(b).rejects.toThrow(HelperGone);
    await expect(ask(Uint8Array.of(0x4c))).rejects.toThrow('stopped');
    expect(log).toEqual(['words']);
  });
});

describe('the driver of the board, on Windows', () => {
  it('is ready on Rockusb only', () => {
    const one = (service: string, productId = 0x350e) => rockusbStatus([{ productId, service }], 0x350e);
    expect(one('Rockusb')).toEqual({ kind: 'ready' });
    expect(one('WinUSB')).toEqual({ kind: 'wrong-driver', service: 'WinUSB' });
    expect(one('')).toEqual({ kind: 'no-driver' });
    expect(one('rockusb', 0x350b)).toEqual({ kind: 'other-soc', pid: '2207:350b' });
    expect(rockusbStatus([], 0x350e)).toEqual({ kind: 'none' });
    expect(rockusbStatus([{ productId: 0x350e, service: 'rockusb' }, { productId: 0x350e, service: 'rockusb' }], 0x350e)).toEqual({ kind: 'several', count: 2 });
  });
});
