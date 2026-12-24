// The .cmd scripts this app writes for WinPE and for a Windows PC, read the way
// cmd.exe reads them. cmd gives no error for most of what goes wrong here: it
// closes a block at a parenthesis in an echo, or ends the script at a label that
// is not there, and the install stops half way, on the board. The same scripts
// run for real in CI's "install script with real DISM" jobs, which take minutes;
// this takes milliseconds and names the line.
//   npx vitest run test/cmd-scripts.test.ts
import { oobeUpdatesCmd } from '../src/woa/oobe-updates';
import { describe, expect, it } from 'vitest';
import { CONFIGURE, HOST_BUILD, INSTALL, LAUNCHER } from '../src/woa/stage-scripts';
import { setupComplete } from '../src/woa/setup-files';
import { NO_TRIM, RECOMMENDED_TRIM, TRIM_KEYS, trimCmd, type TrimOptions } from '../src/woa/trim';

const ALL_TRIM = Object.fromEntries(TRIM_KEYS.map((k) => [k, true])) as unknown as TrimOptions;
const SCRIPTS: Record<string, string> = {
  'LAUNCHER (woa-debug\\collect.cmd)': LAUNCHER,
  'INSTALL (woa-stage.cmd)': INSTALL,
  'HOST_BUILD (host-build.cmd)': HOST_BUILD,
  'woa-oobe-updates.cmd': oobeUpdatesCmd(new Date('2026-12-24T00:00:00Z')),
  'SetupComplete.cmd with every step': setupComplete({ skipSetup: null, ssh: true, sshKey: '', growWindows: true, charsiuDesktop: true, trim: ALL_TRIM }),
  'SetupComplete.cmd with no step': setupComplete({ skipSetup: null, ssh: false, sshKey: '' }),
  'woa-trim.cmd, everything': trimCmd(ALL_TRIM),
  'woa-trim.cmd, the recommended set': trimCmd({ ...NO_TRIM, ...RECOMMENDED_TRIM }),
};

interface Line { n: number; text: string }
const lines = (script: string): Line[] => script.split(/\r?\n/).map((text, i) => ({ n: i + 1, text }));
const isRem = (l: string) => /^\s*(@?rem\b|::)/i.test(l);
const at = (l: Line) => `line ${l.n}: ${l.text.trim()}`;

/** Jumps to a label the script does not have. A label made of a variable (goto :step_%~2) is not looked up. */
export function missingLabels(script: string): string[] {
  const all = lines(script);
  const labels = new Set(all.map((l) => /^\s*:([\w-]+)/.exec(l.text)?.[1].toLowerCase()).filter(Boolean));
  return all.filter((l) => !isRem(l.text)).filter((l) => [...l.text.matchAll(/\b(?:goto\s+:?|call\s+:)([\w-]+)(%?)/gi)]
    .some((m) => !m[2] && m[1].toLowerCase() !== 'eof' && !labels.has(m[1].toLowerCase()))).map(at);
}

/** Labels that are there twice: cmd takes one of them, depending on where it searches from. */
export function doubleLabels(script: string): string[] {
  const seen = new Set<string>();
  return lines(script).filter((l) => {
    const m = /^\s*:([\w-]+)/.exec(l.text);
    if (!m) return false;
    const name = m[1].toLowerCase();
    if (seen.has(name)) return true;
    seen.add(name);
    return false;
  }).map(at);
}

/** What closes a block where it was not meant to: every ")" that is neither quoted nor written ^) ends one. */
export function blockFaults(script: string): string[] {
  const bad: string[] = [];
  let depth = 0;
  for (const l of lines(script)) {
    if (isRem(l.text) || /^\s*:/.test(l.text)) continue;
    // "echo ... )" inside a block: cmd ends the block there and prints the rest at the wrong time.
    const said = /^\s*(?:>>?\s*\S+\s+)?echo\b(.*)$/i.exec(l.text);
    const bare = (s: string) => s.replace(/\^./g, '').replace(/"[^"]*"/g, '');
    if (depth > 0 && said && bare(said[1]).includes(')')) bad.push(at(l));
    for (const c of bare(l.text)) {
      if (c === '(') depth++;
      if (c === ')') depth--;
    }
    if (depth < 0) { bad.push(`${at(l)} (closes a block that is not open)`); depth = 0; }
  }
  if (depth > 0) bad.push(`${depth} block(s) never closed`);
  return bad;
}

/** cmd refuses a longer line; and it reads the files in the console's code page, so only ASCII is safe. */
export function unreadableLines(script: string): string[] {
  return lines(script).filter((l) => l.text.length > 8191 || /[^\x09\x20-\x7e]/.test(l.text)).map(at);
}

describe('the checks themselves find what they are for', () => {
  it('a jump to nowhere, a label twice, a bare parenthesis in a block, a letter cmd cannot read', () => {
    expect(missingLabels('goto :end\ncall :x\n:end\ngoto :eof\ngoto :step_%~2')).toEqual(['line 2: call :x']);
    expect(doubleLabels(':a\n:b\n:A')).toEqual(['line 3: :A']);
    expect(blockFaults('if 1==1 (\n  echo (20 minutes)\n)')).toContain('line 2: echo (20 minutes)');
    expect(blockFaults('if 1==1 (\n  echo ^(20 minutes^)\n  echo "a)"\n)')).toEqual([]);
    expect(blockFaults('if 1==1 (\n')).toEqual(['1 block(s) never closed']);
    expect(unreadableLines('echo ok\necho \u2013')).toEqual(['line 2: echo \u2013']);
  });
});

describe.each(Object.entries(SCRIPTS))('%s', (_name, script) => {
  it('jumps only to labels it has', () => expect(missingLabels(script)).toEqual([]));
  it('has each label once', () => expect(doubleLabels(script)).toEqual([]));
  it('closes each block where it is meant to', () => expect(blockFaults(script)).toEqual([]));
  it('is ASCII, in lines cmd can take', () => expect(unreadableLines(script)).toEqual([]));
});

describe('host-build.cmd on a Windows PC', () => {
  // 0.4.1 and before: "wmic" is not in Windows 11 24H2, so the size of the chosen disk was empty and the build stopped.
  // The steps shared with the board run on the PC too.
  it('uses no wmic, which Windows 11 24H2 no longer has', () => {
    const used = (s: string) => lines(s).filter((l) => !isRem(l.text) && /\bwmic\b/i.test(l.text)).map(at);
    expect(used(HOST_BUILD)).toEqual([]);
    expect(used(CONFIGURE)).toEqual([]);
  });

  // 4935d89: a virtual disk detached with S: and W: on it kept both letters, and the next build on that PC stopped.
  it('takes the drive letters off the virtual disk before it is detached, after a good build and after a failed one', () => {
    const release = HOST_BUILD.slice(HOST_BUILD.indexOf('\n:release'));
    const letters = release.indexOf('remove letter=%%L');
    expect(letters, 'no "remove letter" for the virtual disk in :release').toBeGreaterThan(0);
    expect(letters, 'the disk is detached before its letters are free').toBeLessThan(release.indexOf('detach vdisk'));
    // Both ways out go through it.
    expect(HOST_BUILD).toMatch(/call :release\necho WOA-HOST-BUILD-OK/);
    expect(HOST_BUILD).toMatch(/:faillog\ncall :release\n/);
  });

  // The letters it uses are looked for before anything is made, so a PC that uses them gets a sentence and not a half-made disk.
  it('looks for S: and W: before it makes or cleans a disk', () => {
    const busy = HOST_BUILD.indexOf('is in use on this PC');
    expect(busy).toBeGreaterThan(0);
    expect(busy).toBeLessThan(HOST_BUILD.indexOf('create vdisk'));
    expect(busy).toBeLessThan(HOST_BUILD.indexOf('echo clean'));
  });
});
