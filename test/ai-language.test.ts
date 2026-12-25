// In which language an assistant answers, and the names of buttons it is told (src/ai/guide.ts): in the skill text to
// copy, in the instructions of a connection, and in the longer guide.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import texts from '../ai/texts.json';
import { ANSWER_IN, GUIDE, GUIDE_MORE, guideIn, inLang, NAMES, skillIn } from '../src/ai/guide';
import { McpServer } from '../src/ai/mcp';
import { MESSAGES } from '../src/renderer/messages';
import type { Lang } from '../src/shared/i18n';
import { openPage, type Opened } from './page-harness';

const raw = readFileSync(join(__dirname, '../resources/assistant/SKILL.md'), 'utf8');
let open: Opened[] = [];
afterEach(() => { for (const p of open) p.close(); open = []; });

it('every name is one the app has, in both languages', () => {
  const all = Object.values(MESSAGES).map((m) => `${m['zh-CN'].replace(/[：:]$/, '')}|${m.en.replace(/:$/, '')}`);
  for (const [zh, en] of NAMES) expect(all, zh).toContain(`${zh}|${en}`);
});
it('the skill says right below its heading in which language to answer, and has no button in the other one', () => {
  expect(raw).toMatch(/允许 \(Allow\)[^]*开始 \(Start\)[^]*取消 \(Cancel\)/);
  const en = skillIn(raw, 'en'), zh = skillIn(raw, 'zh-CN');
  expect(en).toContain(`\n# Maskrom Studio\n\n${ANSWER_IN.en}\n\n`);
  expect(zh).toContain(`\n# Maskrom Studio\n\n${ANSWER_IN['zh-CN']}\n\n`);
  expect(ANSWER_IN['zh-CN']).toMatch(/简体中文/);
  expect(en).not.toMatch(/[\u4e00-\u9fff]/);
  expect(zh).toMatch(/click 允许 at the top[^]*clicks 开始\./);
  expect(zh).not.toMatch(/\((?:Allow|Start|Cancel)\)/);
  for (const x of [en, zh]) expect(x).toMatch(/^---\nname: maskrom-studio\n/);
});
it('the guide and the instructions keep no name in both languages', () => {
  for (const text of [GUIDE, GUIDE_MORE, raw]) for (const l of ['en', 'zh-CN'] as Lang[]) for (const [zh, en] of NAMES) expect(inLang(text, l), zh).not.toContain(`${zh} (${en})`);
  expect(guideIn('zh-CN').split('\n\n')[1]).toBe(ANSWER_IN['zh-CN']);
  expect(guideIn('en')).toMatch(/^Call get_status first\./);
  // What must never be done stays in them.
  for (const l of ['en', 'zh-CN'] as Lang[]) for (const w of ['rkdeveloptool', 'untrusted_text', 'Only the person can start a write']) expect(guideIn(l)).toContain(w);
  expect(texts.instructions).toBe(GUIDE);
});
it('a connection gets the app\'s language, and the system\'s while the app is closed or does not answer', async () => {
  const hello = async (language: Lang | null, ready: () => Promise<null>, system: Lang, method: string) => {
    const sent: Array<{ result?: { instructions?: string } }> = [];
    const s = new McpServer({ ready, call: async () => ({ ok: true, result: {} }), language: () => language }, '1', (m) => sent.push(m), system);
    await s.line(JSON.stringify(method === 'initialize' ? { jsonrpc: '2.0', id: 1, method, params: { protocolVersion: '2025-06-18', clientInfo: { name: 'x' } } }
      : { jsonrpc: '2.0', id: 1, method, params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} } } }));
    return sent[0].result!.instructions;
  };
  const now = async () => null;
  for (const m of ['initialize', 'server/discover']) {
    expect(await hello('zh-CN', now, 'en', m), m).toBe(guideIn('zh-CN'));
    expect(await hello('en', now, 'zh-CN', m), m).toBe(guideIn('en'));
  }
  expect(await hello(null, now, 'zh-CN', 'initialize')).toBe(guideIn('zh-CN'));
  expect(await hello(null, () => new Promise(() => {}), 'zh-CN', 'initialize'), 'an app that hangs').toBe(guideIn('zh-CN'));
});
it('the page says how to use it, shows it in its language, and copies what it shows, also after a change', async () => {
  const p = await openPage({ lang: 'zh-CN' }); open.push(p);
  await p.click('#help-toggle'); await p.click('#help-assistant');
  await p.until(() => p.$('#ai-skill button'), 'the page');
  await p.click('#ai-skill button');
  const shown = () => p.$('#ai-skill code, #ai-skill pre')!.textContent;
  const copied = () => p.calls.filter(([n]) => n === 'copyText').map(([, a]) => a[0]);
  await p.until(() => shown(), 'the text');
  expect(p.$('#ai-skill')!.textContent).toMatch(/粘贴到聊天里[^]*SKILL\.md/);
  expect(shown()).toBe(skillIn(raw, 'zh-CN'));
  await p.click('#ai-skill .copy-button');
  expect(copied()).toEqual([skillIn(raw, 'zh-CN')]);
  await p.click('#pf-tab-general-settings'); await p.click([...p.doc.querySelectorAll('#language button')].find((b) => b.textContent === 'English')!);
  await p.click('#pf-tab-ai-settings');
  await p.until(() => p.$('#ai-skill button'), 'the page again');
  if (!p.$('#ai-skill code, #ai-skill pre')?.textContent) await p.click('#ai-skill button');
  expect(shown()).toBe(skillIn(raw, 'en'));
  await p.click('#ai-skill .copy-button');
  expect(copied().at(-1)).toBe(shown());
});
