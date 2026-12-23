import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { diskFull, moveFile, needSpace } from '../src/main/files';

const refused = (code: string) => Object.assign(new Error(code), { code });

describe('files on the computer', () => {
  it('waits for a file Windows says is in use, and only there', async () => {
    let n = 0;
    const rename = () => { if (++n < 4) throw refused('EPERM'); };
    await moveFile('a', 'b', { platform: 'win32', waitMs: 1, rename });
    expect(n).toBe(4);
    n = 0;
    await expect(moveFile('a', 'b', { platform: 'linux', waitMs: 1, rename })).rejects.toThrow('EPERM');
    expect(n).toBe(1);
    n = 0;
    await expect(moveFile('a', 'b', { platform: 'win32', tries: 3, waitMs: 1, rename })).rejects.toThrow('EPERM');
    expect(n).toBe(3);
    await expect(moveFile('a', 'b', { platform: 'win32', waitMs: 1, rename: () => { throw refused('ENOENT'); } })).rejects.toThrow('ENOENT');
  });
  it('says before a download that the disk has no room for it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'space '));
    await needSpace(join(dir, 'new'), 5e9, 'the Armbian image', async () => 6e9);
    await needSpace(dir, 5e9, 'the Armbian image', async () => { throw new Error('no statfs'); });
    await expect(needSpace(dir, 8 * 1024 ** 3, 'the Armbian image', async () => 3 * 1024 ** 3))
      .rejects.toThrow(`There is not enough free space in ${dir}: the Armbian image needs 8.0 GiB, 3.0 GiB is free. Free some space and try again. Nothing was written.`);
    rmSync(dir, { recursive: true });
  });
  it('puts a full disk in words', () => {
    expect((diskFull(refused('ENOSPC'), 'C:\\x') as Error).message).toMatch(/^The disk that holds C:\\x is full\./);
    const other = refused('EIO');
    expect(diskFull(other, 'x')).toBe(other);
  });
});
