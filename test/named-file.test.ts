// What a program names as a Windows ISO or an Armbian image (src/main/named-file.ts), before the person is asked about it.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { canBe } from '../src/main/named-file';
import { fakeArmbian } from './armbian-fixture';
import { tempDir } from './temp';

const dir = tempDir('named-');
const put = (name: string, bytes: Uint8Array | string) => { const p = join(dir, name); writeFileSync(p, bytes); return p; };
const lzma = createRequire(import.meta.url)('lzma-native') as { compress(b: Uint8Array, o: object): Promise<Buffer>; decompress(b: Uint8Array): Promise<Buffer> };

it('an image and an ISO can be one; what only has the name cannot', async () => {
  const { readFileSync } = await import('node:fs');
  const iso = put('win.iso', await lzma.decompress(readFileSync(join(__dirname, 'fixtures', 'udf-small.iso.xz'))));
  const img = put('a.img', fakeArmbian()), xz = put('a.img.xz', await lzma.compress(Buffer.from(fakeArmbian()), { preset: 0 }));
  expect([await canBe('iso', iso), await canBe('armbian', img), await canBe('armbian', xz)]).toEqual([true, true, true]);
  // The other way round, too small, empty, text, a folder, nothing there.
  copyFileSync(iso, join(dir, 'iso.img')); copyFileSync(img, join(dir, 'img.iso')); mkdirSync(join(dir, 'folder.img'));
  for (const [kind, p] of [['armbian', join(dir, 'iso.img')], ['iso', join(dir, 'img.iso')], ['armbian', put('small.img', fakeArmbian().subarray(0, 600))], ['iso', put('empty.iso', '')], ['iso', put('text.iso', 'x'.repeat(1 << 20))], ['armbian', put('text.img', 'x'.repeat(1 << 20))],
    ['armbian', join(dir, 'folder.img')], ['iso', join(dir, 'gone.iso')], ['armbian', iso], ['iso', img]] as const) expect(await canBe(kind, p), p).toBe(false);
});
it.skipIf(process.platform === 'win32')('nor a file of the system, a device or a pipe, also behind a link with a good name', async () => {
  for (const to of ['/etc/passwd', '/dev/zero', '/proc/kcore']) { const l = join(dir, `${to.replace(/\W/g, '_')}.img`); symlinkSync(to, l); expect(await canBe('armbian', l), to).toBe(false); expect(await canBe('armbian', to), to).toBe(false); expect(await canBe('iso', to), to).toBe(false); }
  // A pipe nobody writes to would hold whoever opens it.
  const pipe = join(dir, 'pipe.img'); execFileSync('mkfifo', [pipe]);
  expect(await canBe('armbian', pipe)).toBe(false);
});
