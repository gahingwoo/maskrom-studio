// The guard over the temp directory (temp-guard.ts) must be able to fail.
import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { tempDir } from './temp';

describe('temp directories of the tests', () => {
  let last = '';
  it('are in a directory of this run', () => {
    expect(process.env.MST_TEMP && tmpdir().startsWith(process.env.MST_TEMP)).toBe(true);
    last = tempDir('x-');
    writeFileSync(join(last, 'f'), 'x');
    expect(readdirSync(tmpdir())).toEqual([basename(last)]);
  });
  it('are gone after their test', () => {
    expect(existsSync(last)).toBe(false);
    expect(readdirSync(tmpdir())).toEqual([]);
  });
  // MST_LEAVE=1 npx vitest run test/temp.test.ts: must fail and name the file.
  it.runIf(process.env.MST_LEAVE)('left behind', () => { writeFileSync(join(tmpdir(), 'left-behind'), ''); });
});
