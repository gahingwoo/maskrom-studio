// What the app keeps between two starts (main/settings.ts).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { tempDir } from './temp';

const place = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => place.dir } }));

it('the way to write is not one of them: "MaskROM only" of an older version is not read, and goes with the next save', async () => {
  const { loadSettings, saveSettings } = await import('../src/main/settings');
  place.dir = join(tempDir('settings-'), 'data');
  mkdirSync(place.dir);
  const file = join(place.dir, 'settings.json');
  writeFileSync(file, JSON.stringify({ uiMode: 'simple', resetAfterMaskrom: false, writeWay: 'maskrom' }));
  const s = loadSettings();
  expect(s).toMatchObject({ uiMode: 'simple', resetAfterMaskrom: false });
  expect(s).not.toHaveProperty('writeWay');
  saveSettings(s);
  expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('writeWay');
});

it('the files of the Partitions page are kept by board, and a settings file somebody broke gives none', async () => {
  const { loadSettings, saveSettings } = await import('../src/main/settings');
  place.dir = join(tempDir('settings-'), 'data');
  expect(loadSettings().partitionFiles).toEqual({});
  const files = [{ path: join(place.dir, 'boot.img'), part: 'boot' }];
  saveSettings({ ...loadSettings(), partitionFiles: { tspi4m: files } });
  expect(loadSettings().partitionFiles).toEqual({ tspi4m: files });
  writeFileSync(join(place.dir, 'settings.json'), JSON.stringify({ partitionFiles: { tspi4m: [{ path: 'boot.img', part: 'boot' }] } }));
  expect(loadSettings().partitionFiles).toEqual({});
});

it('the switch for an assistant is off for a new user and kept as it is left; only a clear yes counts', async () => {
  const { loadSettings, saveSettings } = await import('../src/main/settings');
  place.dir = join(tempDir('settings-'), 'data');
  expect(loadSettings().assistant).toBe(false);
  for (const on of [true, false]) {
    saveSettings({ ...loadSettings(), assistant: on });
    expect(loadSettings().assistant).toBe(on);
  }
  const file = join(place.dir, 'settings.json');
  for (const x of [undefined, 1, 'true', {}, null]) {
    writeFileSync(file, JSON.stringify({ uiMode: 'simple', assistant: x }));
    expect(loadSettings().assistant).toBe(false);
  }
  writeFileSync(file, '{"assistant": true');
  expect(loadSettings().assistant).toBe(false);
});
