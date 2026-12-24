// The page "Boot log", the line about an open port and the questions of a program (serial-page.tsx), in jsdom.
import { afterEach, describe, expect, it } from 'vitest';
import { MESSAGES } from '../src/renderer/messages';
import type { Line, SerialState } from '../src/shared/serial';
import { openPage, type Opened } from './page-harness';

let open: Opened[] = [];
const page = async (...a: Parameters<typeof openPage>) => { const p = await openPage(...a); open.push(p); return p; };
afterEach(() => { for (const p of open) p.close(); open = []; });
const visit = async (p: Opened) => { await p.click('#help-toggle'); await p.click('#help-serial'); await p.until(() => p.$('#serial-page'), 'the page'); await p.until(() => p.$('#serial-port option[value="p1"]'), 'the ports'); };
const pick = async (p: Opened, sel: string, value: string) => { const e = p.$<HTMLSelectElement>(sel)!; Object.getOwnPropertyDescriptor((p.win as unknown as { HTMLSelectElement: typeof HTMLSelectElement }).HTMLSelectElement.prototype, 'value')!.set!.call(e, value); e.dispatchEvent(new p.win.Event('change', { bubbles: true })); await new Promise((r) => { setTimeout(r, 20); }); };
const isOpen: Partial<SerialState> = { open: { port: { id: 'p1', name: 'FT232R USB UART', path: '/dev/ttyUSB0' }, speed: 1500000, dtr: false, since: 0, askedBy: null, status: 'open' } };
const lines = (from: number, n: number): Line[] => Array.from({ length: n }, (_x, i) => ({ n: from + i, at: 0, text: `line ${from + i}` }));
const called = (p: Opened, what: string) => p.calls.filter(([n]) => n === what).map(([, a]) => a);

describe('the page "Boot log"', () => {
  it('opens a port only by a person\'s click, with the usual speed, and names before paths', async () => {
    const p = await page();
    await visit(p);
    expect(p.$('#serial-port option[value="p1"]')!.textContent).toBe('FT232R USB UART (ttyUSB0)');
    // Two ports: none is chosen for the person.
    expect(p.$<HTMLButtonElement>('#serial-open')!.disabled).toBe(true);
    await pick(p, '#serial-port', 'p1');
    await p.click('#serial-open');
    expect(called(p, 'serial.open')).toEqual([]);
    await p.hand('#serial-open');
    expect(called(p, 'serial.open')).toEqual([['p1', 1500000, false, false]]);
    expect(p.$('#serial-dtr')).toBeNull();
    await p.serial.state(isOpen);
    await p.click('#serial-close');
    expect(called(p, 'serial.close')).toEqual([]);
    await p.hand('#serial-close');
    expect(called(p, 'serial.close')).toHaveLength(1);
  });
  it('shows new lines, the start of the next one, gaps, and where the board is', async () => {
    const p = await page({ lang: 'zh-CN' });
    await visit(p);
    await p.serial.state(isOpen);
    await p.serial.lines({ lines: [{ n: 1, at: 0, text: 'U-Boot SPL' }, { n: 2, at: 0, text: '', mark: 'lost' }], tail: 'logi', stage: { stage: 'spl', text_en: 'en', text_zh: '正在查找固件', hint_zh: '等一会' } });
    const log = () => p.$('#serial-log')!.textContent!;
    expect(log()).toMatch(/U-Boot SPL[^]*连接中断[^]*logi$/);
    expect(p.$('#serial-stage')!.textContent).toBe('开发板现在的位置：正在查找固件等一会');
    expect(p.$('#serial-quiet')).toBeNull();
    await p.serial.lines({ heard: Date.now() - 45_000, stage: { stage: 'uboot-prompt', text_en: 'en', text_zh: '等待命令', hint_zh: '输入 boot' } });
    expect(p.$('#serial-stage')!.textContent).toMatch(/已有 45 s 没有新内容。[^]*输入 boot/);
    await p.serial.lines({ lines: [{ n: 2, at: 0, text: 'twice' }, { n: 3, at: 0, text: 'login:' }] });
    expect(log()).not.toContain('twice');
    expect(log()).toMatch(/login:\n$/);
  });
  it('pauses, searches in all lines, clears, and keeps the page small', async () => {
    const p = await page();
    await visit(p);
    await p.serial.state(isOpen);
    await p.serial.lines({ lines: lines(1, 3000) });
    const log = () => p.$('#serial-log')!.textContent!;
    expect(log().split('\n').length).toBeLessThanOrEqual(1001);
    expect(p.$('#serial-note')!.textContent).toContain('3000');
    await p.click('#serial-pause');
    await p.serial.lines({ lines: lines(3001, 7) });
    expect(log()).not.toContain('line 3001');
    expect(p.$('#serial-note')!.textContent).toContain('7 new lines');
    await p.click('#serial-pause');
    expect(log()).toContain('line 3007');
    const s = p.$<HTMLInputElement>('#serial-search input, input#serial-search')!;
    Object.getOwnPropertyDescriptor((p.win as unknown as { HTMLInputElement: typeof HTMLInputElement }).HTMLInputElement.prototype, 'value')!.set!.call(s, 'LINE 12');
    s.dispatchEvent(new p.win.Event('input', { bubbles: true }));
    await p.until(() => p.doc.querySelectorAll('#serial-log mark').length === 111, 'the lines found');
    await p.click('#serial-clear');
    expect(called(p, 'serial.clear')).toHaveLength(1);
    await p.serial.lines({ first: 3008 });
    expect(log()).not.toContain('line');
  });
  it('gives the step back as it was, and the line about the port stays on every page with Close', async () => {
    const p = await page();
    await p.click('#s-board-input-tspi3m');
    await p.serial.state({ ...isOpen, readers: [{ key: 'mcp:Claude', name: 'Claude', allowed: true }] });
    expect(p.$('#serial-bar')!.textContent).toMatch(/FT232R USB UART \(ttyUSB0\) is open\. Opened by you\. "Claude" may read the log\./);
    await p.click('#serial-bar-show');
    await p.until(() => p.$('#serial-page'), 'the page');
    await p.click('#serial-back');
    expect(p.$<HTMLInputElement>('#s-board-input-tspi3m')!.checked).toBe(true);
    await p.hand('#serial-bar-close');
    expect(called(p, 'serial.close')).toHaveLength(1);
    await p.serial.state({ open: null });
    expect(p.$('#serial-bar')).toBeNull();
  });
  it('offers DTR on Windows only, and names the program that has the port', async () => {
    const p = await page({ platform: 'win32' });
    await visit(p);
    expect(p.$('#serial-dtr')).toBeTruthy();
    await p.serial.state({ problem: { code: 'busy' } });
    await p.until(() => p.$('#serial-problem')?.textContent?.includes(MESSAGES['serial.bad.busy.text'].en), MESSAGES['serial.bad.busy.text'].en);
    const q = await page();
    await visit(q);
    await q.serial.state({ problem: { code: 'busy', holder: 'picocom' } });
    await q.until(() => q.$('#serial-problem')?.textContent?.includes('It is picocom.'), 'It is picocom.');
    await q.serial.state({ problem: { code: 'busy', modemManager: true } });
    await q.until(() => q.$('#serial-problem')?.textContent?.includes('ModemManager'), 'ModemManager');
    await q.serial.state({ problem: { code: 'denied' } });
    await q.until(() => q.$('#serial-problem')?.textContent?.includes('dialout'), 'dialout');
  });
});

describe('a program and the boot log', () => {
  it('asks at the top of every page; the click there opens the page, not the port', async () => {
    const p = await page();
    await p.serial.state({ request: { key: 'mcp:Claude', name: 'Claude', port: { id: 'p2', name: 'Debug Probe', path: '/dev/ttyACM0' }, speed: 115200 } });
    expect(p.$('#serial-ask')!.textContent).toContain('"Claude" asks you to open a serial port');
    await new Promise((r) => { setTimeout(r, 1100); });
    await p.hand('#serial-ask-yes');
    await p.until(() => p.$<HTMLSelectElement>('#serial-port')?.value === 'p2', 'the port it named');
    expect(p.$<HTMLSelectElement>('#serial-speed')!.value).toBe('115200');
    expect(called(p, 'serial.open')).toEqual([]);
    await p.click('#serial-ask-no');
    expect(called(p, 'serial.refuse')).toEqual([]);
    await p.hand('#serial-ask-no');
    expect(called(p, 'serial.refuse')).toEqual([['mcp:Claude']]);
  });
  it('is allowed to read by its own question, which says where the text goes, and can be stopped', async () => {
    const p = await page();
    await p.serial.state({ readAsk: { key: 'mcp:Claude', name: 'Claude', cli: false } });
    expect(p.$('#serial-read')!.textContent).toMatch(/goes to the company that provides the assistant/);
    expect(p.$<HTMLButtonElement>('#serial-read-yes')!.disabled).toBe(true);
    await new Promise((r) => { setTimeout(r, 1100); });
    await p.click('#serial-read-yes');
    expect(called(p, 'serial.allowRead')).toEqual([]);
    await p.hand('#serial-read-yes');
    expect(called(p, 'serial.allowRead')).toEqual([['mcp:Claude', true]]);
    await p.serial.state({ readAsk: null, readers: [{ key: 'mcp:Claude', name: 'Claude', allowed: true }] });
    await visit(p);
    await p.hand('#serial-readers button');
    expect(called(p, 'serial.allowRead').at(-1)).toEqual(['mcp:Claude', false]);
  });
});

describe('a port another program has', () => {
  const only = (more: object) => ({ get: async () => ({ state: { open: null, problem: null, request: null, readAsk: null, readers: [] }, log: { lines: [], tail: '', first: 1, heard: null, stage: { stage: 'nothing', text_en: '', text_zh: '' } } }), onState: () => () => {}, onLines: () => () => {}, ...more });
  const at = async (port: object, o: { lang?: 'en' | 'zh-CN' } = {}) => {
    const opened: unknown[][] = [];
    const p = await page({ ...o, api: { serial: only({ ports: async () => [{ id: 'p1', name: 'FT232R', path: '/dev/ttyUSB0', ...port }], open: async (...a: unknown[]) => { opened.push(a); } }) as never } });
    await visit(p);
    return { p, opened };
  };
  it('is marked in the list, and named with "Try again" before anything is opened', async () => {
    const { p, opened } = await at({ usedBy: 'cat' });
    expect(p.$('#serial-port option[value="p1"]')!.textContent).toBe('FT232R (ttyUSB0), in use by cat');
    expect(p.$('#serial-used')!.textContent).toMatch(/cat is using this port[^]*leaves it alone[^]*Try again/);
    expect(p.$<HTMLButtonElement>('#serial-open')!.disabled).toBe(true);
    // Nothing there ends or takes over.
    expect([...p.doc.querySelectorAll('#serial-used button')]).toHaveLength(1);
    await p.hand('#serial-again');
    expect(opened).toEqual([['p1', 1500000, false, false]]);
  });
  it('that is probably open says so, and is opened only by a button that says it', async () => {
    const { p, opened } = await at({ use: 'likely' }, { lang: 'zh-CN' });
    expect(p.$('#serial-port option[value="p1"]')!.textContent).toBe('FT232R (ttyUSB0)，可能正在使用');
    expect(p.$('#serial-used')!.textContent).toMatch(/可能正在使用[^]*另一个用户/);
    expect(p.$('#serial-open')!.textContent).toBe('仍然打开');
    await p.hand('#serial-open');
    expect(opened).toEqual([['p1', 1500000, false, true]]);
  });
  it('where the app cannot see other users\' programs, a line says so', async () => {
    const { p } = await at({ use: 'unseen' });
    expect(p.$('#serial-unseen')!.textContent).toMatch(/cannot see/);
    expect(p.$('#serial-open')!.textContent).toBe('Open');
  });
});

describe('sending to the board', () => {
  const asks: Partial<SerialState> = { sender: { key: 'k', name: 'Claude', free: false }, lineAsk: { id: 'q1', name: 'Claude', text: 'mmc erase  0 1', key: null, enter: true, before: 'x', reasons: ['every', 'storage'] } };
  it('the question for the permission: off without a click, each line asked unless the box is ticked', async () => {
    const p = await page();
    await p.serial.state({ ...isOpen, sendAsk: { key: 'k', name: 'Claude', cli: false } });
    expect(p.$('#serial-send')!.textContent).toMatch(/wants to send to the board[^]*cannot know every dangerous command/);
    expect(p.$<HTMLInputElement>('#serial-send-free')!.checked).toBe(false);
    expect(p.$<HTMLButtonElement>('#serial-send-yes')!.disabled).toBe(true);
    await p.until(() => !p.$<HTMLButtonElement>('#serial-send-yes')!.disabled, 'armed');
    await p.click('#serial-send-yes');
    expect(called(p, 'serial.allowSend')).toEqual([]);
    await p.hand('#serial-send-yes');
    expect(called(p, 'serial.allowSend')).toEqual([['k', true, false]]);
  });
  it('a line is shown exactly, with what stands there already, why, and Stop on every page', async () => {
    const p = await page();
    await p.serial.state({ ...isOpen, ...asks });
    expect(p.$('#serial-line-text')!.textContent).toBe('mmc erase  0 1');
    expect(p.$('#serial-line-before')!.textContent).toBe('x');
    expect(p.$('#serial-line-why')!.textContent).toMatch(/erase or overwrite/);
    expect(p.$('#serial-line-free'), 'not offered beside a dangerous line').toBeNull();
    await p.click('#serial-line-yes');
    expect(called(p, 'serial.allowLine')).toEqual([]);
    await p.until(() => !p.$<HTMLButtonElement>('#serial-line-yes')!.disabled, 'armed');
    await p.hand('#serial-line-no');
    expect(called(p, 'serial.allowLine')).toEqual([['q1', false, false]]);
    await p.hand('#serial-stop');
    expect(called(p, 'serial.stopSend')).toHaveLength(1);
  });
  it('a password field when the board asks for one; what was sent stands apart in the log', async () => {
    const p = await page({ lang: 'zh-CN' });
    await visit(p);
    await p.serial.state(isOpen);
    expect(p.$('#serial-input')!.getAttribute('type')).toBe('text');
    await p.serial.lines({ asks: 'secret', lines: [{ n: 1, at: 0, text: 'ls <b>', mark: 'sent', by: 'Claude' }, { n: 2, at: 0, text: '<not shown and not kept>', mark: 'sent', by: null }] });
    expect(p.$('#serial-input')!.getAttribute('type')).toBe('password');
    expect([...p.doc.querySelectorAll('.serial-sent')].map((x) => x.textContent)).toEqual(['Claude \u25b8 ls <b>\n', '你 \u25b8 （密码，未保存）\n']);
    await p.click('#serial-key-ctrl_c');
    expect(called(p, 'serial.type')).toEqual([]);
    await p.hand('#serial-key-ctrl_c');
    expect(called(p, 'serial.type')).toEqual([[{ key: 'ctrl_c' }]]);
  });
});
