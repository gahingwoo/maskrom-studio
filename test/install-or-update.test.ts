// Simple mode's "Install or update the boot firmware": what the board holds
// decides between the update and a fresh install that asks first, and a read
// that failed is neither (src/woa/install-or-update.ts). Made-up images.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytesSource } from '../src/woa/pieces';
import { woaBoard, type BoardId } from '../src/woa/boards';
import { buildGpt } from '../src/woa/gpt';
import { checkInstalled, planFreshInstall } from '../src/woa/install-or-update';
import { MESSAGE_PATTERNS } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import type { Probe } from '../src/woa/maskrom-regions';
import { edk2Image, spiImage, store } from './edk2-fixture';
import { rk3588Image } from './rk3588-fixture';

const S = 512;
const MiB = 1 << 20;
const head = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'tspi3m-emmc-head.bin')));
const b = (id: BoardId) => woaBoard(id)!;

/** A board whose storage starts with `bytes` (zeroes after them); `bad`: sectors whose reads give this instead. */
function probe(bytes: Uint8Array, o: { spi?: boolean; bad?: (lba: number, n: number) => Uint8Array | null | undefined; noHead?: boolean } = {}) {
  const reads: number[] = [];
  const read: NonNullable<Probe['read']> = async (lba, n) => {
    reads.push(lba);
    const r = o.bad?.(lba, n);
    if (r !== undefined) return r;
    const out = new Uint8Array(n * S);
    out.set(bytes.subarray(lba * S, (lba + n) * S));
    return out;
  };
  const p: Probe = { capacity: o.spi ? 16 * MiB : 62008590336, head: o.spi || o.noHead ? null : new Uint8Array(34 * S), manufacturer: 'SAMSUNG', read };
  if (p.head) p.head.set(bytes.subarray(0, 34 * S));
  return { p, reads };
}
const withHead = (img: Uint8Array) => { img.set(head, 0); return img; };
const foreignGpt = (n: number) => {
  const names = ['uboot', 'misc', 'boot', 'rootfs'];
  return buildGpt({ diskSectors: 121110528, diskGuid: '11111111-2222-3333-4444-555555555555', keep: null,
    parts: names.slice(0, n).map((name, i) => ({ type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: `66666666-7777-8888-9999-aaaaaaaaaa0${i}`, firstLba: 16384 + i * 8192, lastLba: 16384 + i * 8192 + 8191, name })) }).primary;
};
const check = async (id: BoardId, bytes: Uint8Array, o: Parameters<typeof probe>[1] = {}) => checkInstalled(b(id), probe(bytes, { ...o, ...(b(id).spi ? { spi: true } : {}) }).p);
const absent = async (r: ReturnType<typeof check>) => {
  const c = await r;
  if ('stop' in c || c.state !== 'absent') throw new Error(JSON.stringify(c).slice(0, 200));
  return c;
};

describe('what is on the board', () => {
  it('this board\'s firmware: update, reading the big firmware image once', async () => {
    const { p, reads } = probe(withHead(edk2Image({ version: '0.4.1', nvdata: store() })));
    const c = await checkInstalled(b('tspi3m'), p);
    expect(c).toMatchObject({ state: 'ours' });
    if ('stop' in c) return;
    const before = reads.length;
    await c.probe.read!(16384, 16);
    expect(reads.length).toBe(before);
    expect(await check('rock4d', spiImage({ settings: store() }))).toMatchObject({ state: 'ours' });
    expect(await check('rock4d', spiImage())).toMatchObject({ state: 'ours' });
  });

  it('an empty eMMC, erased either way, and an empty SPI NOR flash', async () => {
    expect((await absent(check('tspi3m', new Uint8Array(MiB)))).found).toEqual({ table: 'none', partitions: [], loader: false, data: false, other: null, badSettings: false });
    expect((await absent(check('cm5io', new Uint8Array(32 * MiB).fill(0xff)))).found).toMatchObject({ table: 'none', data: false });
    expect((await absent(check('rock4d', new Uint8Array(16 * MiB).fill(0xff)))).found).toMatchObject({ table: 'none', data: false, badSettings: false });
  });

  it('another system: its partitions, or what stands in for them', async () => {
    expect((await absent(check('tspi3m', foreignGpt(4)))).found).toMatchObject({ table: 'gpt', partitions: [{ name: 'uboot', bytes: 4 * MiB }, { name: 'misc' }, { name: 'boot' }, { name: 'rootfs' }], other: null });
    const damaged = foreignGpt(2); damaged[1024] ^= 1;
    expect((await absent(check('tspi3m', damaged))).found.table).toBe('damaged');
    const mbr = new Uint8Array(MiB); mbr[510] = 0x55; mbr[511] = 0xaa; mbr[446 + 4] = 0x83; mbr[446 + 13] = 8;
    expect((await absent(check('tspi3m', mbr))).found).toMatchObject({ table: 'mbr', partitions: [{ bytes: MiB }] });
    const loader = new Uint8Array(MiB); loader.set([0x52, 0x4b, 0x4e, 0x53], 64 * S);
    expect((await absent(check('tspi3m', loader))).found).toMatchObject({ table: 'none', loader: true, data: true });
  });

  it('the partition layout without the firmware, and the firmware without the layout', async () => {
    expect((await absent(check('tspi3m', head))).found).toMatchObject({ table: 'gpt', other: null });
    const img = edk2Image(); img.set(foreignGpt(1), 0);
    expect((await absent(check('tspi3m', img))).found).toMatchObject({ table: 'gpt', other: null });
  });

  it('another board\'s firmware: named with the same SoC, stopped with another', async () => {
    expect((await absent(check('tspi3m', withHead(edk2Image({ dt: 'rk3576-armsom-cm5-io' }))))).found.other).toBe('ArmSoM CM5-IO');
    const r = await check('tspi3m', rk3588Image());
    expect(r).toEqual({ stop: expect.stringMatching(/^The firmware on the eMMC is for the JLCLab \(LCKFB\) TaishanPi 4M \(RK3588\), but the JLCLab \(LCKFB\) TaishanPi 3M has an RK3576\..*Nothing was written\.$/) });
    expect(translateMessage((r as { stop: string }).stop, MESSAGE_PATTERNS, 'zh-CN')).toMatch(/TaishanPi 4M（RK3588）.*没有写入任何内容/);
  });

  it('the SPI NOR flash with this firmware but no usable settings store', async () => {
    expect((await absent(check('rock4d', spiImage({ settings: new Uint8Array(0x30000).fill(7) })))).found).toMatchObject({ badSettings: true, other: null });
  });

  it('a read that failed is not "no firmware", wherever it happens', async () => {
    const img = withHead(edk2Image({ nvdata: store() }));
    const failed = (sector: number) => ({ stop: `Reading the eMMC failed at sector ${sector}, so what is on it is not known. Nothing was written.` });
    // The table, with an error, too few bytes and the loader's filler; the FIT; the firmware image; sector 64 of an empty eMMC.
    expect(await check('tspi3m', img, { noHead: true, bad: () => null })).toEqual(failed(0));
    expect(await check('tspi3m', img, { noHead: true, bad: (_l, n) => new Uint8Array(n * S - S) })).toEqual(failed(0));
    expect(await check('tspi3m', img, { noHead: true, bad: (_l, n) => new Uint8Array(n * S).fill(0xcc) })).toEqual(failed(0));
    expect(await check('tspi3m', img, { bad: (l) => (l === 16384 ? null : undefined) })).toEqual(failed(16384));
    expect(await check('tspi3m', img, { bad: (l) => (l === 17024 ? null : undefined) })).toEqual(failed(17024));
    expect(await check('tspi3m', new Uint8Array(MiB), { bad: (l) => (l === 64 ? null : undefined) })).toEqual(failed(64));
    for (const at of [0, 32256, 768]) {
      expect(await check('rock4d', spiImage(), { bad: (l) => (l === at ? null : undefined) })).toEqual({ stop: expect.stringMatching(new RegExp(`^Reading the SPI NOR flash failed at sector ${at},`)) });
    }
    expect(translateMessage(failed(64).stop, MESSAGE_PATTERNS, 'zh-CN')).toBe('读取 eMMC 第 64 扇区失败，无法知道上面有什么。没有写入任何内容。');
  });

  it('a table that did not come at first is asked for again', async () => {
    expect(await check('tspi3m', withHead(edk2Image()), { noHead: true })).toMatchObject({ state: 'ours' });
  });
});

describe('the fresh install', () => {
  const plan = async (id: BoardId, now: Uint8Array, next: Uint8Array, o: Parameters<typeof probe>[1] = {}) => {
    const c = await absent(check(id, now, o));
    return { c, run: () => planFreshInstall(b(id), bytesSource(next), c, undefined, () => {}) };
  };

  it('is the whole image from sector 0, with what was found for the confirmation', async () => {
    const next = edk2Image({ version: '0.6.2', boot: true });
    const r = await (await plan('tspi3m', foreignGpt(3), next)).run();
    if ('stop' in r) throw new Error(r.stop);
    expect(r.regions).toHaveLength(1);
    expect(r.regions[0].lba).toBe(0);
    expect(r.regions[0].source.size).toBe(next.length);
    expect(r.regions[0].source.read(0, 4096)).toEqual(next.slice(0, 4096));
    expect(r.summary).toMatchObject({ kind: 'firmware', lba: 0, fresh: { next: '0.6.2', found: { table: 'gpt', partitions: [{ name: 'uboot' }, { name: 'misc' }, { name: 'boot' }] } } });
  });

  it('writes the whole SPI NOR flash on the ROCK 4D', async () => {
    const r = await (await plan('rock4d', new Uint8Array(16 * MiB), spiImage({ version: '0.6.2' }))).run();
    if ('stop' in r) throw new Error(r.stop);
    expect(r.regions.map((g) => [g.lba, g.source.size])).toEqual([[0, 16 * MiB]]);
    expect(r.summary).toMatchObject({ spi: { settings: 'reset' }, fresh: { next: '0.6.2', found: { table: 'none' } } });
  });

  it('refuses an image for another board or without a boot loader', async () => {
    expect(await (await plan('tspi3m', new Uint8Array(MiB), edk2Image({ dt: 'rk3576-armsom-cm5-io', boot: true }))).run()).toEqual({ stop: expect.stringMatching(/not this board.*Nothing was written/) });
    expect(await (await plan('tspi3m', new Uint8Array(MiB), edk2Image())).run()).toEqual({ stop: expect.stringMatching(/no boot loader/) });
  });

  it('stops when a read failed after the check (the copy kept on the computer)', async () => {
    let on = false;
    const { c, run } = await plan('tspi3m', foreignGpt(1), edk2Image({ boot: true }), { bad: (l) => (on && l === 43648 ? null : undefined) });
    on = true;
    expect(await c.probe.read!(43648, 384)).toBeNull();
    expect(await run()).toEqual({ stop: expect.stringMatching(/^Reading the eMMC failed at sector 43648/) });
  });
});
