// Skipping the check after a write (shared/verify.ts): never the first 32 MiB, and the job ends as it does after a
// whole check.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { facts, question, start, type Choices } from '../src/job';
import { readRegionsBack } from '../src/helper/board-write';
import type { HelperMessage } from '../src/helper/write-helper';
import { headSum, keepHead } from '../src/shared/head-sum';
import { checkOrder, cutAtHead, HEAD_BYTES, inHead } from '../src/shared/verify';
import { writeOverUsb } from '../src/usbdisk/flow';
import { diskOver } from '../src/usbdisk/frames';
import { parseInfo } from '../src/usbdisk/contract';
import { bytesSource } from '../src/woa/pieces';
import type { Region } from '../src/woa/stage-layout';
import { FakeDisk, infoBlock, TOKEN } from './fake-usb-disk';
import { world } from './one-core/worlds';

const S = 512, MIB = 1 << 20, HEAD = HEAD_BYTES / S;
const region = (lba: number, sectors: number, fill: number, label = `at ${lba}`): Region => ({ lba, source: bytesSource(new Uint8Array(sectors * S).fill(fill)), label });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('what cannot be skipped', () => {
  it('is cut off at 32 MiB and read back first', () => {
    const cut = cutAtHead([region(HEAD + 8, 4, 1), region(HEAD - 2, 6, 2), region(0, 34, 3), region(HEAD, 1, 4)]);
    expect(cut.map((r) => [r.lba, r.source.size / S])).toEqual([[HEAD + 8, 4], [HEAD - 2, 2], [HEAD, 4], [0, 34], [HEAD, 1]]);
    expect(checkOrder(cut).map((r) => r.lba)).toEqual([HEAD - 2, 0, HEAD + 8, HEAD, HEAD]);
    expect(cut.filter(inHead).every((r) => r.lba * S + r.source.size <= HEAD_BYTES)).toBe(true);
  });
  it('is known by its sum while it goes by, also when the first block is written last', async () => {
    const data = new Uint8Array(HEAD_BYTES + MIB).map((_x, i) => i * 7), sum = headSum(data.length);
    expect([sum.add(data.subarray(0, 100), 0), sum.sum]).toEqual([null, null]);
    expect(sum.add(data.subarray(100), 100)).toBe(sha(data.subarray(0, HEAD_BYTES)));
    const dest = { write: async () => {} } as Parameters<typeof keepHead>[0], head = keepHead(dest, data.length), b = Buffer.from(data);
    for (let at = MIB; at < data.length; at += MIB) await dest.write(b, at, MIB, at);
    expect(head()).toBeNull();
    await dest.write(b, 0, MIB, 0);
    expect(head()).toBe(sha(data.subarray(0, HEAD_BYTES)));
  });
});

describe('a card or drive of this computer', () => {
  const regions = cutAtHead([region(HEAD - 8, 4096 * 5, 1, 'system'), region(0, 34, 2, 'table')]);
  const run = async (skip: { on: boolean }, spoil = -1, onSkippable = () => {}) => {
    const disk = Buffer.alloc(HEAD_BYTES + 16 * MIB);
    for (const r of regions) Buffer.from(r.source.read(0, r.source.size)).copy(disk, r.lba * S);
    if (spoil >= 0) disk[spoil] ^= 1;
    const seen: HelperMessage[] = [];
    const end = await readRegionsBack(regions, new Map(regions.map((r) => [r, sha(r.source.read(0, r.source.size))])), async (at, n) => disk.subarray(at, at + n),
      (m) => { seen.push(m); if ('skippable' in m) onSkippable(); }, skip);
    return { end, seen: seen as Array<{ bytes: number; skippable?: true }> };
  };
  it('is checked whole when nobody skips', async () => {
    const r = await run({ on: false });
    expect(r.end).toBeNull();
    expect(r.seen.at(-1)!.bytes).toBe(regions.reduce((n, x) => n + x.source.size, 0));
  });
  it('offers it only after the first 32 MiB, and stops at once', async () => {
    const skip = { on: false }, r = await run(skip, -1, () => { skip.on = true; });
    expect(r.end).toBe('skipped');
    expect(r.seen.filter((m) => m.skippable)).toHaveLength(1);
    expect(r.seen.findIndex((m) => m.skippable)).toBe(2);
  });
  it('with the setting off still compares the first 32 MiB, and finds an error there', async () => {
    expect((await run({ on: true })).end).toBe('skipped');
    expect((await run({ on: true }, 5)).end).toEqual({ wrong: 'table does not read back as written (sector 0).' });
    expect((await run({ on: true }, HEAD_BYTES + 5)).end).toBe('skipped');
    expect((await run({ on: false }, HEAD_BYTES + 5)).end).toEqual({ wrong: `system does not read back as written (sector ${HEAD}).` });
  });
});

describe('the board as a USB disk', () => {
  const BYTES = 64 * MIB;
  const run = async (o: { skip: boolean; click?: boolean; spoil?: number }) => {
    const d = new FakeDisk({ board: 'tspi4m', bytes: BYTES }), log: string[] = [], offered: number[] = [], skip = { on: o.skip };
    d.onWrite = (_n, at) => { if (o.spoil !== undefined && at <= o.spoil) queueMicrotask(() => { d.data[o.spoil!] ^= 1; }); return undefined; };
    const helper = d.helper();
    const r = await writeOverUsb({ request: { token: TOKEN, boardId: 'tspi4m', storage: 'emmc', wholeDisk: false }, diskBytes: BYTES, boot: [{ start: 34 * S, end: 18432 * S }],
      regions: [region(20000, 100000 - 20000, 7, 'Windows'), region(0, 34, 1, 'table'), region(BYTES / S - 33, 33, 2, 'backup table')] }, {
      open: async () => { const disk = diskOver(helper); await helper.ask(new Uint8Array([0])).catch(() => {}); return { disk: { ...disk, write: (at, x) => { d.data.set(x, at); d.onWrite?.(0, at); d.order.push(at); return Promise.resolve(); },
        read: async (at, n) => d.data.slice(at, at + n), flush: async () => {}, end: async (w) => { d.ended = w; } } as never, info: parseInfo(infoBlock({ board: 'tspi4m', bytes: BYTES, token: TOKEN, link: 5000, flags: 11, protect: [{ start: 34 * S, end: 18432 * S }] }))!, close: () => {} }; },
      log: (l) => log.push(l), tell: () => {}, hooks: { stage: () => {}, log: (l) => log.push(l), skip, progress: (done, _total, may) => { if (may) { offered.push(done); if (o.click) skip.on = true; } } },
    });
    return { r, d, log: log.join('\n'), offered };
  };
  it('restarts after a skip as after a whole check, with the real tables on it', async () => {
    const { r, d, log, offered } = await run({ skip: false, click: true });
    expect(r).toMatchObject({ ok: true, skipped: true, restarts: true });
    expect(d.ended).toBe('restart');
    expect([d.data[0], d.data[BYTES - 1]]).toEqual([1, 2]);
    // The part of "Windows" before the 32 MiB was read whole before the button came.
    expect(offered[0]).toBeGreaterThan(HEAD_BYTES - 20000 * S);
    expect(offered).toHaveLength(1);
    expect(log).toMatch(/Check skipped: \d+ of \d+ bytes were read back/);
  });
  it('without a skip everything is read back', async () => {
    const { r, log, offered } = await run({ skip: false });
    expect(r).toMatchObject({ ok: true, skipped: false });
    expect(offered.length).toBeGreaterThan(1);
    expect(log).toMatch(/All \d+ bytes read back and equal/);
  });
  it('an error in the first 32 MiB is reported with the setting off too', async () => {
    expect((await run({ skip: true, spoil: 25000 * S })).r).toMatchObject({ ok: false, cause: 'bad-write' });
  });
});

describe('what is said before Start', () => {
  const c = (more: Partial<Choices>): Choices => ({ ...start('advanced'), board: 'tspi3m', task: 'armbian', armbianTo: 'drive', armbianBoot: 'replace', drive: '/dev/sdy', ...more });
  const said = (x: Choices, checkWrites?: boolean) => { const w = { ...world('usual', 'tspi3m'), ...(checkWrites === undefined ? {} : { checkWrites }) }; return JSON.stringify(question(x, w, facts(x, w))!.more); };
  it('names the short check when the setting or --no-check asks for it', () => {
    expect(said(c({}))).toContain('cf.checked.full');
    expect(said(c({}), false)).toContain('cf.checked.skip');
    expect(said(c({ skipCheck: true }))).toContain('cf.checked.skip');
  });
  it('changes nothing for a job that goes over MaskROM only: it checks the start and samples anyway', () => {
    const w = { ...world('usual', 'cm5io'), checkWrites: false }, x = { ...start('advanced'), board: 'cm5io' as const, task: 'uefi' as const };
    expect(facts(x, w).skipRest).toBe(false);
  });
  it('can be switched off by the catalog', () => {
    const w0 = world('usual', 'tspi3m'), w = { ...w0, checkWrites: false, releases: { ...w0.releases!, gate: { ...w0.releases!.gate, rules: [{ feature: 'skip-check' as const, boards: null, platforms: null, on: false, reason: null, max: null }] } } };
    expect(facts(c({}), w)).toMatchObject({ maySkip: false, skipRest: false });
  });
});
