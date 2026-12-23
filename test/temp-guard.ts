// Before each test file: a temp directory of its own (os.tmpdir() of the file, and of what it starts).
// After it: nothing may be left there, or the file fails and names it. temp.ts has the helper.
import { mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll } from 'vitest';
import { removeTemp } from './temp';

const dir = mkdtempSync(join(process.env.MST_TEMP!, 't-'));
for (const k of ['TMPDIR', 'TMP', 'TEMP']) process.env[k] = dir;

// Registered first, so it runs after the file's own afterAll.
afterAll(() => {
  const left = readdirSync(dir);
  removeTemp(dir);
  // Windows keeps files that are still open.
  if (left.length && process.platform !== 'win32') throw new Error(`Left in the temp directory: ${left.join(', ')}. Use tempDir() of test/temp.ts.`);
});
