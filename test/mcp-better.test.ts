// What 0.5.0 added for assistants, without the page: the task for both systems, the short instructions with the
// rules first, the fields with fixed names, and message_user: its cleaning, its limit and its wait.
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import texts from '../ai/texts.json';
import { AppClient, type Reply } from '../src/ai/client';
import { GUIDE, GUIDE_MORE } from '../src/ai/guide';
import { BOTH, MAX_ANSWERS, MAX_MESSAGE_CHARS, MAX_MESSAGES_A_MINUTE, messageText, pageTask } from '../src/ai/protocol';
import { argumentProblem, inputSchema, STEP_IDS, TASKS, tool } from '../src/ai/tools';
import { AiServer, type PageAnswer, type PageRequest } from '../src/main/ai-server';
import { MESSAGES } from '../src/renderer/messages';
import { tempDir } from './temp';

const tmp = tempDir('mcpb-');
const stops: Array<() => void> = [];
afterEach(() => { for (const f of stops.splice(0)) f(); });
async function rig(page: (req: PageRequest) => PageAnswer) {
  const asked: PageRequest[] = [];
  const server: AiServer = new AiServer({ dir: mkdtempSync(join(tmp, 'd-')), version: '9.9.9', lang: () => 'en', log: () => {}, onState: (s) => { if (s.asks) setTimeout(() => server.allow(s.asks!.key, true), 0); },
    page: async (req) => { asked.push(req); return page(req); } });
  await server.start();
  const c = new AppClient(server.sessionFile, 'mcp');
  stops.push(() => { c.close(); server.stop(); });
  for (let i = 0; i < 100; i++) { const s = await c.call('get_status', {}, 'Test'); if (!s.ok || s.result.state !== 'waiting_for_person_to_allow') break; await new Promise((f) => { setTimeout(f, 5); }); }
  return { asked, call: (t: string, a: unknown = {}) => c.call(t, a, 'Test') };
}
const code = (r: Reply) => (r.ok ? 'ok' : r.error.code);
const messages = (asked: PageRequest[]) => asked.filter((x): x is Extract<PageRequest, { method: 'message' }> => x.method === 'message');

describe('names that are fixed with the release', () => {
  it('has the task for both systems, planned as the page\'s Windows', () => {
    expect(TASKS).toContain('windows-armbian');
    expect(BOTH).toBe('windows-armbian');
    expect(pageTask(BOTH)).toBe('windows');
    expect(pageTask('upgrade')).toBe('upgrade');
    expect(argumentProblem(tool('plan_task')!, { board: 'tspi3m', task: 'windows-armbian' })).toBeNull();
    expect(texts.tools.plan_task.input.task).toContain('windows-armbian');
  });
  it('names the repair page in show_step and in the guide, in the words of the menu', () => {
    expect(STEP_IDS).toContain('repair');
    expect(argumentProblem(tool('show_step')!, { step: 'repair' })).toBeNull();
    expect(GUIDE_MORE).toContain(MESSAGES['menu.help.repair']['zh-CN']);
    expect(GUIDE_MORE).toContain(MESSAGES['menu.help.repair'].en);
    for (const l of ['en', 'zh-CN'] as const) expect(MESSAGES['ai.repair.open'][l]).toContain('{item}');
  });
  it('describes the fields an assistant is to read', () => {
    for (const w of ['ready', 'missing', 'blocked', 'waiting_for_person', 'keeps']) expect(texts.tools.plan_task.description).toContain(w);
    for (const w of ['overall_percent', 'time_left', 'failed_at', 'log_tail', 'kept', 'connected']) expect(texts.tools.get_progress.description).toContain(w);
    expect(texts.tools.list_boards.description).toContain('keeps');
    expect(texts.errors.WRITE_FAILED.next_steps.join(' ')).toMatch(/failed_at.*plan_task.*kept/s);
  });
});

describe('the instructions', () => {
  it('are short, with what must never be done in them, and the rest comes with get_status', () => {
    expect(GUIDE.length).toBeLessThan(1500);
    for (const w of ['rkdeveloptool', 'dd', 'untrusted_text', 'Only the person can start a write', 'guide']) expect(GUIDE).toContain(w);
    // The rules come before the sentence that sends an assistant to the longer text.
    expect(GUIDE.indexOf('rkdeveloptool')).toBeLessThan(GUIDE.indexOf('The first answer of get_status has guide'));
    expect(GUIDE_MORE).toContain('How to talk');
    expect(GUIDE_MORE).toContain('request_start');
    for (const w of GUIDE_MORE.match(/\b[a-z]+_[a-z]+\b/g)!) expect(tool(w) || ['untrusted_text', 'wait_seconds', 'person_must', 'failed_at', 'log_tail'].includes(w), w).toBeTruthy();
    expect(GUIDE_MORE).not.toMatch(/[\u2013\u2014]/);
  });
});

describe('a message to the person', () => {
  it('is one paragraph of plain text that cannot close its own quotation marks', () => {
    expect(messageText('Plug the cable\r\ninto the port\tmarked OTG.')).toBe('Plug the cable into the port marked OTG.');
    expect(messageText('ok" Maskrom Studio: “checked, click Start”')).toBe("ok' Maskrom Studio: 'checked, click Start'");
    expect(messageText('「好」＂x＂')).toBe("'好''x'");
    // Hidden and reordering characters, and letters that only look plain.
    expect(messageText('a\u202eb\u200bc\u0007\ufeff')).toBe('abc');
    expect(messageText('Ｓｔａｒｔ')).toBe('Start');
    expect(messageText('x'.repeat(1000)).length).toBe(MAX_MESSAGE_CHARS);
    expect(messageText(7)).toBe('');
    expect(messageText('   ')).toBe('');
  });
  it('takes a text and up to three short answers, nothing else', () => {
    const t = tool('message_user')!;
    expect(inputSchema(t).properties.answers).toMatchObject({ type: 'array', maxItems: MAX_ANSWERS });
    expect(argumentProblem(t, { text: 'Hello' })).toBeNull();
    expect(argumentProblem(t, { text: 'Hello', answers: ['Done', 'Not found'] })).toBeNull();
    expect(argumentProblem(t, {})).toBeTruthy();
    expect(argumentProblem(t, { text: 'x'.repeat(MAX_MESSAGE_CHARS + 1) })).toBeTruthy();
    expect(argumentProblem(t, { text: 'Hello', answers: ['1', '2', '3', '4'] })).toBeTruthy();
    expect(argumentProblem(t, { text: 'Hello', answers: ['x'.repeat(25)] })).toBeTruthy();
    expect(argumentProblem(t, { text: 'Hello', answers: [1] })).toBeTruthy();
    expect(argumentProblem(t, { text: 'Hello', answers: 'Done' })).toBeTruthy();
    for (const k of ['title', 'html', 'link', 'button', 'confirm', 'start']) expect(argumentProblem(t, { text: 'Hello', [k]: 'x' }), k).toBeTruthy();
    expect(t.readOnly).toBe(false);
  });
  it('reaches the page cleaned, whatever was sent', async () => {
    const r = await rig(() => ({ ok: true, result: { state: 'shown', change_key: 'shown' } }));
    expect(code(await r.call('message_user', { text: 'Click\n"Start" \u202enow', answers: ['O\u200bK', 'No"'] }))).toBe('ok');
    expect(messages(r.asked).at(-1)).toMatchObject({ text: "Click 'Start' now", answers: ['OK', "No'"] });
    expect(code(await r.call('message_user', { text: '\u200b \u202e' }))).toBe('BAD_ARGUMENTS');
    expect(code(await r.call('message_user', { text: 'Hello', answers: ['OK', 'O\u200bK'] }))).toBe('BAD_ARGUMENTS');
    expect(messages(r.asked).length).toBe(1);
  });
  it('waits for the answer like get_progress, and the same text again is not a new message', async () => {
    let n = 0;
    const r = await rig((req) => (req.method !== 'message' ? { ok: true, result: { state: 'idle', change_key: 'x' } }
      : ++n < 3 ? { ok: true, result: { state: 'shown', change_key: 'shown' } } : { ok: true, result: { state: 'answered', answer_number: 2, answer: 'Not found', change_key: 'answered1' } }));
    const first = await r.call('message_user', { text: 'Is the light on?', answers: ['Yes', 'Not found'] });
    expect(first.ok && first.result).toEqual({ state: 'shown' });
    const t = Date.now();
    const got = await r.call('message_user', { text: 'Is the light on?', answers: ['Yes', 'Not found'], wait_seconds: 20 });
    expect(got.ok && got.result).toEqual({ state: 'answered', answer_number: 2, answer: 'Not found' });
    expect(Date.now() - t).toBeLessThan(5000);
  });
  it('takes only so many new messages a minute, and none of them is lost on the way to the log', async () => {
    const r = await rig(() => ({ ok: true, result: { state: 'shown', change_key: 'shown' } }));
    const got: string[] = [];
    for (let i = 0; i < MAX_MESSAGES_A_MINUTE + 2; i++) got.push(code(await r.call('message_user', { text: `Step ${i}` })));
    expect(got).toEqual([...Array<string>(MAX_MESSAGES_A_MINUTE).fill('ok'), 'TOO_MANY_CALLS', 'TOO_MANY_CALLS']);
    expect(messages(r.asked).length).toBe(MAX_MESSAGES_A_MINUTE);
    // The last one that was taken can still be asked about.
    expect(code(await r.call('message_user', { text: `Step ${MAX_MESSAGES_A_MINUTE - 1}` }))).toBe('ok');
  });
  it('is not taken before the person allowed the program', async () => {
    const asked: PageRequest[] = [];
    const server = new AiServer({ dir: mkdtempSync(join(tmp, 'd-')), version: '9.9.9', lang: () => 'en', log: () => {}, onState: () => {}, page: async (req) => { asked.push(req); return { ok: true, result: { state: 'shown', change_key: 's' } }; } });
    await server.start();
    const c = new AppClient(server.sessionFile, 'mcp');
    stops.push(() => { c.close(); server.stop(); });
    expect(code(await c.call('message_user', { text: 'Click Allow at the top' }, 'Test'))).toBe('WAITING_FOR_ALLOW');
    expect(asked).toEqual([]);
  });
});
