// A file the user chose must still be the one that was checked when it is written (helper/file-mark.ts).
import { describe, expect, it } from 'vitest';
import { closeSync, copyFileSync, openSync, readFileSync, renameSync, statSync, truncateSync, utimesSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { fileSource, planDriveJob } from '../src/helper/board-write';
import { checkFile, ChosenFile, FileChanged, hasIds, markOf } from '../src/helper/file-mark';
import { hashWindowsImage, inspectWindowsImage } from '../src/main/windows-image';
import { checkFactoryMd5, inspectFactory } from '../src/main/restore';
import { MESSAGE_PATTERNS } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import { tempDir } from './temp';

const SIZE = 5 << 20;
/** A whole second, so that utimes can put it back exactly. */
const THEN = new Date(1_700_000_000_000);
const make = () => {
  const path = join(tempDir('mark-'), 'win.iso');
  writeFileSync(path, Buffer.alloc(SIZE, 7));
  utimesSync(path, THEN, THEN);
  const s = fileSource(path);
  const mark = markOf(s.fd);
  s.close();
  return { path, mark };
};
const patch = (path: string, at: number) => { const fd = openSync(path, 'r+'); writeSync(fd, Buffer.from('changed'), 0, 7, at); closeSync(fd); };
/** Another file in its place, of the same size, content and time: only the file ID differs. */
const replace = (path: string) => { const o = `${path}.new`; copyFileSync(path, o); utimesSync(o, THEN, THEN); renameSync(o, path); };

const CHANGES: Array<[string, (path: string) => void]> = [
  ['replaced by a rename', replace],
  ['changed in place', (p) => patch(p, SIZE / 2)],
  ['made longer', (p) => { truncateSync(p, SIZE + 512); utimesSync(p, THEN, THEN); }],
  ['changed at the start, size and time put back', (p) => { patch(p, 100); utimesSync(p, THEN, THEN); }],
  ['changed at the end, size and time put back', (p) => { patch(p, SIZE - 100); utimesSync(p, THEN, THEN); }],
];

describe('a chosen file after its check', () => {
  it('is taken when nothing changed, also after it was read', async () => {
    const { path, mark } = make();
    expect(() => checkFile(path, mark)).not.toThrow();
    const s = fileSource(path, mark);
    expect(s.read(0, 16)[0]).toBe(7);
    expect(s.changed()).toBeNull();
    s.close();
    expect(() => checkFile(path, JSON.parse(JSON.stringify(mark)))).not.toThrow();
  });
  it.each(CHANGES)('is refused when it was %s', async (_n, change) => {
    const { path, mark } = make();
    change(path);
    expect(() => checkFile(path, mark)).toThrow(FileChanged);
    expect(() => fileSource(path, mark)).toThrow('"win.iso" was replaced or changed after it was checked. Choose it again. Nothing was written.');
    await expect(ChosenFile.open(path, mark)).rejects.toThrow(FileChanged);
  });
  it.each(CHANGES.slice(1))('is noticed while the job has it open: %s', async (_n, change) => {
    const { path, mark } = make();
    const s = fileSource(path, mark);
    const c = await ChosenFile.open(path, mark);
    expect(c.problem()).toBeNull();
    change(path);
    expect(s.changed()).toMatch(/was replaced or changed.*Nothing was written/);
    expect(c.problem()).toMatch(/was replaced or changed/);
    s.close();
    await c.close();
  });
  it('stays the checked one for a job that has it open when the path gets another file', async () => {
    const { path, mark } = make();
    const c = await ChosenFile.open(path, mark);
    const s = fileSource(path, mark);
    const other = `${path}.new`;
    writeFileSync(other, Buffer.alloc(SIZE, 9));
    renameSync(other, path);
    expect(readFileSync(path)[0]).toBe(9);
    expect(c.problem()).toBeNull();
    const got: Buffer[] = [];
    for await (const b of c.stream(SIZE - 10, SIZE - 1)) got.push(b as Buffer);
    expect([...Buffer.concat(got)]).toEqual(Array(10).fill(7));
    expect(s.read(0, 1)[0]).toBe(7);
    s.close();
    await c.close();
  });
  it('has no ID to compare on FAT and exFAT, and every real change is still found', async () => {
    expect([0x4d44, 0x2011bab0].map(hasIds)).toEqual([false, false]);
    // ext4, btrfs, tmpfs, NTFS, and a system that does not say.
    expect([0xef53, 0x9123683e, 0x01021994, 0x5346544e, null].map(hasIds)).toEqual([true, true, true, true, true]);
    for (const [name, change] of CHANGES) {
      const { path } = make();
      const fd = openSync(path, 'r');
      const mark = markOf(fd, false);
      closeSync(fd);
      expect(mark.id).toBe('');
      expect(() => checkFile(path, mark)).not.toThrow();
      change(path);
      // The same file under another ID: what a stick's file looks like after its entry was read again.
      if (change === replace) { checkFile(path, mark); fileSource(path, mark).close(); await (await ChosenFile.open(path, mark)).close(); } else expect(() => checkFile(path, mark), name).toThrow(FileChanged);
    }
  });
  it('does not go on being read after a change in place', () => {
    const { path, mark } = make();
    const s = fileSource(path, mark);
    s.read(0, 512);
    patch(path, 3 << 20);
    expect(() => s.read(512, 512)).toThrow(FileChanged);
    s.close();
  });
});

it('says so in Chinese too, with and without "nothing was written"', () => {
  expect(translateMessage('"win.iso" was replaced or changed after it was checked. Choose it again. Nothing was written.', MESSAGE_PATTERNS, 'zh-CN')).toBe('“win.iso”在检查之后被替换或修改了，请重新选择。没有写入任何内容。');
  expect(translateMessage('"win.iso" was replaced or changed after it was checked. Choose it again.', MESSAGE_PATTERNS, 'zh-CN')).toBe('“win.iso”在检查之后被替换或修改了，请重新选择。');
});

describe('the checks of the main process and the writer', () => {
  it('the Windows image: its hash is not made of another file', async () => {
    const path = join(tempDir('win-'), 'w.wim');
    copyFileSync(join(__dirname, 'fixtures', 'two-editions.wim'), path);
    const img = inspectWindowsImage(path);
    expect(img.mark.size).toBe(statSync(path).size);
    expect(await hashWindowsImage(img, () => {})).toMatch(/^[0-9a-f]{64}$/);
    patch(path, 300);
    await expect(hashWindowsImage(img, () => {})).rejects.toThrow(/"w\.wim" was replaced or changed/);
    const image = { path, extents: null, name: img.imageName, size: img.imageSize, sha256: null, index: 1, edition: 'x', build: 22631, mark: img.mark };
    expect(() => planDriveJob({ kind: 'stage-disk', target: 'sd', device: '/dev/x', expect: null, boardId: 'tspi3m', winpe: path, appVersion: 't', image, setup: {} as never, extras: { file: '', sha256: '', list: [] } }, 64e9))
      .toThrow(/was replaced or changed.*Nothing was written/);
  });
  it('the factory image, also one without an MD5', async () => {
    const { path, mark } = make();
    const f = { path, fileName: 'win.iso', size: SIZE, info: { md5: null } as ReturnType<typeof inspectFactory>['info'], mark };
    expect(await checkFactoryMd5(f)).toBeNull();
    patch(path, 0);
    await expect(checkFactoryMd5(f)).rejects.toThrow(FileChanged);
    expect(() => planDriveJob({ kind: 'factory-card', device: '/dev/x', expect: null, boardId: 'tspi4m', image: path, mark }, 64e9)).toThrow(FileChanged);
  });
  it('every chosen file is served and handed on with its mark', () => {
    const main = readFileSync(join(__dirname, '..', 'src', 'main', 'main.ts'), 'utf8');
    for (const x of ['servePicked(img.path, img.fileName, img.mark)', 'servePicked(f.path, f.fileName, f.mark)', 'servePicked(f.path, basename(f.path), f.mark)', "from === 'file' ? await servePicked(path, name, mark)"]) expect(main).toContain(x);
    expect(main.match(/build: ed\.build \?\? 0, mark: img\.mark \}/g)).toHaveLength(2);
    expect(main).toContain('image: f.path, mark: f.mark }');
    expect(main).not.toMatch(/[^k]serve\((img|f)\.path, (img|f)\.fileName\)/);
    const app = readFileSync(join(__dirname, '..', 'src', 'renderer', 'use-run.ts'), 'utf8');
    expect(app).toMatch(/api\.servedProblem\(\[\.\.\.servedTokens\.current, \.\.\.own\]\)[\s\S]{0,300}type: 'woa-confirm', ok: ok && !why/);
  });
});
