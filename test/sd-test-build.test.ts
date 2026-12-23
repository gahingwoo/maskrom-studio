// The test build that writes the SD card in the board's slot: the eMMC gets
// the request and nothing else, whatever happens.
import { describe, expect, it } from 'vitest';
import { FakeRockusb } from './fake-rockusb';
import { card, FakeDisk, S, TOKEN } from './fake-usb-disk';
import { syntheticLoader } from './synthetic-loader';
import { createRockusbRunner } from '../src/rockusb/runner';
import { HelperTransport } from '../src/rockusb/transport';
import { BOARD_IDS, PLACE, requestBlock } from '../src/usbdisk/contract';
import { diskOver, encodeOpen, openedInfo } from '../src/usbdisk/frames';
import { crc32 } from '../src/woa/gpt';
import { woaBoard } from '../src/woa/boards';
import { bytesSource } from '../src/woa/pieces';
import { planWhole } from '../src/woa/restore-plan';
import type { RegionHooks, RegionJob } from '../src/woa/maskrom-regions';
import { maskromUnwritten, onlyTheRequest, writeToCard, type UsbHooks } from '../src/woa/usb-job';

const EMMC = 40 << 20, CARD = 24 << 20;
const image = Uint8Array.from({ length: 12 << 20 }, (_x, i) => (i * 7 + (i >> 12)) & 255);

function setup(o: { storage?: number; card?: boolean } = {}) {
  const mask = new FakeRockusb({ pid: 0x350b, storages: { 1: EMMC } });
  const store = mask.stores.get(1)!;
  store.write(0, new Uint8Array(EMMC / 4).fill(0x5a));
  const CARD_BLOCK = card('tspi4m', 2048 * S, new Uint8Array(4096).fill(0x5a));
  store.write(PLACE, new Uint8Array(4096));
  if (o.card !== false) store.write(60 * S, CARD_BLOCK);
  const before = store.read(0, EMMC).slice();
  const sd = new FakeDisk({ board: 'tspi4m', bytes: CARD, wholeDisk: true });
  const v = new DataView(sd.info.buffer);
  v.setUint32(24, o.storage ?? 2, true);
  v.setUint32(508, crc32(sd.info.subarray(0, 508)), true);
  const log: string[] = [];
  const plain = createRockusbRunner(new HelperTransport(mask.exchange), { log: (l) => log.push(l), sleep: async () => {}, pid: 0x350b });
  const usb: UsbHooks = {
    open: async (r) => {
      const h = sd.helper();
      const info = openedInfo(await h.ask(encodeOpen({ device: '/dev/sdz', bytes: r.bytes ?? CARD, board: BOARD_IDS.tspi4m, token: r.request.token, wholeDisk: r.request.wholeDisk })));
      return { disk: diskOver(h.ask), info, close: () => {} };
    },
    look: async () => { throw new Error('no'); }, tell: () => {}, sameCode: async () => false, stage: () => {}, progress: () => {},
  };
  let asked = 0;
  const job: RegionJob = { loader: syntheticLoader(), readHead: false, spotCheck: true, resetAfter: true, afterLoaderMs: 0,
    plan: async (p) => planWhole(bytesSource(image), 'image', p.capacity), confirm: async () => { asked++; return true; } };
  const hooks: RegionHooks = { stage: () => {}, progress: () => {}, log: (l) => log.push(l), sleep: async () => {}, cancelled: () => false };
  return { mask, store, before, sd, plain, runner: onlyTheRequest(plain), job, hooks, asked: () => asked, log,
    o: { board: woaBoard('tspi4m')!, firmware: null, wholeDisk: true, token: TOKEN, usb } };
}
const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));

describe('the SD card test build', () => {
  it('writes the card whole and leaves the eMMC but for the request', async () => {
    const t = setup();
    expect(await writeToCard(t.runner, t.job, t.hooks, t.o)).toMatchObject({ ok: true, capacity: CARD, usb: { restarts: true } });
    expect(t.asked()).toBe(1);
    expect(same(t.sd.data.subarray(0, image.length), image)).toBe(true);
    // The start of the loader is the last write but the end of the session.
    expect(t.sd.order.at(-1)).toBe(64 * S);
    const now = t.store.read(0, EMMC).slice();
    expect(same(now.subarray(PLACE, PLACE + 512), requestBlock({ token: TOKEN, storage: 'sd', wholeDisk: true }).subarray(0, 512))).toBe(true);
    now.set(new Uint8Array(512), PLACE);
    expect(same(now, t.before)).toBe(true);
  });
  it('writes nothing when the disk is not the card', async () => {
    const t = setup({ storage: 1 });
    expect(await writeToCard(t.runner, t.job, t.hooks, t.o)).toMatchObject({ ok: false, usb: { cause: 'wrong-disk' } });
    expect(t.sd.writes).toBe(0);
  });
  it('writes nothing at all when the firmware has no such mode', async () => {
    const t = setup({ card: false });
    expect(await writeToCard(t.runner, t.job, t.hooks, t.o)).toMatchObject({ ok: false });
    expect(same(t.store.read(0, EMMC), t.before)).toBe(true);
  });
  it('a failure over USB is reported for the way back, and MaskROM then writes nothing', async () => {
    const t = setup();
    t.sd.onWrite = (n) => { if (n === 4) t.sd.present = false; };
    expect(await writeToCard(t.runner, t.job, t.hooks, t.o)).toMatchObject({ ok: false, usb: { capacity: CARD } });
    const after = t.store.read(0, EMMC).slice();
    const r = await maskromUnwritten(t.runner, t.job, t.hooks);
    expect(r).toMatchObject({ ok: false, written: 0 });
    expect(r.ok ? '' : r.reason).toMatch(/^Test passed so far.*does not write the eMMC/);
    expect(same(t.store.read(0, EMMC), after)).toBe(true);
  });
  it('refuses every other write to the eMMC', async () => {
    const t = setup();
    await t.plain.run(['db', t.plain.writeFile('l', syntheticLoader())]);
    await t.plain.run(['rfi']);
    const wl = (lba: number, n: number) => t.runner.run(['wl', String(lba), t.runner.mountSource(bytesSource(new Uint8Array(n)))]);
    for (const [lba, n] of [[0, 4096], [64, 4096], [56, 8192], [56, 512], [2048, 512]]) await expect(wl(lba, n), `${lba} ${n}`).rejects.toThrow(/was not sent/);
    for (const c of ['gpt', 'ul', 'ef', 'cs']) await expect(t.runner.run([c, 'x'])).rejects.toThrow(/was not sent/);
    expect(same(t.store.read(0, EMMC), t.before)).toBe(true);
  });
});
