// An installed app takes no variable that opens a function, hides the window or changes where files come from
// (docs/dev/ai-control-security.md, G3): a program beside the app could set one for its next start.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAIN = join(__dirname, '..', 'src', 'main');
/** Only read together with an address that an installed app does not take. */
const WITH_A_GATED_ONE = /^WOA_IMAGER_RK3576_(TOOLS|DRIVERS)_(SHA256|SIZE)$/;
/** On the line itself or the one before, or a word that is false in an installed app. */
const GATED = /app\.isPackaged|\bFAKE_RELEASES\b|ROCKUSB_TEST !== null/;

describe('variables of the tests', () => {
  const reads: Array<{ file: string; line: string; name: string }> = [];
  for (const file of readdirSync(MAIN).filter((f) => f.endsWith('.ts'))) {
    const lines = readFileSync(join(MAIN, file), 'utf8').split('\n');
    for (const [i, own] of lines.entries()) {
      // With the line before: a statement of two lines has its gate in the first.
      const line = `${lines[i - 1] ?? ''}\n${own}`;
      for (const m of own.matchAll(/process\.env\.((?:MASKROM_STUDIO|WOA_IMAGER)_[A-Z0-9_]+)/g)) reads.push({ file, line, name: m[1] });
    }
  }
  it('are found', () => { expect(reads.length).toBeGreaterThan(10); });
  it('are read in unpackaged runs only', () => {
    const open = reads.filter((r) => !GATED.test(r.line) && !WITH_A_GATED_ONE.test(r.name)).map((r) => `${r.file}: ${r.name}`);
    expect(open).toEqual([]);
  });
  it('the words that gate them are false in an installed app', () => {
    const main = readFileSync(join(MAIN, 'main.ts'), 'utf8');
    expect(main).toMatch(/const FAKE_RELEASES = !app\.isPackaged && /);
    expect(main).toMatch(/const ROCKUSB_TEST: TestMode = !app\.isPackaged && process\.env\.MASKROM_STUDIO_ROCKUSB_TEST === '1' \? 'dev'/);
    expect(main).toMatch(/const USB_DISK_TEST = !app\.isPackaged && /);
  });
  it('the window leaves the app\'s own address only by its exact origin', () => {
    expect(readFileSync(join(MAIN, 'main.ts'), 'utf8')).toMatch(/'will-navigate', \(e, url\) => \{ if \(originOf\(url\) !== ORIGIN\) e\.preventDefault\(\); \}/);
  });
});

describe('the switches built into the packaged program (Electron fuses)', () => {
  const fuses = (JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { build: { electronFuses?: Record<string, boolean> } }).build.electronFuses;
  it('no debugger and no code from variables or from beside the archive; the launchers keep their way in', () => {
    expect(fuses).toMatchObject({ enableNodeCliInspectArguments: false, enableNodeOptionsEnvironmentVariable: false, onlyLoadAppFromAsar: true });
    // The assistant's launcher and the command line run the app's program as Node (main/ai-install.ts).
    expect(fuses?.runAsNode).toBe(true);
  });
  it('every launcher empties NODE_OPTIONS, so none of them needs that switch', () => {
    for (const f of ['packaging/launcher.sh', 'packaging/cli/macos/maskrom-studio', 'packaging/cli/windows/maskrom-studio.cmd', 'src/main/ai-install.ts']) {
      expect(readFileSync(join(__dirname, '..', f), 'utf8'), f).toMatch(/NODE_OPTIONS(=''|=|: '')/);
    }
  });
});
