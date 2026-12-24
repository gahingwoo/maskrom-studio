// Where the two modes still answer the same question differently, shown on the
// real page (docs/dev/one-core.md has the list). When one is mended its test
// here is turned round and golden/ recorded again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { job, pickBoard, pickTask, pickWindows, start, type Choices } from '../../src/job';
import type { BoardId } from '../../src/woa/boards';
import { simpleOffers } from '../../src/woa/armbian-restore';
import { Page } from './app';
import { text } from './react-stand-in';
import { offers, windowsFile, world, type WorldId } from './worlds';

let page: Page;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { page?.close(); vi.useRealTimers(); });

const open = async (b: BoardId, mode: Choices['mode'], w: WorldId = 'usual') => { page = await new Page(world(w, b), mode).open(); };
const begun = (b: BoardId, mode: Choices['mode'], task: Choices['task'], more: Partial<Choices> = {}): Choices => ({
  ...pickTask(pickBoard(start(mode), world('usual', b), b), task!), ...(task === 'armbian' ? { armbian: simpleOffers(offers(b)).recommended } : {}), ...more });

it('what is trimmed stays from Advanced to Simple mode, and is named there', async () => {
  await open('tspi3m', 'advanced');
  await page.make(pickWindows(begun('tspi3m', 'advanced', 'windows', { trim: { ...start('advanced').trim, chrome: false } }), windowsFile('RK3576', [22631])));
  await page.switchTo('simple');
  expect(text(page.find('hidden-choices'))).toContain('@hidden.trim');
  await page.set(page.tick);
  expect((await page.run()).find((x) => x.startsWith('prepareExtras'))).not.toMatch(/\bchrome\b/);
});

describe('what stops where', () => {
  it('a missing default system stops at the choice in Simple mode, on the last page in Advanced mode', async () => {
    const c = (mode: Choices['mode']) => ({ ...pickWindows(begun('tspi3m', mode, 'windows'), windowsFile('RK3576', [22631])), skipSetup: false, withArmbian: true, hybridImage: 'Resolute_vendor_gnome' });
    await open('tspi3m', 'simple');
    await page.make(c('simple'));
    expect(page.see().pages).toEqual(['s-board', 's-what stop', 's-ready closed', 's-confirm closed']);
    page.close();
    await open('tspi3m', 'advanced');
    await page.make(c('advanced'));
    expect(page.see()).toMatchObject({ pages: ['board', 'task', 'windows', 'setup', 'review'], start: { on: false, why: '@why.hybrid.default' } });
  });
  it('a box that is not ticked is a reason in both modes', async () => {
    for (const mode of ['simple', 'advanced'] as const) {
      if (mode === 'advanced') page.close();
      await open('cm5io', mode);
      await page.make(begun('cm5io', mode, 'armbian'));
      expect(page.see().start).toMatchObject({ on: false, why: '@review.tick' });
    }
  });
});

it('an assistant is told for a plan what the model says is erased', async () => {
  await open('cm5io', 'simple');
  const p = await page.assistant({ method: 'plan', client: { id: 1, name: 'Test' } as never, choice: { board: 'cm5io', task: 'armbian' } });
  expect(JSON.stringify(p)).toContain(`@${(job(begun('cm5io', 'simple', 'armbian'), world('usual', 'cm5io')).erased.short as { key: string }).key}`);
  expect((p as unknown as { result: { digest?: string } }).result.digest).toBeTruthy();
});
