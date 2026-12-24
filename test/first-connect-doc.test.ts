// docs/windows.md: what to connect before the first install, and the RECOVERY key of the TaishanPi 3M.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const PAGES = ['docs/windows.md', 'docs/zh-CN/windows.md'] as const;

describe.each(PAGES)('%s', (f) => {
  const text = readFileSync(join(root, f), 'utf8');
  it('says it', () => {
    const before = text.slice(text.indexOf('\n## '), text.indexOf('\n## ', text.indexOf('\n## ') + 1));
    expect(before).toMatch(/keyboard|键盘/);
    expect(before).toMatch(/Ethernet|网口/);
    expect(before).toContain('OTG+DP');
    expect(before).toContain('no-start.md#1-');
    expect(text).toMatch(/RECOVERY[^\n]*\n?[^\n]*(power button|电源键)/);
  });
  it('links only to pages that are there, and has no long dash', () => {
    const dir = join(root, f, '..');
    for (const m of text.matchAll(/\]\(([^)#:]+\.md)(#[^)]*)?\)/g)) expect(existsSync(join(dir, m[1])), m[1]).toBe(true);
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(/untested|CI only|not run on a board/i);
  });
});
