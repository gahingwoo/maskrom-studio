// Unpacking an image (src/main/image-source.ts): only what is wanted, and in little memory whatever it holds. An empty
// part of 8 GB behind a small partition took 6 GB of memory, because the decoder unpacks a whole piece at once.
import { afterAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { openImage, unpack } from '../src/main/image-source';
import { needSpace } from '../src/main/files';
import { noteKept, readKept } from '../src/main/kept';
import { buildGpt, randomGuid, SECTOR, TYPE_BASIC_DATA } from '../src/woa/gpt';
import { winpeEnd } from '../src/woa/winpe-image';

const work = mkdtempSync(join(tmpdir(), 'unpack-test-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
const xz = spawnSync('xz', ['--version']).status === 0;
const MiB = 1 << 20;
const rand = (n: number) => new Uint8Array(randomBytes(n));

/** An .xz made of `head` and that many MiB of zeros, which take next to no room. */
async function packed(name: string, head: Uint8Array, zeros: number): Promise<string> {
  const path = join(work, name), p = spawn('xz', ['-T0', '-0', '-c'], { stdio: ['pipe', 'pipe', 'inherit'] });
  const out = createWriteStream(path);
  p.stdout.pipe(out);
  const put = (b: Uint8Array) => (p.stdin.write(b) ? null : new Promise<void>((r) => { p.stdin.once('drain', () => r()); }));
  await put(head);
  const none = new Uint8Array(4 * MiB);
  for (let i = 0; i < zeros; i += 4) await put(none);
  p.stdin.end();
  await new Promise<void>((r) => { out.once('close', () => r()); });
  return path;
}
/** The installer's image, small: 20 MiB of WINPE (its last half empty), then an empty partition. */
function installer(zerosMiB: number): { head: Uint8Array; end: number } {
  const first = 2048, last = first + 20 * 2048 - 1, sectors = (21 + zerosMiB) * 2048;
  const gpt = buildGpt({ diskSectors: sectors, diskGuid: randomGuid(rand), keep: null, parts: [
    { type: TYPE_BASIC_DATA, guid: randomGuid(rand), firstLba: first, lastLba: last, name: 'WINPE' },
    { type: TYPE_BASIC_DATA, guid: randomGuid(rand), firstLba: last + 1, lastLba: sectors - 2048, name: 'WINDOWS' }] });
  const head = new Uint8Array(11 * MiB);
  head.set(gpt.primary, 0);
  head.set(rand(10 * MiB), MiB);
  return { head, end: (last + 1) * SECTOR };
}
/** The most memory of this process while `fn` runs, over what it had before. */
async function growth(fn: () => Promise<unknown>): Promise<number> {
  const before = process.memoryUsage().rss;
  let most = before;
  const t = setInterval(() => { most = Math.max(most, process.memoryUsage().rss); }, 20);
  try { await fn(); } finally { clearInterval(t); }
  return most - before;
}
const slow = (each: number, seen: { bytes: number }) => () => new Writable({ highWaterMark: 1 << 16, write(c: Buffer, _e, cb) { seen.bytes += c.length; setTimeout(cb, each); } });

describe.skipIf(!xz)('an image with gigabytes of nothing in it', () => {
  it('is unpacked up to the end of the partition that is wanted, and the room is asked for that', async () => {
    const { head, end } = installer(4096), path = await packed('installer.img.xz', head, 4106), asked: number[] = [], out = join(work, 'pe.img');
    let r: Awaited<ReturnType<typeof unpack>> | null = null;
    const more = await growth(async () => { r = await unpack(path, out, { end: winpeEnd, room: async (n) => { asked.push(n); expect(existsSync(out) ? statSync(out).size : 0).toBe(0); } }); });
    expect(asked).toEqual([end]);
    expect(statSync(out).size).toBe(end);
    const got = readFileSync(out);
    expect(Buffer.compare(got.subarray(0, head.length), head)).toBe(0);
    expect(r).toEqual({ size: end, sha256: createHash('sha256').update(got).digest('hex') });
    expect(more / MiB).toBeLessThan(400);
  }, 180000);

  it('takes no more memory when the disk is slow, also when all of it is wanted', async () => {
    const path = await packed('zeros.img.xz', rand(MiB), 2048), seen = { bytes: 0 };
    const more = await growth(() => unpack(path, join(work, 'none'), { sink: slow(1, seen) }));
    expect(seen.bytes).toBe(2049 * MiB);
    expect(more / MiB).toBeLessThan(400);
  }, 240000);

  it('stops at once when the disk has no room, with the size that is needed and nothing written', async () => {
    const path = await packed('small.img.xz', installer(64).head, 74), out = join(work, 'no-room.img');
    await expect(unpack(path, out, { end: winpeEnd, room: (n) => needSpace(work, n, 'the unpacked image', async () => 5e6) })).rejects.toThrow(/not enough free space.*the unpacked image needs .*free.*Nothing was written/s);
    expect(existsSync(out) ? statSync(out).size : 0).toBe(0);
  }, 60000);

  it('says that a file is cut short, and reads the start of one alone', async () => {
    const path = await packed('whole.img.xz', rand(3 * MiB), 64), cutShort = join(work, 'short.img.xz');
    writeFileSync(cutShort, readFileSync(path).subarray(0, 2 * MiB));
    await expect(unpack(cutShort, join(work, 'short.img'))).rejects.toThrow();
    const src = await openImage(path);
    let n = 0;
    for await (const c of src.stream) { n += (c as Buffer).length; if (n > MiB) break; }
    await src.close();
    expect(n).toBeGreaterThan(MiB);
  }, 60000);
});

it('a partition table is read from a Node Buffer inside another one, and left as it is', () => {
  const { head, end } = installer(64), all = Buffer.concat([Buffer.from(rand(1000)), head.subarray(0, 34 * SECTOR)]), at = all.subarray(1000), was = Buffer.from(all);
  expect(winpeEnd(at)).toBe(end);
  expect(winpeEnd(at)).toBe(end);
  expect(Buffer.compare(all, was)).toBe(0);
});

it('what a killed run left behind is not taken for the image', async () => {
  const dir = join(work, 'winpe'), keep = join(dir, 'rk3588-installer.img'), sum = 'a'.repeat(64);
  mkdirSync(dir, { recursive: true });
  // The half file under its working name, and under the last one without its note.
  writeFileSync(join(dir, 'maskrom-0123456789ab.img'), rand(1000));
  writeFileSync(keep, rand(1000));
  expect(await readKept(keep, sum)).toBeNull();
  noteKept(keep, { size: 2000, sha256: 'b'.repeat(64) }, sum);
  expect(await readKept(keep, sum)).toBeNull();
  noteKept(keep, { size: 1000, sha256: 'b'.repeat(64) }, sum);
  expect(await readKept(keep, sum)).toBeNull();
  noteKept(keep, { size: 1000, sha256: createHash('sha256').update(readFileSync(keep)).digest('hex') }, sum);
  expect(await readKept(keep, sum)).toMatchObject({ size: 1000 });
});
