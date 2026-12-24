// The command line: the same functions as the assistant's, one JSON document
// on stdout per command, progress as JSON lines on stderr. A plan belongs to
// a connection, so the commands that need one make it themselves. Nothing
// here writes: "request" asks in the app, where a person clicks, like an
// assistant's request (docs/dev/ai-control.md, "The command line").
import type { AppClient, Reply } from './client';
import { explain } from './codes';
import type { Lang } from '../shared/i18n';
import { tool } from './tools';

export const USAGE = `maskrom-studio COMMAND [BOARD TASK] [OPTIONS]

  doctor                is the app there, is this command line allowed, which versions
  status                the app, the connected board, what is running
  boards                boards and their tasks on this computer
  connect BOARD         how to connect the board
  releases BOARD        firmware, Windows tools, Armbian images
  drives                SD cards and USB drives that can be written
  plan BOARD TASK       what would be written and erased
  download BOARD TASK   download and check what the plan needs
  request BOARD TASK    ask in the app; a person confirms there; waits for the end
  withdraw              take back a request of the command line that nobody confirmed yet
  progress              the state of the request or job
  log [--lines N]       the last lines of the job's log
  explain CODE          what an error code means
  FUNCTION [JSON]       one of the assistant's functions by its name
  mcp                   the MCP server for an assistant, on stdin and stdout

  --image ID, --drive ID   for plan, download and request

Answers are JSON. Exit code: 0 done, 1 not done (see error.code), 2 wrong usage.
`;

interface Io { out(s: string): void; err(s: string): void }
const ENDED = new Set(['idle', 'succeeded', 'failed', 'refused', 'ended']);
const TAKES: Record<string, number> = { doctor: 0, withdraw: 0, status: 0, boards: 0, drives: 0, progress: 0, log: 0, connect: 1, releases: 1, explain: 1, plan: 2, download: 2, request: 2 };

/** The first time, the app asks the person whether to allow the command line: waits two minutes at most. */
async function allowed(call: (name: string) => Promise<Reply>, io: Io): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const r = await call('get_status');
    if (!r.ok || r.result.state !== 'waiting_for_person_to_allow') return;
    if (i === 0) io.err(`${JSON.stringify(r.result)}\n`);
    await new Promise((f) => { setTimeout(f, 1000); });
  }
}

/** What works and what does not, one step after the other. It does not wait for the person; the app may show its question to them. */
async function doctor(app: Partial<Pick<AppClient, 'check'>>, call: (name: string) => Promise<Reply>, json: (x: unknown) => void, version: string): Promise<number> {
  const at = await app.check!();
  const report = { app_running: at.running, connected: at.code === null, allowed: null as boolean | null, app_version: at.version, command_line_version: version };
  if (at.code) { json({ ...report, error: (await call('get_status') as { error?: unknown }).error }); return 1; }
  const r = await call('get_status');
  const waits = r.ok && r.result.state === 'waiting_for_person_to_allow';
  const no = !r.ok && ['REFUSED_CLIENT', 'REQUESTS_OFF'].includes(r.error.code);
  report.allowed = waits || no ? false : r.ok ? true : null;
  const { state: _state, ...why } = waits ? r.result : {} as Record<string, unknown>;
  json({ ...report, ...(waits ? { error: why } : r.ok ? {} : { error: r.error }) });
  return r.ok && !waits ? 0 : 1;
}

export async function runCli(argv: string[], app: Pick<AppClient, 'call'> & Partial<Pick<AppClient, 'check'>>, io: Io, lang: Lang = 'en', version = '0.0.0'): Promise<number> {
  const json = (x: unknown) => io.out(`${JSON.stringify(x, null, 2)}\n`);
  const usage = (why: string) => { json({ error: { ...explain('BAD_ARGUMENTS', lang), message: why } }); io.err(`${why}\n\n${USAGE}`); return 2; };
  const print = (r: Reply) => { json(r.ok ? r.result : { error: r.error }); return r.ok ? 0 : 1; };
  if (['help', '--help', '-h'].includes(argv[0])) { io.out(USAGE); return 0; }
  if (tool(argv[0]) && argv.length <= 2) {
    let args: unknown;
    try { args = JSON.parse(argv[1] ?? '{}'); } catch { return usage('The arguments are not JSON.'); }
    // get_status says by itself that the person has not answered yet; the others wait for the answer.
    if (argv[0] !== 'get_status') await allowed((name) => app.call(name, {}, 'command line'), io);
    return print(await app.call(argv[0], args, 'command line'));
  }
  const words: string[] = [];
  const opts: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(argv[i]);
    if (!m) { words.push(argv[i]); continue; }
    const v = m[2] ?? argv[++i];
    if (!['image', 'drive', 'lines'].includes(m[1])) return usage(`There is no option --${m[1]}.`);
    if (v === undefined) return usage(`--${m[1]} needs a value.`);
    opts[m[1]] = v;
  }
  const [cmd, a, b] = words;
  if (!cmd || !Object.hasOwn(TAKES, cmd)) return usage(cmd ? `There is no command ${cmd}.` : 'Which command?');
  if (words.length - 1 !== TAKES[cmd]) return usage(`${cmd} takes ${TAKES[cmd]} argument(s).`);
  const call = (name: string, args: Record<string, unknown> = {}) => app.call(name, args, 'command line');
  if (cmd === 'doctor') return doctor(app, call, json, version);
  await allowed(call, io);
  switch (cmd) {
    case 'withdraw': return print(await call('withdraw_request'));
    case 'status': return print(await call('get_status'));
    case 'boards': return print(await call('list_boards'));
    case 'drives': return print(await call('list_drives'));
    case 'progress': return print(await call('get_progress'));
    case 'log': return print(await call('read_log', opts.lines === undefined ? {} : { lines: Number(opts.lines) }));
    case 'connect': return print(await call('get_connection_steps', { board: a }));
    case 'releases': return print(await call('list_releases', { board: a }));
    case 'explain': return print(await call('explain_error', { code: a }));
    default:
  }
  const plan = await call('plan_task', { board: a, task: b, ...(opts.image !== undefined ? { image: opts.image } : {}), ...(opts.drive !== undefined ? { drive: opts.drive } : {}) });
  if (cmd === 'plan' || !plan.ok || typeof plan.result.plan_id !== 'string') { print(plan); return cmd === 'plan' && plan.ok ? 0 : 1; }
  const started = await call(cmd === 'download' ? 'download' : 'request_start', { plan_id: plan.result.plan_id });
  if (!started.ok) return print(started);
  for (;;) {
    const r = await call('get_progress', { wait_seconds: 10 });
    if (!r.ok) return print(r);
    if (ENDED.has(String(r.result.state))) { print(r); return r.result.state === 'succeeded' ? 0 : 1; }
    io.err(`${JSON.stringify(r.result)}\n`);
  }
}
