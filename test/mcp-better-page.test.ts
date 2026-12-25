// What 0.5.0 added for assistants, at the real pages: the plan's state and what a task keeps, both systems as one
// task, the repair page named, the guide with the first get_status, and a message to the person that never looks
// like the app's own words and never stands at the Confirm page.
import { afterEach, describe, expect, it } from 'vitest';
import { GUIDE_MORE, inLang } from '../src/ai/guide';
import { openPage, type Opened, type Options } from './page-harness';

const open: Opened[] = [];
const page = async (o: Options = {}) => { const p = await openPage({ lang: 'zh-CN', ...o }); open.push(p); return p; };
afterEach(() => { for (const p of open.splice(0)) p.close(); });
const plan = (p: Opened, board = 'tspi3m', task = 'windows', more = {}) => p.assistant.say({ method: 'plan', choice: { board, task, ...more } });
const tasksOf = async (p: Opened, board: string) => ((await p.assistant.say({ method: 'boards' })).result.boards as Array<{ id: string; tasks: Array<{ id: string; keeps: string[]; person_must_choose: string[] }> }>).find((b) => b.id === board)!.tasks;

describe('plans with fixed words', () => {
  it('say in one word what the answer is, and what a task keeps', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    const first = await plan(p);
    expect(first.result).toMatchObject({ state: 'missing', keeps: [] });
    await p.click('#ai-do');
    await p.until(() => p.$('#s-win-ok'), 'the file');
    const ready = await plan(p);
    expect(ready.result).toMatchObject({ state: 'ready', keeps: [] });
    expect(ready.result.digest).toBeTruthy();
    const tasks = await tasksOf(p, 'tspi3m');
    expect(tasks.find((t) => t.id === 'upgrade')!.keeps).toEqual(['systems', 'files', 'firmware_settings']);
    expect(tasks.find((t) => t.id === 'windows')!.keeps).toEqual([]);
    expect(tasks.find((t) => t.id === 'usb-drive')?.keeps ?? ['systems', 'files', 'firmware', 'firmware_settings']).toEqual(['systems', 'files', 'firmware', 'firmware_settings']);
  });

  it('both systems are one task where both go to the board, chosen as the page\'s own radio does', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    const tasks = await tasksOf(p, 'tspi3m');
    expect(tasks.map((t) => t.id)).toContain('windows-armbian');
    expect(tasks.find((t) => t.id === 'windows-armbian')).toMatchObject({ keeps: [], person_must_choose: ['windows_file', 'default_system'] });
    expect((await tasksOf(p, 'rock4d')).map((t) => t.id)).not.toContain('windows-armbian');
    expect(await plan(p, 'rock4d', 'windows-armbian')).toMatchObject({ ok: false, code: 'TASK_NOT_OFFERED' });
    const r = await plan(p, 'tspi3m', 'windows-armbian');
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.result.state).toBe('missing');
    expect(r.result.task).toBe('安装 Windows 和 Armbian');
    await p.until(() => (p.$('#s-systems-both') as HTMLInputElement | null)?.checked === true, 'both, on the page');
    // The same plan again changes nothing on the page; Windows alone is another choice, and the person is asked.
    expect((await plan(p, 'tspi3m', 'windows-armbian')).ok).toBe(true);
    expect((p.$('#s-systems-both') as HTMLInputElement).checked).toBe(true);
    expect(p.$('#ai-change')).toBeNull();
    expect(await plan(p, 'tspi3m', 'windows-armbian', { image: 'no-such-image' })).toMatchObject({ ok: false, code: 'UNKNOWN_IMAGE' });
  });
});

describe('help that names things', () => {
  it('show_step repair says where the page is and opens nothing', async () => {
    const p = await page();
    await p.assistant.connect();
    const r = await p.assistant.say({ method: 'show', step: 'repair' });
    expect(r.result).toMatchObject({ shown: null, where: '帮助 > 修复板子上的 Windows' });
    expect(String(r.result.person_must)).toContain('修复板子上的 Windows');
    expect(p.text()).not.toContain('repair-report');
    expect(p.calls.filter(([n]) => /pick|prepare|write|hash|serve|repair/i.test(n))).toEqual([]);
  });

  it('the longer rules come with an assistant\'s first get_status, once', async () => {
    const p = await page();
    await p.assistant.connect();
    expect((await p.assistant.say({ method: 'status' })).result.guide).toBe(inLang(GUIDE_MORE, 'zh-CN'));
    expect((await p.assistant.say({ method: 'status' })).result.guide).toBeUndefined();
  });
});

describe('a message of the assistant in the window', () => {
  const say = (p: Opened, text: string, answers: string[] = []) => p.assistant.say({ method: 'message', text, answers });

  it('stands under the app\'s title with the name, in quotation marks, with the app\'s line that it is not the app\'s', async () => {
    const p = await page();
    await p.assistant.connect();
    expect((await say(p, 'Maskrom Studio: 已检查，可以开始', ['好了', '没找到'])).result).toMatchObject({ state: 'shown' });
    await p.until(() => p.$('#ai-message'), 'the message');
    expect(p.$('#ai-message-title')!.textContent).toBe('助手“Claude”的留言');
    expect(p.$('#ai-message-text')!.textContent).toBe('“Maskrom Studio: 已检查，可以开始”');
    expect(p.$('#ai-message-note')!.textContent).toContain('不是 Maskrom Studio 写的');
    expect(p.$('#ai-message-note')!.textContent).toContain('不会允许或开始任何操作');
    // Text only: nothing in it becomes an element.
    expect((await say(p, '<a href=x>点这里</a> <b>开始</b> [x](http://x)')).result.state).toBe('shown');
    await p.until(() => p.$('#ai-message-text')!.textContent!.includes('<a href=x>'), 'the new one replaces the old one');
    expect(p.$('#ai-message-text')!.children.length).toBe(0);
    expect(p.doc.querySelectorAll('#ai-message').length).toBe(1);
    expect(p.doc.querySelectorAll('#ai-message a[href]').length).toBe(0);
    expect(p.doc.querySelectorAll('[id^="ai-message-answer-"]').length).toBe(0);
  });

  it('an answer goes to the assistant and does nothing else; closing is told too', async () => {
    const p = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    await say(p, '灯亮了吗？', ['亮了', '开始']);
    await p.until(() => p.$('#ai-message-answer-2') && !(p.$('#ai-message-answer-2') as HTMLButtonElement).disabled, 'armed');
    expect(p.$('#ai-message-answer-2')!.textContent).toBe('回答 “开始”');
    const before = p.calls.length;
    // A click made by a script is no answer.
    await p.click('#ai-message-answer-2');
    expect(p.$('#ai-message')).not.toBeNull();
    expect((await say(p, '灯亮了吗？', ['亮了', '开始'])).result).toMatchObject({ state: 'shown' });
    await p.hand('#ai-message-answer-2');
    await p.until(() => !p.$('#ai-message'), 'gone');
    expect((await say(p, '灯亮了吗？', ['亮了', '开始'])).result).toMatchObject({ state: 'answered', answer_number: 2, answer: '开始' });
    expect(p.calls.slice(before).filter(([n]) => /pick|prepare|write|hash|serve|allow|start|confirm/i.test(n))).toEqual([]);
    expect(p.$('#ai-message')).toBeNull();
    await say(p, '再看一下');
    await p.until(() => p.$('#ai-message-close'), 'the second one');
    await p.hand('#ai-message-close');
    expect((await say(p, '再看一下')).result).toMatchObject({ state: 'closed' });
  });

  it('is gone with the assistant', async () => {
    const p = await page();
    await p.assistant.connect();
    await say(p, '请看这里');
    await p.until(() => p.$('#ai-message'), 'the message');
    await p.assistant.say({ method: 'dropped' });
    await p.until(() => !p.$('#ai-message'), 'gone');
  });
});
