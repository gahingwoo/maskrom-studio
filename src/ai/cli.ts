// The command line: the assistant's functions for a person at a terminal
// (tables, one line of progress) and for a script (one JSON envelope:
// { ok, data } or { ok, error: { code, message, hint } }). A plan and a
// request belong to a connection, so the commands that need one make it
// themselves and stay until the end. Nothing here writes: "request" asks in
// the app, where a person clicks (docs/dev/ai-control.md, "The command
// line"; for users docs/command-line.md).
import type { AppClient, Reply } from './client';
import { completion, SHELLS } from './cli-complete';
import { cliError, COMMANDS, exitOf, isCliCode, word, type CliCode, type Command, type Word } from './cli-text';
import { fit, helpFor, list, live, overview, red, say, VIEWS, type Look } from './cli-view';
import { MAX_LOG_LINES, type Data } from './protocol';
import { goesOn, WAITS, type State } from './states';
import type { Lang } from '../shared/i18n';
import { KEY_NAMES } from '../shared/serial-send';
import { SIMPLE_BOARDS } from '../woa/simple-mode';
import { TASKS, tool } from './tools';

type Obj = Record<string, unknown>;
export interface Io {
  out(s: string): void;
  err(s: string): void;
  /** Whether stdout and stderr are terminals; not given: no. */
  tty?: boolean;
  errTty?: boolean;
  color?: boolean;
  columns?: () => number;
  /** Ctrl+C. Aborted with the reason 'SIGTERM': ended by the system. */
  stop?: AbortSignal;
  /** The whole path of a file named from the folder the command runs in. */
  whole?: (path: string) => string;
  /** Opens the app's window; false: not from here; 'no-display': this terminal has no screen for a window. */
  open?: () => Promise<boolean | 'no-display'>;
  /** Whether a window could be shown from here; not given: not known. */
  display?: boolean;
  /** How long a job that runs is looked for again when the app stops answering; 30 when not given. */
  retrySeconds?: number;
}
type App = Pick<AppClient, 'call'> & Partial<Pick<AppClient, 'check' | 'language'>>;

/** The end of a command that is not done. */
class Stop extends Error { constructor(readonly code: CliCode, readonly more: Obj = {}) { super(code); } }
/** The end of a command that was not written right. */
class Misuse extends Error { constructor(readonly why: string, readonly hint: string, readonly code: CliCode = 'BAD_ARGUMENTS') { super(why); } }

const OLD: Record<string, string> = { releases: 'images', ports: 'serial ports' };
const RANGES: Record<string, [number, number]> = { lines: [1, MAX_LOG_LINES], since: [0, 1_000_000_000], speed: [1200, 4_000_000], timeout: [1, 1_000_000] };
const LANG = /^(?:(en)|(zh)(?:[-_](?:CN|SG|Hans))?)(?:[-_][A-Z]{2})?(?:\..*)?$/i;
/** Words somebody may try who wants to write from here, and what there is instead. */
const WRITES = /^(write|flash|start|confirm|yes|burn|erase)$/i;

/** The nearest command to a mistyped one. */
function nearest(x: string, all: string[]): string | null {
  const far = (a: string, b: string): number => {
    let row = [...Array(b.length + 1).keys()];
    for (let i = 1; i <= a.length; i++) row = row.reduce<number[]>((r, up, j) => { r.push(j === 0 ? i : Math.min(up + 1, r[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); return r; }, []);
    return row[b.length];
  };
  const [best] = all.map((c) => [far(x.toLowerCase(), c), c] as const).sort((a, b) => a[0] - b[0]);
  return best && best[0] <= 2 ? best[1] : null;
}

interface Asked { cmd: Command; words: string[]; opts: Record<string, string>; flags: Set<string> }

/** The form and the language of the answer, looked for first: a wrong command is answered in them too. */
function form(argv: string[]): { json: boolean; text: boolean; lang: string | undefined } {
  const i = argv.findIndex((x) => x === '--lang' || x.startsWith('--lang='));
  return { json: argv.includes('--json'), text: argv.includes('--text'), lang: i < 0 ? undefined : argv[i].includes('=') ? argv[i].slice(7) : argv[i + 1] };
}
const langOf = (x: string | undefined): Lang | null => { const m = LANG.exec(x ?? ''); return m ? (m[1] ? 'en' : 'zh-CN') : null; };

function parse(argv: string[], w: (k: Word, v?: Record<string, string | number>) => string): Asked {
  const words: string[] = [], opts: Record<string, string> = {}, flags = new Set<string>(), given: string[] = [];
  const valued = ['image', 'armbian', 'drive', 'iso', 'timeout', 'lines', 'since', 'speed', 'key', 'wait-for', 'lang'], plain = ['no-check', 'no-enter', 'until-started', 'follow', 'gone', 'json', 'text', 'help'];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '-h') { flags.add('help'); continue; }
    if (argv[i] === '-v' || argv[i] === '--version') { words.unshift('version'); continue; }
    const m = /^--([a-z-]+)(?:=(.*))?$/s.exec(argv[i]);
    if (!m) { words.push(argv[i]); continue; }
    const k = m[1];
    if (plain.includes(k)) { if (m[2] !== undefined) throw new Misuse(w('noValue', { x: k }), w('seeHelp', { x: '' }).trim()); flags.add(k); given.push(k); continue; }
    if (!valued.includes(k)) throw new Misuse(w('noOption', { x: k }), /^(yes|confirm|force)/.test(k) ? `${w('neverWrites')} ${w('useRequest')}` : w('seeHelp', { x: words[0] ?? '' }).trim());
    const v = m[2] ?? argv[++i];
    if (v === undefined) throw new Misuse(w('needsValue', { x: k }), w('seeHelp', { x: words[0] ?? '' }).trim());
    opts[k] = v;
    given.push(k);
  }
  if (flags.has('json') && flags.has('text')) throw new Misuse(w('bothForms'), w('seeHelp', { x: '' }).trim());
  if (opts.lang !== undefined && !langOf(opts.lang)) throw new Misuse(w('badLang'), w('seeHelp', { x: '' }).trim());
  // A function of the assistant's by its name, with its arguments in JSON. "download" is a command too.
  if (tool(words[0]) && (words[1]?.startsWith('{') || !COMMANDS.some((c) => c.name === words[0]))) {
    const wrong = given.find((k) => !['json', 'text', 'lang'].includes(k));
    if (wrong) throw new Misuse(w('optionNotHere', { x: wrong, c: words[0] }), w('seeHelp', { x: '' }).trim());
    if (words.length > 2) throw new Misuse(w('extraArg', { x: words[2] }), w('seeHelp', { x: '' }).trim());
    return { cmd: { name: words[0], args: ['[JSON]'], options: [], what: ['', ''], examples: [], hidden: true, raw: true }, words: words.slice(1), opts, flags };
  }
  if (!words.length && flags.has('help')) words.push('help');
  if (!words.length) throw new Misuse(w('noCommand'), w('seeHelp', { x: '' }).trim());
  const two = words.slice(0, 2).join(' ');
  const cmd = COMMANDS.find((c) => c.name === two) ?? COMMANDS.find((c) => c.name === words[0]);
  if (!cmd) {
    if (words[0] === 'serial') {
      if (flags.has('help')) return { cmd: COMMANDS.find((c) => c.name === 'help')!, words: ['serial'], opts, flags };
      const names = COMMANDS.filter((c) => c.name.startsWith('serial ')).map((c) => c.name.slice(7));
      throw new Misuse(words[1] ? w('unknownCommand', { x: two }) : w('noCommand'), words[1] && (/^(open|close|type|write)$/i.test(words[1]) || !nearest(words[1], names)) ? w('useSerialRequest') : w('oneOf', { x: names.map((x) => `serial ${x}`).join(', ') }));
    }
    const near = nearest(words[0], COMMANDS.filter((c) => !c.hidden).map((c) => c.name));
    throw new Misuse(w('unknownCommand', { x: words[0] }), WRITES.test(words[0]) ? `${w('neverWrites')} ${w('useRequest')}` : near ? w('didYouMean', { x: near }) : w('seeHelp', { x: '' }).trim());
  }
  const rest = words.slice(cmd.name.split(' ').length);
  const seeIt = w('seeHelp', { x: cmd.name });
  if (cmd.name === 'help' || flags.has('help')) return { cmd, words: rest, opts, flags };
  const wrong = given.find((k) => !cmd.options.includes(k) && !['json', 'text', 'lang'].includes(k));
  if (wrong) throw new Misuse(w('optionNotHere', { x: wrong, c: cmd.name }), seeIt);
  const missing = cmd.args[rest.length];
  if (missing && !missing.startsWith('[')) {
    const x = missing === 'BOARD' ? SIMPLE_BOARDS : missing === 'TASK' ? TASKS : missing === 'SHELL' ? SHELLS : null;
    throw new Misuse(w('missingArg', { x: missing }), x ? w('oneOf', { x: x.join(', ') }) : seeIt);
  }
  if (rest.length > cmd.args.length) throw new Misuse(w('extraArg', { x: rest[cmd.args.length] }), seeIt);
  cmd.args.forEach((a, i) => {
    const x = rest[i];
    if (x === undefined) return;
    if (/BOARD/.test(a) && !(SIMPLE_BOARDS as string[]).includes(x)) throw new Misuse(w('unknownBoard', { x }), w('oneOf', { x: SIMPLE_BOARDS.join(', ') }), 'UNKNOWN_BOARD');
    if (a === 'TASK' && !(TASKS as string[]).includes(x)) throw new Misuse(w('unknownTask', { x }), w('oneOf', { x: TASKS.join(', ') }));
    if (a === 'SHELL' && !SHELLS.includes(x)) throw new Misuse(w('unknownShell', { x }), w('oneOf', { x: SHELLS.join(', ') }));
    if (a === 'CODE' && !isCliCode(x)) throw new Misuse(w('unknownCode', { x }), seeIt);
  });
  for (const [k, [a, b]] of Object.entries(RANGES)) if (opts[k] !== undefined && (!/^\d{1,10}$/.test(opts[k]) || Number(opts[k]) < a || Number(opts[k]) > b)) throw new Misuse(w('number', { x: k, a, b }), seeIt);
  return { cmd, words: rest, opts, flags };
}

export async function runCli(argv: string[], app: App, io: Io, lang: Lang = 'en', version = '0.0.0'): Promise<number> {
  const as = form(argv);
  const fixed = langOf(as.lang);
  // Text unless --json: a pipe to tee, grep or a file gets what the terminal gets.
  const json = as.json;
  // The app's language is known once it is reached.
  const look = (): Look => ({ lang: fixed ?? app.language?.() ?? lang, color: !json && !!io.color });
  const w = (k: Word, v?: Record<string, string | number>) => word(k, look().lang, v);

  /** One JSON document a line when the output is no terminal, so that a script can add it to a file of results. */
  let indent = io.tty ? 2 : 0;
  /** What a result says beside the answer: the board and task of "install", and how long it took. */
  let extra: Obj = {};
  /** The line that is written over holds something. */
  let open = false;
  const clear = () => { if (open) io.err('\r\u001b[K'); open = false; };
  const answer = (data: unknown, text: string) => { clear(); io.out(json ? `${JSON.stringify({ v: 1, ok: true, data: data && typeof data === 'object' && !Array.isArray(data) ? { ...data, ...extra } : data }, null, indent)}\n` : text); };
  const fail = (e: { code: CliCode; message: string; hint: string }, more: Obj, wrong: boolean) => {
    clear();
    if (json) { io.out(`${JSON.stringify({ v: 1, ok: false, error: { ...e, ...more, ...extra } }, null, indent)}\n`); return; }
    const l = { lang: look().lang, color: !!io.color && !!io.errTty };
    io.err(`${red(l, w(wrong ? 'misuse' : 'error'))}: ${e.message}${wrong ? '' : ` [${e.code}]`}\n${say(more.details) ? `${w('details')}: ${say(more.details)}\n` : ''}${more.partly_written === true ? `${w('partly')}\n` : ''}${e.hint}\n`);
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  let halt: (e: Stop) => void = () => {};
  const halted = new Promise<never>((_r, no) => { halt = no; });
  halted.catch(() => {});
  /** Every wait ends with Ctrl+C and with --timeout. */
  const or = <X>(p: Promise<X>): Promise<X> => Promise.race([p, halted]);
  const pause = (ms: number) => or(new Promise<void>((f) => { setTimeout(f, ms); }));
  const interrupt = () => halt(new Stop('INTERRUPTED'));
  if (io.stop?.aborted) interrupt(); else io.stop?.addEventListener('abort', interrupt, { once: true });

  const ask = (name: string, args: Obj = {}) => or(app.call(name, args, 'command line'));
  const need = (r: Reply): Obj => { if (!r.ok) throw new Stop(isCliCode(r.error.code) ? r.error.code : 'FAILED', r.error.details ? { details: r.error.details } : {}); return r.result; };
  const get = async (name: string, args: Obj = {}) => need(await ask(name, args));

  /** A line of progress for a script: the fields docs/command-line.md names, and no others. */
  const shown = (s: Obj): Obj => {
    const o: Obj = {};
    for (const k of ['state', 'percent', 'overall_percent', 'time_left', 'step_number', 'steps', 'person_must', 'page', 'button', 'missing', 'job', 'seconds']) if (s[k] !== undefined) o[k] = s[k];
    if (Array.isArray(s.stages)) o.stages = list(s.stages).map((x) => ({ step: x.step, ...(x.percent === undefined ? {} : { percent: x.percent }), ...(x.time_left === undefined ? {} : { time_left: x.time_left }) }));
    return o;
  };
  let told = '';
  /** Something for the person at the window, said once; or how far it is, on one line of a terminal. */
  const progress = (state: Obj) => {
    if (json) { io.err(`${JSON.stringify(shown(state))}\n`); return; }
    const x = live(state, look());
    if (x.moves && io.errTty) { io.err(`\r${fit(x.text, (io.columns?.() ?? 80) - 1)}\u001b[K`); open = true; told = x.step; return; }
    if (x.step === told) return;
    clear();
    told = x.step;
    io.err(`${x.text}\n`);
  };
  const tell = (k: Word, state: Obj, vars?: Record<string, string | number>) => { if (json) io.err(`${JSON.stringify(shown(state))}\n`); else { clear(); io.err(`${w(k, vars)}\n`); } };

  /** For "install": an app that is closed is opened, and waited for a minute. Nothing else here starts the app. */
  const reach = async () => {
    const closed = async () => { const r = await ask('get_status'); return !r.ok && r.error.code === 'APP_NOT_REACHABLE'; };
    if (!io.open || !await closed()) return;
    const o = await or(io.open());
    if (o === 'no-display') throw new Stop('NO_DISPLAY');
    if (!o) return;
    tell('openingNow', { state: 'opening_app' });
    for (let i = 0; i < 60 && await closed(); i++) await pause(1000);
  };

  /** The first time, the app asks the person whether to allow the command line: waits two minutes at most. */
  const allowed = async () => {
    for (let i = 0; i < 120; i++) {
      const r = await ask('get_status');
      if (!r.ok || r.result.state !== 'waiting_for_person_to_allow') return;
      if (i === 0) progress(r.result);
      await pause(1000);
    }
  };

  /** How a request, download or job ended: its data, or the end of the command. */
  const result = (r: Obj): Obj => {
    if (r.state === 'succeeded') return r;
    const code = isCliCode(r.code) ? r.code : r.state === 'refused' ? 'REFUSED_BY_PERSON' : r.state === 'ended' ? 'REQUEST_ENDED' : r.state === 'failed' ? 'FAILED' : 'NOT_STARTED';
    throw new Stop(code, { ...(r.detail || r.message ? { details: r.detail ?? r.message } : {}), ...(typeof r.partly_written === 'boolean' ? { partly_written: r.partly_written } : {}), ...Object.fromEntries(['failed_at', 'log_tail', 'kept'].filter((k) => r[k] !== undefined).map((k) => [k, r[k]])) });
  };
  const step = (seconds = io.errTty && !json ? 1 : 10) => get('get_progress', { wait_seconds: seconds });
  /** Waits for the end; with `started`, for the click on Start only. */
  const follow = async (started = false, seen = false): Promise<Obj> => {
    /** The write was seen running: from then on a lost app is not "not started". */
    let writing = seen;
    for (;;) {
      let a = await ask('get_progress', { wait_seconds: io.errTty && !json ? 1 : 10 });
      if (!a.ok && a.error.code === 'APP_NOT_REACHABLE' && writing) {
        // The app may only be slow, or was started again; the client connects again by itself.
        const seconds = io.retrySeconds ?? 30;
        tell('lost', { state: 'app_not_reachable', seconds }, { x: seconds });
        for (let i = 0; i < seconds && !a.ok && a.error.code === 'APP_NOT_REACHABLE'; i++) { await pause(1000); a = await ask('get_progress', { wait_seconds: 0 }); }
        // An app that was started again knows nothing of the job.
        if ((!a.ok && a.error.code === 'APP_NOT_REACHABLE') || (a.ok && (a.result.state === 'idle' || a.result.state === 'waiting_for_person_to_allow'))) throw new Stop('APP_CLOSED_DURING_JOB', { partly_written: null });
      }
      const r = need(a);
      if (r.state === 'running') writing = true;
      if (started && r.state === 'running') return r;
      if (!goesOn(r.state)) return result(r);
      progress(r);
    }
  };

  /** A plan that is ready, however long the person takes to choose what is missing; null: they started the job themselves. */
  const ready = async (args: Obj): Promise<string | null> => {
    for (;;) {
      const p = await get('plan_task', args);
      if (typeof p.plan_id === 'string') return p.plan_id;
      const blocked = p.blocked as { code?: unknown; message?: Data } | undefined;
      if (blocked) throw new Stop(isCliCode(blocked.code) ? blocked.code : 'PLAN_BLOCKED', blocked.message ? { details: blocked.message } : {});
      if (!p.missing && !p.state) throw new Stop('PLAN_NOT_READY');
      if (json) progress({ state: 'waiting_for_choice', missing: list(p.missing).map((m) => m.what) });
      else if (list(p.missing).length) { clear(); io.err(VIEWS.plan({ missing: p.missing }, look())); }
      const key = (r: Obj) => JSON.stringify([r.state, r.person_must, r.page, r.change_to, r.chosen_now]);
      let r = await step(0);
      for (const was = key(r); WAITS.includes(r.state as State) && key(r) === was;) { progress(r); r = await step(); }
      if (r.code === 'CHOICE_KEPT') throw new Stop('CHOICE_KEPT');
      if (r.state === 'preparing' || r.state === 'running') return null;
      // Something was chosen, or the page has nothing to say: plan again, without haste.
      await pause(500);
    }
  };

  const doctor = async (): Promise<number> => {
    const at = await or(app.check!());
    const report = { app_running: at.running, connected: at.code === null, allowed: null as boolean | null, app_version: at.version, command_line_version: version, ...(io.display === undefined ? {} : { display: io.display }) };
    let code: CliCode | null = at.code;
    if (!code) {
      const r = await ask('get_status');
      if (!r.ok) code = r.error.code; else if (r.result.state === 'waiting_for_person_to_allow') code = 'WAITING_FOR_ALLOW';
      report.allowed = code === null ? true : ['REFUSED_CLIENT', 'REQUESTS_OFF', 'WAITING_FOR_ALLOW'].includes(code) ? false : null;
    }
    const text = VIEWS.doctor(report, look());
    if (!code) { answer(report, text); return 0; }
    if (!json) io.out(text);
    throw new Stop(code, { report });
  };

  const serial = async (what: string, port: string | undefined, o: Asked): Promise<number> => {
    const l = look();
    if (what === 'ports') { const d = await get('list_ports'); answer(d, VIEWS.ports(d, look())); return 0; }
    if (what === 'release') { const d = await get('release_port'); answer(d, `${w('released')}${d.note ? ` ${w('stays')}` : ''}\n`); return 0; }
    if (what === 'request') {
      let r = await get('request_port', { ...(port ? { port } : {}), ...(o.opts.speed ? { speed: Number(o.opts.speed) } : {}) });
      if (r.state === 'waiting_for_person') tell('serialNow', r);
      // The request ends with this connection, so it stays until the person has answered.
      while (['waiting_for_person', 'opening'].includes(String(r.state))) { await pause(500); r = (await get('list_ports')).log as Obj; }
      if (r.state !== 'open') throw new Stop('SERIAL_NOT_OPENED', r.problem ? { problem: r.problem } : {});
      answer(r, `${w('portOpen')}\n`);
      return 0;
    }
    if (what === 'send') {
      if ((port === undefined) === (o.opts.key === undefined) || (o.opts.key && !(KEY_NAMES as string[]).includes(o.opts.key))) throw new Misuse(w('textOrKey', { x: KEY_NAMES.join(', ') }), w('seeHelp', { x: 'serial send' }));
      const waits = { ...(o.opts['wait-for'] ? { wait_for: o.opts['wait-for'] } : {}), timeout: 20 };
      const args: Obj = { ...(port === undefined ? { key: o.opts.key } : { text: port }), ...(o.flags.has('no-enter') ? { enter: false } : {}) };
      let told = false, id = '';
      for (let end = 0; ;) {
        const r = await ask('send_serial', id ? { send_id: id, ...waits, ...(end ? { timeout: 10 } : {}) } : { ...args, ...waits });
        const waiting = !r.ok ? ['SERIAL_READ_WAITING', 'SERIAL_SEND_WAITING'].includes(r.error.code) : r.result.state === 'waiting_for_person';
        if (waiting) { if (!told) tell('sendNow', r.ok ? r.result : r.error as unknown as Obj); told = true; if (r.ok) id = String(r.result.send_id); await pause(300); continue; }
        const d = need(r);
        id = String(d.send_id);
        end ||= Date.now() + 10_000;
        if (d.found === false && Date.now() < end) continue;
        answer(d, VIEWS.serial(d, l));
        if (d.found === false) throw new Stop('SERIAL_NOT_SEEN');
        return 0;
      }
    }
    const lines = o.opts.lines ? { lines: Number(o.opts.lines) } : {};
    const wait = o.flags.has('follow');
    if (wait) indent = 0;
    let since: Obj = o.opts.since ? { since: Number(o.opts.since) } : {};
    for (let asked = false; ;) {
      const r = await ask('read_serial', { ...since, ...lines, wait_seconds: wait ? 20 : 0 });
      if (!r.ok && r.error.code === 'SERIAL_READ_WAITING') {
        if (!asked) tell('readNow', r.error as unknown as Obj);
        asked = true;
        await pause(500);
        continue;
      }
      asked = false;
      const d = need(r);
      const events = list(d.events);
      if (json && !wait) { answer(d, ''); return 0; }
      if (json) { if (d.first_line !== null || events.length) io.out(`${JSON.stringify({ ok: true, data: d })}\n`); } else {
        if (d.missed_lines) io.err(`[${w('missed', { x: say(d.missed_lines) })}]\n`);
        io.out(VIEWS.serial(d, l));
        for (const e of wait ? events : []) io.err(`[${VIEWS.status({ state: e.what }, look()).replace(/^\S+\s+/, '').trim()}]\n`);
      }
      if (!wait) {
        const at = say((d.board_is_at as Obj | undefined)?.says);
        if (!list(d.lines).length) io.err(`${w('emptySerial')}\n`);
        if (at) io.err(`${w('boardAt')}: ${at}\n`);
        return 0;
      }
      since = { since: d.next_since };
      if (d.state === 'closed' && !d.more) return 0;
    }
  };

  const run = async (o: Asked): Promise<number> => {
    const { cmd, words: [a, b], opts, flags } = o;
    if (cmd.name === 'help' || flags.has('help')) {
      const name = cmd.name === 'help' ? o.words.join(' ') : cmd.name;
      const which = name && COMMANDS.filter((c) => c.name === (OLD[name] ?? name) || c.name.startsWith(`${name} `));
      if (which && !which.length) throw new Misuse(w('unknownCommand', { x: name }), w('seeHelp', { x: '' }).trim());
      const l = { lang: look().lang, color: !!io.color && !!io.tty };
      io.out(which ? which.map((c) => helpFor(c, l)).join('\n') : overview(l));
      return 0;
    }
    if (cmd.name === 'version') { answer({ version }, `Maskrom Studio ${version}\n`); return 0; }
    if (cmd.name === 'completion') { io.out(completion(a)); return 0; }
    if (cmd.name === 'explain') { const e = cliError(a as CliCode, look().lang); answer(e, `${e.message}\n${e.hint}\n`); return 0; }
    // The launcher takes "mcp" alone before it comes here.
    if (cmd.name === 'mcp') throw new Misuse(w('extraArg', { x: '--json, --text, --lang' }), w('seeHelp', { x: 'mcp' }));
    if (cmd.name === 'open') {
      const o = await or(io.open?.() ?? Promise.resolve(false));
      if (o === 'no-display') throw new Stop('NO_DISPLAY');
      if (!o) throw new Stop('CANNOT_OPEN_APP');
      tell('opening', { state: 'opening_app' });
      // Until the app answers, so that the next command of a script finds it: half a minute at most.
      let reachable = false;
      for (let i = 0; i < 30 && app.check && !reachable; i++) { reachable = (await or(app.check())).code !== 'APP_NOT_REACHABLE'; if (!reachable) await pause(1000); }
      answer({ opening: true, reachable }, reachable ? `${w('appOpen')}\n` : `${w('notIn')}\n`);
      return 0;
    }
    if (opts.timeout) timer = setTimeout(() => halt(new Stop('TIMEOUT')), Number(opts.timeout) * 1000);
    if (cmd.raw) {
      let args: unknown;
      try { args = JSON.parse(a ?? '{}'); } catch { throw new Misuse(w('notJson'), w('seeHelp', { x: '' }).trim()); }
      // get_status says by itself that the person has not answered yet; the others wait for the answer.
      if (cmd.name !== 'get_status') await allowed();
      const d = await get(cmd.name, args as Obj);
      answer(d, `${JSON.stringify(d, null, 2)}\n`);
      return 0;
    }
    if (cmd.name === 'doctor') return doctor();
    const name = cmd.name === 'install' ? 'request' : OLD[cmd.name] ?? cmd.name;
    if (name === 'request') await reach();
    await allowed();
    const show = (d: Obj, view = name) => { answer(d, VIEWS[view](d, look())); return 0; };
    if (name.startsWith('serial ')) return serial(name.slice(7), a, o);
    switch (name) {
      case 'status': return show(await get('get_status'));
      case 'boards': {
        const d = await get('list_boards');
        return a ? show({ ...d, boards: list(d.boards).filter((x) => x.id === a) }, 'board') : show(d);
      }
      case 'connect': return show(await get('get_connection_steps', { board: a }));
      case 'images': return show(await get('list_releases', { board: a }));
      case 'drives': return show(await get('list_drives'));
      case 'devices': {
        const { connected } = await get('get_status');
        const { drives } = await get('list_drives');
        const { ports, log } = await get('list_ports');
        return show({ board: connected, drives, ports, log });
      }
      case 'progress': return show(await get('get_progress'));
      case 'log': return show(await get('read_log', opts.lines ? { lines: Number(opts.lines) } : {}));
      case 'withdraw': { const d = await get('withdraw_request'); answer(d, `${w(d.withdrawn ? 'withdrawn' : 'notWithdrawn')}\n`); return 0; }
      case 'wait board': {
        // Whether one is there, asked every two seconds: far below the app's limit of calls.
        const gone = flags.has('gone');
        for (let first = true; ; first = false) {
          const { connected } = await get('get_status');
          const here = String((connected as Obj | undefined)?.state ?? 'none') !== 'none';
          if (here !== gone) { answer({ board: connected ?? { state: 'none' } }, gone ? `${w('boardGone')}\n` : VIEWS.status({ connected }, look())); return 0; }
          if (first) tell(gone ? 'boardGoneWait' : 'boardWait', { state: gone ? 'waiting_for_board_gone' : 'waiting_for_board' });
          await pause(2000);
        }
      }
      case 'wait': {
        const r = await step(0);
        if (r.state === 'idle' && !r.code) throw new Stop('NOTHING_RUNNING');
        return show(goesOn(r.state) ? (progress(r), await follow(false, r.state === 'running')) : result(r), 'end');
      }
      default:
    }
    const args = { board: a, task: b, ...(opts.image !== undefined ? { image: opts.image } : {}), ...(opts.drive !== undefined ? { drive: opts.drive } : {}), ...Object.fromEntries((['iso', 'armbian'] as const).flatMap((k) => (opts[k] !== undefined ? [[k, io.whole?.(opts[k]) ?? opts[k]]] : []))), ...(flags.has('no-check') ? { skip_check: true } : {}) };
    if (name === 'plan') {
      const d = await get('plan_task', args);
      const again = [a, b, ...['image', 'armbian', 'drive', 'iso'].filter((k) => opts[k] !== undefined).map((k) => `--${k} ${/[^\w./:\\-]/.test(opts[k]) ? `"${opts[k]}"` : opts[k]}`), ...(flags.has('no-check') ? ['--no-check'] : [])].join(' ');
      answer(d, `${VIEWS.plan(d, look())}${d.plan_id ? `\n${w('ready', { x: again })}\n` : ''}`);
      return 0;
    }
    // One line of result per board, also when it was not done: what, and how long it took.
    const from = Date.now();
    if (name === 'request') extra = { board: a, task: b, get seconds() { return Math.round((Date.now() - from) / 1000); } };
    const id = await ready(args);
    if (id) await get(name === 'download' ? 'download' : 'request_start', { plan_id: id });
    const r = await follow(flags.has('until-started'));
    if (r.state === 'running') { answer(r, `${w('started')}\n`); return 0; }
    return show(r, 'end');
  };

  try {
    return await run(parse(argv, w));
  } catch (e) {
    if (e instanceof Misuse) { fail({ code: e.code, message: e.why, hint: e.hint }, {}, true); return 2; }
    if (!(e instanceof Stop)) throw e;
    fail(cliError(e.code, look().lang), e.more, false);
    return e.code === 'INTERRUPTED' && io.stop?.reason === 'SIGTERM' ? 143 : exitOf(e.code);
  } finally {
    clearTimeout(timer);
    io.stop?.removeEventListener('abort', interrupt);
  }
}
