// The small program an assistant or a terminal starts: "mcp" speaks the Model
// Context Protocol on stdin and stdout, everything else is a command (cli.ts).
// The app copies it into its data folder when control is turned on (main/
// ai-install.ts) and it runs on the app's own Electron as plain Node, so
// nothing has to be installed. It starts nothing, reads one file (the session
// beside it) and never touches a board, a disk or the network.
import { join } from 'node:path';
import { AppClient } from './client';
import { runCli } from './cli';
import { serveMcp } from './mcp';
import { sessionFile } from './session-file';

declare const __APP_VERSION__: string;

const args = process.argv.slice(2);
const mcp = args[0] === 'mcp';
const lang = /^zh(?!.*(TW|HK|Hant))/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'zh-CN' as const : 'en' as const;
const app = new AppClient(sessionFile(__dirname), mcp ? 'mcp' : 'cli', lang);
const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';
if (mcp) serveMcp(app, version, () => { app.close(); process.exitCode = 0; process.stdin.destroy(); });
else {
  runCli(args, app, { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }, lang, version)
    .then((code) => { process.exitCode = code; }, (e: unknown) => { process.stderr.write(`${String((e as Error)?.message ?? e)}\n`); process.exitCode = 1; })
    .finally(() => app.close());
}
