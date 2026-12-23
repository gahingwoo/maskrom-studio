// A directory of its own for a test, gone when the test has finished, also when it failed. In a describe
// block, outside the tests, it goes after the block.
//
// The system's temp directory is replaced for every test file (temp-guard.ts), and a file that leaves
// something there fails.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, onTestFinished } from 'vitest';

export function removeTemp(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (e) {
    // Windows keeps a file that is still open; temp-root.ts takes the rest away at the end.
    if (process.platform !== 'win32') throw e;
  }
}

export function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try { onTestFinished(() => removeTemp(dir)); } catch { afterAll(() => removeTemp(dir)); }
  return dir;
}
