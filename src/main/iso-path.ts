// The two paths an assistant or the command line may name: the Windows ISO and
// an Armbian image (docs/dev/ai-control-security.md, rule 10). A path is
// looked at as text first, so that one to another computer, a device or a
// pipe is never touched:
// on Windows a look at \\host\share sends the account's name there. Then
// every link on the way is followed by hand under the same rules, and what
// is left has to be a file with the ending .iso, or .img and .img.xz for
// Armbian. The person sees the reason in the app; the assistant gets one
// answer for all of them (assistant.tsx).
// No Electron here.

import { execFile } from 'node:child_process';
import { lstat, readlink, realpath, statfs } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import { cleanText } from '../ai/protocol';

/** The sentences are English, as the engine's; the page has them in its language (messages.ts MESSAGE_PATTERNS). */
export const ISO_PATH = {
  form: 'The path of the Windows ISO has to be the whole path of a file on this computer.',
  network: 'The Windows ISO is on another computer or a network drive. Copy it to this computer first.',
  ending: 'The path does not lead to a file with the ending .iso.',
  gone: 'There is no file at this path.',
  rights: 'You have no permission to read this file.',
} as const;
/** The same for an Armbian image. */
export const ARMBIAN_PATH: Record<keyof typeof ISO_PATH, string> = {
  form: 'The path of the Armbian image has to be the whole path of a file on this computer.',
  network: 'The Armbian image is on another computer or a network drive. Copy it to this computer first.',
  ending: 'The path does not lead to a file with the ending .img or .img.xz.',
  gone: ISO_PATH.gone, rights: ISO_PATH.rights,
};
/** What the file may end in, and the sentences for it. */
export interface PathRule { ending: RegExp; say: Record<keyof typeof ISO_PATH, string> }
const ISO_RULE: PathRule = { ending: /\.iso$/i, say: ISO_PATH };
export const ARMBIAN_RULE: PathRule = { ending: /\.img(\.xz)?$/i, say: ARMBIAN_PATH };
export class IsoPathError extends Error {}

export const MAX_ISO_PATH = 1000;
/** Names Windows takes for a device in every folder. */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i;

/** What is wrong with the text of a path, without a look at the disk; null when it may be looked at. */
export function isoPathProblem(path: string, platform: string): keyof typeof ISO_PATH | null {
  // Shown to the person as it is, so nothing in it may hide or turn round.
  if (!path || path.length > MAX_ISO_PATH || path.includes('\n') || cleanText(path, MAX_ISO_PATH) !== path) return 'form';
  if (platform === 'win32') {
    const p = path.replace(/\//g, '\\');
    if (/^\\\\[^?.\\]/.test(p)) return 'network';
    if (!/^[A-Za-z]:\\/.test(p) || p.slice(2).includes(':') || /[<>"|?*]/.test(p) || p.slice(3).split('\\').some((x) => DEVICE.test(x))) return 'form';
    return null;
  }
  if (path.startsWith('//')) return 'network';
  if (!path.startsWith('/') || path.includes('\\')) return 'form';
  const plain = posix.normalize(path);
  if (platform === 'darwin' && /^\/(Network|net)(\/|$)/.test(plain)) return 'network';
  return /^\/(dev|proc|sys|run\/user\/\d+\/gvfs)(\/|$)/.test(plain) ? 'form' : null;
}

/** Magic numbers of network file systems (linux/magic.h, cifs): NFS, SMB, CIFS, SMB2, AFS, CODA, Ceph. */
const REMOTE = [0x6969, 0x517b, 0xff534d42, 0xfe534d42, 0x5346414f, 0x73757245, 0x00c36400];

export interface PathDeps {
  lstat(p: string): Promise<{ isSymbolicLink(): boolean; isFile(): boolean }>;
  readlink(p: string): Promise<string>;
  /** Whether the drive letter ("Z:") or the folder is on another computer, as far as the system tells; asked before the first look on Windows. */
  remote(p: string): Promise<boolean>;
}

const real = (platform: string): PathDeps => ({
  lstat, readlink,
  remote: async (p) => {
    if (platform === 'win32') {
      const letter = p.slice(0, 2);
      const mapped = await new Promise<boolean>((done) => {
        execFile(win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'net.exe'), ['use', letter], { windowsHide: true, timeout: 10_000 }, (e) => done(!e));
      });
      // A letter made with "subst" for a share is no mapped drive; its real path tells.
      return mapped || /^\\\\/.test(await realpath(`${letter}\\`).catch(() => ''));
    }
    // On macOS the numbers mean something else: /Network is refused by its name.
    if (platform !== 'linux') return false;
    try { return REMOTE.includes(Number((await statfs(p)).type) >>> 0); } catch { return false; }
  },
});

/** The file the path leads to, every link followed; throws IsoPathError. Nothing of it is opened. */
export async function isoFile(path: string, platform: string = process.platform, deps: PathDeps = real(platform), rule: PathRule = ISO_RULE): Promise<string> {
  const no = (why: keyof typeof ISO_PATH): never => { throw new IsoPathError(rule.say[why]); };
  const P = platform === 'win32' ? win32 : posix;
  let at = path;
  const known = new Map<string, boolean>();
  const away = async (p: string) => {
    if (platform !== 'win32') return false;
    const k = p.slice(0, 2).toUpperCase();
    if (!known.has(k)) known.set(k, await deps.remote(p));
    return known.get(k)!;
  };
  if (!rule.ending.test(path)) no(isoPathProblem(path, platform) ?? 'ending');
  follow: for (let links = 0; links <= 40; links++) {
    const bad = isoPathProblem(at, platform);
    if (bad) no(bad);
    at = P.normalize(at);
    if (await away(at)) no('network');
    const root = P.parse(at).root;
    const parts = at.slice(root.length).split(P.sep).filter(Boolean);
    let here = root;
    for (const [i, part] of parts.entries()) {
      here = P.join(here, part);
      let s: Awaited<ReturnType<PathDeps['lstat']>>;
      try { s = await deps.lstat(here); } catch (e) { return no(/^(EACCES|EPERM)$/.test((e as NodeJS.ErrnoException).code ?? '') ? 'rights' : 'gone'); }
      if (s.isSymbolicLink()) {
        let to: string;
        try { to = await deps.readlink(here); } catch { return no('gone'); }
        if (platform === 'win32') to = to.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '');
        at = P.join(P.isAbsolute(to) || /^[A-Za-z]:/.test(to) ? to : P.join(P.dirname(here), to), ...parts.slice(i + 1));
        // join() must not make "\\host" or "//host" look like a path of this computer.
        if (/^[\\/]{2}/.test(to)) no(/^[\\/]{2}[?.]/.test(to) ? 'form' : 'network');
        continue follow;
      }
      if (i === parts.length - 1) {
        if (!s.isFile() || !rule.ending.test(part)) no('ending');
        if (platform !== 'win32' && await deps.remote(here)) no('network');
        return here;
      }
    }
    return no('ending');
  }
  return no('gone');
}
