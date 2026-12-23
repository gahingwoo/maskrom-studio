// How CI splits the Electron tests over its machines (scripts/run-e2e.mjs):
// a test that is in no part would never run, and nobody would see it.
//   npx vitest run test/run-e2e.test.ts
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AGAIN_VIA_ROCKUSB, allJobs, howToRun, seconds, shard } from '../scripts/run-e2e.mjs';

describe('the Electron tests split over several machines', () => {
  const jobs = allJobs() as string[];
  it.each([1, 2, 4, 7])('in %i parts each runs exactly once', (of) => {
    const parts = Array.from({ length: of }, (_x, i) => shard(jobs, i + 1, of) as string[]);
    expect(parts.flat().sort()).toEqual([...jobs].sort());
  });
  it('a new script is in a part without being entered anywhere', () => {
    const more = allJobs(['electron-woa-e2e.mjs', 'electron-new-thing-e2e.mjs', 'shots.mjs']);
    expect(more).toEqual(['new-thing', 'woa', 'woa@rockusb']);
    expect([1, 2].flatMap((n) => shard(more, n, 2) as string[])).toContain('new-thing');
  });
  it('four parts take about the same time', () => {
    const t = [1, 2, 3, 4].map((n) => (shard(jobs, n, 4) as string[]).reduce((s, j) => s + seconds(j), 0));
    expect(Math.max(...t) - Math.min(...t)).toBeLessThan(60);
  });
  it('the ones run again through the Windows way exist and read VIA_ROCKUSB', () => {
    for (const n of AGAIN_VIA_ROCKUSB) expect(jobs).toContain(`${n}@rockusb`);
    expect(howToRun('woa@rockusb')).toBe('npm run build && VIA_ROCKUSB=1 xvfb-run -a node scripts/electron-woa-e2e.mjs');
  });
  it('the workflow runs all of its parts', () => {
    const yml = readFileSync(join(__dirname, '..', '.github', 'workflows', 'checks.yml'), 'utf8');
    const parts = /shard: \[([\d, ]+)\]/.exec(yml)![1].split(',').map(Number);
    const of = Number(/--shard \$\{\{ matrix\.shard \}\}\/(\d+)/.exec(yml)![1]);
    expect(parts).toEqual(Array.from({ length: of }, (_x, i) => i + 1));
  });
});

describe('the hints after a run', () => {
  it('name the command for one failed test, and what was left out', async () => {
    const { hints } = await import('./hint-reporter');
    expect(hints([{ file: 'test/a.test.ts', failed: ['it\'s \\(one\\)'], skipped: 0 }, { file: 'test/b.test.ts', failed: [], skipped: 2 }])).toEqual([
      '', 'To run only what failed:', "  npx vitest run test/a.test.ts -t 'it'\\''s \\(one\\)'",
      '', expect.stringMatching(/^Left out here/), '  test/b.test.ts: 2',
    ]);
    expect(hints([{ file: 'test/a.test.ts', failed: [], skipped: 0 }])).toEqual([]);
  });
});
