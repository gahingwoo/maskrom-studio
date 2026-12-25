// The small program an assistant or a terminal starts: "mcp" speaks the Model
// Context Protocol on stdin and stdout, everything else is a command (cli.ts).
// The app copies it into its data folder when control is turned on (main/
// ai-install.ts) and it runs on the app's own Electron as plain Node, so
// nothing has to be installed. It reads one file (the session beside it),
// starts nothing but the app's own window ("open"), and never touches a
// board, a disk or the network.
import { spawn } from 'node:child_process';
import { isAbsolute, join, resolve } from 'node:path';
import { AppClient } from './client';
import { runCli } from './cli';
import { serveMcp } from './mcp';
import { sessionFile } from './session-file';

declare const __APP_VERSION__: string;

const args = process.argv.slice(2);
const mcp = args[0] === 'mcp' && args.length === 1;
const lang = /^zh(?!.*(TW|HK|Hant))/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'zh-CN' as const : 'en' as const;
const app = new AppClient(sessionFile(__dirname), mcp ? 'mcp' : 'cli', lang);
const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

/** The app this runs on: an AppImage by its file, on macOS its bundle, so that the window comes to the front. */
/** A window needs a screen: on Linux a terminal over SSH has none. Elsewhere it cannot be told from here. */
const display = process.platform !== 'linux' || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);

function openApp(): Promise<boolean | 'no-display'> {
  const { ELECTRON_RUN_AS_NODE: _node, NODE_OPTIONS: _options, ...env } = process.env;
  const exe = process.env.APPIMAGE ?? process.execPath;
  const bundle = process.platform === 'darwin' ? /^(.+?\.app)\/Contents\/MacOS\//.exec(exe)?.[1] : undefined;
  // Plain Node or a developer's Electron is not the app.
  if (!process.versions.electron || /[\\/]node_modules[\\/]/.test(exe)) return Promise.resolve(false);
  // Electron would start, find no screen and end; "is starting" would be untrue.
  if (!display) return Promise.resolve('no-display');
  return new Promise((done) => {
    const p = bundle ? spawn('/usr/bin/open', [bundle], { env, stdio: 'ignore' }) : spawn(exe, [], { env, detached: true, stdio: 'ignore' });
    p.on('error', () => done(false));
    p.on('spawn', () => { p.unref(); done(true); });
  });
}

if (mcp) app.leaveWhenIdle();
if (mcp) serveMcp(app, version, () => { app.close(); process.exitCode = 0; process.stdin.destroy(); }, lang);
else {
  const stop = new AbortController();
  // The second one ends it at once.
  process.once('SIGINT', () => stop.abort());
  process.once('SIGTERM', () => stop.abort('SIGTERM'));
  // "| head" has read enough.
  process.stdout.on('error', () => process.exit(0));
  process.stderr.on('error', () => {});
  const { stdout, stderr } = process;
  const dumb = process.env.TERM === 'dumb';
  runCli(args, app, {
    out: (s) => stdout.write(s), err: (s) => stderr.write(s), tty: !!stdout.isTTY, errTty: !!stderr.isTTY && !dumb,
    color: !!stdout.isTTY && !dumb && !process.env.NO_COLOR, columns: () => stderr.columns || 80, stop: stop.signal, open: openApp, display,
    // An address or a path to another computer goes on as it is: the app refuses it.
    whole: (p) => (isAbsolute(p) || /^\w[\w+.-]+:\/\//.test(p) || /^[\\/]{2}/.test(p) ? p : resolve(p)),
  }, lang, version)
    .then((code) => { process.exitCode = code; }, (e: unknown) => { stderr.write(`${String((e as Error)?.message ?? e)}\n`); process.exitCode = 1; })
    .finally(() => app.close());
}
