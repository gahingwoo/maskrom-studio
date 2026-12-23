// Where the two modes, the assistant and the board list answer the same
// question differently today, shown on the real page. docs/dev/one-core.md
// has the list with files and lines. Each of these is probably a fault: when
// one is mended, its test here is turned round and golden/ recorded again.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { job, pickBoard, pickTask, pickWindows, start, type Choices } from '../../src/job';
import type { BoardId } from '../../src/woa/boards';
import type { SimpleTask } from '../../src/woa/simple-mode';
import { simpleOffers } from '../../src/woa/armbian-restore';
import { Page } from './app';
import { offers, windowsFile, world, type WorldId } from './worlds';

let page: Page;
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { page?.close(); vi.useRealTimers(); });

const open = async (b: BoardId, mode: Choices['mode'], w: WorldId = 'usual') => { page = await new Page(world(w, b), mode).open(); };
const begun = (b: BoardId, mode: Choices['mode'], task: Choices['task'], more: Partial<Choices> = {}): Choices => ({
  ...pickTask(pickBoard(start(mode), world('usual', b), b), task!), ...(task === 'armbian' ? { armbian: simpleOffers(offers(b)).recommended } : {}), ...more });
const row = (key: string) => page.see().rows.find(([k]) => k === key)?.[1];
const claude = { id: 1, name: 'Test' } as never;
const plan = async (board: BoardId, task: SimpleTask, more: { image?: string } = {}) => page.assistant({ method: 'plan', client: claude, choice: { board, task, ...more } });

describe('another board after the Windows file was chosen', () => {
  const with24H2 = (mode: Choices['mode']) => ({ ...pickWindows(begun('tspi4m', mode, 'windows'), windowsFile('RK3588', [26100])), account: { ...start(mode).account, user: 'ann', password: 'pw' }, password2: 'pw' });
  it('Simple mode keeps 24H2, checked for the TaishanPi 4M, for a TaishanPi 3M that cannot run it', async () => {
    await open('tspi3m', 'simple');
    await page.make(with24H2('simple'));
    await page.card('s-board-input-tspi3m');
    await page.set('s-understand');
    expect(row('@s.confirm.version')).toContain('(26100)');
    expect(page.see().start.on).toBe(true);
    expect((await page.run()).pop()).toMatch(/^worker kind=stage boardId=tspi3m/);
  });
  it('Advanced mode asks for the file again', async () => {
    await open('tspi3m', 'advanced');
    await page.make(with24H2('advanced'));
    await page.set('board-tspi3m');
    expect(page.see().pages).toContain('windows stop');
  });
});

describe('from Advanced to Simple mode', () => {
  it('a wrong SSH key keeps Start off, and Simple mode has no field for it', async () => {
    await open('tspi3m', 'advanced');
    await page.make(pickWindows(begun('tspi3m', 'advanced', 'windows', { sshKey: 'nonsense' }), windowsFile('RK3576', [22631])));
    expect(await page.switchTo('simple')).toEqual([]);
    await page.set('s-understand');
    expect(page.see().start).toEqual({ label: '@s.start', on: false, why: '@why.setup' });
    expect(page.see().pages).toEqual(['s-board', 's-what', 's-ready', 's-confirm']);
  });
  it('SSH off and a folder of drivers go on in silence, the trimming goes back in silence', async () => {
    await open('tspi3m', 'advanced');
    const own = { token: 'd', name: 'mine', files: 3, bytes: 1000, infs: 1 };
    await page.make(pickWindows(begun('tspi3m', 'advanced', 'windows', { ssh: false, drivers: own, trim: { ...start('advanced').trim, chrome: false } }), windowsFile('RK3576', [22631])));
    expect(await page.switchTo('simple')).toEqual([]);
    expect(page.see().rows.flat().join()).not.toMatch(/mine|ssh/i);
    await page.set('s-understand');
    const extras = (await page.run()).find((x) => x.startsWith('prepareExtras'))!;
    expect(extras).toContain('drivers=d');
    expect(extras).not.toMatch(/\bssh\b/);
    expect(extras).toMatch(/\bchrome\b/);
  });
  it('UEFI settings chosen for an update are still written, and the Confirm page does not say so', async () => {
    await open('tspi3m', 'advanced');
    await page.make(begun('tspi3m', 'advanced', 'upgrade', { settings: { OsPickerTimeout: 9 } }));
    expect(row('@review.uefiSettings')).toContain('9');
    expect(await page.switchTo('simple')).toEqual([]);
    expect(page.see().rows.flat().join()).not.toMatch(/uefiSettings|OsPicker/);
    expect((await page.run()).pop()).toContain('OsPickerTimeout=9');
  });
});

describe('a drive', () => {
  it('chosen before a larger image is written though the page shows it as too small, in both modes', async () => {
    for (const mode of ['simple', 'advanced'] as const) {
      if (mode === 'advanced') page.close();
      await open('rock4d', mode);
      // 8 GB are enough for the image without a desktop, not for GNOME.
      await page.make(begun('rock4d', mode, 'armbian', { armbian: 'Trixie_vendor_minimal', drive: '/dev/sdz' }));
      if (mode === 'simple') await page.card('s-armbian-input-Resolute_vendor_gnome'); else await page.pickRow('offer-Resolute_vendor_gnome');
      expect(page.find('stick-/dev/sdz')!.props).toMatchObject({ isDisabled: true, isChecked: false });
      await page.set(mode === 'simple' ? 's-understand' : 'review-understood');
      expect(page.see().start.on).toBe(true);
      expect((await page.run()).pop()).toBe('writeDrive kind=armbian board=rock4d id=Resolute_vendor_gnome device=/dev/sdz');
    }
  });
  it('for the first place of the ROCK 4D is not looked for in Advanced mode', async () => {
    await open('rock4d', 'advanced');
    await page.make(begun('rock4d', 'advanced', 'windows'));
    expect(page.see().drives).toEqual({ disk: [] });
    await page.press('@refresh');
    expect(page.see().drives).toEqual({ disk: ['/dev/sdx', '/dev/sdy'] });
  });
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
  it('a box that is not ticked is a reason in Advanced mode and silence in Simple mode', async () => {
    await open('cm5io', 'simple');
    await page.make(begun('cm5io', 'simple', 'armbian'));
    expect(page.see().start).toMatchObject({ on: false, why: null });
    page.close();
    await open('cm5io', 'advanced');
    await page.make(begun('cm5io', 'advanced', 'armbian'));
    expect(page.see().start).toMatchObject({ on: false, why: '@review.tick' });
  });
});

describe('an assistant', () => {
  const boards = async () => {
    const r = await page.assistant({ method: 'boards', client: claude });
    return ((r as unknown as { result: { boards: Array<{ id: string; tasks: Array<{ id: string; erases: string; open_on_this_computer: boolean }> }> } }).result).boards;
  };
  it('hears from the list that the firmware stays, and from the plan that everything goes, with firmware that cannot start Armbian', async () => {
    await open('tspi3m', 'simple', 'old-firmware');
    const armbian = (await boards()).find((b) => b.id === 'tspi3m')!.tasks.find((t) => t.id === 'armbian')!;
    expect(armbian.erases).toBe('@s.erase.armbianKeep');
    const p = await plan('tspi3m', 'armbian');
    expect(JSON.stringify(p)).toContain('@s.erase.all');
    expect(JSON.stringify(p)).not.toContain('@s.erase.armbianKeep');
  });
  it('is told the same as the model says for a plan', async () => {
    await open('cm5io', 'simple');
    const p = await plan('cm5io', 'armbian');
    const c = begun('cm5io', 'simple', 'armbian');
    expect(JSON.stringify(p)).toContain(`@${(job(c, world('usual', 'cm5io')).erased.short as { key: string }).key}`);
    expect((p as unknown as { result: { digest?: string } }).result.digest).toBeTruthy();
  });
});
