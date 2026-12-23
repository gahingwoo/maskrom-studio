// The small program an assistant or a terminal starts: "mcp" speaks the Model
// Context Protocol on stdin and stdout, everything else is a command (cli.ts).
// The app copies it into its data folder when control is turned on (main/
// ai-install.ts) and it runs on the app's own Electron as plain Node, so
// nothing has to be installed. It never touches a board, a disk or the
// network: it only passes calls to the running app.
import { join } from 'node:path';
import { AppClient } from './client';
import { runCli, USAGE } from './cli';
import { serveMcp } from './mcp';

declare const __APP_VERSION__: string;

async function main(): Promise<number | null> {
  const args = process.argv.slice(2);
  const session = join(__dirname, 'session.json');
  const lang = /^zh(?!.*(TW|HK|Hant))/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'zh-CN' as const : 'en' as const;
  if (args[0] === 'mcp') {
    const app = new AppClient(session, 'mcp', '?', lang);
    const server = await serveMcp(app, typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0');
    const end = () => { app.close(); process.exit(0); };
    server.onclose = end;
    // The SDK does not close the server when the assistant goes away.
    process.stdin.on('end', end);
    process.stdin.on('close', end);
    return null;
  }
  if (!args.length || args[0] === 'help' || args[0] === '--help') { process.stdout.write(USAGE); return 0; }
  const app = new AppClient(session, 'cli', 'command line', lang);
  const code = await runCli(args, app, { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) });
  app.close();
  return code;
}

main().then((code) => { if (code !== null) process.exitCode = code; }, (e: unknown) => { process.stderr.write(`${String((e as Error)?.message ?? e)}\n`); process.exitCode = 1; });
