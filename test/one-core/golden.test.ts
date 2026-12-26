// What the app decides today, for every board, task and typical choice,
// recorded from the real page (app.ts). It protects the move to one job model
// (docs/dev/one-core.md): a change here is a change a person would notice.
//   npx vitest run test/one-core                    compare
//   UPDATE_GOLDEN=1 npx vitest run test/one-core    record what the page does now
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WOA_BOARDS } from '../../src/woa/boards';
import type { Mode } from '../../src/job';
import { simpleBoards } from '../../src/woa/simple-mode';
import { Page } from './app';
import { cases } from './cases';
import { golden, goldenCases, record, recordCases, UPDATE, type Answer } from './golden';
import { world, type WorldId } from './worlds';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const all = cases();
for (const b of WOA_BOARDS) {
  describe(b.name, () => {
    const known = goldenCases(b.id);
    const now: Record<string, Answer> = {};
    const mine = all.filter((c) => c.board === b.id);
    for (const c of mine) {
      it(c.name, async () => {
        const page = await new Page(world(c.world, b.id), c.choices.mode).open();
        try {
          await page.make(c.choices);
          const seen = page.see();
          const does = seen.start.on && c.choices.task !== 'partitions' ? await page.run() : null;
          const got: Answer = { ...seen, ...(does ? { does } : {}), ...(page.windowSeen ? { read: page.windowSeen } : {}) };
          now[c.name] = got;
          if (!UPDATE) expect(got).toEqual(known[c.name]);
        } finally { page.close(); }
      });
    }
    it('has no two cases of one name, and no recorded one that is gone', () => {
      expect(new Set(mine.map((c) => c.name)).size).toBe(mine.length);
      if (!UPDATE) expect(Object.keys(known).filter((k) => !mine.some((c) => c.name === k))).toEqual([]);
    });
    afterAll(() => { if (UPDATE) recordCases(b.id, now); });
  });
}

describe('the tasks each board has', () => {
  const known = golden<string[]>('tasks');
  const now: Record<string, string[]> = {};
  for (const b of WOA_BOARDS) {
    for (const mode of ['simple', 'advanced'] as Mode[]) {
      for (const w of ['usual', 'no-lists', 'no-other', 'no-usb-disk', 'win32', 'win32-build', 'here'] as WorldId[]) {
        // A board Simple mode does not show.
        if (mode === 'simple' && !simpleBoards(world(w, b.id).releases).includes(b.id)) continue;
        const name = `${b.id} ${mode} [${w}]`;
        it(name, async () => {
          const page = await new Page(world(w, b.id), mode).open();
          try {
            if (mode === 'simple') await page.card(`s-board-input-${b.id}`); else await page.set(`board-${b.id}`);
            now[name] = page.tasks();
            if (!UPDATE) expect(now[name]).toEqual(known[name]);
          } finally { page.close(); }
        });
      }
    }
  }
  afterAll(() => { if (UPDATE) record('tasks', now); });
});
