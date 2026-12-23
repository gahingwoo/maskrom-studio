// The command line: the same functions as the assistant's, one JSON document
// on stdout per command, progress as JSON lines on stderr. A plan belongs to
// a connection, so the commands that need one make it themselves.
import type { AppClient, Reply } from './client';

export const USAGE = `maskrom-studio COMMAND [BOARD TASK] [OPTIONS]

  status                      the app, the connected board, what is running
  boards                      boards and their tasks on this computer
  connect BOARD               how to connect the board
  releases BOARD              firmware, Windows tools, Armbian images
  drives                      SD cards and USB drives that can be written
  plan BOARD TASK             what would be written and erased
  download BOARD TASK         download and check what the plan needs
  request BOARD TASK          ask in the app; a person confirms there; waits for the end
  write BOARD TASK --confirm-board BOARD --confirm-storage-bytes N
                              no question: only with its own switch on in Settings, and
                              only if the storage has exactly N bytes
  progress                    the state of the request or job
  log [--lines N]             the last lines of the job's log
  explain CODE                what an error code means
  mcp                         the MCP server for an assistant, on stdin and stdout

  --image ID, --drive ID      for plan, download, request and write

Answers are JSON. Exit code: 0 done, 1 not done (see error.code), 2 wrong usage.
`;

interface Io { out(s: string): void; err(s: string): void }
const ENDED = new Set(['idle', 'succeeded', 'failed', 'refused', 'ended']);

export async function runCli(argv: string[], app: Pick<AppClient, 'call'>, io: Io): Promise<number> {
  const usage = (why: string) => { io.err(`${why}\n\n${USAGE}`); return 2; };
  const words: string[] = [];
  const opts: Record<string, string> = {};
  const KNOWN = ['image', 'drive', 'lines', 'confirm-board', 'confirm-storage-bytes'];
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) { words.push(argv[i]); continue; }
    const v = m[2] ?? argv[++i];
    if (!KNOWN.includes(m[1])) return usage(`There is no option --${m[1]}.`);
    if (v === undefined) return usage(`--${m[1]} needs a value.`);
    opts[m[1]] = v;
  }
  const [cmd, a, b, ...more] = words;
  const print = (r: Reply) => { io.out(`${JSON.stringify(r.ok ? r.result : { error: r.error }, null, 2)}\n`); return r.ok ? 0 : 1; };
  const take = { status: 0, boards: 0, drives: 0, progress: 0, log: 0, connect: 1, releases: 1, explain: 1, plan: 2, download: 2, request: 2, write: 2 }[cmd ?? ''];
  if (take === undefined) return usage(cmd ? `There is no command ${cmd}.` : 'Which command?');
  if (words.length - 1 !== take || more.length) return usage(`${cmd} takes ${take} argument(s).`);
  switch (cmd) {
    case 'status': return print(await app.call('get_status'));
    case 'boards': return print(await app.call('list_boards'));
    case 'drives': return print(await app.call('list_drives'));
    case 'progress': return print(await app.call('get_progress'));
    case 'log': return print(await app.call('read_log', opts.lines === undefined ? {} : { lines: Number(opts.lines) }));
    case 'connect': return print(await app.call('get_connection_steps', { board: a }));
    case 'releases': return print(await app.call('list_releases', { board: a }));
    case 'explain': return print(await app.call('explain_error', { code: a }));
    default:
  }
  if (cmd === 'write') {
    if (!opts['confirm-board'] || !/^[1-9]\d{0,15}$/.test(opts['confirm-storage-bytes'] ?? '')) return usage('write needs --confirm-board with the board again, and --confirm-storage-bytes with the exact size of what is erased.');
  }
  const plan = await app.call('plan_task', { board: a, task: b, ...(opts.image !== undefined ? { image: opts.image } : {}), ...(opts.drive !== undefined ? { drive: opts.drive } : {}) });
  if (cmd === 'plan' || !plan.ok || typeof plan.result.plan_id !== 'string') { print(plan); return cmd === 'plan' && plan.ok ? 0 : 1; }
  const plan_id = plan.result.plan_id;
  const started = cmd === 'write'
    ? await app.call('write', { plan_id, board: opts['confirm-board'], storage_bytes: Number(opts['confirm-storage-bytes']) })
    : await app.call(cmd === 'download' ? 'download' : 'request_start', { plan_id });
  if (!started.ok) return print(started);
  for (;;) {
    const r = await app.call('get_progress', { wait_seconds: 10 });
    if (!r.ok) return print(r);
    if (ENDED.has(String(r.result.state))) { print(r); return r.result.state === 'succeeded' ? 0 : 1; }
    io.err(`${JSON.stringify(r.result)}\n`);
  }
}
