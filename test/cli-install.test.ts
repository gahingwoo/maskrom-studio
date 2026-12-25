// The command "maskrom-studio" of each package: main/cli-install.ts and the scripts in packaging. The packages
// themselves are installed and tried by scripts/cli-check.mjs in release.yml.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataFolder, sessionFile } from '../src/ai/session-file';
import { commandLine, setCommandLine, type CliPlace } from '../src/main/cli-install';
import { WINDOWS_UNINSTALLER } from '../src/shared/update';
import { tempDir } from './temp';

const unix = process.platform !== 'win32';
const tmp = () => realpathSync(tempDir("cli o'b "));
const place = (o: Partial<CliPlace>): CliPlace => ({ kind: 'none', platform: 'linux', exe: '', resources: '', home: '', script: '', prepare: () => {}, pathEnv: '', ...o });

describe('the session file', () => {
  it('is beside the copy in the data folder, and in the data folder for the one inside the app', () => {
    expect(sessionFile(join('/x', 'ai'))).toBe(join('/x', 'ai', 'session.json'));
    expect(sessionFile('/opt/maskrom-studio/resources/app.asar/build/ai')).toBe(join(dataFolder(), 'ai', 'session.json'));
    expect(sessionFile('C:\\p\\resources\\app.asar\\build\\ai')).toBe(join(dataFolder(), 'ai', 'session.json'));
  });
  it('is where Electron puts it', () => {
    expect(dataFolder('linux', {}, '/h')).toBe(join('/h', '.config', 'Maskrom Studio'));
    expect(dataFolder('linux', { XDG_CONFIG_HOME: '/c' }, '/h')).toBe(join('/c', 'Maskrom Studio'));
    expect(dataFolder('darwin', {}, '/h')).toBe(join('/h', 'Library', 'Application Support', 'Maskrom Studio'));
    expect(dataFolder('win32', { APPDATA: '/r' }, '/h')).toBe(join('/r', 'Maskrom Studio'));
    expect(JSON.parse(readFileSync('package.json', 'utf8')).productName).toBe('Maskrom Studio');
  });
});

describe('Windows', () => {
  it('an installed copy is known by the uninstaller electron-builder makes', () => {
    expect(WINDOWS_UNINSTALLER).toBe(`Uninstall ${JSON.parse(readFileSync('package.json', 'utf8')).build.executableName}.exe`);
  });
  const win = (kind: CliPlace['kind'], out = 'off', code = 0) => {
    const ran: string[][] = [];
    return { ran, p: place({ kind, platform: 'win32', exe: 'C:\\Users\\a b\\Maskrom Studio\\maskrom-studio.exe', resources: 'C:\\Users\\a b\\Maskrom Studio\\resources', run: async (_f, a) => { ran.push(a); return { code, out }; } }) };
  };
  it('the zip shows the full path and touches nothing', async () => {
    const { p, ran } = win('none');
    expect(await commandLine(p)).toMatchObject({ way: 'portable', state: 'off', place: null, first: '& "C:\\Users\\a b\\Maskrom Studio\\bin\\maskrom-studio.cmd" status' });
    expect(await setCommandLine(p, true)).toBe('not here');
    expect(ran).toEqual([]);
  });
  it('the installer: state, install, remove by the one script', async () => {
    const off = win('windows');
    expect(await commandLine(off.p)).toMatchObject({ way: 'windows', state: 'off', place: 'C:\\Users\\a b\\Maskrom Studio\\bin' });
    expect(await setCommandLine(off.p, true)).toBeNull();
    expect(off.ran.at(-1)!.slice(-3)).toEqual(['C:\\Users\\a b\\Maskrom Studio\\resources\\cli\\path.ps1', 'add', 'C:\\Users\\a b\\Maskrom Studio\\bin']);
    const on = win('windows', 'user');
    expect(await commandLine(on.p)).toMatchObject({ state: 'installed', first: 'maskrom-studio status' });
    await setCommandLine(on.p, false);
    expect(on.ran.at(-1)![6]).toBe('remove');
    expect(await commandLine(win('windows', 'machine').p), 'for all users: no button').toMatchObject({ state: 'installed', place: null });
    expect(await commandLine(win('windows', 'forbidden by policy', 1).p), 'a script that may not run is no "installed"').toMatchObject({ state: 'off' });
  });
});

describe.runIf(unix)('macOS', () => {
  const mac = (o: Partial<CliPlace> = {}) => {
    const root = tmp();
    const resources = join(root, 'Maskrom Studio.app', 'Contents', 'Resources');
    mkdirSync(join(resources, 'bin'), { recursive: true });
    copyFileSync('packaging/cli/macos/maskrom-studio', join(resources, 'bin', 'maskrom-studio'));
    chmodSync(join(resources, 'bin', 'maskrom-studio'), 0o755);
    const own = join(root, 'local', 'bin', 'maskrom-studio');
    const brew = join(root, 'brew', 'maskrom-studio');
    const ran: string[][] = [];
    return { root, own, brew, resources, ran, p: place({ kind: 'dmg', platform: 'darwin', resources, macLinks: [own, brew], run: async (_f, a) => { ran.push(a); return { code: 1, out: 'User cancelled. (-128)' }; }, ...o }) };
  };
  it('makes and removes the link by itself where it may', async () => {
    const { p, own, ran, resources } = mac();
    mkdirSync(dirname(own), { recursive: true });
    expect(await setCommandLine(p, true)).toBeNull();
    expect(readlinkSync(own)).toBe(join(resources, 'bin', 'maskrom-studio'));
    expect(await commandLine(p)).toMatchObject({ way: 'mac', state: 'installed', first: 'maskrom-studio status' });
    expect(await setCommandLine(p, false)).toBeNull();
    expect(existsSync(own)).toBe(false);
    expect(ran).toEqual([]);
  });
  it('where it may not, a line for a terminal does the same, and never over a file', async () => {
    const { p, own, ran } = mac();
    expect(await setCommandLine(p, true)).toBe('terminal');
    expect(ran, 'nothing asks for a password by itself').toEqual([]);
    const { on, off } = (await commandLine(p))!.terminal!;
    expect(on).toMatch(/^sudo mkdir -p .* && sudo ln -sn /);
    const sh = (l: string) => spawnSync('/bin/sh', ['-c', l.replace(/sudo /g, '')]).status;
    expect(sh(on)).toBe(0);
    expect(await commandLine(p)).toMatchObject({ state: 'installed' });
    expect(sh(off)).toBe(0);
    expect(await commandLine(p)).toMatchObject({ state: 'off' });
    writeFileSync(own, 'mine');
    expect(sh(on)).not.toBe(0);
    expect(readFileSync(own, 'utf8')).toBe('mine');
    execFileSync('rm', [own]); symlinkSync('/gone/Maskrom Studio.app/Contents/Resources/bin/maskrom-studio', own);
    expect(sh((await commandLine(p))!.terminal!.on), 'an old link of ours is replaced').toBe(0);
    expect(await commandLine(p)).toMatchObject({ state: 'installed' });
  });
  it('leaves what is not ours, and does not link to a disk image', async () => {
    const { p, own } = mac();
    mkdirSync(dirname(own), { recursive: true }); writeFileSync(own, 'mine');
    expect(await commandLine(p)).toMatchObject({ state: 'off', stop: 'taken' });
    expect(await setCommandLine(p, true)).toBe('taken');
    expect(await setCommandLine(p, false)).toBeNull();
    expect(readFileSync(own, 'utf8')).toBe('mine');
    expect(await commandLine(mac({ resources: '/Volumes/Maskrom Studio/Maskrom Studio.app/Contents/Resources' }).p)).toMatchObject({ stop: 'move' });
  });
  it('a link to a copy that was moved is made again; Homebrew has its own', async () => {
    const { p, own } = mac();
    mkdirSync(dirname(own), { recursive: true }); symlinkSync('/gone/Maskrom Studio.app/Contents/Resources/bin/maskrom-studio', own);
    expect(await commandLine(p)).toMatchObject({ state: 'off', stop: null });
    expect(await setCommandLine(p, true)).toBeNull();
    expect(await commandLine(p)).toMatchObject({ state: 'installed' });
    expect(await commandLine(mac({ kind: 'brew' }).p)).toMatchObject({ way: 'brew', place: null });
  });
  it('the script passes arguments and the exit code on, through links', () => {
    const { root, resources } = mac();
    const exe = join(resources, '..', 'MacOS', 'Maskrom Studio');
    mkdirSync(dirname(exe));
    writeFileSync(exe, '#!/bin/sh\necho "$ELECTRON_RUN_AS_NODE|$NODE_OPTIONS|$1|$2|$3"\nexit 7\n'); chmodSync(exe, 0o755);
    symlinkSync(join(resources, 'bin', 'maskrom-studio'), join(root, 'one')); symlinkSync('one', join(root, 'two'));
    const r = spawnSync(join(root, 'two'), ['status', 'a b'], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '--no-warnings' } });
    expect(r.status).toBe(7);
    expect(r.stdout).toBe(`1||${resources}/app.asar/build/ai/launcher.js|status|a b\n`);
  });
});

describe.runIf(unix)('Linux', () => {
  it('AppImage: a link in ~/.local/bin to the script in the data folder', async () => {
    const home = tmp();
    const script = join(home, 'data', 'maskrom-studio');
    const p = place({ kind: 'appimage', home, script, prepare: () => { mkdirSync(dirname(script), { recursive: true }); writeFileSync(script, ''); } });
    expect(await commandLine(p)).toMatchObject({ way: 'appimage', state: 'off', first: `'${script.replace("'", "'\\''")}' status` });
    expect(await setCommandLine(p, true)).toBeNull();
    const link = join(home, '.local', 'bin', 'maskrom-studio');
    expect(readlinkSync(link)).toBe(script);
    expect(await commandLine(p)).toMatchObject({ state: 'new-terminal' });
    expect(await commandLine({ ...p, pathEnv: `/usr/bin:${dirname(link)}` })).toMatchObject({ state: 'installed', first: 'maskrom-studio status' });
    expect(await setCommandLine(p, false)).toBeNull();
    expect(() => lstatSync(link)).toThrow();
    writeFileSync(link, 'mine');
    expect(await setCommandLine(p, true)).toBe('taken');
    expect(readFileSync(link, 'utf8')).toBe('mine');
  });
  it('the packages bring it; an unpacked folder has none', async () => {
    expect(await commandLine(place({ kind: 'deb' }))).toMatchObject({ way: 'package', state: 'installed', place: null });
    expect(await commandLine(place({ kind: 'none' }))).toBeNull();
  });
  it('/usr/bin/maskrom-studio: a word is a command, nothing or a switch opens the window', () => {
    const app = tmp();
    writeFileSync(join(app, 'maskrom-studio'), '#!/bin/sh\necho "${ELECTRON_RUN_AS_NODE:-window} $*"\nexit 3\n'); chmodSync(join(app, 'maskrom-studio'), 0o755);
    const sh = join(app, 'launcher.sh');
    writeFileSync(sh, readFileSync('packaging/launcher.sh', 'utf8').replace('app=/opt/maskrom-studio', `app='${app.replace("'", "'\\''")}'`));
    const run = (...a: string[]) => { const r = spawnSync('/bin/sh', [sh, ...a], { encoding: 'utf8' }); expect(r.status).toBe(3); return r.stdout.trim(); };
    const js = `${app}/resources/app.asar/build/ai/launcher.js`;
    expect(run()).toBe('window');
    expect(run('--no-sandbox')).toBe('window --no-sandbox');
    expect(run('status')).toBe(`1 ${js} status`);
    expect(run('--version')).toBe(`1 ${js} --version`);
  });
});
