// The Homebrew casks scripts/bump-cask.mjs writes, checked without Homebrew.
// brew's own "style" and "audit" run in CI on a Mac only, where a runner can
// take an hour to come; from 2026-12-18 to 2026-12-19 main was red there for
// the shape of one array. This says the same in milliseconds.
//   npx vitest run test/casks.test.ts
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { nightlyCask, taggedCask } from '../scripts/bump-cask.mjs';

const root = join(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const sha = { arm: 'a'.repeat(64), intel: 'b'.repeat(64) };
const casks: Record<string, string> = {
  'maskrom-studio@nightly': nightlyCask(),
  'maskrom-studio': taggedCask('v1.2.3', sha).text,
  'maskrom-studio@beta': taggedCask('v1.2.3-beta.1', sha).text,
};

/** The elements of a cask's array, one per line, or null when an array of several is written on one line. */
export function arrayOf(cask: string, stanza: string): string[] | null {
  const one = new RegExp(`^ *${stanza} (?:cask: |trash: )?\\[(.+)\\]$`, 'm').exec(cask);
  if (one) return one[1].includes(',') ? null : [one[1]];
  const many = new RegExp(`^ *${stanza} (?:cask: |trash: )?\\[\\n([\\s\\S]*?)\\n *\\]`, 'm').exec(cask);
  return many ? many[1].split('\n').map((l) => l.trim().replace(/,$/, '').replace(/^"|"$/g, '')) : [];
}

describe.each(Object.entries(casks))('the cask %s', (name, text) => {
  it('is named as its file, and conflicts with the other two', () => {
    expect(text.startsWith(`cask "${name}" do\n`)).toBe(true);
    const conflicts = arrayOf(text, 'conflicts_with');
    expect(conflicts, 'brew style wants each element of conflicts_with on its own line').not.toBeNull();
    expect(conflicts).toEqual(Object.keys(casks).filter((c) => c !== name).sort());
  });
  it('has its arrays sorted, one element per line, as brew style asks', () => {
    const zap = arrayOf(text, 'zap');
    expect(zap).not.toBeNull();
    expect(zap).toEqual([...zap!].sort());
  });
  it('installs and removes the app under the name and ID package.json gives', () => {
    expect(text).toContain(`app "${pkg.build.productName}.app"`);
    expect(text).toContain(`~/Library/Preferences/${pkg.build.appId}.plist`);
  });
  it('makes the command from the script the app has (packaging/cli/macos)', () => {
    expect(pkg.build.mac.extraResources).toContainEqual({ from: 'packaging/cli/macos', to: 'bin' });
    expect(text).toContain(`binary "#{appdir}/${pkg.build.productName}.app/Contents/Resources/bin/maskrom-studio"`);
  });
  it('takes a file the release has: the names release.yml gives the DMGs', () => {
    const url = /^ *url "([^"]+)"/m.exec(text)![1].replaceAll('#{version}', name.includes('beta') ? '1.2.3-beta.1' : '1.2.3').replaceAll('#{arch}', 'arm64');
    const base = `https://github.com/gahingwoo/maskrom-studio/releases/download/`;
    expect(url).toBe(name.endsWith('nightly') ? `${base}ci/maskrom-studio-macos-arm64.dmg`
      : `${base}v${name.includes('beta') ? '1.2.3-beta.1' : '1.2.3'}/maskrom-studio-${name.includes('beta') ? '1.2.3-beta.1' : '1.2.3'}-macos-arm64.dmg`);
  });
});

describe('packaging/homebrew', () => {
  it('holds what the script writes now (node scripts/bump-cask.mjs ci packaging/homebrew)', () => {
    const dir = join(root, 'packaging', 'homebrew');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('@nightly.rb'))) {
      expect(readFileSync(join(dir, f), 'utf8'), f).toBe(casks[f.replace(/\.rb$/, '')]);
    }
  });
});
