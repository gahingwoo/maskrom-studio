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
