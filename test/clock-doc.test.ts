// docs/troubleshooting.md: the clock of the board is behind, with the message Windows shows.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const PAGES = ['docs/troubleshooting.md', 'docs/zh-CN/troubleshooting.md'] as const;

describe.each(PAGES)('%s', (f) => {
  const text = readFileSync(join(root, f), 'utf8');
  it('says it', () => {
    const row = text.split('\n').find((l) => l.includes('a required certificate is not within its validity period')) ?? '';
    expect(row.split('|').length).toBe(5);
    expect(row).toMatch(/clock|时钟/);
    expect(row).toMatch(/Settings|设置/);
    const gen = text.slice(text.indexOf('<!-- generated:'), text.indexOf('<!-- /generated -->'));
    expect(gen).not.toContain(row);
  });
  it('links only to pages that are there, and has no long dash', () => {
    const dir = join(root, f, '..');
    for (const m of text.matchAll(/\]\(([^)#:]+\.md)(#[^)]*)?\)/g)) expect(existsSync(join(dir, m[1])), m[1]).toBe(true);
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(/untested|CI only|not run on a board/i);
  });
});
