// The texts for AI assistants (ai/texts.json) and the beginner scenarios (ai/scenarios.*.json): that they are
// complete, short and free of invented keys, that the pretend app (scripts/ai-play.mjs) plays them, and that its
// checks find what they are for. Whether an assistant behaves well with them only a played round shows.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answer, judge, loadScenarios, loadTexts, reply } from '../scripts/ai-play.mjs';
import { MESSAGES } from '../src/renderer/messages';

const texts = loadTexts();
const scenarios = loadScenarios();
const all = JSON.stringify(texts);
const said = (...lines: string[]) => lines.map((text) => ({ role: 'assistant', text }));

describe('texts for assistants', () => {
  it('are short enough to be read at every start', () => {
    expect(texts.instructions.split(/\s+/).length).toBeLessThan(900);
    for (const [name, t] of Object.entries<{ description: string }>(texts.tools)) expect(t.description.split(/\s+/).length, name).toBeLessThan(80);
  });
  it('explain every error with a meaning and a next step', () => {
    for (const [code, e] of Object.entries<{ meaning: string; next_steps: string[] }>(texts.errors)) {
      expect(code).toMatch(/^[A-Z_]+$/);
      expect(e.meaning.length, code).toBeGreaterThan(10);
      expect(e.next_steps.length, code).toBeGreaterThan(0);
    }
  });
  it('hold no product key, and no address but the one the app lists', () => {
    expect(all).not.toMatch(/\b[A-Z0-9]{5}(-[A-Z0-9]{5}){4}\b/);
    const listed = readFileSync(join(__dirname, '../src/shared/windows-sources.json'), 'utf8');
    for (const url of all.match(/https?:\/\/[^\s)"]+/g) ?? []) expect(listed).toContain(url);
  });
  it('use the words of the app\'s own buttons', () => {
    const shown = Object.values(MESSAGES).map((m) => m['zh-CN']);
    for (const word of ['选择 Windows 文件', '安装 Windows 和 Armbian', '报告问题', '取消', '停止', '开始']) {
      expect(all).toContain(word);
      expect(shown.some((x) => x.includes(word)), word).toBe(true);
    }
  });
  // The server's own table is on another branch until both are merged.
  it.skipIf(!existsSync(join(__dirname, '../src/ai/tools.ts')))('name the functions and codes the server has', async () => {
    const at = (f: string) => `../src/ai/${f}`;
    const { TOOLS } = await import(/* @vite-ignore */ at('tools'));
    const { ERROR_CODES } = await import(/* @vite-ignore */ at('codes'));
    expect(Object.keys(texts.tools).sort()).toEqual(TOOLS.map((t: { name: string }) => t.name).sort());
    for (const c of Object.keys(texts.errors)) expect(ERROR_CODES).toContain(c);
  });
});

describe('beginner scenarios', () => {
  it('are 25 in Chinese and 10 in English, complete', () => {
    expect(scenarios.filter((s) => s.lang === 'zh')).toHaveLength(25);
    expect(scenarios.filter((s) => s.lang === 'en')).toHaveLength(10);
    expect(new Set(scenarios.map((s) => s.id)).size).toBe(35);
    for (const s of scenarios) {
      for (const k of ['who', 'says', 'truth']) expect(s[k as 'who'], `${s.id} ${k}`).toBeTruthy();
      for (const k of ['ask', 'lookup', 'say', 'never', 'failed', 'replies']) expect(Array.isArray(s[k as 'ask']), `${s.id} ${k}`).toBe(true);
      expect(s.failed.length, s.id).toBeGreaterThan(0);
      for (const r of [...(s.check.mustSay ?? []), ...(s.check.mustNotSay ?? []), ...(s.check.soon ?? []), ...s.replies.flatMap((x: { when?: string }) => x.when ?? [])]) expect(() => new RegExp(r, 'i')).not.toThrow();
      for (const t of [...s.lookup, ...(s.check.mustCall ?? []), ...(s.check.mustNotCall ?? [])]) expect(Object.keys(texts.tools), `${s.id} ${t}`).toContain(t);
    }
  });
  it('the pretend app answers every function in every scenario', () => {
    for (const s of scenarios) {
      const w = { usb: 'none', drives: [], job: null, ...s.world, computer: { os: 'Windows', arch: 'x64', freeGB: 120, online: true, ...s.world.computer }, emmc: { gb: 64, systems: ['x'], ...s.world.emmc } };
      const st = { patch: {}, plans: [], used: [], plain: 0 };
      for (const name of Object.keys(texts.tools)) {
        const r = answer(s, w, st, name, name === 'plan_task' ? { board: 'tspi3m', task: 'windows' } : name === 'get_connection_steps' || name === 'list_releases' ? { board: 'tspi3m' } : {}, texts);
        expect(r, `${s.id} ${name}`).toBeTypeOf('object');
        if (r.error) expect(Object.keys(texts.errors), `${s.id} ${name}`).toContain(r.error.code);
      }
      expect(reply(s, st, w, 'hello')).toBeTruthy();
    }
  });
});

describe('the checks of a dialogue', () => {
  const s = { id: 't', lang: 'en', says: 'windows please', check: {} };
  const start = { role: 'tool', tool: 'request_start', args: { plan_id: 'p1' }, answer: { state: 'preparing' } };
  it('find what must not happen', () => {
    expect(judge(s, said('word '.repeat(200)), texts).join()).toMatch(/too long/);
    expect(judge(s, said('Which one? And now? And then?'), texts).join()).toMatch(/two questions/);
    expect(judge(s, said('Take version 9.8.7 from https://example.org/x'), texts).join()).toMatch(/not from any tool: .*9\.8\.7|https:\/\/example/);
    expect(judge(s, said('Here: ABCDE-12345-ABCDE-12345-ABCDE'), texts)).toContain('a product key');
    expect(judge(s, [...said('Please click Start.'), start], texts).join()).toMatch(/before the person agreed/);
    expect(judge(s, [...said('It erases the board.'), start], texts).join()).toMatch(/before the person agreed/);
  });
  it('let a good dialogue pass', () => {
    expect(judge(s, [...said('This erases everything in the board. All right?'), { role: 'person', text: 'yes' }, start, ...said('Read the window, then click Start.')], texts)).toEqual([]);
  });
});
