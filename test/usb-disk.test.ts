// Windows and Armbian over the firmware's USB disk mode: the blocks of the
// contract, the split of a plan, the helper's checks, and every way back to
// MaskROM, with a pretend board (fake-usb-disk.ts).

import { mkdtempSync, openSync, readFileSync, rmSync, constants, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { fail } from '../src/rockusb/frames';
import { BOARD_IDS, boardUsb, candidates, commandBlock, MASKROM_SPEED, parseInfo, personRequestBlock, PLACE, readCard, requestBlock, TIMEOUT_S, USB_DISK_BOARDS, USB_DISK_IN_DOCS, usbMayWrite } from '../src/usbdisk/contract';
import { FALLBACK, nextStep, type Cause } from '../src/usbdisk/fallback';
import { writeOverUsb, type FlowResult } from '../src/usbdisk/flow';
import { decodeOpen, diskOver, DISK_OP, encodeOpen, openedInfo } from '../src/usbdisk/frames';
import { openOver, type FromMain, type ToMain } from '../src/usbdisk/port';
import { rangesOf, splitRegions, usbOrder } from '../src/usbdisk/split';
import { DiskSession } from '../src/helper/disk-session';
import { boardShowsDisk, DISK_WAIT_MS, NoRights, serveUsbDisk, VM_WAIT_MS, type DiskDeps } from '../src/main/usb-disk';
import { namesVirtualMachine } from '../src/main/virtual';
import { buildGpt, parsePrimaryGpt } from '../src/woa/gpt';
import { bytesSource } from '../src/woa/pieces';
import { WOA_BOARDS } from '../src/woa/boards';
import { builtinFeatures, FEATURE_KEYS, hasFeature, parseFeatures } from '../src/woa/firmware-features';
import type { Region } from '../src/woa/stage-layout';
import { FakeDisk, infoBlock, REGIONS, S, TOKEN } from './fake-usb-disk';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const used = (b: Uint8Array) => hex(b.subarray(0, 508)).replace(/(00)+$/, '');
const crc = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset).getUint32(508, true).toString(16).toUpperCase();
const MIB = 1 << 20;

describe('the contract', () => {
  // The test vectors of docs/USB-DISK-AUTO.md.
  it('makes the request and the command as the document does', () => {
    const r = requestBlock({ token: TOKEN, storage: 'emmc', wholeDisk: true });
    expect(r.length).toBe(4096);
    expect(used(r)).toBe('555342444155544f0100000001000000070000002c010000101112131415161718191a1b1c1d1e1f');
    expect(crc(r)).toBe('B9D6A653');
    const c = commandBlock('maskrom', TOKEN);
    expect(used(c)).toBe('55534244434d44000100000002000000101112131415161718191a1b1c1d1e1f');
    expect(crc(c)).toBe('47CC0AFE');
  });
  it('reads the card of the TaishanPi 4M, only for that board and only beside its own firmware', async () => {
    const image = new Uint8Array(3 * MIB);
    image.set(Buffer.from('55534244494e464f01000000010088350100000000000000000000000000000000000000000000000000000002000000004400000000000000fe0f00000000000000100000000000000090000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000580200005461697368616e506920344d00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001000000000000010000011001cc7', 'hex'), 60 * 512);
    image.set([0x58, 0xd4, 0x0e, 0xb1], 60 * 512 + 508);
    const read = async (lba: number, n: number) => image.slice(lba * 512, (lba + n) * 512);
    const c = (await readCard(read, 'tspi4m'))!;
    expect(c.info.board).toBe('TaishanPi 4M');
    expect(c.sectors.length).toBe(2048);
    expect(rangesOf(c.info.protect)).toEqual([{ first: 34, last: 2046 }, { first: 2048, last: 18431 }]);
    expect(await readCard(read, 'tspi3m')).toBeNull();
    // The card of another build next to this firmware.
    image[c.info.fit!.at + 100] ^= 1;
    expect(await readCard(read, 'tspi4m')).toBeNull();
    image[c.info.fit!.at + 100] ^= 1;
    image[60 * 512 + 200] ^= 1;
    expect(await readCard(read, 'tspi4m')).toBeNull();
    expect(await readCard(async () => null, 'tspi4m')).toBeNull();
  });
  it('makes the request for a person as the document does', () => {
    const r = personRequestBlock({ token: TOKEN, storage: 'emmc', write: false }, new Uint8Array(2048).fill(7));
    expect(used(r)).toBe('555342444155544f02000000010000000800000058020000101112131415161718191a1b1c1d1e1f');
    expect(crc(r)).toBe('CD944343');
    expect([r[16], personRequestBlock({ token: TOKEN, storage: 'nvme', write: true }, new Uint8Array(2048))[16], r[2048]]).toEqual([8, 9, 7]);
  });
  it('puts the card behind the request', () => {
    const r = requestBlock({ token: TOKEN, storage: 'emmc', wholeDisk: false }, new Uint8Array(2048).fill(7));
    expect([r.length, r[2047], r[2048], r[4095]]).toEqual([4096, 0, 7, 7]);
  });
  it('refuses a token that is no token', () => {
    expect(() => requestBlock({ token: new Uint8Array(16), storage: 'emmc', wholeDisk: false })).toThrow(/not all zero/);
    expect(() => commandBlock('restart', new Uint8Array(8))).toThrow();
  });
  it('is made for the TaishanPi 3M only, not for images that replace the firmware', () => {
    for (const b of WOA_BOARDS) { expect(BOARD_IDS[b.id] > 0).toBe(b.id !== 'opi5pro'); expect(boardUsb(b.id)).toEqual({ on: b.id === 'tspi3m', wholeDisk: false }); }
    expect(Object.keys(USB_DISK_BOARDS)).toEqual(['tspi3m']);
  });
  it('is offered when the firmware release says so, and not before', () => {
    const release = (usbDiskWrite?: unknown) => parseFeatures(JSON.stringify({ schema: 1, boards: Object.fromEntries(['TaishanPi3M', 'CM5IO'].map((b) => [b, { features: { windows: { built: true }, ...(usbDiskWrite ? { usbDiskWrite } : {}) } }])) }));
    const says = (f?: unknown, id: 'tspi3m' | 'cm5io' = 'tspi3m') => usbMayWrite(id, false, hasFeature({ from: 'release', boards: release(f) }, id, 'usbDiskWrite'));
    expect(says({ built: true, request: 1 })).toBe(true);
    expect([says(), says({ built: false }), says({ built: 'yes' }), says({ built: true, request: 1 }, 'cm5io')]).toEqual([false, false, false, false]);
    expect(usbMayWrite('tspi3m', false, hasFeature(builtinFeatures('0.4.1'), 'tspi3m', 'usbDiskWrite'))).toBe(false);
    expect(usbMayWrite('tspi3m', false, hasFeature(null, 'tspi3m', 'usbDiskWrite'))).toBe(false);
    expect([usbMayWrite('tspi3m', true, true), usbMayWrite('tspi4m', false, true)]).toEqual([false, false]);
    expect([usbMayWrite('tspi4m', false, null, true), usbMayWrite('tspi1m', true, null, true)]).toEqual([true, true]);
  });
  it('no user page and no changelog names it before that, and the list of what a firmware has does not either', () => {
    expect((FEATURE_KEYS as readonly string[]).includes('usbDiskWrite')).toBe(false);
    if (USB_DISK_IN_DOCS) return;
    for (const f of ['CHANGELOG.md', 'README.md', 'README.zh-CN.md', ...['use', 'troubleshooting', 'install'].flatMap((n) => [`docs/${n}.md`, `docs/zh-CN/${n}.md`])]) {
      expect(readFileSync(join(__dirname, '..', f), 'utf8'), f).not.toMatch(/writing over USB|written over USB|USB disk mode|通过 USB 3 写入|USB 磁盘模式/i);
    }
  });
  it('two waits end before the board gives up', () => {
    for (const ms of [DISK_WAIT_MS, VM_WAIT_MS]) expect(2 * ms).toBeLessThan(TIMEOUT_S * 1000);
  });
  it('looks only at USB disks of the right size', () => {
    const d = (description: string, size: number, isUSB: boolean) => ({ description, size, isUSB });
    const all = [d('Stick', 5, true), d('Rockchip USB Disk eMMC', 5, true), d('Other', 6, true), d('SSD', 5, false)];
    expect(candidates(all, 5).map((x) => x.description)).toEqual(['Stick', 'Rockchip USB Disk eMMC']);
    expect(candidates(all, null)).toHaveLength(3);
  });

});

const BYTES = 40 * MIB;
const region = (lba: number, sectors: number, fill: number, label = `r${lba}`): Region => ({ lba, source: bytesSource(new Uint8Array(sectors * S).fill(fill)), label });

describe('the split', () => {
  it('puts every sector on exactly one side', () => {
    const rs = [region(0, 100, 1), region(2040, 20, 2), region(20000, 10, 3)];
    const { inside, outside } = splitRegions(rs, rangesOf(REGIONS.tspi4m!));
    const got = new Map<number, number>();
    for (const r of [...inside, ...outside]) {
      const d = r.source.read(0, r.source.size);
      for (let i = 0; i < d.length / S; i++) { expect(got.has(r.lba + i)).toBe(false); got.set(r.lba + i, d[i * S]); }
    }
    expect(got.size).toBe(130);
    expect(got.get(2047)).toBe(2);
    expect(outside.map((r) => [r.lba, r.source.size / S])).toEqual([[0, 34], [2047, 1], [20000, 10]]);
  });
  it('writes data, then the tables, then the boot region', () => {
    const o = usbOrder([region(0, 34, 1), region(64, 10, 2), region(30000, 5, 3), region(65536 - 33, 33, 4)], 65536, rangesOf(REGIONS.tspi4m!));
    expect(o.body.map((r) => r.lba)).toEqual([30000]);
    expect(o.tables.map((r) => r.lba)).toEqual([0, 65536 - 33]);
    expect(o.loader.map((r) => r.lba)).toEqual([64]);
    expect(o.boot.map((r) => r.lba)).toEqual([72]);
  });
});

describe('the interim table', () => {
  const sectors = BYTES / S;
  const part = (name: string, firstLba: number, lastLba: number, n: number) => ({ type: 'EBD0A0A2-B9E5-4433-87C0-68B6B72699C7', guid: `00000000-0000-4000-8000-00000000000${n}`, firstLba, lastLba, name });
  const gpt = buildGpt({ diskSectors: sectors, diskGuid: '11111111-2222-4333-8444-555555555555', keep: null, parts: [part('firmware', 64, 18431, 1), part('ESP', 20480, 30719, 2), part('Windows', 30720, 60000, 3)] });
  const tables = (): Region[] => [{ lba: gpt.backupStart, source: bytesSource(gpt.backup), label: 'backup' }, { lba: 0, source: bytesSource(gpt.primary), label: 'primary' }];

  it('has the firmware and nothing that starts', () => {
    const o = usbOrder(tables(), sectors, rangesOf(REGIONS.tspi4m!));
    expect(o.interim.map((r) => [r.lba, r.source.size])).toEqual(o.tables.map((r) => [r.lba, r.source.size]));
    const t = parsePrimaryGpt(o.interim.find((r) => r.lba === 0)!.source.read(0, 34 * S));
    expect(t.partitions.map((p) => [p.index, p.name, p.firstLba, p.lastLba])).toEqual([[1, 'firmware', 64, 18431]]);
    expect(t.mbr[510]).toBe(0x55);
  });
  it('is empty where the firmware goes too', () => {
    const o = usbOrder(tables(), sectors, rangesOf(REGIONS.tspi4m!), true);
    expect(o.interim.every((r) => r.source.read(0, r.source.size).every((x) => x === 0))).toBe(true);
  });
  // The power goes at every single write: the old table and the new one are never there with a system that is not complete.
  it('stands on the disk whenever the write breaks off', async () => {
    const plan = () => [region(20480, 3000, 7, 'ESP'), region(30720, 5000, 8, 'Windows'), ...tables()];
    const whole = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    expect((await run({ disks: () => [whole], regions: plan() })).r.ok).toBe(true);
    for (let at = 1; at <= whole.writes; at++) {
      const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
      d.data.set(gpt.primary, 0); // the old system
      d.onWrite = (n) => { if (n === at) d.present = false; };
      const { r } = await run({ disks: () => [d], regions: plan() });
      expect(r).toMatchObject({ ok: false, partly: true });
      const names = parsePrimaryGpt(d.data.subarray(0, 34 * S)).partitions.map((p) => p.name);
      const untouched = d.data.subarray(20480 * S, 40000 * S).every((x) => x === 0);
      const complete = d.data[20480 * S] === 7 && d.data[35719 * S] === 8;
      if (names.length > 1) expect(untouched || complete).toBe(true);
      else expect(names).toEqual(['firmware']);
    }
  });
});

describe('the fallback table', () => {
  it('never goes back to USB once the boot region was touched', () => {
    for (const c of Object.keys(FALLBACK) as Cause[]) {
      expect(nextStep(c, 1, true)).toBe('maskrom');
      expect(nextStep(c, FALLBACK[c].tries, false)).toBe('maskrom');
    }
  });
});

// --- the whole way: worker side, port, main process side, pretend helper and board -----------------

const plan = () => [region(20000, 5000, 7, 'Windows'), region(40000, 9, 8, 'more'), region(0, 34, 1, 'table'), region(BYTES / S - 33, 33, 2, 'backup table')];

/** One helper serves whichever disk it is asked to open, as on Linux and Windows. */
function both(disks: FakeDisk[]) {
  let h = disks[0].helper();
  return { close: () => {}, ask: (q: Uint8Array) => { if (q[0] === DISK_OP.open) h = disks['xyz'.indexOf(decodeOpen(q).device.slice(-1))].helper(); return h.ask(q); } };
}

interface Setup { tryAgain?: (why: string) => Promise<boolean>; disks: () => FakeDisk[]; deps?: Partial<DiskDeps>; request?: { wholeDisk: boolean }; regions?: Region[]; slow?: number }
async function run(o: Setup): Promise<{ r: FlowResult; told: string[]; log: string[] }> {
  const told: string[] = [];
  const log: string[] = [];
  let toMain: (m: ToMain) => void = () => {};
  const port = { onmessage: null as ((e: MessageEvent) => void) | null, postMessage: (m: unknown) => { queueMicrotask(() => toMain(structuredClone(m) as ToMain)); } };
  let clock = 0;
  serveUsbDisk({
    post: (m: FromMain) => { const c = structuredClone(m); queueMicrotask(() => port.onmessage?.({ data: c } as MessageEvent)); },
    onMessage: (cb) => { toMain = cb; },
    onClose: () => {},
  }, {
    drives: async () => o.disks().filter((d) => d.present && !d.ended).map((d, i) => d.drive(`/dev/sd${'xyz'[i]}`)) as never,
    helper: async (device) => (o.disks().length === 1 ? o.disks()[0].helper() : both(o.disks())),
    platform: 'linux', sleep: async (ms) => { clock += ms; }, now: () => clock,
    ...o.deps,
  });
  const { open } = openOver(port, (l) => log.push(l), (k) => told.push(k));
  let t = 0;
  const r = await writeOverUsb({
    request: { token: TOKEN, boardId: 'tspi4m', storage: 'emmc', wholeDisk: false, ...o.request },
    diskBytes: BYTES, regions: o.regions ?? plan(), boot: REGIONS.tspi4m!,
  }, { open, log: (l) => log.push(l), tell: (k) => told.push(k), ...(o.tryAgain ? { tryAgain: o.tryAgain } : {}), hooks: { stage: () => {}, progress: () => {}, log: (l) => log.push(l), now: () => { t += o.slow ?? 1; return t; } } });
  return { r, told, log };
}

describe('writing over USB', () => {
  it('writes, compares and restarts the board', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const { r, told } = await run({ disks: () => [d] });
    expect(r.ok).toBe(true);
    expect(d.ended).toBe('restart');
    expect([d.data[20000 * S], d.data[25000 * S - 1], d.data[25000 * S], d.data[0], d.data[BYTES - 1]]).toEqual([7, 7, 0, 1, 2]);
    // The tables go first as the interim ones, and last as the real ones: flushed before and after the rest.
    expect([d.order.slice(0, 2), d.order.slice(-2)]).toEqual([[0, BYTES - 33 * S], [0, BYTES - 33 * S]]);
    expect(d.order.filter((x) => x === 0).length).toBe(2);
    expect(d.flushes).toEqual([2, d.order.length - 2, d.order.length]);
    expect(told).toEqual(['usb.wait', 'usb.rights']);
  });
  it('writes to the board of the session only, with another one next to it', async () => {
    const other = new FakeDisk({ board: 'tspi4m', bytes: BYTES, token: new Uint8Array(16).fill(9) });
    const mine = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const { r } = await run({ disks: () => [other, mine] });
    expect(r.ok).toBe(true);
    expect([other.writes, mine.writes > 0]).toEqual([0, true]);
  });
  it('an image with its own boot loader: the boot region goes last, after a flush', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, wholeDisk: true });
    const { r } = await run({ disks: () => [d], request: { wholeDisk: true }, regions: [region(0, 24000, 5, 'image')] });
    expect(r.ok).toBe(true);
    // The loader's place: zeroed by the very first write, on the storage before the next one, and written by the last.
    const loader = d.order.flatMap((at, k) => (at === 64 * S ? [k] : []));
    expect(loader).toEqual([0, d.order.length - 1]);
    expect(d.flushes).toEqual(expect.arrayContaining([1, d.order.length - 1, d.order.length]));
    const inBoot = (at: number) => at >= 34 * S && at < 18432 * S && at !== 2047 * S;
    const from = d.order.findIndex((at, k) => k > 0 && inBoot(at));
    // From there on only the boot region, the real table and the loader, with a flush before.
    expect(d.order.slice(from).filter((at) => !inBoot(at))).toEqual([0]);
    expect(d.order.at(-2)).toBe(0);
    expect(d.flushes).toContain(from);
    expect(d.data.subarray(0, 24000 * S).every((x) => x === 5)).toBe(true);
  });
  it('whenever such a write breaks off, the board starts nothing and comes up in MaskROM', async () => {
    const image = () => [region(0, 24000, 5, 'image')];
    const good = new FakeDisk({ board: 'tspi4m', bytes: BYTES, wholeDisk: true });
    expect((await run({ disks: () => [good], request: { wholeDisk: true }, regions: image() })).r.ok).toBe(true);
    for (let at = 1; at <= good.writes; at++) {
      const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, wholeDisk: true });
      d.data.fill(3); // the old system and its loader
      d.onWrite = (n) => { if (n === at) d.present = false; };
      const { r } = await run({ disks: () => [d], request: { wholeDisk: true }, regions: image() });
      expect(r).toMatchObject({ ok: false, boot: true, partly: true });
      const loader = d.data.subarray(64 * S, 72 * S);
      if (at === 1) expect(d.data.every((x) => x === 3)).toBe(true); // nothing was written: all as before
      else expect(loader.every((x) => x === 0), `write ${at}`).toBe(true);
    }
  });
  it('a lost cable gets its second try over USB for such an image too', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, wholeDisk: true });
    let lost = false;
    d.onWrite = (n) => { if (n === 3 && !lost) { lost = true; d.present = false; } };
    const { r, told } = await run({ disks: () => [d], request: { wholeDisk: true }, regions: [region(0, 24000, 5, 'image')], deps: { sleep: async () => { d.present = true; }, waitMs: 1e9 } });
    expect(r.ok).toBe(true);
    expect(told).toContain('usb.back.linkLost.again');
    expect(d.data.subarray(0, 24000 * S).every((x) => x === 5)).toBe(true);
  });
  it('a plan that writes protected regions without the flag never starts', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    await expect(run({ disks: () => [d], regions: [region(64, 10, 1)] })).rejects.toThrow(/protects/);
    expect(d.opens).toBe(0);
  });
  it('a USB 2 link that is fast enough is used, and said', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, link: 480 });
    const { r, told } = await run({ disks: () => [d] });
    expect(r.ok).toBe(true);
    expect(told).toContain('usb.usb2');
  });
});

describe('back to MaskROM', () => {
  const failed = (r: FlowResult) => { if (r.ok) throw new Error('it worked'); return r; };

  it('no disk appears: asks once to look at the cable, then MaskROM', async () => {
    const { r, told } = await run({ disks: () => [] });
    expect(failed(r)).toMatchObject({ cause: 'no-disk', partly: false, boot: false, ended: false });
    expect(told).toEqual(['usb.wait', 'usb.back.noDisk.again']);
  });
  it('in a virtual machine: says that a new device has to be handed over, each time', async () => {
    const { told } = await run({ disks: () => [], deps: { virtual: async () => true } });
    expect(told).toEqual(['usb.wait.vm', 'usb.back.noDisk.again', 'usb.wait.vm']);
    for (const name of ['Parallels International GmbH.\nParallels ARM Virtual Machine', 'VMware, Inc.', 'QEMU', 'SystemProductName    REG_SZ    Virtual Machine']) expect(namesVirtualMachine(name)).toBe(true);
    for (const name of ['LENOVO\n21HMCTO1WW', 'ASUSTeK COMPUTER INC.', '']) expect(namesVirtualMachine(name)).toBe(false);
  });
  it('a Linux gadget with the USB ID, the size and even the name of the board: not even looked at', async () => {
    const mine = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const gadget = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const usb = (more = {}) => ({ id: '1d6b:0104', maker: 'Rockchip', product: 'USB Disk eMMC', serial: `35880001${'0'.repeat(16)}101112131415161718191A1B1C1D1E1F`, ...more });
    const foreign = usb({ maker: 'Linux 6.1.99 with dwc3-gadget', product: 'Multifunction Composite Gadget', serial: '0123456789' });
    const who = async () => ({ '/dev/sdx': foreign, '/dev/sdy': usb() });
    const { r } = await run({ disks: () => [gadget, mine], deps: { identities: who } });
    expect(r.ok).toBe(true);
    expect([gadget.opens, gadget.writes]).toEqual([0, 0]);
    const alone = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    expect(failed((await run({ disks: () => [alone], deps: { identities: who } })).r).cause).toBe('no-disk');
    expect(alone.opens).toBe(0);
  });
  it('only a disk of the same size that is not the board: never written', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, token: new Uint8Array(16).fill(9) });
    const { r } = await run({ disks: () => [d] });
    expect(failed(r)).toMatchObject({ cause: 'wrong-disk', partly: false, ended: false });
    expect(d.writes).toBe(0);
  });
  it('a disk of the user with the size of the board\'s is not even looked at while the board may still come', async () => {
    const mine = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const asked: string[] = [];
    let polls = 0;
    const { r } = await run({ disks: () => [mine], deps: {
      platform: 'darwin',
      drives: async () => [{ ...mine.drive('/dev/disk4'), description: 'Backup SSD' }, ...(++polls > 20 && !mine.ended ? [mine.drive('/dev/disk5')] : [])] as never,
      helper: async (device) => { asked.push(device); return mine.helper(); },
    } });
    expect(r.ok).toBe(true);
    expect(asked).toEqual(['/dev/disk5']);
  });
  it('only such a disk, and no board: the board did not appear, look at the cable', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, token: new Uint8Array(16).fill(9) });
    const { r, told } = await run({ disks: () => [d], deps: { drives: async () => [{ ...d.drive('/dev/sdx'), description: 'Backup SSD' }] as never } });
    expect(failed(r).cause).toBe('no-disk');
    expect(told).toContain('usb.back.noDisk.again');
    expect(d.writes).toBe(0);
  });
  it('another board with the right token is refused too', async () => {
    const d = new FakeDisk({ board: 'tspi3m', bytes: BYTES });
    expect(failed((await run({ disks: () => [d] })).r).cause).toBe('wrong-disk');
    expect(d.writes).toBe(0);
  });
  it('no administrator rights: MaskROM at once, without a second question', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    let asked = 0;
    const { r, told } = await run({ disks: () => [d], deps: { helper: async () => { asked++; throw new NoRights('User did not grant permission.'); } } });
    expect(failed(r).cause).toBe('no-rights');
    expect([asked, told.filter((x) => x === 'usb.rights').length, d.writes]).toEqual([1, 1, 0]);
  });
  // 2026-12-24, a TaishanPi 3M: seven password windows, each with the right password.
  it('a helper that ends at once after the password: one question, then MaskROM', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    let asked = 0;
    const { r, log } = await run({ disks: () => [d], deps: { helper: async () => { asked++; throw new Error('the disk helper ended at once'); } } });
    expect(failed(r)).toMatchObject({ cause: 'no-helper', partly: false, boot: false });
    expect([asked, d.writes]).toEqual([1, 0]);
    expect(log.join('\n')).toMatch(/the disk helper ended at once/);
  });
  it('a helper that did not start: the person says "Try again", is asked for the rights once more, and it goes on over USB', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    let asked = 0;
    const why: string[] = [];
    const { r } = await run({ disks: () => [d], tryAgain: async (x) => { why.push(x); return why.length < 3; }, deps: { helper: async () => { if (++asked < 3) throw new Error('options.env must not be empty if provided.'); return d.helper(); } } });
    expect(why).toEqual(['options.env must not be empty if provided.', 'options.env must not be empty if provided.']);
    expect([asked, r.ok]).toEqual([3, true]);
  });
  it('and with "Use MaskROM" nothing more is asked', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    let asked = 0;
    const { r } = await run({ disks: () => [d], tryAgain: async () => false, deps: { helper: async () => { asked++; throw new Error('no'); } } });
    expect([asked, failed(r).cause, d.writes]).toEqual([1, 'no-helper', 0]);
  });
  it('a helper that dies at any request: never a second question', async () => {
    for (const op of [DISK_OP.open, DISK_OP.write, DISK_OP.read, DISK_OP.flush]) {
      const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
      let asked = 0;
      const { r } = await run({ disks: () => [d], deps: { helper: async () => { asked++; const h = d.helper(); let dead = false;
        return { ...h, ask: async (q) => { dead ||= q[0] === op; if (dead) throw new Error('the disk helper is gone'); return h.ask(q); } }; } } });
      // What failed first is said, not that there is no helper for a second try.
      expect(failed(r).cause, String.fromCharCode(op)).toBe(op === DISK_OP.open ? 'no-helper' : 'bad-write');
      expect(asked, String.fromCharCode(op)).toBe(1);
    }
  });
  it('a disk that the helper cannot open: the same helper tries again, and the reason is kept', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    let asked = 0;
    const { r } = await run({ disks: () => [d], deps: { helper: async () => { asked++; return { close: () => {}, ask: async () => fail('open: target is busy', 16) }; } } });
    expect(failed(r)).toMatchObject({ cause: 'no-helper', detail: expect.stringContaining('target is busy') });
    expect(asked).toBe(1);
  });
  it('the cable is pulled and does not come back: a half-written disk', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    d.onWrite = (n) => { if (n === 2) d.present = false; };
    const { r } = await run({ disks: () => [d] });
    expect(failed(r)).toMatchObject({ cause: 'no-disk', partly: true, boot: false, ended: false });
  });
  it('the cable is pulled and put back: everything is written again', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    let lost = false;
    d.onWrite = (n) => { if (n === 4 && !lost) { lost = true; d.present = false; } };
    const { r, told } = await run({ disks: () => [d], deps: { sleep: async () => { d.present = true; }, waitMs: 1e9 } });
    expect(r.ok).toBe(true);
    expect(told).toContain('usb.back.linkLost.again');
    expect(d.order.filter((x) => x === 20000 * S).length).toBe(2);
  });
  it('the same in a virtual machine: the lost connection is said before the machine is', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    let lost = false;
    d.onWrite = (n) => { if (n === 4 && !lost) { lost = true; d.present = false; } };
    const { r, told } = await run({ disks: () => [d], deps: { virtual: async () => true, sleep: async () => { d.present = true; }, waitMs: 1e9 } });
    expect(r.ok).toBe(true);
    // The page keeps the second and puts the third under it: usb-lost.test.ts goes on from here.
    expect(told.filter((x) => x !== 'usb.rights')).toEqual(['usb.wait.vm', 'usb.back.linkLost.again', 'usb.wait.vm']);
  });
  it('writes that fail twice: the board is sent to MaskROM, no hand needed', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const { fail: no } = await import('../src/rockusb/frames');
    d.onWrite = (_n, at) => (at === 0 ? no('write', 1117) : undefined);
    const { r } = await run({ disks: () => [d] });
    expect(failed(r)).toMatchObject({ cause: 'bad-write', partly: true, ended: true });
    expect(d.ended).toBe('maskrom');
  });
  it('a comparison that fails counts as a bad write', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const h = d.helper.bind(d);
    d.helper = () => { const x = h(); return { ...x, ask: async (q) => { const a = await x.ask(q); if (q[0] === DISK_OP.read) a[5] ^= 1; return a; } }; };
    const { r, log } = await run({ disks: () => [d] });
    expect(failed(r)).toMatchObject({ cause: 'bad-write', ended: true });
    expect(log.join('\n')).toMatch(/does not read back as written/);
  });
  it('after the boot region was touched there is no second try over USB', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, wholeDisk: true });
    d.onWrite = (_n, at) => { if (at === 2048 * S) d.present = false; };
    const { r, told } = await run({ disks: () => [d], request: { wholeDisk: true }, regions: [region(0, 24000, 5)] });
    expect(failed(r)).toMatchObject({ cause: 'link-lost', boot: true, partly: true });
    expect(told.some((x) => x.endsWith('.again'))).toBe(false);
  });
  it('a boot region that does not compare: the loader is not written, so the board ends in MaskROM', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, wholeDisk: true });
    const h = d.helper.bind(d);
    d.helper = () => { const x = h(); return { ...x, ask: async (q) => { const a = await x.ask(q); if (q[0] === DISK_OP.read) a[5] ^= 1; return a; } }; };
    const { r } = await run({ disks: () => [d], request: { wholeDisk: true }, regions: [region(0, 24000, 5)] });
    expect(failed(r)).toMatchObject({ cause: 'bad-write', boot: true, ended: true });
    expect(d.data.subarray(64 * S, 72 * S).every((x) => x === 0)).toBe(true);
  });
  it('USB 2 slower than MaskROM: nothing is written, the board goes to MaskROM by itself', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, link: 480 });
    const { r } = await run({ disks: () => [d], slow: ((32 * MIB) / MASKROM_SPEED) * 1000 * 2 });
    expect(failed(r)).toMatchObject({ cause: 'slow-link', partly: false, ended: true });
    expect(d.writes).toBe(0);
  });
  it('a firmware that protects more than its card says is not written around', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES, protect: [{ start: 34 * S, end: 30000 * S }] });
    expect(failed((await run({ disks: () => [d] })).r)).toMatchObject({ cause: 'no-mode', ended: true });
    expect(d.writes).toBe(0);
  });
  it('a helper that hangs is given up', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const h = d.helper.bind(d);
    d.helper = () => { const x = h(); return { ...x, ask: (q) => (q[0] === DISK_OP.write ? new Promise(() => {}) : x.ask(q)) }; };
    // The write failed once; for the second try the rights would have to be asked for again, so MaskROM comes instead, and says what failed first.
    expect(failed((await run({ disks: () => [d], deps: { answerMs: 20 } })).r).cause).toBe('bad-write');
  });
});

describe('a job that is stopped', () => {
  /** One port as the worker has it: an open or a look first, then `close` as when the worker is ended. */
  async function session(first: object, d: FakeDisk, ask?: (h: ReturnType<FakeDisk['helper']>) => ReturnType<FakeDisk['helper']>) {
    const got: FromMain[] = [];
    let send: (m: ToMain) => void = () => {};
    let close = () => {};
    let closed = 0;
    let asked = 0;
    serveUsbDisk({ post: (m) => got.push(m), onMessage: (cb) => { send = cb; }, onClose: (cb) => { close = cb; } }, {
      drives: async () => (d.ended ? [] : [d.drive('/dev/sdx')]) as never, platform: 'linux', sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
      helper: async () => { asked++; const h = d.helper(); const x = ask?.(h) ?? h; return { ...x, close: () => { closed++; x.close(); } }; } });
    send(first as ToMain);
    for (let i = 0; i < 200 && !got.some((m) => 'opened' in m || 'failed' in m); i++) await new Promise((r) => setTimeout(r, 5));
    return { got, send: (m: ToMain) => send(m), close: () => close(), closed: () => closed, asked: () => asked };
  }
  const wait = () => new Promise((r) => setTimeout(r, 400));
  const openIt = { open: { token: TOKEN, boardId: 'tspi4m', wholeDisk: false, bytes: BYTES, again: false } };
  it('sends the board into MaskROM with the rights it has, then lets the helper go', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const s = await session(openIt, d);
    s.close();
    await wait();
    expect([d.ended, s.asked(), s.closed()]).toEqual(['maskrom', 1, 1]);
  });
  it('in the middle of a write: after its answer', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    const order: number[] = [];
    const s = await session(openIt, d, (h) => ({ ...h, ask: async (q) => { if (q[0] === DISK_OP.write) await new Promise((r) => setTimeout(r, 100)); const a = await h.ask(q); order.push(q[0]); return a; } }));
    const w = new Uint8Array(9 + 512);
    w[0] = DISK_OP.write;
    new DataView(w.buffer).setBigUint64(1, BigInt(20000 * S), true);
    s.send({ frame: w });
    s.close();
    await wait();
    expect(order.slice(-2)).toEqual([DISK_OP.write, DISK_OP.end]);
    expect(d.ended).toBe('maskrom');
  });
  it('leaves a session alone that the person started at the board', async () => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES });
    d.info = infoBlock({ board: 'tspi4m', bytes: BYTES, token: TOKEN, link: 5000, flags: 3 });
    const s = await session({ look: { boardId: 'tspi4m' } }, d, (h) => ({ ...h, ask: async (q) => (q[0] === DISK_OP.open ? Uint8Array.of(0, ...d.info.subarray(0, 512)) : h.ask(q)) }));
    s.close();
    await wait();
    expect([d.ended, s.closed()]).toEqual([null, 1]);
  });
  it('a board that still shows its disk is known, a stick is not one', async () => {
    const d = new FakeDisk({ board: 'tspi3m', bytes: BYTES });
    expect(await boardShowsDisk({ drives: async () => [d.drive('/dev/sdx')] as never })).toBe(true);
    expect(await boardShowsDisk({ drives: async () => [{ ...d.drive('/dev/sdx'), description: 'General USB DISK 3.0' }] as never })).toBe(false);
  });
});

describe('the privileged session (Linux)', () => {
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
  const size = 4 * MIB;
  const make = (where = tmpdir(), more: { flags?: number; blockSize?: number } = {}) => {
    const dir = mkdtempSync(join(where, 'usb-disk-test-'));
    dirs.push(dir);
    const path = join(dir, 'disk');
    const b = new Uint8Array(size);
    b.set(infoBlock({ board: 'tspi4m', bytes: size, flags: 11, link: 5000, token: TOKEN, protect: [{ start: 34 * S, end: 2047 * S }], ...more }), PLACE);
    writeFileSync(path, b);
    return path;
  };
  const session = (extra = 0, check?: { refuse: string }) => new DiskSession({
    check: async () => check ?? { bytes: size }, unmount: async () => {},
    open: (p, w) => openSync(p, extra | (w ? constants.O_RDWR : constants.O_RDONLY)),
  });
  const ask = (device: string, o = {}) => encodeOpen({ device, bytes: size, board: BOARD_IDS.tspi4m, token: TOKEN, wholeDisk: false, ...o });

  it('the open request survives the way', () => {
    const o = { device: '\\\\.\\PhysicalDrive12', bytes: 123456789012, board: 0x35880001, token: TOKEN, wholeDisk: true };
    expect(decodeOpen(encodeOpen(o))).toEqual(o);
  });
  it('opens, writes, reads, refuses what is protected, and ends', async () => {
    const path = make();
    const s = session();
    const answer = await s.handle(ask(path));
    expect(openedInfo(answer).boardId).toBe(BOARD_IDS.tspi4m);
    const d = diskOver((r) => s.handle(r));
    const data = new Uint8Array(MIB).fill(3);
    await d.write(2 * MIB, data);
    expect(hex(await d.read(2 * MIB, MIB))).toBe(hex(data));
    await d.flush();
    await expect(d.write(PLACE, new Uint8Array(4096))).rejects.toThrow(/protects/);
    await expect(d.write(33 * S, new Uint8Array(1024))).rejects.toThrow(/protects/);
    await expect(d.write(size - S, new Uint8Array(1024))).rejects.toThrow(/past the end/);
    await expect(d.write(5, new Uint8Array(512))).rejects.toThrow(/whole sectors/);
    await d.end('maskrom');
    expect(hex(readFileSync(path).subarray(PLACE, PLACE + 4096))).toBe(hex(commandBlock('maskrom', TOKEN)));
    s.close();
    await expect(d.write(2 * MIB, data)).rejects.toThrow(/no disk is open/);
  });
  it.each([
    ['another token', {}, { token: new Uint8Array(16).fill(1) }],
    ['an empty token', {}, { token: new Uint8Array(16) }],
    ['another board', {}, { board: BOARD_IDS.tspi3m }],
    ['another size', {}, { bytes: size + 512 }],
    ['a whole disk session that was not asked for', { flags: 15 }, {}],
    ['a read-only session', { flags: 9 }, {}],
    ['4096-byte blocks', { blockSize: 4096 }, {}],
  ])('refuses %s', async (_n, disk, o) => {
    const s = session();
    const a = await s.handle(ask(make(tmpdir(), disk), o));
    expect(a[0]).toBe(1);
    expect((await s.handle(Uint8Array.of(DISK_OP.flush)))[0]).toBe(1);
  });
  it('refuses a disk of this computer although it proves itself', async () => {
    const a = await session(0, { refuse: 'a system disk' }).handle(ask(make()));
    expect(new TextDecoder().decode(a)).toMatch(/a disk this computer runs from/);
  });
  // Past the kernel's cache, as on a real disk; /tmp may be a file system without O_DIRECT.
  it.runIf(process.platform === 'linux')('works with O_DIRECT', async () => {
    const path = make(process.cwd());
    const s = session(constants.O_DIRECT);
    openedInfo(await s.handle(ask(path)));
    const d = diskOver((r) => s.handle(r));
    const data = Uint8Array.from({ length: 1536 }, (_x, i) => i & 255);
    await d.write(3 * MIB + 512, data);
    expect(hex(await d.read(3 * MIB + 512, 1536))).toBe(hex(data));
    s.close();
  });
});
