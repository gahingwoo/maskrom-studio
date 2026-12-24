// An Armbian image the person has on this computer (src/main/local-armbian.ts): what its name says, which files are
// refused, and how it is checked.
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { choicesFor, facts, NOTHING_KNOWN, pickBoard, pickTask, setMode, start, type Choices, type World } from '../src/job';
import { missing } from '../src/job/missing';
import { ARMBIAN_RULE, isoFile } from '../src/main/iso-path';
import { diskProblem, inspectLocalArmbian, localArmbianGone, shaFor, type LocalDeps } from '../src/main/local-armbian';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import type { ArmbianChoice } from '../src/shared/ipc';
import { otherBoardNamed, parseLocalArmbianName } from '../src/woa/armbian-restore';
import { fakeArmbian } from './armbian-fixture';
import { signed } from './armbian-server';
import { tempDir } from './temp';

const lzma = createRequire(import.meta.url)('lzma-native') as { compress(b: Uint8Array, o: object): Promise<Buffer> };
const dir = tempDir('local-armbian-');
let n = 0;
/** A file in a folder of its own, with others beside it. */
const put = (name: string, bytes: Uint8Array | string, beside: Record<string, string> = {}) => {
  const at = join(dir, String(++n));
  mkdirSync(at);
  for (const [k, v] of Object.entries(beside)) writeFileSync(join(at, k), v);
  writeFileSync(join(at, name), bytes);
  return join(at, name);
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const NAME = 'Armbian_community_26.11.0-trunk.137_Lckfb-taishanpi-3m_trixie_vendor_6.1.172_minimal.img';
const image = fakeArmbian();
const packed = lzma.compress(Buffer.from(image), { preset: 0 });
const OFF: LocalDeps = { fetch: null };
const look = (path: string, d: LocalDeps = OFF) => inspectLocalArmbian(path, 'tspi3m', d);
const why = (path: string, d: LocalDeps = OFF) => look(path, d).then(() => 'fine', (e: Error) => e.message);
const zh = (s: string) => translateMessage(s, MESSAGE_PATTERNS, 'zh-CN');

describe('what the name of the file says', () => {
  it('Armbian\'s names, packed or not, and those of a build of one\'s own', () => {
    expect(parseLocalArmbianName(`${NAME}.xz`)).toMatchObject({ version: '26.11.0-trunk.137', board: 'Lckfb-taishanpi-3m', distro: 'trixie', branch: 'vendor', kernel: '6.1.172', variant: 'minimal' });
    expect(parseLocalArmbianName('Armbian-unofficial_26.11.0-trunk_Radxa-rock-4d_resolute_edge_7.3.5_gnome_desktop.img')).toMatchObject({ channel: 'unofficial', board: 'Radxa-rock-4d', variant: 'gnome_desktop' });
    for (const x of ['my build.img', 'armbian.img.xz', 'image.img']) expect(parseLocalArmbianName(x), x).toBeNull();
  });
  it('another board is named only when the name is clear', () => {
    expect(otherBoardNamed(NAME, 'tspi3m')).toBeNull();
    expect(otherBoardNamed(NAME.replace('3m', '4m'), 'tspi3m')).toBe('tspi4m');
    expect(otherBoardNamed(NAME.replace('-3m', ''), 'tspi3m')).toBe('tspi1m');
    expect(otherBoardNamed(NAME.replace('-3m', ''), 'tspi1m')).toBeNull();
    expect(otherBoardNamed(NAME, 'tspi1m')).toBe('tspi3m');
    expect(otherBoardNamed('linux-taishanpi-4m-test.img', 'tspi3m')).toBe('tspi4m');
    expect(otherBoardNamed('Armbian_26.8.2_Orangepi5_trixie_vendor_6.1.115_minimal.img.xz', 'cm5io')).toBe('Orangepi5');
    expect(otherBoardNamed('Armbian_26.8.2_Armsom-cm5-io_trixie_vendor_6.1.115_minimal.img.xz', 'cm5io')).toBeNull();
    expect(otherBoardNamed('my build.img', 'rock4d'), 'nothing to go by is no error').toBeNull();
  });
});

describe('the file itself', () => {
  it('packed and unpacked: size, release, and that nothing tells its source', async () => {
    const a = await look(put(NAME, image)), b = await look(put(`${NAME}.xz`, await packed));
    expect(a).toMatchObject({ xz: false, imageBytes: image.length, minBytes: image.length + 1024 ** 3, desktop: false, local: { checked: null, otherBoard: null, faults: { parts: null, card: null } } });
    expect(b).toMatchObject({ xz: true, imageBytes: image.length, size: (await packed).length, said: { kernel: '6.1.172' } });
  });
  it('refuses what is no disk image, or not all of one', async () => {
    const xz = await packed;
    const cases: Array<[string, Uint8Array | string, RegExp]> = [
      ['a.img', '', /是空文件/], ['b.img', 'text '.repeat(9000), /不是磁盘映像/], ['c.img', image.subarray(0, 1 << 20), /比它的分区表所说的短/],
      ['d.img.xz', xz.subarray(0, xz.length >> 1), /结尾缺失/], ['e.img.xz', Buffer.concat([xz.subarray(0, 400), Buffer.alloc(200, 7), xz.subarray(600)]), /无法解压|不是磁盘映像|分区表已损坏/],
      ['f.zip', Buffer.from('504b0304aaaaaaaa', 'hex'), /不是 \.xz 压缩的/],
    ];
    for (const [name, bytes, words] of cases) expect(zh(await why(put(name, bytes))), name).toMatch(words);
    const broken = image.slice(); broken[2 * 512 + 40] ^= 1;
    expect(zh(await why(put('g.img', broken)))).toMatch(/分区表已损坏/);
    expect(zh(await why(join(dir, 'not there.img')))).toBe('无法读取“not there.img”。');
  });
  it('an MBR table counts too', () => {
    const mbr = new Uint8Array(40 * 512);
    mbr[510] = 0x55; mbr[511] = 0xaa;
    expect(diskProblem(mbr, 1 << 30, 'x')).toMatch(/no partition table/);
    mbr.set([0, 0, 0, 0, 0x83, 0, 0, 0, 0, 8, 0, 0, 0, 0, 1, 0], 446);
    expect(diskProblem(mbr, 1 << 30, 'x')).toBeNull();
    expect(diskProblem(mbr, 1 << 20, 'x')).toMatch(/incomplete/);
  });
  it('says why an image cannot go beside Windows, though it can replace everything', async () => {
    const of = async (o: Parameters<typeof fakeArmbian>[0]) => (await look(put('own.img', fakeArmbian(o)))).local.faults;
    expect(await of({ parts: 2 }), 'a card can have two partitions').toEqual({ parts: 'partitions', card: null });
    expect(await of({ fit: false })).toEqual({ parts: 'uboot', card: 'uboot' });
    expect(await of({ magic: false })).toEqual({ parts: 'fs', card: null });
    expect(await of({ clean: false })).toEqual({ parts: 'dirty', card: null });
    for (const x of ['table', 'partitions', 'root', 'fs', 'dirty', 'uboot']) expect(MESSAGES[`local.fault.${x}`], x).toBeTruthy();
  });
  it('changed or gone after it was read', async () => {
    const path = put('mine.img', image), x = await look(path);
    expect(await localArmbianGone(x)).toBeNull();
    writeFileSync(path, image.subarray(0, image.length - 512));
    expect(zh((await localArmbianGone(x))!)).toMatch(/“mine\.img”在检查之后被替换或修改了/);
    rmSync(path);
    expect(zh((await localArmbianGone(x))!)).toMatch(/已经不在原处.*没有写入任何内容/);
  });
});

describe('where it comes from', () => {
  it('a .sha beside it has to match', async () => {
    const line = `${sha(image)} *${NAME}\n`;
    expect((await look(put(NAME, image, { [`${NAME}.sha`]: line }))).local.checked).toBe('sum');
    expect((await look(put(NAME, image, { [`${NAME}.sha256`]: `${sha(image).toUpperCase()}\n` }))).local.checked).toBe('sum');
    expect(zh(await why(put(NAME, image, { [`${NAME}.sha`]: line.replace(/^./, (c) => (c === '0' ? '1' : '0')) })))).toMatch(/对不上/);
    expect(zh(await why(put(NAME, image, { [`${NAME}.sha`]: 'none' })))).toMatch(/里没有 SHA-256/);
    expect(shaFor(`${'1'.repeat(64)}  other.img\n${'2'.repeat(64)} *b.img\n`, 'b.img')).toBe('2'.repeat(64));
  });
  it('an .asc beside it has to be the signature of Armbian', async () => {
    const path = put(NAME, image), s = await signed(path);
    expect((await look(put(NAME, image, { [`${NAME}.asc`]: s.asc }), { ...OFF, key: s.key })).local.checked).toBe('signature');
    expect(await why(put(NAME, image, { [`${NAME}.asc`]: s.asc })), 'signed with another key').toMatch(/does not match the signature/);
    expect(await why(put(NAME, image, { [`${NAME}.asc`]: 'no signature' }), { ...OFF, key: s.key })).toMatch(/does not match the signature/);
  });
  it('the file Armbian published under that name, or said to be damaged; without a network nothing is claimed', async () => {
    const xz = await packed, path = put(`${NAME}.xz`, xz), s = await signed(path);
    const server = (sum: string) => async (url: string, init?: { method?: string }) => {
      const r = url.endsWith('.sha') ? new Response(`${sum} ${NAME}.xz\n`) : url.endsWith('.asc') ? new Response(s.asc) : new Response(init?.method === 'HEAD' ? null : 'x', { headers: { 'content-length': String(xz.length) } });
      Object.defineProperty(r, 'url', { value: url });
      return r;
    };
    expect((await look(path, { fetch: server(s.sha256), key: s.key })).local.checked).toBe('armbian');
    expect(zh(await why(path, { fetch: server('3'.repeat(64)), key: s.key }))).toMatch(/同名，但内容不同/);
    expect((await look(path, { fetch: async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); } })).local.checked).toBeNull();
  });
});

describe('the choice of it', () => {
  const file = (local: Partial<NonNullable<ArmbianChoice['local']>> = {}): ArmbianChoice => ({ id: 'local:1', branch: '', file: 'x.img', size: 1e9, version: '', kernel: '', distro: '', variant: '', signed: null, desktop: false, imageBytes: 1e9, minBytes: 2e9,
    local: { checked: null, otherBoard: null, faults: { parts: null, card: null }, ...local } });
  const on = (x: ArmbianChoice): [Choices, World] => {
    const w = { ...NOTHING_KNOWN, images: { 'local:1': x } };
    return [{ ...pickTask(pickBoard(start('advanced'), w, 'tspi1m'), 'armbian'), armbian: 'local:1' }, w];
  };
  const ids = (c: Choices, w: World) => missing(c, w, facts(c, w)).map((x) => x.id);
  it('needs no list, and stays when the list comes', () => {
    const [c, w] = on(file());
    expect(ids(c, w)).toEqual(['tick']);
    expect(choicesFor(c, []).armbian).toBe('local:1');
  });
  it('the row without a file, and another board\'s image until the person says yes', () => {
    const [c, w] = on(file({ otherBoard: 'JLCLab (LCKFB) TaishanPi 4M' }));
    expect(ids({ ...c, armbian: 'local:' }, w)).toContain('armbian');
    expect(ids(c, w)).toContain('armbian-other-board');
    expect(ids({ ...c, otherBoardOk: 'local:1' }, w)).toEqual(['tick']);
    expect(ids({ ...c, otherBoardOk: 'local:2' }, w), 'said of another file').toContain('armbian-other-board');
  });
  it('beside Windows: what it lacks stops there, and the smallest share follows its size', () => {
    const both = (x: Partial<ArmbianChoice>, local = {}): [Choices, World] => {
      const w = { ...NOTHING_KNOWN, images: { 'local:1': { ...file(local), ...x } } };
      return [{ ...pickTask(pickBoard(start('advanced'), w, 'tspi3m'), 'windows'), withArmbian: true, hybridImage: 'local:1', hybridDefault: 'windows' }, w];
    };
    const [c, w] = both({ desktop: true, imageBytes: 14e9 });
    expect(facts(c, w).armbianMin).toBe(15 * 1024 ** 3);
    expect(ids({ ...c, armbianGb: '14' }, w)).toContain('hybrid-size');
    expect(ids({ ...c, armbianGb: '16' }, w)).not.toContain('hybrid-size');
    expect(ids(...both({}, { faults: { parts: 'partitions', card: null } }))).toContain('armbian-parts');
    const [d, u] = both({}, { faults: { parts: 'partitions', card: null } });
    expect(ids({ ...pickBoard(d, u, 'cm5io'), withArmbian: true, hybridImage: 'local:1' }, u), 'on a card two partitions are fine').not.toContain('armbian-parts');
  });
  it('goes when the person changes to Simple mode, and only then', () => {
    const [c] = on(file());
    expect(setMode({ ...c, hybridImage: 'local:1' }, 'simple')).toMatchObject({ armbian: null, hybridImage: null });
    expect(setMode({ ...c, mode: 'simple' }, 'advanced').armbian, 'named by a program in Simple mode').toBe('local:1');
    expect(setMode({ ...c, armbian: 'Trixie_vendor_minimal' }, 'simple').armbian).toBe('Trixie_vendor_minimal');
  });
});

it('a path a program names has to end in .img or .img.xz', async () => {
  const path = put('a.img', image);
  if (process.platform !== 'win32') expect(await isoFile(path, undefined, undefined, ARMBIAN_RULE)).toMatch(/a\.img$/);
  await expect(isoFile(put('a.iso', image), undefined, undefined, ARMBIAN_RULE)).rejects.toThrow('ending .img or .img.xz');
  await expect(isoFile('//host/a.img', 'linux', undefined, ARMBIAN_RULE)).rejects.toThrow(/Armbian image is on another computer/);
  expect(zh('The path does not lead to a file with the ending .img or .img.xz.')).toMatch(/\.img\.xz/);
});
