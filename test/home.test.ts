// The mark at the top left (common.tsx) leads to the first step from every page, in both modes, with every choice; and
// the label in the bar for what goes on meanwhile (task-pill.tsx). A real write is in scripts/electron-home-e2e.mjs.
import { afterEach, describe, expect, it } from 'vitest';
import type { ImagerApi, JobProgress, JobResult } from '../src/shared/ipc';
import { MESSAGES } from '../src/renderer/messages';
import { openPage, type Opened } from './page-harness';

let open: Opened[] = [];
const page = async (...a: Parameters<typeof openPage>) => { const p = await openPage(...a); open.push(p); return p; };
afterEach(() => { for (const p of open) p.close(); open = []; });
const en = (k: string) => MESSAGES[k].en;
const settings = (p: Opened) => p.click([...p.doc.querySelectorAll('.pf-v6-c-masthead button')].find((b) => b.textContent === en('settings'))!);
const pill = (p: Opened) => p.$('#task-pill')?.textContent ?? null;

describe.each(['simple', 'advanced'] as const)('%s mode', (mode) => {
  const first = mode === 'simple' ? '#s-boards' : '#board-tspi3m', board = mode === 'simple' ? '#s-board-input-tspi3m' : '#board-tspi3m', pre = mode === 'simple' ? 's-' : '';
  it('from every page to the first step, and what was chosen is still there', async () => {
    const p = await page({ mode });
    const mark = p.$('#home')!;
    expect([mark.tagName, mark.getAttribute('aria-label')]).toEqual(['BUTTON', `Maskrom Studio, ${en('home.go')}`]);
    await p.click(board); await p.next();
    await p.click(`#${pre}task-windows`);
    if (mode === 'simple') await p.click('#s-win'); else { await p.next(); await p.click([...p.doc.querySelectorAll('button')].find((b) => b.textContent === en('win.choose'))!); }
    await p.until(() => /Windows 11 Pro/.test(p.text()), 'the file'); await p.next();
    if (mode === 'advanced') {
      const type = async (id: string, text: string) => { const x = p.$<HTMLInputElement>(id)!; Object.getOwnPropertyDescriptor(p.win.HTMLInputElement.prototype, 'value')!.set!.call(x, text); x.dispatchEvent(new p.win.Event('input', { bubbles: true })); };
      await p.click('#first-skip'); await type('#acc-user', 'ann'); await type('#acc-password', 'secret'); await type('#acc-password2', 'secret');
    }
    const home = async (from: string) => {
      await p.click('#home');
      await p.until(() => p.$(first) && !p.$(first)!.closest('.page-away'), `the first step from ${from}`);
      expect(p.$<HTMLInputElement>(board)!.checked, from).toBe(true);
      expect(pill(p), from).toBeNull();
    };
    await home('a later step');
    for (const tab of ['general', 'downloads', 'ai', 'updates', 'about']) { await settings(p); await p.click(`#pf-tab-${tab}-settings`); await home(tab); }
    for (const x of ['ai', 'assistant', 'about', 'serial', 'repair'].slice(1)) { await p.click('#help-toggle'); await p.click(`#help-${x}`); await home(x); }
    // Everything chosen is there on the way to the end again; the password is nowhere on the disk.
    await p.next(); expect(p.$<HTMLInputElement>(`#${pre}task-windows`)!.checked).toBe(true); await p.next();
    if (mode === 'advanced') { expect(p.text()).toMatch(/Windows 11 Pro/); await p.next(); expect([p.$<HTMLInputElement>('#acc-user')!.value, p.$<HTMLInputElement>('#acc-password')!.value]).toEqual(['ann', 'secret']); }
    expect(JSON.stringify([p.calls, Object.entries(p.win.localStorage)])).not.toContain('secret');
  }, 60000);
  it('"Back" still gives the page one came from', async () => {
    const p = await page({ mode });
    await p.click(board); await p.next(); await settings(p); await p.click('#settings-back');
    expect(p.$(`#${pre}task-windows`)).toBeTruthy();
  });
});

describe('a write that goes on', () => {
  const start = async (o: { lang?: 'en' | 'zh-CN'; api?: Partial<ImagerApi> } = {}) => {
    let progress = (_: JobProgress) => {}, end = (_: JobResult) => {};
    const p = await page({ mode: 'advanced', ...o, api: {
      listDrives: async () => ({ targets: [{ device: '/dev/sdy', description: 'Card', size: 64e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null }], hidden: [] }) as never,
      onProgress: (f) => { progress = f; return () => {}; }, writeWinpeStick: () => new Promise((r) => { end = r; }), ...o.api } });
    await p.click('#board-tspi3m'); await p.next(); await p.click('#task-stick'); await p.next();
    await p.click('[id="stick-/dev/sdy"]'); await p.click('#review-understood'); await p.next();
    await p.until(() => p.$('.pf-v6-c-progress'), 'the run');
    return { p, to: async (n: number, stage: JobProgress['stage'] = 'write') => { progress({ stage, bytes: n, total: 100 }); await p.until(() => p.$(`.pf-v6-c-progress__bar[aria-valuenow="${n}"]`), `${n} %`); }, end: async (r: JobResult) => { end(r); await p.until(() => !/%/.test(pill(p) ?? ''), 'the end'); } };
  };
  it('is left and found again: one write, its measure, no second one beside it', async () => {
    const { p, to, end } = await start();
    const said = () => p.$('#task-said')!.textContent;
    await to(10); expect([pill(p), said()]).toEqual([null, '']);
    await p.click('#home'); await p.until(() => p.$('#board-tspi3m'), 'the first step');
    // What is written to a card or drive is downloaded and unpacked in the same bar before.
    await to(20, 'download'); expect(pill(p)).toBe(`${en('pill.get')}20%`);
    await to(30, 'decompress'); expect(pill(p)).toBe(`${en('pill.prepare')}30%`);
    await to(42); expect(pill(p)).toBe(`${en('pill.write')}42%`);
    const words = said(); await to(43); expect(said(), 'numbers are not read out').toBe(words);
    // Another job up to its last button.
    await p.next(); await p.click('#task-stick'); await p.next(); await p.click('[id="stick-/dev/sdy"]'); if (!p.$<HTMLInputElement>('#review-understood')!.checked) await p.click('#review-understood');
    expect(p.$('#start-wait')!.textContent).toBe(en('wait.run'));
    expect(p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary')!.disabled).toBe(true);
    await settings(p); expect(pill(p)).toMatch(/43%/);
    await p.click('#task-pill');
    expect([p.$('.pf-v6-c-progress__bar')!.getAttribute('aria-valuenow'), p.$('.pf-v6-c-wizard'), pill(p)]).toEqual(['43', null, null]);
    await p.click('#home'); await end({ ok: true } as JobResult);
    expect([pill(p), said()]).toEqual([en('pill.done'), en('pill.done')]);
    await p.click('#task-pill'); await p.until(() => p.$('#save-log'), 'the result');
    await p.click('#home'); expect(pill(p)).toBeNull();
    expect(p.calls.filter(([n]) => n === 'writeWinpeStick').length).toBe(1);
    expect(p.calls.map(([n]) => n)).not.toContain('cancel');
  }, 60000);
  it('a file for the next job is not read meanwhile: the run needs the main process for its next step', async () => {
    const { p, to } = await start();
    await to(10); await p.click('#home'); await p.next();
    await p.click('#task-armbian'); await p.next();
    await p.click('#armbian-from-file'); await p.click('#armbian-local-choose');
    expect(p.$('#armbian-local-choose-error')!.textContent).toContain(en('wait.run'));
    // A dropped one is no other case.
    const e = new p.win.Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: { files: [new File(['x'], 'mine.img')], items: [], types: ['Files'] } });
    p.$('#armbian-local-choose-area')!.dispatchEvent(e);
    await new Promise((r) => { setTimeout(r, 50); });
    expect([p.$('#armbian-local-choose-error')!.textContent!.includes(en('wait.run')), e.defaultPrevented]).toEqual([true, true]);
    expect(p.calls.map(([n]) => n)).not.toContain('pickArmbian');
    expect(pill(p)).toMatch(/10%/);
  }, 60000);
  it('a failure stays until it was looked at', async () => {
    const { p, end } = await start({ lang: 'zh-CN' });
    await p.click('#home'); await end({ ok: false, reason: 'x' } as JobResult);
    expect(pill(p)).toBe('失败，查看原因');
    await p.click('#home'); expect(pill(p)).toBe('失败，查看原因');
    await p.click('#task-pill'); expect(pill(p)).toBeNull();
  }, 60000);
  it('two tasks: a list, each leads to its page', async () => {
    const { p, end } = await start({ api: { checkUpdate: async () => ({ state: 'newer', offer: { version: '9.9.9', url: 'https://github.com/x', beta: false, notes: 'x', kind: 'appimage', asset: { name: 'a', size: 100 } } }), installUpdate: () => new Promise(() => {}) } });
    await p.click('#home'); await end({ ok: true } as JobResult);
    await p.click('#help-toggle'); await p.click('#help-about'); await p.click('#update-go'); await p.click('#home');
    expect(pill(p)).toBe('2 tasks');
    await p.click('#task-pill');
    expect(p.$('#task-run')!.textContent).toBe('Write: Done');
    expect(p.$('#task-update')!.textContent).toBe('Downloading 0%');
    await p.click('#task-update'); expect(p.$('#updates-page')).toBeTruthy(); expect(pill(p)).toBe('Done');
    await p.click('#task-pill'); expect(p.$('#save-log')).toBeTruthy();
  }, 60000);
});
