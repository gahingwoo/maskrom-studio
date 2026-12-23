// Who waits for whom while an assistant helps (renderer/assistant.tsx, assistant-guide.tsx): on the real page in jsdom.
// The person clicks first, is ahead, is on another board, goes back: none of it may end in a wait for nothing.
import { afterEach, describe, expect, it } from 'vitest';
import { MESSAGES } from '../src/renderer/messages';
import { openPage, windowsFile, type Opened, type Options } from './page-harness';

const open: Opened[] = [];
const page = async (o: Options = {}) => { const p = await openPage({ lang: 'zh-CN', ...o }); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop()!.close(); });
const plan = (p: Opened, board = 'tspi3m', task = 'windows', more = {}) => p.assistant.say({ method: 'plan', choice: { board, task, ...more } });
const progress = async (p: Opened) => (await p.assistant.say({ method: 'progress' })).result;
const now = (p: Opened) => p.$('#ai-now')?.textContent ?? '';
const chosen = (p: Opened) => p.doc.querySelector<HTMLInputElement>('input[name="s-task"]:checked')?.id;
const heading = (p: Opened) => p.$('.pf-v6-c-wizard h2')?.textContent;
const pickBoard = async (p: Opened, id: string) => { await p.click(`#s-board-input-${id}`); };

describe('an assistant and the person at the pages', () => {
  it('says at once that nothing is to be done, and what is, with a button for exactly that', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    expect(now(p)).toBe('这里不用操作。请在聊天里告诉 “Claude” 你想做什么。');
    expect((await progress(p)).state).toBe('idle');
    const r = await plan(p);
    expect(r).toMatchObject({ ok: true, result: { person_must: '现在请选择 Windows 文件', button: '选择 Windows 文件', page: '做什么' } });
    expect((r.result.missing as Array<{ what: string }>)[0].what).toBe('windows_file');
    await p.until(() => heading(p) === '做什么' && now(p) === '现在请选择 Windows 文件', 'the page with the file button');
    expect(p.$('#s-win')!.hasAttribute('data-assistant-mark'), 'the button is marked').toBe(true);
    expect(p.doc.querySelectorAll('[data-assistant-mark]').length).toBe(1);
    const waiting = await progress(p);
    expect(waiting).toMatchObject({ state: 'waiting_for_choice', person_must: '现在请选择 Windows 文件', button: '选择 Windows 文件' });
    // The bar's button opens the file dialog, as the page's own does.
    await p.click('#ai-do');
    await p.until(() => p.$('#s-win-ok'), 'the file');
    const then = await progress(p);
    expect(then.change_key, 'a wait for it ends').not.toBe(waiting.change_key);
    expect(then).toMatchObject({ state: 'idle' });
    const done = await plan(p);
    expect(done.result.digest).toBeTruthy();
    expect(done.result.person_must).toBeUndefined();
    await p.until(() => now(p) === '这里不用操作。需要选择的都选好了，请回到和 “Claude” 的聊天。', 'nothing to do');
  });

  it('the person clicked the very board first: no question, no wait, and the file they chose stays', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    await pickBoard(p, 'tspi3m');
    expect((await plan(p)).ok, 'right after the click').toBe(true);
    await p.until(() => chosen(p) === 's-task-windows', 'the task, filled in');
    await p.click('#s-win');
    await p.until(() => p.$('#s-win-ok'), 'the file');
    const r = await plan(p);
    expect(r.result.digest).toBeTruthy();
    expect(p.$('#ai-change')).toBeNull();
  });

  it('the person is ahead: the plan finds everything chosen and turns no page back', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    await pickBoard(p, 'tspi3m');
    await p.next(); await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the file');
    await p.next(); await p.next();
    await p.until(() => p.$('#s-confirm-page'), 'Confirm');
    const r = await plan(p);
    expect(r.result.digest).toBeTruthy();
    expect(p.$('#s-confirm-page'), 'still there').toBeTruthy();
    // It asks: the person stands before that very Start button, so no window comes over it.
    const q = await p.assistant.say({ method: 'request', choice: { board: 'tspi3m', task: 'windows' }, digest: r.result.digest });
    expect(q).toMatchObject({ ok: true, result: { state: 'waiting_for_choice', page: '确认' } });
    expect(p.$('#confirm-window')).toBeNull();
    expect(await progress(p)).toMatchObject({ state: 'waiting_for_choice', page: '确认' });
  });

  it('the person is on another board: the app asks them, and either answer goes on', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    await pickBoard(p, 'rock4d');
    const r = await plan(p);
    expect(r).toMatchObject({ ok: true, result: { state: 'waiting_for_person' } });
    expect(r.result.digest).toBeUndefined();
    await p.until(() => p.$('#ai-change'), 'the question');
    expect(p.$('#ai-change')!.textContent).toMatch(/“Claude” 想改变你的选择.*TaishanPi 3M, 安装 Windows.*Radxa ROCK 4D/);
    expect(p.doc.activeElement?.id, 'the focus is on neither button').not.toMatch(/ai-change-(yes|no)/);
    expect(await progress(p)).toMatchObject({ state: 'waiting_for_person' });
    // Not by a script, and not in the first two seconds.
    expect((p.$('#ai-change-yes') as HTMLButtonElement).disabled).toBe(true);
    await p.until(() => !(p.$('#ai-change-yes') as HTMLButtonElement).disabled, 'armed');
    await p.click('#ai-change-yes');
    expect(p.$('#ai-change')).toBeTruthy();
    await p.hand('#ai-change-no');
    await p.until(() => !p.$('#ai-change'), 'closed');
    expect(p.$<HTMLInputElement>('#s-board-input-rock4d')!.checked, 'their choice stays').toBe(true);
    expect(await progress(p)).toMatchObject({ state: 'idle', code: 'CHOICE_KEPT' });
    expect((await plan(p)).code, 'the same thing is not asked twice').toBe('CHOICE_KEPT');
    // What the person has is planned without a question.
    expect((await plan(p, 'rock4d')).ok).toBe(true);
    // Another change, and this time they agree.
    await p.until(() => p.$('#s-task-armbian'), 'the tasks');
    await p.click('#s-task-armbian');
    expect((await plan(p, 'rock4d')).result.state).toBe('waiting_for_person');
    await p.hand('#ai-change-yes');
    await p.until(() => chosen(p) === 's-task-windows', 'changed');
    expect((await plan(p, 'rock4d')).result).toMatchObject({ person_must: '现在请选择 Windows 文件' });
  }, 60000);

  it('does not change anything on the Confirm page: the question comes when the person leaves it', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    await pickBoard(p, 'tspi3m');
    await p.next(); await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the file');
    await p.next(); await p.next(); await p.until(() => p.$('#s-confirm-page'), 'Confirm');
    const r = await plan(p, 'tspi3m', 'upgrade');
    expect(r.result).toMatchObject({ state: 'waiting_for_person' });
    await new Promise((f) => { setTimeout(f, 100); });
    expect(p.$('#ai-change')).toBeNull();
    expect(now(p)).toBe('“Claude” 在等你：你正在“确认”页');
    await p.click([...p.doc.querySelectorAll('.pf-v6-c-wizard__footer button')].find((x) => x.textContent === MESSAGES.back['zh-CN'])!);
    await p.until(() => p.$('#ai-change'), 'the question');
  });

  it('the person goes back: the page is not taken away from them, and the bar offers the way', async () => {
    const p = await page();
    await p.assistant.connect();
    await plan(p);
    await p.until(() => p.$('#s-win'), 'the file button');
    await p.click('#ai-do');
    await p.until(() => p.$('#s-win-ok'), 'the file');
    expect((await plan(p)).result).toMatchObject({ person_must: '现在请让开发板进入刷机模式并连接', page: '准备' });
    await p.until(() => heading(p) === '准备' && p.$('#maskrom-live')?.hasAttribute('data-assistant-mark'), 'how to connect');
    await p.click([...p.doc.querySelectorAll('.pf-v6-c-wizard__footer button')].find((x) => x.textContent === MESSAGES.back['zh-CN'])!);
    await p.until(() => heading(p) === '做什么', 'back');
    await plan(p);
    await new Promise((f) => { setTimeout(f, 100); });
    expect(heading(p), 'a plan that finds the same does not turn the page').toBe('做什么');
    expect(p.$('#ai-do')!.textContent).toBe('查看步骤');
    await p.click('#ai-do');
    await p.until(() => heading(p) === '准备', 'the button does');
    // Connecting the board is a change get_progress returns with.
    const before = await progress(p);
    p.plug(0x350e);
    await p.until(() => /不用操作/.test(now(p)), 'seen');
    expect((await progress(p)).change_key).not.toBe(before.change_key);
  });

  it('show_step turns to a page and does nothing else', async () => {
    const p = await page();
    await p.assistant.connect();
    expect((await p.assistant.say({ method: 'show', step: 'connect' })).result).toMatchObject({ shown: '开发板', not_yet: '准备', person_must: '现在请选择开发板' });
    await pickBoard(p, 'tspi3m');
    expect((await p.assistant.say({ method: 'show', step: 'file' })).result).toMatchObject({ shown: '做什么', person_must: '现在请选择做什么' });
    expect(chosen(p)).toBeUndefined();
    expect(p.calls.filter(([n]) => /pick|prepare|write|hash|serve/i.test(n))).toEqual([]);
  });

  it('in Advanced mode the bar has the switch, and the assistant is told', async () => {
    const p = await page({ mode: 'advanced' });
    await p.assistant.connect();
    expect((await plan(p)).code).toBe('ADVANCED_MODE');
    await p.until(() => p.$('#ai-do')?.textContent === '切换到简单模式', 'the button');
    expect(await progress(p)).toMatchObject({ state: 'waiting_for_choice', button: '切换到简单模式' });
    await p.click('#ai-do');
    await p.until(() => p.$('#s-boards'), 'Simple mode');
  });

  it('a file that does not fit is said at the button, with its own code when 22H2 and 23H2 cannot be told apart', async () => {
    const f = windowsFile('RK3588');
    f.editions[0] = { ...f.editions[0], build: 22621, sure: false, version: null, refuse: 'x', check: { level: 'refuse', code: 'unsure', vars: { build: '22621', soc: 'RK3588' } } };
    const p = await page({ api: { pickWindows: async () => f } });
    await p.assistant.connect();
    await plan(p, 'tspi4m');
    await p.click('#ai-do');
    await p.until(() => /换一个 Windows 文件/.test(now(p)), 'another file');
    const r = await plan(p, 'tspi4m');
    expect(r.result.blocked).toMatchObject({ code: 'WINDOWS_UNSURE' });
    expect(p.text()).toContain('这个文件可能是 22H2，也可能是 23H2，程序无法分辨');
    expect(p.$('#ai-do')!.textContent, 'the choice stays open').toBe('选择 Windows 文件');
  });

  it('download gets the drivers and checks the Windows file too', async () => {
    const p = await page({ api: { prepareWinpe: async () => ({ token: 'a', url: '', size: 1, name: 'a' }), prepareFirmware: async () => ({ token: 'b', url: '', size: 1, name: 'b' }), prepareExtras: async () => ({ files: [] }) as never, hashWindows: async () => ({ sha256: 'x' }) } });
    p.plug(0x350e);
    await p.assistant.connect();
    await plan(p); await p.click('#ai-do'); await p.until(() => p.$('#s-win-ok'), 'the file');
    const r = await plan(p);
    expect((await p.assistant.say({ method: 'download', choice: { board: 'tspi3m', task: 'windows' }, digest: r.result.digest })).result.state).toBe('downloading');
    let s: Record<string, unknown> = {};
    for (let i = 0; i < 100 && s.state !== 'succeeded'; i++) { await new Promise((f) => { setTimeout(f, 20); }); s = await progress(p); }
    expect(s.state).toBe('succeeded');
    const extras = p.calls.find(([n]) => n === 'prepareExtras')!;
    expect(extras[1][0]).toMatchObject({ boardId: 'tspi3m', build: 22631, target: 'emmc' });
    expect(p.calls.some(([n]) => n === 'hashWindows')).toBe(true);
  });
});
