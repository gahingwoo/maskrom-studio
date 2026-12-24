// The path of a Windows ISO a program may name (src/main/iso-path.ts): what is refused as text and never looked at, and where links lead.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ISO_PATH, isoFile, isoPathProblem, type PathDeps } from '../src/main/iso-path';
import { MESSAGE_PATTERNS } from '../src/renderer/messages';

/** A pretend disk: a file (true), a folder (false) or a link (its target). Every look is noted. */
function disk(platform: 'win32' | 'linux', entries: Record<string, boolean | string>, remote: string[] = []) {
  const looked: string[] = [];
  const P = platform === 'win32' ? win32 : posix;
  const at = (p: string) => {
    looked.push(p);
    const hit = Object.keys(entries).find((k) => (platform === 'win32' ? k.toLowerCase() === p.toLowerCase() : k === p));
    if (hit !== undefined) return entries[hit];
    if (Object.keys(entries).some((k) => k.toLowerCase().startsWith(P.join(p, 'x').slice(0, -1).toLowerCase()))) return false;
    throw Object.assign(new Error('gone'), { code: 'ENOENT' });
  };
  const deps: PathDeps = {
    lstat: async (p) => { const x = at(p); return { isSymbolicLink: () => typeof x === 'string', isFile: () => x === true }; },
    readlink: async (p) => at(p) as string,
    remote: async (p) => remote.some((r) => p.toLowerCase().startsWith(r.toLowerCase())),
  };
  return { looked, find: (p: string) => isoFile(p, platform, deps).catch((e: Error) => e.message) };
}

describe('refused before the disk is touched', () => {
  const WINDOWS = ['\\\\host\\share\\a.iso', '//host/share/a.iso', '\\\\?\\C:\\a.iso', '\\\\.\\PhysicalDrive0', '\\\\?\\UNC\\host\\share\\a.iso', '\\??\\C:\\a.iso', 'a.iso', '.\\a.iso', '\\a.iso', 'C:a.iso',
    'https://example.com/a.iso', 'file:///C:/a.iso', 'C:\\a.iso:stream.iso', 'C:\\nul.iso', 'C:\\x\\COM1.iso', 'C:\\x\\con\\a.iso', 'C:\\a?.iso', '/home/a.iso', '', 'C:\\a\n.iso', 'C:\\a\u202e.iso'];
  const POSIX = ['//host/share/a.iso', 'a.iso', './a.iso', '~/a.iso', 'https://example.com/a.iso', 'file:///a.iso', '/dev/x.iso', '/proc/self/fd/3.iso', '/tmp/../dev/x.iso', '/sys/a.iso', '/run/user/1000/gvfs/smb/a.iso', '\\\\host\\a.iso', '', '/a\u0000.iso', '/a\u200b.iso'];
  it.each([['win32', WINDOWS], ['linux', POSIX], ['darwin', [...POSIX, '/Network/Servers/a.iso', '/net/host/a.iso']]] as const)('%s', async (platform, paths) => {
    for (const p of paths) {
      expect(isoPathProblem(p, platform), p).not.toBeNull();
      const d = disk(platform === 'win32' ? 'win32' : 'linux', {});
      if (platform !== 'darwin') { expect(Object.values(ISO_PATH), p).toContain(await d.find(p)); expect(d.looked, p).toEqual([]); }
    }
    expect(isoPathProblem(`/${'a'.repeat(1000)}.iso`, platform)).toBe('form');
  });
  it('a mapped drive of Windows', async () => {
    const d = disk('win32', { 'Z:\\a.iso': true }, ['Z:']);
    expect(await d.find('Z:\\a.iso')).toBe(ISO_PATH.network);
    expect(d.looked).toEqual([]);
  });
});

describe('where it leads', () => {
  it('Windows: links and junctions are followed under the same rules, a share behind one is not touched', async () => {
    const d = disk('win32', { 'C:\\Users\\me\\win.iso': true, 'C:\\l.iso': '\\\\?\\C:\\Users\\me\\win.iso', 'C:\\share.iso': '\\\\host\\share\\a.iso', 'C:\\unc.iso': '\\\\?\\UNC\\host\\share\\a.iso', 'C:\\there': 'Z:\\', 'C:\\Users\\me\\rel.iso': 'win.iso', 'C:\\loop.iso': 'C:\\loop.iso', 'C:\\dir.iso\\x': true }, ['Z:']);
    expect(await d.find('C:/Users/me/win.iso')).toBe('C:\\Users\\me\\win.iso');
    expect(await d.find('C:\\l.iso')).toBe('C:\\Users\\me\\win.iso');
    expect(await d.find('C:\\Users\\me\\rel.iso')).toBe('C:\\Users\\me\\win.iso');
    expect(await d.find('C:\\share.iso')).toBe(ISO_PATH.network);
    expect(await d.find('C:\\unc.iso')).toBe(ISO_PATH.form);
    expect(await d.find('C:\\there\\a.iso')).toBe(ISO_PATH.network);
    expect(await d.find('C:\\loop.iso')).toBe(ISO_PATH.gone);
    expect(await d.find('C:\\dir.iso')).toBe(ISO_PATH.ending);
    expect(d.looked.filter((p) => /^(\\\\|Z:)/i.test(p))).toEqual([]);
  });
  const dir = mkdtempSync(join(tmpdir(), 'iso-path-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  it.skipIf(process.platform === 'win32')('a real disk: the file, a link, a missing one, a folder, another ending, no rights', async () => {
    const at = (x: string) => join(dir, x);
    writeFileSync(at('Win 11.ISO'), 'x'); writeFileSync(at('note.txt'), 'x'); mkdirSync(at('folder.iso')); mkdirSync(at('shut')); writeFileSync(at('shut/a.iso'), 'x');
    symlinkSync('Win 11.ISO', at('link.iso')); symlinkSync(at('note.txt'), at('text.iso')); symlinkSync('/dev/zero', at('zero.iso')); symlinkSync(dir, at('here'));
    const real = await isoFile(at('Win 11.ISO'));
    expect(real.endsWith('Win 11.ISO')).toBe(true);
    expect(await isoFile(at('link.iso'))).toBe(real);
    expect(await isoFile(at('here/link.iso'))).toBe(real);
    for (const [name, why] of [['no.iso', 'gone'], ['folder.iso', 'ending'], ['note.txt', 'ending'], ['text.iso', 'ending'], ['zero.iso', 'form']] as const) await expect(isoFile(at(name)), name).rejects.toThrow(ISO_PATH[why]);
    if (process.getuid?.() !== 0) { chmodSync(at('shut'), 0); await expect(isoFile(at('shut/a.iso'))).rejects.toThrow(ISO_PATH.rights); chmodSync(at('shut'), 0o700); }
  });
  it('every reason has its Chinese words', () => {
    for (const x of Object.values(ISO_PATH)) expect(MESSAGE_PATTERNS.some(([r]) => r.test(x)), x).toBe(true);
  });
});
