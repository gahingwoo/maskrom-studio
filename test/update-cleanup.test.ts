import { mkdirSync, mkdtempSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanUpdateTemps, DMG_MOUNT_PREFIX, UPDATE_TMP_PREFIX } from '../src/main/update-install';

let root = '';
afterEach(() => { if (root) rmSync(root, { recursive: true, force: true }); });

describe('cleanUpdateTemps', () => {
  it('removes update downloads and empty DMG mount points, nothing else', () => {
    root = mkdtempSync(join(tmpdir(), 'cleanup-test-'));
    const dl = join(root, `${UPDATE_TMP_PREFIX}abc`);
    mkdirSync(dl); writeFileSync(join(dl, 'maskrom-studio-1.0.0-windows-x64-setup.exe'), 'x');
    const emptyMnt = join(root, `${DMG_MOUNT_PREFIX}e`); mkdirSync(emptyMnt);
    const busyMnt = join(root, `${DMG_MOUNT_PREFIX}b`); mkdirSync(busyMnt); writeFileSync(join(busyMnt, 'Maskrom Studio.app'), 'x');
    const other = join(root, 'something-else'); mkdirSync(other);

    const removed = cleanUpdateTemps(root);
    expect(removed.sort()).toEqual([dl, emptyMnt].sort());
    expect(existsSync(busyMnt)).toBe(true);
    expect(existsSync(other)).toBe(true);
  });
  it('returns nothing for a missing folder', () => {
    expect(cleanUpdateTemps(join(tmpdir(), 'does-not-exist-maskrom'))).toEqual([]);
  });
});
