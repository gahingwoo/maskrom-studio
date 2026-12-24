// The app's side of assistant control: a local socket (named pipe on Windows)
// for the launcher, a token per run, and the gate every call passes. What a
// call does is done by the page (renderer/assistant.tsx), with the state and
// checks of the page itself; there is no other way to the hardware from here.
// No Electron in this file, so the tests run it as it is.
// Design: docs/dev/ai-control.md.
import { randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Lang } from '../shared/i18n';
import { explain, isErrorCode, type ErrorCode } from '../ai/codes';
import { proof, sameText } from '../ai/client';
import { asData, cleanText, clientName, lineReader, MAX_ANSWER, MAX_CALLS_A_MINUTE, MAX_CLIENTS, MAX_MESSAGES_A_MINUTE, MAX_REQUEST, MAX_UNREAD, messageText, NONCE, PROTOCOL, proofText, type Answer, type Choice, type Data, type Role, type SessionFile } from '../ai/protocol';
import { argumentProblem, tool } from '../ai/tools';

/**
 * `id`: this connection. `program`: the program the person allowed, the same when it connects again; 0 is the command
 * line. Whatever else is allowed to a program (the boot log) is kept by it, never by the name.
 */
export interface Client { id: number; name: string; role: Role; program?: number }

/** What the page is asked. */
export type PageRequest =
  | { method: 'status' | 'boards' | 'drives' | 'withdraw' | 'progress' | 'dropped'; client: Client }
  | { method: 'steps' | 'releases'; client: Client; board: string }
  | { method: 'log'; client: Client; lines: number }
  | { method: 'show'; client: Client; step: 'board' | 'task' | 'file' | 'drive' | 'connect' | 'repair' }
  | { method: 'plan'; client: Client; choice: Choice }
  /** A message to the person, cleaned already (messageText). The same one again asks how it stands. */
  | { method: 'message'; client: Client; text: string; answers: string[] }
  | { method: 'download' | 'request'; client: Client; choice: Choice; digest: string };
export type PageAnswer = { ok: true; result: Record<string, unknown> } | { ok: false; code: ErrorCode; details?: Data };

export interface CallRecord { time: string; client: string; tool: string; args: string; outcome: string }
/** `asks`: a program that waits for "Allow"; `key` goes back with the answer. */
/** `again`: a program of this name was allowed before; this one is another, or was started anew. */
export interface AiState { on: boolean; asks: { key: string; name: string; again?: true } | null; clients: Client[]; calls: CallRecord[] }

export interface AiServerOptions {
  /** Where the session file, the socket and the launcher are: a folder of this user's app data. */
  dir: string;
  version: string;
  platform?: string;
  page(req: PageRequest): Promise<PageAnswer>;
  lang(): Lang;
  onState(s: AiState): void;
  log(line: string): void;
  /** Takes the user's name, home folder, addresses and serial numbers out of text that did not come from the app (shared/report.ts). */
  scrub?(text: string): string;
  /** The boot log (serial.ts): answered here and not by the page; `gone` when a program is no longer connected. */
  serial?: { answer(client: Client, tool: string, args: unknown): Promise<PageAnswer>; clientGone(client: Client): void };
  /** For the tests: milliseconds. */
  helloMs?: number;
  planMs?: number;
  allowMs?: number;
}

/** A line as an object, or null. */
function parsed(line: string): Record<string, unknown> | null {
  try { const x = JSON.parse(line) as unknown; return x && typeof x === 'object' ? x as Record<string, unknown> : null; } catch { return null; }
}

/** Longer than any text in an answer is meant to be (dataLines, asData). */
const MAX_TEXT = 4000;
/**
 * The last look at an answer, whichever function made it: outside text goes through `f`, and no text at all keeps
 * characters that hide or reorder it, or is longer than any of ours.
 */
function sealed(x: unknown, f: (s: string) => string): unknown {
  if (typeof x === 'string') return cleanText(x, MAX_TEXT);
  if (Array.isArray(x)) return x.map((y) => sealed(y, f));
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'untrusted_text' && typeof v === 'string' ? cleanText(f(cleanText(v, MAX_TEXT)), MAX_TEXT) : sealed(v, f)]));
}

const KEEP_CALLS = 500;
/** Calls worked on at once; more wait their turn, up to MAX_QUEUED. */
const MAX_OPEN_CALLS = 8;
const MAX_QUEUED = 100;
/** Connections that have not proved the secret yet. */
const MAX_WAITING = 16;
/** The log file is started anew above this size; one older one is kept. */
const MAX_LOG_FILE = 1 << 20;
/** So many programs may ask to be allowed in one run of the app, by name, and so many questions may go by without "Allow". */
const MAX_ASKS = 3;
const MAX_QUESTIONS = 10;
/** So long a program that nobody has allowed keeps its place; its next call connects it again. */
const ALLOW_MS = 120_000;

/** A plan is good for so long after it was made, or after its files were there. */
export const PLAN_MINUTES = 10;

interface Conn extends Client { /** When its last new messages to the person came, and the last one itself. */ notes: number[]; note: string; socket: Socket; /** The person allowed this very program. */ pass: string | null; /** It has to be told its pass. */ tell: boolean; asked: boolean; /** It called and waits for the person's "Allow". */ waits: boolean; plans: Map<string, { choice: Choice; digest: string; at: number }>; /** Plans that went into a request. */ used: Set<string>; open: number; queue: Array<() => void>; minute: number; count: number }

export class AiServer {
  private server: Server | null = null;
  private token = '';
  private socketDir: string | null = null;
  private address = '';
  private readonly conns = new Map<number, Conn>();
  private readonly waiting = new Set<Socket>();
  private calls: CallRecord[] = [];
  private nextId = 1;

  /**
   * The programs the person allowed in this run, by the key each of them got then; nothing of it is kept. A name is
   * no proof: any program can use one. The command line is the exception: every command is a program of its own, so
   * it is allowed as a whole.
   */
  private readonly passes = new Map<string, { role: Role; name: string; program: number }>();
  private programs = 0;
  private cliAllowed = false;
  private readonly refused = new Set<string>();
  /** Names that asked and were not allowed, and how often the person was asked since the last "Allow". */
  private readonly waited = new Set<string>();
  private questions = 0;
  private asks: (NonNullable<AiState['asks']> & { conn: number }) | null = null;

  constructor(private readonly o: AiServerOptions) {}

  get sessionFile(): string { return join(this.o.dir, 'session.json'); }
  get logFile(): string { return join(this.o.dir, 'ai-control.log'); }
  state(): AiState {
    const asks = this.asks && { key: this.asks.key, name: this.asks.name, ...(this.asks.again ? { again: true as const } : {}) };
    return { on: !!this.server, asks, clients: [...this.conns.values()].map(({ id, name, role }) => ({ id, name, role })), calls: this.calls.slice(-100) };
  }
  /** The calls since the app started, for the saved log. */
  callLines(): string[] { return this.calls.map((c) => `${c.time} ${c.client}: ${c.tool} ${c.args} -> ${c.outcome}`); }

  /** The person's click on Allow or Refuse, for the program the page showed. */
  allow(key: unknown, yes: boolean): void {
    if (!this.asks || key !== this.asks.key) return;
    const c = this.conns.get(this.asks.conn);
    const who = this.asks.key.split('#')[0];
    if (!yes) this.refused.add(who);
    else {
      if (who.startsWith('cli:')) this.cliAllowed = true;
      else if (c) {
        c.pass = randomBytes(32).toString('hex');
        c.tell = true;
        this.passes.set(c.pass, { role: c.role, name: c.name, program: ++this.programs });
      }
      this.waited.delete(who);
      this.questions = 0;
    }
    this.o.log(`assistant control: ${this.asks.name} ${yes ? 'allowed' : 'refused'} by the person`);
    this.keep({ time: new Date().toISOString(), client: this.asks.name, tool: yes ? '(allowed by the person)' : '(refused by the person)', args: '', outcome: 'ok' });
    this.asks = null;
    this.askNext();
    this.changed();
  }

  private isAllowed(c: Conn): boolean { return !!c.pass || (c.role === 'cli' && this.cliAllowed); }

  private clientOf(c: Conn): Client { const program = c.role === 'cli' ? 0 : c.pass ? this.passes.get(c.pass)?.program : undefined; return { id: c.id, name: c.name, role: c.role, ...(program === undefined ? {} : { program }) }; }

  /** One question at a time: the next program that waits comes when the one on the screen is answered or over. */
  private askNext(): void {
    if (this.asks || !this.server) return;
    const c = [...this.conns.values()].find((x) => x.waits && !x.socket.destroyed && !this.isAllowed(x) && !this.refused.has(`${x.role}:${x.name}`));
    if (!c) return;
    const again = [...this.passes.values()].some((p) => p.role === c.role && p.name === c.name);
    // The click must be for this very program: the key of a question is its connection's too.
    this.asks = { key: `${c.role}:${c.name}#${c.id}`, name: c.name, conn: c.id, ...(again ? { again } : {}) };
  }

  /** Null when the person allowed this program; else what it is told. */
  private notYet(c: Conn): ErrorCode | null {
    const who = `${c.role}:${c.name}`;
    if (this.isAllowed(c)) { c.waits = false; return null; }
    if (this.refused.has(who)) { c.waits = false; return 'REFUSED_CLIENT'; }
    // Each command is a connection of its own: while the question about the command line is on the screen, it is no new one.
    if (!c.asked && !(c.role === 'cli' && this.asks?.key.startsWith(`${who}#`))) {
      if ((!this.waited.has(who) && this.waited.size >= MAX_ASKS) || this.questions >= MAX_QUESTIONS) return 'REQUESTS_OFF';
      this.waited.add(who);
      this.questions++;
    }
    c.asked = true;
    c.waits = true;
    // Never another name under the person's hand: the question on the screen stays.
    if (!this.asks) { this.askNext(); this.changed(); }
    return 'WAITING_FOR_ALLOW';
  }

  async start(): Promise<void> {
    if (this.server) return;
    const win = (this.o.platform ?? process.platform) === 'win32';
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    if (!win) {
      // Not through a link, and not a folder of somebody else's.
      const d = lstatSync(this.o.dir);
      if (!d.isDirectory() || d.uid !== process.getuid!()) throw new Error('The folder for assistant control is not a folder of this user.');
      chmodSync(this.o.dir, 0o700);
    }
    const token = randomBytes(32).toString('hex');
    const name = randomBytes(8).toString('hex');
    // A socket path has room for about 100 bytes; a deep home folder does not fit.
    let address = win ? `\\\\.\\pipe\\maskrom-studio-${name}` : join(this.o.dir, `${name}.sock`);
    if (!win && Buffer.byteLength(address) > 100) {
      this.socketDir = mkdtempSync(join(tmpdir(), 'maskrom-studio-'));
      address = join(this.socketDir, 's.sock');
    }
    const server = createServer((s) => this.accept(s));
    // Windows: readableAll and writableAll stay off, so another user cannot write to the pipe, and nothing is said before the token.
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen({ path: address }, () => { server.off('error', reject); resolve(); }); });
    server.on('error', (e) => this.o.log(`assistant control: ${e.message}`));
    if (!win) chmodSync(address, 0o600);
    this.token = token;
    this.address = address;
    this.server = server;
    rmSync(this.sessionFile, { force: true });
    writeFileSync(this.sessionFile, JSON.stringify({ protocol: PROTOCOL, address, token, pid: process.pid } satisfies SessionFile), { mode: 0o600 });
    this.o.log('assistant control: on');
    this.changed();
  }

  /** Off: every connection ends now, open requests with them; the token is worth nothing any more. A running write goes on. */
  stop(): void {
    const server = this.server;
    if (!server) return;
    this.server = null;
    // A second copy of the app may have put its own there since.
    try { if ((JSON.parse(readFileSync(this.sessionFile, 'utf8')) as SessionFile).token === this.token) rmSync(this.sessionFile, { force: true }); } catch { /* gone */ }
    this.token = '';
    this.passes.clear();
    this.cliAllowed = false;
    this.refused.clear();
    this.waited.clear();
    this.questions = 0;
    this.asks = null;
    server.close();
    for (const s of this.waiting) s.destroy();
    for (const c of [...this.conns.values()]) c.socket.destroy();
    if (!this.address.startsWith('\\\\')) rmSync(this.address, { force: true });
    if (this.socketDir) { rmSync(this.socketDir, { recursive: true, force: true }); this.socketDir = null; }
    this.o.log('assistant control: off');
    this.changed();
  }

  private changed() { this.o.onState(this.state()); }

  private accept(socket: Socket) {
    if (!this.server || this.waiting.size >= MAX_WAITING) { socket.destroy(); return; }
    this.waiting.add(socket);
    let conn: Conn | null = null;
    let nonces: [string, string] | null = null;
    const timer = setTimeout(() => { if (!conn) socket.destroy(); }, this.o.helloMs ?? 5000);
    // Several bytes of one character can arrive in two chunks.
    const utf8 = new StringDecoder('utf8');
    const read = lineReader(MAX_REQUEST, (line) => {
      if (socket.destroyed) return;
      if (conn) { void this.call(conn, line); return; }
      if (!nonces) {
        nonces = this.hello(socket, line);
        return;
      }
      clearTimeout(timer);
      this.waiting.delete(socket);
      conn = this.login(socket, line, nonces);
    }, () => socket.destroy());
    socket.on('data', (b: Buffer) => read(utf8.write(b)));
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clearTimeout(timer);
      this.waiting.delete(socket);
      if (!conn) return;
      const { id, name, role } = conn;
      this.conns.delete(id);
      conn.queue.shift()?.();
      // An assistant that left cannot get its key. A command has mostly ended by the time the person answers and needs
      // none: its question stays for the next one, unless another program waits.
      if (this.asks?.conn === id) {
        const others = [...this.conns.values()].filter((c) => c.waits);
        if (role !== 'cli' || (others.length && !others.some((c) => c.role === role && c.name === name))) { this.asks = null; this.askNext(); }
      }
      this.o.log(`assistant control: ${name} disconnected`);
      const gone = this.clientOf(conn);
      void this.o.page({ method: 'dropped', client: gone }).catch(() => {});
      this.o.serial?.clientGone(gone);
      this.changed();
    });
  }

  /** The launcher's nonce, answered with the app's proof; nothing else is said yet. */
  private hello(socket: Socket, line: string): [string, string] | null {
    const h = parsed(line);
    if (!this.token || h?.hello !== PROTOCOL || typeof h.nonce !== 'string' || !NONCE.test(h.nonce)) { socket.destroy(); return null; }
    const mine = randomBytes(16).toString('hex');
    socket.write(`${JSON.stringify({ nonce: mine, proof: proof(this.token, proofText('app', h.nonce, mine, this.address)) })}\n`);
    return [h.nonce, mine];
  }

  private login(socket: Socket, line: string, [theirs, mine]: [string, string]): Conn | null {
    const h = parsed(line);
    const role = h?.role === 'mcp' || h?.role === 'cli' ? h.role : null;
    const good = !!this.token && !!role && sameText(h!.proof, proof(this.token, proofText(role, theirs, mine, this.address)));
    const code: ErrorCode | null = !good ? 'NOT_ALLOWED' : [...this.conns.values()].filter((c) => c.role === role).length >= MAX_CLIENTS[role!] ? 'TOO_MANY_CLIENTS' : null;
    if (code) {
      this.o.log(`assistant control: a connection was refused (${code})`);
      this.keep({ time: new Date().toISOString(), client: '?', tool: '(connect)', args: '', outcome: code });
      // Its end of the connection may stay open; ours does not.
      socket.end(`${JSON.stringify({ ok: false, code })}\n`, () => socket.destroy());
      return null;
    }
    // One that was allowed in this run and lost its connection: it keeps the name it was allowed under.
    const text = proofText(role!, theirs, mine, this.address);
    const known = [...this.passes].find(([pass, p]) => p.role === role && sameText(h!.pass, proof(pass, text)));
    const conn: Conn = { id: this.nextId++, name: known?.[1].name ?? '?', role: role!, pass: known?.[0] ?? null, tell: false, asked: false, waits: false, notes: [], note: '', socket, plans: new Map(), used: new Set(), open: 0, queue: [], minute: 0, count: 0 };
    this.conns.set(conn.id, conn);
    const timer = setTimeout(() => {
      if (this.isAllowed(conn)) return;
      conn.waits = false;
      if (this.asks?.conn === conn.id) { this.asks = null; this.askNext(); }
      this.o.log(`assistant control: ${conn.name} was not allowed in time`);
      socket.destroy();
    }, this.o.allowMs ?? ALLOW_MS);
    socket.on('close', () => clearTimeout(timer));
    socket.write(`${JSON.stringify({ ok: true, app: this.o.version, lang: this.o.lang() })}\n`);
    this.o.log(`assistant control: connected (${conn.role})`);
    this.changed();
    return conn;
  }

  /** One line in the log file beside the session file, for whoever wants to know later what an assistant did. */
  private keep(rec: CallRecord) {
    try {
      let size = 0;
      try { size = statSync(this.logFile).size; } catch { /* the first line */ }
      if (size > MAX_LOG_FILE) renameSync(this.logFile, this.logFile.replace(/\.log$/, '.old.log'));
      appendFileSync(this.logFile, `${JSON.stringify(rec)}\n`, { mode: 0o600 });
    } catch (e) { this.o.log(`assistant control: the log could not be written: ${(e as Error).message}`); }
  }

  private async call(c: Conn, line: string): Promise<void> {
    let m: { id?: unknown; tool?: unknown; args?: unknown; client?: unknown };
    try { m = JSON.parse(line) as typeof m; } catch { c.socket.destroy(); return; }
    if (!m || typeof m !== 'object' || !Number.isSafeInteger(m.id)) { c.socket.destroy(); return; }
    const id = m.id as number;
    let r: PageAnswer;
    const now = Math.floor(Date.now() / 60_000);
    if (c.minute !== now) { c.minute = now; c.count = 0; }
    // What it calls itself, with its first call; it does not change under an open window.
    if (c.name === '?' && typeof m.client === 'string') { c.name = clientName(m.client); this.changed(); }
    if (++c.count > MAX_CALLS_A_MINUTE * 2) { this.o.log(`assistant control: ${c.name} calls too often`); c.socket.destroy(); return; }
    const wait = this.notYet(c);
    if (c.count > MAX_CALLS_A_MINUTE) r = { ok: false, code: 'TOO_MANY_CALLS' };
    else if (wait === 'WAITING_FOR_ALLOW' && (m.tool === 'get_status' || m.tool === 'get_progress')) r = await this.untilAllowed(c, m.tool, m.args ?? {});
    else if (wait) r = { ok: false, code: wait };
    else if (c.queue.length >= MAX_QUEUED) r = { ok: false, code: 'TOO_MANY_CALLS' };
    else {
      if (c.open >= MAX_OPEN_CALLS) await new Promise<void>((next) => { c.queue.push(next); });
      if (c.socket.destroyed) { c.queue.shift()?.(); return; }
      c.open++;
      try { r = await this.run(c, m.tool, m.args ?? {}); } catch (e) {
        r = { ok: false, code: 'APP_NOT_READY', details: asData('app', String((e as Error)?.message ?? e), 300) };
      } finally { c.open--; c.queue.shift()?.(); }
    }
    r = sealed(r, this.o.scrub ?? ((s) => s)) as PageAnswer;
    this.record(c, m, r);
    if (c.socket.destroyed) return;
    let answer: Answer = r.ok ? { id, ok: true, result: r.result } : { id, ok: false, error: { ...explain(r.code, this.o.lang()), ...(r.details ? { details: r.details } : {}) } };
    const pass = c.tell && c.pass ? { pass: c.pass } : {};
    c.tell = false;
    let text = JSON.stringify({ ...answer, ...pass });
    if (text.length > MAX_ANSWER) {
      answer = { id, ok: false, error: { ...explain('APP_NOT_READY', this.o.lang()), details: asData('app', 'The answer is too long.') } };
      text = JSON.stringify({ ...answer, ...pass });
    }
    c.socket.write(`${text}\n`);
    if (c.socket.writableLength > MAX_UNREAD) { this.o.log(`assistant control: ${c.name} does not read its answers`); c.socket.destroy(); }
  }

  /** What get_status and get_progress say while the person has not answered: a state, no error. The second one waits, as it does for everything. */
  private async untilAllowed(c: Conn, name: string, args: unknown): Promise<PageAnswer> {
    const bad = argumentProblem(tool(name)!, args);
    if (bad) return { ok: false, code: 'BAD_ARGUMENTS', details: asData('app', bad) };
    const end = Date.now() + ((args as { wait_seconds?: number }).wait_seconds ?? 0) * 1000;
    let wait = this.notYet(c);
    while (wait === 'WAITING_FOR_ALLOW' && Date.now() < end && !c.socket.destroyed && this.server) {
      await new Promise((res) => { setTimeout(res, 200); });
      wait = this.notYet(c);
    }
    if (wait && wait !== 'WAITING_FOR_ALLOW') return { ok: false, code: wait };
    if (wait) return { ok: true, result: { state: 'waiting_for_person_to_allow', ...explain(wait, this.o.lang()) } };
    return this.run(c, name, name === 'get_progress' ? {} : args);
  }

  private record(c: Conn, m: { tool?: unknown; args?: unknown }, r: PageAnswer) {
    const one = (x: unknown, max: number) => cleanText(typeof x === 'string' ? x : JSON.stringify(x) ?? '', max).replace(/\n/g, ' ');
    const rec: CallRecord = { time: new Date().toISOString(), client: c.name, tool: one(m.tool, 40), args: one(m.args ?? {}, 200), outcome: r.ok ? 'ok' : r.code };
    // A wait for progress or for new text repeats for as long as it takes: only its last one is kept.
    const last = this.calls[this.calls.length - 1];
    if ((rec.tool === 'get_progress' || rec.tool === 'read_serial') && last?.tool === rec.tool && last.client === rec.client && last.outcome === rec.outcome) this.calls.pop();
    else this.keep(rec);
    this.calls.push(rec);
    if (this.calls.length > KEEP_CALLS) this.calls = this.calls.slice(-KEEP_CALLS);
    this.changed();
  }

  private async run(c: Conn, name: unknown, args: unknown): Promise<PageAnswer> {
    const client = this.clientOf(c);
    const def = tool(name);
    if (!def) return { ok: false, code: 'UNKNOWN_TOOL' };
    const bad = argumentProblem(def, args);
    if (bad) return { ok: false, code: 'BAD_ARGUMENTS', details: asData('app', bad) };
    const a = args as { board: string; plan_id: string; wait_seconds?: number; lines?: number; code: string; step: 'board' | 'task' | 'file' | 'drive' | 'connect' | 'repair' } & Choice;
    switch (def.name) {
      case 'get_status': return this.o.page({ method: 'status', client });
      case 'list_boards': return this.o.page({ method: 'boards', client });
      case 'list_drives': return this.o.page({ method: 'drives', client });
      case 'get_connection_steps': return this.o.page({ method: 'steps', client, board: a.board });
      case 'list_releases': return this.o.page({ method: 'releases', client, board: a.board });
      case 'show_step': return this.o.page({ method: 'show', client, step: a.step });
      case 'read_log': return this.o.page({ method: 'log', client, lines: a.lines ?? 60 });
      case 'withdraw_request': return this.o.page({ method: 'withdraw', client });
      case 'explain_error': return isErrorCode(a.code) ? { ok: true, result: { ...explain(a.code, this.o.lang()) } } : { ok: false, code: 'BAD_ARGUMENTS' };
      case 'get_progress': return this.progress(c, client, a.wait_seconds ?? 0);
      case 'message_user': return this.message(c, client, (args as { text: string }).text, (args as { answers?: string[] }).answers ?? [], a.wait_seconds ?? 0);
      case 'plan_task': {
        const choice: Choice = { board: a.board, task: a.task, ...(a.image !== undefined ? { image: a.image } : {}), ...(a.drive !== undefined ? { drive: a.drive } : {}), ...(a.iso !== undefined ? { iso: a.iso } : {}) };
        const r = await this.o.page({ method: 'plan', client, choice });
        if (!r.ok) return r;
        const { digest, ...result } = r.result;
        if (typeof digest !== 'string') return { ok: true, result };
        const id = randomBytes(16).toString('hex');
        c.plans.set(id, { choice, digest, at: Date.now() });
        if (c.plans.size > 20) c.plans.delete(c.plans.keys().next().value!);
        return { ok: true, result: { plan_id: id, plan_valid_minutes: PLAN_MINUTES, ...result } };
      }
      case 'download': case 'request_start': {
        const p = this.plan(c, a.plan_id);
        if (typeof p === 'string') return { ok: false, code: p };
        if (def.name === 'download') return this.o.page({ method: 'download', client, choice: p.choice, digest: p.digest });
        const r = await this.o.page({ method: 'request', client, choice: p.choice, digest: p.digest });
        // Used once: whatever comes of it, another request needs another plan.
        if (r.ok) { c.plans.delete(a.plan_id); c.used.add(a.plan_id); if (c.used.size > 50) c.used.delete(c.used.values().next().value!); }
        return r;
      }
      case 'list_ports': case 'request_port': case 'read_serial': case 'release_port':
        return this.o.serial ? this.o.serial.answer(client, def.name, args) : { ok: false, code: 'UNKNOWN_TOOL' };
      default: return { ok: false, code: 'UNKNOWN_TOOL' };
    }
  }

  /** A plan of this client, or why not; another client's is unknown to it. */
  private plan(c: Conn, id: string): { choice: Choice; digest: string } | ErrorCode {
    if (c.used.has(id)) return 'PLAN_USED';
    const p = c.plans.get(id);
    if (!p) return 'PLAN_UNKNOWN';
    return Date.now() - p.at < (this.o.planMs ?? PLAN_MINUTES * 60_000) ? p : 'PLAN_TOO_OLD';
  }

  /**
   * A message to the person. It is cleaned here, whatever the page does with it; a new one counts against the limit,
   * the same one again only asks how it stands, and waits like get_progress.
   */
  private async message(c: Conn, client: Client, raw: string, rawAnswers: string[], seconds: number): Promise<PageAnswer> {
    const text = messageText(raw);
    const answers = rawAnswers.map((x) => messageText(x, 24));
    if (!text || answers.some((x) => !x) || new Set(answers).size !== answers.length) return { ok: false, code: 'BAD_ARGUMENTS', details: asData('app', 'text or an answer is empty once it is cleaned, or two answers are the same') };
    const key = JSON.stringify([text, answers]);
    const start = Date.now();
    if (key !== c.note) {
      c.notes = c.notes.filter((t) => start - t < 60_000);
      if (c.notes.length >= MAX_MESSAGES_A_MINUTE) return { ok: false, code: 'TOO_MANY_CALLS', details: asData('app', `At most ${MAX_MESSAGES_A_MINUTE} new messages a minute.`) };
      c.notes.push(start);
      c.note = key;
    }
    const end = start + seconds * 1000;
    let first: unknown;
    for (let i = 0; ; i++) {
      const r = await this.o.page({ method: 'message', client, text, answers });
      if (!r.ok) return r;
      const { change_key: now, ...result } = r.result;
      if (i === 0) first = now;
      if (now !== first || Date.now() >= end || c.socket.destroyed) return { ok: true, result };
      await new Promise((res) => { setTimeout(res, 400); });
    }
  }

  /** The page's answer, at once, or when its state is another one than now, or after `seconds`. */
  private async progress(c: Conn, client: Client, seconds: number): Promise<PageAnswer> {
    const end = Date.now() + seconds * 1000;
    let first: unknown;
    for (let i = 0; ; i++) {
      const r = await this.o.page({ method: 'progress', client });
      if (!r.ok) return r;
      const { change_key: key, ...result } = r.result;
      // The time begins when the files are there: a slow connection does not use up the plan.
      if (result.state === 'downloading' && result.yours) for (const p of c.plans.values()) p.at = Date.now();
      if (i === 0) first = key;
      if (key !== first || Date.now() >= end || c.socket.destroyed) return { ok: true, result };
      await new Promise((res) => { setTimeout(res, 400); });
    }
  }
}
