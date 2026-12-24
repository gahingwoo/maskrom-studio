// A MaskROM job written through USB disk mode (woa/usb-job.ts): what goes
// over MaskROM, the request, the fall back within the same session, and a
// disk the board shows already. The MaskROM side is the pretend board of
// fake-rockusb.ts, the USB side the one of fake-usb-disk.ts.

import { describe, expect, it } from 'vitest';
import { FakeRockusb } from './fake-rockusb';
import { card, FakeDisk, infoBlock, S, TOKEN } from './fake-usb-disk';
import { syntheticLoader } from './synthetic-loader';
import { createRockusbRunner } from '../src/rockusb/runner';
import { HelperTransport } from '../src/rockusb/transport';
import { PLACE, requestBlock } from '../src/usbdisk/contract';
import { UsbFailure } from '../src/usbdisk/fallback';
import { diskOver, encodeOpen, openedInfo } from '../src/usbdisk/frames';
import { BOARD_IDS } from '../src/usbdisk/contract';
import { woaBoard } from '../src/woa/boards';
import { bytesSource } from '../src/woa/pieces';
import { writeRegions, type RegionHooks, type RegionJob } from '../src/woa/maskrom-regions';
import type { Region } from '../src/woa/stage-layout';
import { sameBoardOnly, withoutRequest, writeThroughUsb, writeToShownDisk, type UsbHooks } from '../src/woa/usb-job';

const BYTES = 40 << 20;
const board = woaBoard('tspi4m')!;
const region = (lba: number, sectors: number, fill: number): Region => ({ lba, source: bytesSource(new Uint8Array(sectors * S).fill(fill)), label: `r${lba}` });
const table = () => { const t = new Uint8Array(34 * S).fill(1); return { lba: 0, source: bytesSource(t), label: 'table' }; };
const PLAN = () => [region(64, 1000, 6), region(2048, 3000, 7), region(20000, 5000, 8), table()];

function setup(o: { stored: boolean; image?: Uint8Array | null; wholeDisk?: boolean; noDisk?: boolean; code?: string; sameCode?: boolean; plan?: Region[]; shows?: { storage?: number; protect?: [] } }) {
  const mask = new FakeRockusb({ pid: 0x350b, storages: { 1: BYTES } });
  const store = mask.stores.get(1)!;
  const CARD = card('tspi4m', 2048 * S, new Uint8Array(4096));
  if (o.stored) store.write(60 * S, CARD);
  const log: string[] = [];
  const told: string[] = [];
  const stages: string[] = [];
  const runner = createRockusbRunner(new HelperTransport(mask.exchange), { log: (l) => log.push(l), sleep: async () => {}, pid: 0x350b });
  const usb = new FakeDisk({ board: 'tspi4m', bytes: BYTES, wholeDisk: o.wholeDisk ?? false });
  if (o.shows) usb.info = infoBlock({ board: 'tspi4m', bytes: BYTES, token: TOKEN, link: 5000, flags: 3, ...o.shows });
  let request: Uint8Array | null = null;
  const u: UsbHooks = {
    open: async (r) => {
      if (o.noDisk) throw new UsbFailure('no-disk', 'none');
      // The board has restarted: it takes the request from the storage MaskROM wrote.
      request = store.read(PLACE, 4096);
      usb.data.set(store.read(0, BYTES));
      const h = usb.helper();
      const info = openedInfo(await h.ask(encodeOpen({ device: '/dev/sdz', bytes: r.bytes, board: BOARD_IDS.tspi4m, token: r.request.token, wholeDisk: r.request.wholeDisk })));
      return { disk: diskOver(h.ask), info, close: () => {} };
    },
    look: async () => ({ ...openedInfo(Uint8Array.of(0, ...usb.info.subarray(0, 512))), code: o.code ?? '123456' }),
    tell: (k) => told.push(k), sameCode: async () => o.sameCode ?? true, stage: (s) => stages.push(`usb-${s}`), progress: () => {},
  };
  let confirmed: unknown = null;
  const job: RegionJob = {
    loader: syntheticLoader(), readHead: true, spotCheck: true, resetAfter: true, afterLoaderMs: 0,
    plan: async (p) => ({ regions: o.plan ?? PLAN(), summary: { kind: 'x', capacity: p.capacity } }),
    confirm: async (s) => { confirmed = s; return true; },
  };
  const hooks: RegionHooks = { stage: (s) => stages.push(s), progress: () => {}, log: (l) => log.push(l), sleep: async () => {}, cancelled: () => false };
  const usbJob = { board, firmware: o.image ? bytesSource(o.image) : null, wholeDisk: o.wholeDisk ?? false, token: TOKEN, usb: u };
  return { mask, store, usb, log, told, stages, runner, job, hooks, usbJob, request: () => request, confirmed: () => confirmed };
}

describe('a job through USB disk mode', () => {
  it('writes the firmware and the request over MaskROM, the rest over USB', async () => {
    const t = setup({ stored: true });
    const r = await writeThroughUsb(t.runner, t.job, t.hooks, t.usbJob);
    expect(r).toMatchObject({ ok: true, capacity: BYTES, usb: { restarts: true } });
    expect(t.mask.resets).toBe(1);
    expect(Buffer.from(t.request()!)).toEqual(Buffer.from(requestBlock({ token: TOKEN, storage: 'emmc', wholeDisk: false }, card('tspi4m', 2048 * S, new Uint8Array(4096)))));
    // Over MaskROM: only the protected part.
    expect([t.store.read(64 * S, 1)[0], t.store.read(2048 * S, 1)[0], t.store.read(20000 * S, 1)[0], t.store.read(0, 1)[0]]).toEqual([6, 7, 0, 0]);
    // On the disk at the end: all of the plan.
    expect([t.usb.data[64 * S], t.usb.data[2048 * S], t.usb.data[20000 * S], t.usb.data[0]]).toEqual([6, 7, 8, 1]);
    expect(t.usb.order.at(-1)).toBe(0);
    expect(t.confirmed()).toMatchObject({ usb: true, capacity: BYTES });
    expect(t.stages).not.toContain('write');
    expect(t.stages.slice(-2)).toEqual(['usb-write', 'usb-check']);
  });
  it('takes the mode from the firmware that is written, not the one on the board', async () => {
    const image = new Uint8Array(2 << 20);
    const without = setup({ stored: true, image });
    expect(await writeThroughUsb(without.runner, without.job, without.hooks, without.usbJob)).toMatchObject({ ok: true });
    expect(without.usb.opens).toBe(0);
    image.set(card('tspi4m', 2048 * S, new Uint8Array(4096)), 60 * S);
    const withIt = setup({ stored: false, image });
    expect(await writeThroughUsb(withIt.runner, withIt.job, withIt.hooks, withIt.usbJob)).toMatchObject({ ok: true });
    expect(withIt.usb.ended).toBe('restart');
  });
  it('a firmware without the mode: everything over MaskROM in the same session', async () => {
    const t = setup({ stored: false });
    const r = await writeThroughUsb(t.runner, t.job, t.hooks, t.usbJob);
    expect(r.ok).toBe(true);
    expect(r.usb).toBeUndefined();
    expect(t.told).toEqual(['usb.back.noMode']);
    expect([64, 2048, 20000, 0].map((l) => t.store.read(l * S, 1)[0])).toEqual([6, 7, 8, 1]);
    expect(t.store.read(PLACE, 4096).every((x) => x === 0)).toBe(true);
    expect((r as { checks: { samples: number } }).checks.samples).toBeGreaterThan(0);
    expect(t.confirmed()).not.toHaveProperty('usb');
  });
  it('an image that replaces the firmware: only the request goes over MaskROM, the boot region last', async () => {
    const t = setup({ stored: true, wholeDisk: true, plan: [region(0, 24000, 5)] });
    expect((await writeThroughUsb(t.runner, t.job, t.hooks, t.usbJob)).ok).toBe(true);
    expect(t.request()!.slice(16, 20)).toEqual(Uint8Array.of(7, 0, 0, 0));
    expect(t.store.read(64 * S, 1)[0]).toBe(0);
    expect(t.usb.data.subarray(0, 24000 * S).every((x) => x === 5)).toBe(true);
    expect(t.usb.order.at(-1)).toBe(64 * S);
  });
  it('a job that is all firmware clears the request an earlier job left', async () => {
    const t = setup({ stored: true, plan: [region(64, 1000, 6)] });
    // With the firmware's card behind it, as the earlier job wrote it: the mode is there.
    t.store.write(PLACE, requestBlock({ token: TOKEN, storage: 'emmc', wholeDisk: false }, card('tspi4m', 2048 * S, new Uint8Array(4096))));
    const r = await writeThroughUsb(t.runner, t.job, t.hooks, t.usbJob);
    expect(r.ok).toBe(true);
    expect(t.told).toEqual([]);
    expect(t.usb.opens).toBe(0);
    expect(t.store.read(64 * S, 1)[0]).toBe(6);
    expect(new TextDecoder().decode(t.store.read(PLACE, 8))).not.toBe('USBDAUTO');
  });
  it('no disk: says why, and what the second write may take as confirmed', async () => {
    const t = setup({ stored: true, noDisk: true });
    const r = await writeThroughUsb(t.runner, t.job, t.hooks, t.usbJob);
    expect(r).toMatchObject({ ok: false, usb: { cause: 'no-disk', boot: false, ended: false, partly: false, capacity: BYTES } });
  });
  it('the user says no: nothing is written, no request is left', async () => {
    const t = setup({ stored: true });
    t.job.confirm = async () => false;
    expect((await writeThroughUsb(t.runner, t.job, t.hooks, t.usbJob)).ok).toBe(false);
    expect(t.mask.writes).toBe(0);
    expect(t.usb.opens).toBe(0);
  });
});

describe('the second write, over MaskROM', () => {
  const failed = async (t: ReturnType<typeof setup>) => {
    const r = await writeThroughUsb(t.runner, t.job, t.hooks, t.usbJob);
    if (r.ok || !r.usb || !('heads' in r.usb)) throw new Error('it worked');
    return r.usb;
  };
  const again = async (t: ReturnType<typeof setup>, c: { capacity: number; heads: string[] }) => {
    let asked = 0;
    const job = sameBoardOnly(withoutRequest({ ...t.job, confirm: async () => { asked++; return false; } }, t.hooks.log), c, t.hooks.log);
    return { r: await writeRegions(t.runner, job, t.hooks), asked: () => asked };
  };
  it('takes the confirmation for the same board, and clears the request nobody took', async () => {
    const t = setup({ stored: true, noDisk: true });
    t.store.write(0, new Uint8Array(34 * S).fill(9));
    const c = await failed(t);
    expect(new TextDecoder().decode(t.store.read(PLACE, 8))).toBe('USBDAUTO');
    const { r, asked } = await again(t, c);
    expect([r.ok, asked()]).toEqual([true, 0]);
    expect(t.store.read(PLACE, 2048).every((x) => x === 0)).toBe(true);
    expect(new TextDecoder().decode(t.store.read(PLACE + 2048, 8))).toBe('USBDINFO');
  });
  it('asks again when another board with the same chip and eMMC is there', async () => {
    const t = setup({ stored: true, noDisk: true });
    t.store.write(0, new Uint8Array(34 * S).fill(9));
    const c = await failed(t);
    const other = setup({ stored: true });
    other.store.write(0, new Uint8Array(34 * S).fill(4));
    const { r, asked } = await again(other, c);
    expect([r.ok, asked(), other.mask.writes]).toEqual([false, 1, 0]);
  });
  it('an empty eMMC is no sign of the same board', async () => {
    const c = await failed(setup({ stored: true, noDisk: true }));
    expect(c.heads).toEqual([]);
  });
});

describe('a disk the board shows already', () => {
  const plan = () => [region(20000, 5000, 8), table()];
  it('writes without MaskROM after the number was compared', async () => {
    const t = setup({ stored: true, plan: plan() });
    const r = await writeToShownDisk(t.job, t.hooks, t.usbJob);
    expect(r).toMatchObject({ ok: true, capacity: BYTES, usb: { restarts: true } });
    expect(t.usb.data[20000 * S]).toBe(8);
    expect(t.mask.requests.length).toBe(0);
  });
  it.each([
    ['another number', { sameCode: false }, /number on the board/],
    ['no number', { code: '' }, /number on the board/],
    ['a plan with firmware in it', { plan: PLAN() }, /needs MaskROM/],
    ['it also when the firmware protects nothing, as in every session from its menu', { plan: PLAN(), shows: { protect: [] as [] } }, /needs MaskROM/],
    ['the NVMe drive of the board', { shows: { storage: 3 } }, /another storage/],
  ])('refuses %s', async (_n, o, why) => {
    const t = setup({ stored: true, plan: plan(), ...o });
    const r = await writeToShownDisk(t.job, t.hooks, t.usbJob);
    expect(r.ok).toBe(false);
    expect((r as { reason: string }).reason).toMatch(why);
    expect(t.usb.writes).toBe(0);
  });
});
