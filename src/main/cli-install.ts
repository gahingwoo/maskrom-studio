// The command "maskrom-studio" in a terminal, for each way the app is
// installed (docs/dev/command-line.md). The scripts are in packaging/cli and
// packaging/launcher.sh; this is what the card on the page "AI assistant"
// shows, and what its button does:
// - Windows installer: the folder "bin" on the person's PATH (path.ps1, which
//   the installer and the uninstaller use too).
// - macOS: a link in /usr/local/bin, with the system's own password window
//   when that folder is not the person's. Homebrew makes its own link.
// - AppImage: a link in ~/.local/bin to a script in the app's data folder.
// - .deb, .rpm: the package brings the command. Windows zip: the full path.
// A file of that name that is not ours is never replaced or removed.
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { delimiter, dirname, join, resolve, win32 } from 'node:path';
import type { CommandLine } from '../shared/ipc';
import type { InstallKind } from '../shared/update';

const NAME = 'maskrom-studio';
/** The wrapper inside any copy of the app bundle: such a link is ours. */
const MAC_WRAPPER = '/Contents/Resources/bin/maskrom-studio';
const MAC_LINK = '/usr/local/bin/maskrom-studio';
const BREW_LINK = '/opt/homebrew/bin/maskrom-studio';

export type Run = (file: string, args: string[]) => Promise<{ code: number; out: string }>;
export interface CliPlace {
  kind: InstallKind; platform: string;
  /** The app's program and its resources folder. */
  exe: string; resources: string;
  home: string;
  /** AppImage: the script in the data folder, and what writes it. */
  script: string; prepare: () => void;
  pathEnv: string;
  run?: Run;
  /** Tests: other places for the links on a Mac. */
  macLinks?: string[];
}

const runFile: Run = (file, args) => new Promise((done) => {
  execFile(file, args, { windowsHide: true, encoding: 'utf8', timeout: file.endsWith('osascript') ? 0 : 30_000 }, (e, stdout, stderr) => {
    done({ code: e ? (typeof e.code === 'number' ? e.code : -1) : 0, out: `${stdout}${stderr}`.trim() || (e?.message ?? '') });
  });
});

function linkAt(p: string): string | null | undefined {
  try { return lstatSync(p).isSymbolicLink() ? resolve(dirname(p), readlinkSync(p)) : null; } catch { return undefined; }
}
export const linksTo = (link: string, target: string): boolean => linkAt(link) === target;

const powershell = (p: CliPlace, act: string, dir: string) => (p.run ?? runFile)(
  win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', win32.join(p.resources, 'cli', 'path.ps1'), act, dir]);
const winBin = (p: CliPlace) => win32.join(win32.dirname(p.exe), 'bin');
const macWrapper = (p: CliPlace) => join(p.resources, 'bin', NAME);
const appImageLink = (p: CliPlace) => join(p.home, '.local', 'bin', NAME);
const quoted = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Null: this copy of the app has no command line (an unpacked folder on Linux). */
export async function commandLine(p: CliPlace): Promise<CommandLine | null> {
  const short = `${NAME} status`;
  if (p.platform === 'win32') {
    const path = win32.join(winBin(p), `${NAME}.cmd`);
    // For PowerShell, which Windows Terminal opens: a path in quotes needs the &. In cmd the quoted path alone does it.
    const full = `& "${path}" status`;
    if (p.kind !== 'windows') return { way: 'portable', state: 'off', path, place: null, first: full, stop: null };
    const r = await powershell(p, 'state', winBin(p));
    const where = r.code === 0 ? r.out.split(/\s+/).pop() : 'off';
    const on = where === 'user' || where === 'machine';
    // Terminals get the PATH of the desktop, not this app's: a new one has it.
    return { way: 'windows', state: on ? 'installed' : 'off', path, place: where === 'machine' ? null : winBin(p), first: on ? short : full, stop: null };
  }
  if (p.platform === 'darwin') {
    const path = macWrapper(p);
    const [own, brew] = p.macLinks ?? [MAC_LINK, BREW_LINK];
    const on = [own, brew].some((l) => linksTo(l, path));
    const at = linkAt(own);
    const stop = /^\/Volumes\/|\/AppTranslocation\//.test(path) ? 'move' as const : at === null || (at && !at.endsWith(MAC_WRAPPER)) ? 'taken' as const : null;
    const isBrew = p.kind === 'brew' || (!linksTo(own, path) && linksTo(brew, path));
    return { way: isBrew ? 'brew' : 'mac', state: on ? 'installed' : 'off', path, place: isBrew ? null : own, first: on ? short : `${quoted(path)} status`, stop: isBrew || on ? null : stop };
  }
  if (p.kind === 'deb' || p.kind === 'rpm' || p.kind === 'apt') {
    return { way: 'package', state: 'installed', path: `/usr/bin/${NAME}`, place: null, first: short, stop: null };
  }
  if (p.kind !== 'appimage') return null;
  const link = appImageLink(p);
  const on = linksTo(link, p.script);
  const known = p.pathEnv.split(delimiter).includes(dirname(link));
  return { way: 'appimage', state: !on ? 'off' : known ? 'installed' : 'new-terminal', path: p.script, place: link,
    first: on && known ? short : `${quoted(on ? link : p.script)} status`, stop: !on && linkAt(link) !== undefined ? 'taken' : null };
}

/** Null when it was done; else why not. */
export async function setCommandLine(p: CliPlace, on: boolean): Promise<string | null> {
  const now = await commandLine(p);
  if (!now?.place) return 'not here';
  if (on && now.stop) return now.stop;
  if ((now.state !== 'off') === on) return null;
  if (now.way === 'windows') {
    const r = await powershell(p, on ? 'add' : 'remove', now.place);
    return r.code === 0 ? null : r.out || `exit code ${r.code}`;
  }
  if (now.way === 'appimage') {
    try {
      if (on) { p.prepare(); mkdirSync(dirname(now.place), { recursive: true }); symlinkSync(p.script, now.place); } else rmSync(now.place);
      return existsSync(p.script) ? null : 'the script could not be written';
    } catch (e) { return (e as Error).message; }
  }
  return macLink(p, now.place, on);
}

async function macLink(p: CliPlace, link: string, on: boolean): Promise<string | null> {
  try {
    // An old link of ours, to a copy of the app that was elsewhere, makes way.
    if (linkAt(link)) rmSync(link);
    if (on) symlinkSync(macWrapper(p), link);
    return null;
  } catch { /* not this person's folder, or it is missing: the system asks for the password */ }
  // Looks again as root: only a link goes, never a file.
  const l = quoted(link);
  const sh = `if [ -e ${l} ] && [ ! -L ${l} ]; then exit 1; fi; ${on ? `/bin/mkdir -p ${quoted(dirname(link))} && /bin/ln -sfn ${quoted(macWrapper(p))} ${l}` : `/bin/rm -f ${l}`}`;
  const r = await (p.run ?? runFile)('/usr/bin/osascript', ['-e', `do shell script "${sh.replace(/[\\"]/g, '\\$&')}" with administrator privileges`]);
  return r.code === 0 ? null : /-128/.test(r.out) ? 'cancelled' : r.out || `exit code ${r.code}`;
}
