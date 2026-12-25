// The tests' own loaders (scripts/lib/electron.mjs) go into the app's data folder of a test, and nowhere else.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { dataDir, giveLoaders } from '../scripts/lib/electron.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'test-loaders-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

it('knows the folder of a test, and not the one of this computer', () => {
  expect(dataDir({ args: ['.', '--user-data-dir=/t/user'], env: {} }, 'win32')).toBe('/t/user');
  expect(dataDir({ args: ['.'], env: { XDG_CONFIG_HOME: '/t/config' } }, 'linux')).toBe(join('/t/config', 'Maskrom Studio'));
  expect(dataDir({ args: ['.'], env: {} }, 'linux')).toBeNull();
  expect(dataDir({ args: ['.'], env: { XDG_CONFIG_HOME: '/t/config' } }, 'win32')).toBeNull();
});
it('gives them, but not to a start without a network', () => {
  const from = mkdtempSync(join(tmp, 'from-'));
  writeFileSync(join(from, 'a.bin'), 'x');
  const at = (n: string) => join(tmp, n, 'loaders', 'a.bin');
  giveLoaders({ args: ['.', `--user-data-dir=${join(tmp, 'one')}`] }, from);
  giveLoaders({ args: ['.', `--user-data-dir=${join(tmp, 'off')}`, '--proxy-server=127.0.0.1:9'] }, from);
  giveLoaders({ args: ['.', `--user-data-dir=${join(tmp, 'none')}`] }, undefined);
  expect(['one', 'off', 'none'].map((n) => existsSync(at(n)))).toEqual([true, false, false]);
});
