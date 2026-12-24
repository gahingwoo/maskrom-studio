// docs/windows-and-armbian.md: Armbian's own tools overwrite the UEFI firmware, and the first start with the DSI screen.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const PAGES = ['docs/windows-and-armbian.md', 'docs/zh-CN/windows-and-armbian.md'] as const;

describe.each(PAGES)('%s', (f) => {
  const text = readFileSync(join(root, f), 'utf8');
  it('says it', () => {
    expect(text).toContain('armbian-install');
    expect(text).toContain('armbian-config');
    expect(text).toContain('install/update bootloader');
    expect(text).toMatch(/MaskROM[^\n]*\]\(use\.md#maskrom/);
    expect(text).toContain('no-start.md#7-');
  });
  it('links only to pages that are there, and has no long dash', () => {
    const dir = join(root, f, '..');
    for (const m of text.matchAll(/\]\(([^)#:]+\.md)(#[^)]*)?\)/g)) expect(existsSync(join(dir, m[1])), m[1]).toBe(true);
    expect(text).not.toMatch(/[\u2013\u2014]/);
    expect(text).not.toMatch(/untested|CI only|not run on a board/i);
  });
});
