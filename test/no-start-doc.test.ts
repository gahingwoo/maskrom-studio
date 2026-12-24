// docs/no-start.md, "the board does not start, or the screen stays black": it begins with the picture the person sees,
// says the same in both languages, and the Help menu opens it.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '../src/renderer/messages';

const root = join(__dirname, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const PAGES = ['docs/no-start.md', 'docs/zh-CN/no-start.md'] as const;
/** The rows of the first table: what is seen, when, and the part to read. */
const pictures = (text: string) => {
  const rows = text.slice(0, text.indexOf('\n## ')).split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('|---'));
  return rows.slice(1).map((r) => r.split('|').map((c) => c.trim()).filter(Boolean));
};
const parts = (text: string) => [...text.matchAll(/^## (\d+)\. /gm)].map((m) => m[1]);

describe.each(PAGES)('%s', (f) => {
  const text = read(f);
  it('begins with the pictures, before any explanation', () => {
    const first = text.indexOf('\n| ');
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(text.indexOf('\n## '));
    expect(pictures(text).length).toBeGreaterThanOrEqual(8);
  });
  it('sends every picture to a part that is there, and no part is left without a picture', () => {
    const asked = pictures(text).map((r) => r[2]);
    for (const n of asked) expect(parts(text), `part ${n}`).toContain(n);
    for (const n of parts(text)) expect(asked, `part ${n}`).toContain(n);
  });
  it('says how long the install takes, and what to do with a white or black set-up', () => {
    expect(text).toMatch(/20 (to|到) 40/);
    expect(text).toMatch(/10 (minutes|分钟)/);
    expect(text).toContain('repair-windows.md');
  });
  it('links only to pages that are there, and has no long dash', () => {
    const dir = join(root, f, '..');
    for (const m of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g)) expect(existsSync(join(dir, m[1])), m[1]).toBe(true);
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(/untested|CI only/i);
  });
});

it('both languages have the same pictures and parts', () => {
  const [en, zh] = PAGES.map(read);
  expect(pictures(zh).map((r) => r[2])).toEqual(pictures(en).map((r) => r[2]));
  expect(parts(zh)).toEqual(parts(en));
  expect(en).toContain('(zh-CN/no-start.md)');
  expect(zh).toContain('(../no-start.md)');
});

it('the Help menu opens it, in both languages', () => {
  expect(read('src/renderer/common.tsx')).toMatch(/id="help-no-start"[^\n]*no-start\.md[^\n]*menu\.help\.noStart/);
  expect(MESSAGES['menu.help.noStart'].en).toBeTruthy();
  expect(MESSAGES['menu.help.noStart']['zh-CN']).toBeTruthy();
});
