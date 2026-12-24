// The command "maskrom-studio" of a real package, on its own system: with the app closed and open, the exit codes, and
// that it is gone after the uninstall. release.yml runs it; only on a throw-away machine, since it installs and removes
// the app and changes the PATH of the account.
//   node scripts/cli-check.mjs closed COMMAND            only with the app closed (another system, no window)
//   node scripts/cli-check.mjs deb                       the .deb is installed
//   node scripts/cli-check.mjs appimage FILE
//   node scripts/cli-check.mjs mac "Maskrom Studio.app"
//   node scripts/cli-check.mjs windows SETUP.exe ZIP_FOLDER
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version;
const [what, ...given] = process.argv.slice(2);
let failures = 0;
const check = (ok, text) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${text}`); if (!ok) failures++; };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (f, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) { try { const x = await f(); if (x) return x; } catch { /* not yet */ } } return null; };
/** What one command did; `file` and `args` start it, `env` as a new terminal has it. */
const run = (file, args, env = process.env) => new Promise((done) => {
  const p = spawn(file, args, { env, windowsVerbatimArguments: process.platform === 'win32' && /cmd\.exe$/i.test(file) });
  let out = ''; let err = '';
  p.stdout.on('data', (b) => { out += b; }); p.stderr.on('data', (b) => { err += b; });
  p.on('error', (e) => done({ code: -1, out, err: String(e) }));
  p.on('close', (code) => done({ code, out: out.trim(), err: err.trim() }));
});
const json = (r) => { try { return JSON.parse(r.out); } catch { return null; } };
const said = (r) => `exit ${r.code}, ${(r.out || r.err).slice(0, 300)}`;

/** `sh(words)` runs the command as a terminal does. */
async function closed(sh, name) {
  const v = await sh('version', '--json');
  check(v.code === 0 && json(v)?.data?.version === VERSION, `${name}: version, app closed (${said(v)})`);
  const s = await sh('status', '--json');
  check(s.code === 3 && json(s)?.error?.code === 'APP_NOT_REACHABLE', `${name}: status, app closed (${said(s)})`);
  const w = await sh('no-such-command');
  check(w.code === 2, `${name}: a wrong word gives exit code 2 (${said(w)})`);
}

/** Starts the app, turns the switch on, answers "Allow" as a person does, and gives `body` the page. */
async function opened(start, sh, name, body = async () => {}, shAfter = sh) {
  const { chromium } = await import('playwright-core');
  const port = 9300 + Math.floor(Math.random() * 500);
  const child = start(`--remote-debugging-port=${port}`);
  child.stderr?.on('data', (b) => process.stderr.write(b));
  const browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${port}`));
  if (!browser) { check(false, `${name}: the app opens`); child.kill(); return; }
  const page = await until(() => browser.contexts()[0].pages().find((p) => p.url().startsWith('app:')));
  await page.waitForFunction(() => window.imager?.ai);
  await page.evaluate(() => window.imager.ai.set(true));
  const s = sh('status', '--json');
  await page.waitForFunction(() => document.getElementById('ai-allow-yes')?.disabled === false, null, { timeout: 60000 });
  await page.click('#ai-allow-yes');
  const r = await s;
  check(r.code === 0 && json(r)?.ok === true, `${name}: status, app open and allowed (${said(r)})`);
  await body(page);
  await page.evaluate(() => window.close()).catch(() => {});
  await browser.close().catch(() => {});
  if (child.exitCode === null) await Promise.race([new Promise((ok) => { child.on('exit', ok); }), sleep(15000)]);
  if (child.exitCode === null) { if (process.platform === 'win32') spawnSync('taskkill', ['/f', '/t', '/pid', String(child.pid)]); else child.kill('SIGKILL'); }
  await sleep(2000);
  const after = await shAfter('status');
  check(after.code === 3, `${name}: status, app closed again (${said(after)})`);
}
const cardOf = (page) => page.evaluate(() => window.imager.commandLine.state());
const setCard = (page, on) => page.evaluate((v) => window.imager.commandLine.set(v), on);

async function linuxDeb() {
  const sh = (...a) => run('/bin/sh', ['-c', 'cd / && maskrom-studio "$@"', 'sh', ...a]);
  await closed(sh, '.deb');
  await opened((arg) => spawn('maskrom-studio', [arg], { stdio: ['ignore', 'ignore', 'pipe'] }), sh, '.deb', async (page) => {
    const c = await cardOf(page);
    check(c?.way === 'package' && c.state === 'installed', `.deb: the card says so (${JSON.stringify(c)})`);
  });
  execFileSync('sudo', ['apt-get', 'remove', '-y', 'maskrom-studio'], { stdio: 'inherit' });
  check(!existsSync('/usr/bin/maskrom-studio') && (await sh('version')).code === 127, '.deb: gone after the removal');
}

async function linuxAppImage(file) {
  const home = mkdtempSync(join(tmpdir(), 'home '));
  const env = { ...process.env, HOME: home, PATH: `${join(home, '.local', 'bin')}:${process.env.PATH}` };
  delete env.XDG_CONFIG_HOME;
  const sh = (...a) => run('/bin/sh', ['-c', 'cd / && maskrom-studio "$@"', 'sh', ...a], env);
  // The app has to run once to put its script there.
  const full = join(home, '.config', 'Maskrom Studio', 'ai', 'maskrom-studio');
  const direct = (...a) => run(full, a, env);
  await opened((arg) => spawn(resolve(file), [arg], { env, stdio: ['ignore', 'ignore', 'pipe'] }), direct, 'AppImage, full path', async (page) => {
    check((await cardOf(page))?.state === 'off', 'AppImage: not installed by itself');
    const r = await setCard(page, true);
    check(r.error === null && r.now.state === 'installed', `AppImage: the button makes the link (${JSON.stringify(r)})`);
    check((await sh('status')).code === 0, 'AppImage: status by its name, app open');
  });
  await closed(sh, 'AppImage');
  await opened((arg) => spawn(resolve(file), [arg], { env, stdio: ['ignore', 'ignore', 'pipe'] }), sh, 'AppImage, second start', async (page) => {
    const r = await setCard(page, false);
    check(r.now.state === 'off' && (await sh('version')).code === 127, 'AppImage: the button takes the link away');
    await setCard(page, true);
  });
}

async function mac(bundle) {
  const wrapper = resolve(bundle, 'Contents/Resources/bin/maskrom-studio');
  const bin = mkdtempSync(join(tmpdir(), 'bin '));
  symlinkSync(wrapper, join(bin, 'maskrom-studio'));
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const sh = (...a) => run('/bin/zsh', ['-c', 'cd / && maskrom-studio "$@"', 'zsh', ...a], env);
  await closed(sh, 'macOS');
  if (!existsSync('node_modules/playwright-core')) { console.log('No playwright-core here: not tried with the app open.'); return; }
  const exe = join(resolve(bundle, 'Contents/MacOS'), execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleExecutable', resolve(bundle, 'Contents/Info.plist')], { encoding: 'utf8' }).trim());
  await opened((arg) => spawn(exe, [arg], { stdio: ['ignore', 'ignore', 'pipe'] }), sh, 'macOS', async (page) => {
    // The button itself only where no password is asked for: nobody is here to type it.
    const ownable = spawnSync('/bin/test', ['-w', '/usr/local/bin']).status === 0;
    if (!ownable) { console.log('/usr/local/bin is not writable: the button is not tried.'); return; }
    const on = await setCard(page, true);
    check(on.error === null && on.now.state === 'installed' && (await run('/usr/local/bin/maskrom-studio', ['version'])).code === 0, `macOS: the button makes the link (${JSON.stringify(on)})`);
    const off = await setCard(page, false);
    check(off.now.state === 'off' && !existsSync('/usr/local/bin/maskrom-studio'), 'macOS: the button takes it away');
  });
}

async function windows(setup, zip) {
  const root = process.env.SystemRoot;
  const PS = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const CMD = join(root, 'System32', 'cmd.exe');
  const ps = (script) => execFileSync(PS, ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim();
  const rawPath = (which) => ps(`$k = ${which === 'machine' ? "[Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment')" : "[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment')"}; $k.GetValue('Path', '', 'DoNotExpandEnvironmentNames')`);
  /** The environment of a terminal that is opened now: the PATH comes from the registry. */
  const fresh = () => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'));
    env.Path = ps("[Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')");
    return env;
  };
  const shells = {
    cmd: (...a) => run(CMD, ['/d', '/s', '/c', `"maskrom-studio ${a.join(' ')}"`], fresh()),
    PowerShell: (...a) => run(PS, ['-NoProfile', '-Command', `maskrom-studio ${a.join(' ')}; exit $LASTEXITCODE`], fresh()),
    'PowerShell 7': (...a) => run('pwsh.exe', ['-NoProfile', '-Command', `maskrom-studio ${a.join(' ')}; exit $LASTEXITCODE`], fresh()),
  };
  /** What Windows noted of a program that crashed: the module and the place in it. */
  const crash = () => { try { return ps("Start-Sleep 3; Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error' } -MaxEvents 1 -ErrorAction Stop | ForEach-Object { $_.Message }").trim(); } catch (e) { return `nothing noted (${String(e.message).split('\n')[0]})`; } };
  const install = (...a) => {
    const once = () => spawnSync(resolve(setup), ['/S', ...a], { stdio: 'inherit' });
    let r = once();
    // An access violation of the installer's own process. Seen once in about 40 starts, on ARM64 only (2026-12-24, before
    // the command was on the PATH): its x86 code runs in Windows' emulation there. Said with what Windows knows of it, and
    // tried once more, as a person does; a second one is a fault.
    if (r.status === 0xc0000005) { console.log(`::warning::The installer crashed when it was started; tried once more. ${crash().replace(/\r?\n/g, ' | ')}`); r = once(); }
    if (r.status !== 0) check(false, `the installer (${r.status} ${r.error ?? ''})`);
  };
  const entries = (which = 'user') => rawPath(which).split(';').filter((e) => /maskrom-studio|Maskrom Studio/i.test(e));

  // The zip: the full path, and nothing on the PATH.
  const zipCmd = join(resolve(zip), 'bin', 'maskrom-studio.cmd');
  const z = await run(PS, ['-NoProfile', '-Command', `& '${zipCmd}' version --json; exit $LASTEXITCODE`]);
  check(z.code === 0 && json(z)?.data?.version === VERSION, `zip: version by its full path (${said(z)})`);
  check(entries().length === 0, 'zip: nothing on the PATH');

  // An entry with a name in it, to see that it stays as it is.
  ps("$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment'); $o = [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames'); $k.SetValue('Path', ($o.TrimEnd(';') + ';%USERPROFILE%\\cli check').TrimStart(';'), 'ExpandString')");
  const before = rawPath('user');
  install('/currentuser');
  const dir = dirname(entries()[0] ?? 'C:\\none\\bin');
  check(rawPath('user') === `${before};${join(dir, 'bin')}`, `installer: one entry more, the others as they were (${rawPath('user')})`);
  for (const [name, sh] of Object.entries(shells)) await closed(sh, name);
  install('/currentuser');
  check(entries().length === 1, `installer over the old version: still one entry (${entries()})`);

  const exe = join(dir, 'maskrom-studio.exe');
  const byPath = (...a) => run(CMD, ['/d', '/s', '/c', `""${join(dir, 'bin', 'maskrom-studio.cmd')}" ${a.join(' ')}"`]);
  await opened((arg) => spawn(exe, [arg], { stdio: ['ignore', 'ignore', 'pipe'] }), shells.cmd, 'cmd', async (page) => {
    for (const name of ['PowerShell', 'PowerShell 7']) { const r = await shells[name]('status'); check(r.code === 0, `${name}: status, app open (${said(r)})`); }
    check((await cardOf(page)).state === 'installed', 'Windows: the card says installed');
    const off = await setCard(page, false);
    check(off.error === null && off.now.state === 'off' && rawPath('user') === before, `Windows: the button takes the entry out (${JSON.stringify(off)})`);
    // Its name is gone from the PATH now.
  }, byPath);
  install('/currentuser');
  check(entries().length === 0, 'installer: an entry the person removed does not come back with an update');
  await opened((arg) => spawn(exe, [arg], { stdio: ['ignore', 'ignore', 'pipe'] }), byPath, 'full path', async (page) => {
    const on = await setCard(page, true);
    check(on.error === null && on.now.state === 'installed' && entries().length === 1, `Windows: the button puts it back (${JSON.stringify(on)})`);
  });

  // Without arguments: the window, and the terminal is free at once.
  const t = Date.now();
  spawnSync(CMD, ['/d', '/s', '/c', '"maskrom-studio"'], { env: fresh(), stdio: 'ignore', windowsVerbatimArguments: true, timeout: 60000 });
  const quick = Date.now() - t < 15000;
  const up = await until(() => /maskrom-studio\.exe/i.test(execFileSync('tasklist', { encoding: 'utf8' })), 20000);
  check(quick && up, 'without arguments: the window opens and the terminal is free');
  spawnSync('taskkill', ['/f', '/t', '/im', 'maskrom-studio.exe']);
  await sleep(3000);

  const uninstall = async (at) => { spawnSync(join(at, 'Uninstall maskrom-studio.exe'), ['/S'], { stdio: 'inherit' }); await until(() => !existsSync(join(at, 'maskrom-studio.exe'))); await sleep(5000); };
  await uninstall(dir);
  check(rawPath('user') === before, `uninstaller: the PATH is as before (${rawPath('user')})`);
  check((await shells.cmd('version')).code !== 0, 'uninstaller: the command is gone');

  const machine = rawPath('machine');
  install('/allusers');
  check(entries('machine').length === 1 && entries().length === 0, `for all users: on the computer's PATH (${entries('machine')})`);
  const v = await shells.cmd('version');
  check(v.code === 0, `for all users: version (${said(v)})`);
  if (entries('machine')[0]) await uninstall(dirname(entries('machine')[0]));
  check(rawPath('machine') === machine, 'for all users: the PATH is as before after the uninstall');
}

if (what === 'closed') await closed((...a) => run(given[0], a), given[0]);
else if (what === 'deb') await linuxDeb();
else if (what === 'appimage') await linuxAppImage(given[0]);
else if (what === 'mac') await mac(given[0]);
else if (what === 'windows') await windows(given[0], given[1]);
else { console.error('usage: see the top of this file'); process.exit(2); }
console.log(failures ? `${failures} FAILED` : 'All passed.');
process.exit(failures ? 1 : 0);
