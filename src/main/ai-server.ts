// The app's side of assistant control: a local socket (named pipe on Windows)
// for the launcher, a token per run, and the gate every call passes. What a
// call does is done by the page (renderer/assistant.tsx), with the state and
// checks of the page itself; there is no other way to the hardware from here.
// No Electron in this file, so the tests run it as it is.
// Design: docs/dev/ai-control.md.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { Lang } from '../shared/i18n';
import { explain, isErrorCode, type ErrorCode } from '../ai/codes';
import { asData, cleanText, clientName, lineReader, MAX_ANSWER, MAX_CLIENTS, MAX_REQUEST, PROTOCOL, type Answer, type Choice, type Data, type Hello, type Role, type SessionFile } from '../ai/protocol';
import { argumentProblem, tool } from '../ai/tools';

export interface Client { id: number; name: string; role: Role }

/** What the page is asked. `storage` only comes from the command line, with its switch on. */
export type PageRequest =
  | { method: 'status' | 'boards' | 'drives' | 'withdraw' | 'progress' | 'dropped'; client: Client }
  | { method: 'steps' | 'releases'; client: Client; board: string }
  | { method: 'log'; client: Client; lines: number }
  | { method: 'plan'; client: Client; choice: Choice }
  | { method: 'download' | 'request'; client: Client; choice: Choice; digest: string; storage?: number };
export type PageAnswer = { ok: true; result: Record<string, unknown> } | { ok: false; code: ErrorCode; details?: Data };

export interface CallRecord { time: string; client: string; tool: string; args: string; outcome: string }
export interface AiState { on: boolean; cliWrites: boolean; clients: Client[]; calls: CallRecord[] }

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
  /** For the tests: milliseconds. */
  helloMs?: number;
  planMs?: number;
}

/** `f` on every untrusted_text in an answer. */
function onData(x: unknown, f: (s: string) => string): unknown {
  if (Array.isArray(x)) return x.map((y) => onData(y, f));
  if (!x || typeof x !== 'object') return x;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === 'untrusted_text' && typeof v === 'string' ? f(v) : onData(v, f)]));
}

const KEEP_CALLS = 500;
const MAX_OPEN_CALLS = 8;
const CLI_WRITE = 'write';

interface Conn extends Client { socket: Socket; plans: Map<string, { choice: Choice; digest: string; at: number }>; open: number }

export class AiServer {
  private server: Server | null = null;
  private token = Buffer.alloc(0);
  private socketDir: string | null = null;
  private address = '';
  private readonly conns = new Map<number, Conn>();
  private readonly waiting = new Set<Socket>();
  private calls: CallRecord[] = [];
  private nextId = 1;
  /** Held in memory only: a file of the user's cannot turn it on, and it is off again at the next start. */
  private cliWrites = false;

  constructor(private readonly o: AiServerOptions) {}

  get sessionFile(): string { return join(this.o.dir, 'session.json'); }
  state(): AiState {
    return { on: !!this.server, cliWrites: this.cliWrites, clients: [...this.conns.values()].map(({ id, name, role }) => ({ id, name, role })), calls: this.calls.slice(-100) };
  }
  /** The calls since the app started, for the saved log. */
  callLines(): string[] { return this.calls.map((c) => `${c.time} ${c.client}: ${c.tool} ${c.args} -> ${c.outcome}`); }

  setCliWrites(on: boolean): void { this.cliWrites = on && !!this.server; this.changed(); }

  async start(): Promise<void> {
    if (this.server) return;
    const win = (this.o.platform ?? process.platform) === 'win32';
    mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
    if (!win) chmodSync(this.o.dir, 0o700);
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
    this.token = Buffer.from(token);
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
    this.cliWrites = false;
    // A second copy of the app may have put its own there since.
    try { if ((JSON.parse(readFileSync(this.sessionFile, 'utf8')) as SessionFile).token === this.token.toString()) rmSync(this.sessionFile, { force: true }); } catch { /* gone */ }
    this.token = Buffer.alloc(0);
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
    if (!this.server || this.waiting.size >= MAX_CLIENTS * 2) { socket.destroy(); return; }
    this.waiting.add(socket);
    let conn: Conn | null = null;
    const timer = setTimeout(() => { if (!conn) socket.destroy(); }, this.o.helloMs ?? 5000);
    // Several bytes of one character can arrive in two chunks.
    const utf8 = new StringDecoder('utf8');
    const read = lineReader(MAX_REQUEST, (line) => {
      if (socket.destroyed) return;
      if (conn) { void this.call(conn, line); return; }
      clearTimeout(timer);
      this.waiting.delete(socket);
      conn = this.hello(socket, line);
    }, () => socket.destroy());
    socket.on('data', (b: Buffer) => read(utf8.write(b)));
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      clearTimeout(timer);
      this.waiting.delete(socket);
      if (!conn) return;
      const { id, name, role } = conn;
      this.conns.delete(id);
      this.o.log(`assistant control: ${name} disconnected`);
      void this.o.page({ method: 'dropped', client: { id, name, role } }).catch(() => {});
      this.changed();
    });
  }

  private hello(socket: Socket, line: string): Conn | null {
    let h: Partial<Hello> | null = null;
    try { h = JSON.parse(line) as Partial<Hello>; } catch { /* refused below */ }
    const got = Buffer.from(typeof h?.token === 'string' ? h.token : '');
    const good = h?.hello === PROTOCOL && (h.role === 'mcp' || h.role === 'cli') && this.token.length > 0 && got.length === this.token.length && timingSafeEqual(got, this.token);
    const code: ErrorCode | null = !good ? 'NOT_ALLOWED' : this.conns.size >= MAX_CLIENTS ? 'TOO_MANY_CLIENTS' : null;
    if (code) {
      this.o.log(`assistant control: a connection was refused (${code})`);
      socket.end(`${JSON.stringify({ ok: false, code })}\n`);
      return null;
    }
    const conn: Conn = { id: this.nextId++, name: clientName(h!.name), role: h!.role!, socket, plans: new Map(), open: 0 };
    this.conns.set(conn.id, conn);
    socket.write(`${JSON.stringify({ ok: true, app: this.o.version })}\n`);
    this.o.log(`assistant control: ${conn.name} connected (${conn.role})`);
    this.changed();
    return conn;
  }

  private async call(c: Conn, line: string): Promise<void> {
    let m: { id?: unknown; tool?: unknown; args?: unknown };
    try { m = JSON.parse(line) as typeof m; } catch { c.socket.destroy(); return; }
    if (!m || typeof m !== 'object' || !Number.isSafeInteger(m.id)) { c.socket.destroy(); return; }
    const id = m.id as number;
    let r: PageAnswer;
    if (c.open >= MAX_OPEN_CALLS) r = { ok: false, code: 'APP_BUSY' };
    else {
      c.open++;
      try { r = await this.run(c, m.tool, m.args ?? {}); } catch (e) {
        r = { ok: false, code: 'APP_NOT_READY', details: asData('app', String((e as Error)?.message ?? e), 300) };
      } finally { c.open--; }
    }
    if (this.o.scrub) r = onData(r, this.o.scrub) as PageAnswer;
    this.record(c, m, r);
    if (c.socket.destroyed) return;
    let answer: Answer = r.ok ? { id, ok: true, result: r.result } : { id, ok: false, error: { ...explain(r.code, this.o.lang()), ...(r.details ? { details: r.details } : {}) } };
    let text = JSON.stringify(answer);
    if (text.length > MAX_ANSWER) {
      answer = { id, ok: false, error: { ...explain('APP_NOT_READY', this.o.lang()), details: asData('app', 'The answer is too long.') } };
      text = JSON.stringify(answer);
    }
    c.socket.write(`${text}\n`);
  }

  private record(c: Conn, m: { tool?: unknown; args?: unknown }, r: PageAnswer) {
    const one = (x: unknown, max: number) => cleanText(typeof x === 'string' ? x : JSON.stringify(x) ?? '', max).replace(/\n/g, ' ');
    const rec: CallRecord = { time: new Date().toISOString(), client: c.name, tool: one(m.tool, 40), args: one(m.args ?? {}, 200), outcome: r.ok ? 'ok' : r.code };
    // A wait for progress repeats for as long as a write takes: only its last one is kept.
    const last = this.calls[this.calls.length - 1];
    if (rec.tool === 'get_progress' && last?.tool === rec.tool && last.client === rec.client && last.outcome === rec.outcome) this.calls.pop();
    else this.o.log(`assistant control: ${rec.client}: ${rec.tool} ${rec.args} -> ${rec.outcome}`);
    this.calls.push(rec);
    if (this.calls.length > KEEP_CALLS) this.calls = this.calls.slice(-KEEP_CALLS);
    this.changed();
  }

  private async run(c: Conn, name: unknown, args: unknown): Promise<PageAnswer> {
    const client: Client = { id: c.id, name: c.name, role: c.role };
    if (name === CLI_WRITE && c.role === 'cli') return this.cliWrite(c, client, args);
    const def = tool(name);
    if (!def) return { ok: false, code: 'UNKNOWN_TOOL' };
    const bad = argumentProblem(def, args);
    if (bad) return { ok: false, code: 'BAD_ARGUMENTS', details: asData('app', bad) };
    const a = args as { board: string; plan_id: string; wait_seconds?: number; lines?: number; code: string } & Choice;
    switch (def.name) {
      case 'get_status': return this.o.page({ method: 'status', client });
      case 'list_boards': return this.o.page({ method: 'boards', client });
      case 'list_drives': return this.o.page({ method: 'drives', client });
      case 'get_connection_steps': return this.o.page({ method: 'steps', client, board: a.board });
      case 'list_releases': return this.o.page({ method: 'releases', client, board: a.board });
      case 'read_log': return this.o.page({ method: 'log', client, lines: a.lines ?? 60 });
      case 'withdraw_request': return this.o.page({ method: 'withdraw', client });
      case 'explain_error': return isErrorCode(a.code) ? { ok: true, result: { ...explain(a.code, this.o.lang()) } } : { ok: false, code: 'BAD_ARGUMENTS' };
      case 'get_progress': return this.progress(c, client, a.wait_seconds ?? 0);
      case 'plan_task': {
        const choice: Choice = { board: a.board, task: a.task, ...(a.image !== undefined ? { image: a.image } : {}), ...(a.drive !== undefined ? { drive: a.drive } : {}) };
        const r = await this.o.page({ method: 'plan', client, choice });
        if (!r.ok) return r;
        const { digest, ...result } = r.result;
        if (typeof digest !== 'string') return { ok: true, result };
        const id = randomBytes(6).toString('hex');
        c.plans.set(id, { choice, digest, at: Date.now() });
        if (c.plans.size > 20) c.plans.delete(c.plans.keys().next().value!);
        return { ok: true, result: { plan_id: id, ...result } };
      }
      case 'download': case 'request_start': {
        const p = this.plan(c, a.plan_id);
        if (!p) return { ok: false, code: 'PLAN_UNKNOWN' };
        return this.o.page({ method: def.name === 'download' ? 'download' : 'request', client, choice: p.choice, digest: p.digest });
      }
      default: return { ok: false, code: 'UNKNOWN_TOOL' };
    }
  }

  /** A plan of this client; another client's is unknown to it. */
  private plan(c: Conn, id: string): { choice: Choice; digest: string } | null {
    const p = c.plans.get(id);
    return p && Date.now() - p.at < (this.o.planMs ?? 30 * 60_000) ? p : null;
  }

  /** The command line's write: it names the board again and the storage's exact size, and nobody clicks (docs/dev/ai-control.md). */
  private async cliWrite(c: Conn, client: Client, args: unknown): Promise<PageAnswer> {
    if (!this.cliWrites) return { ok: false, code: 'WRITES_NOT_ON' };
    if ([...this.conns.values()].some((x) => x.role === 'mcp')) return { ok: false, code: 'ASSISTANT_CONNECTED' };
    const a = args as { plan_id?: unknown; board?: unknown; storage_bytes?: unknown };
    const p = typeof a?.plan_id === 'string' ? this.plan(c, a.plan_id) : null;
    if (!p) return { ok: false, code: 'PLAN_UNKNOWN' };
    if (a.board !== p.choice.board) return { ok: false, code: 'WRONG_BOARD' };
    if (!Number.isSafeInteger(a.storage_bytes) || (a.storage_bytes as number) <= 0) return { ok: false, code: 'STORAGE_MISMATCH' };
    return this.o.page({ method: 'request', client, choice: p.choice, digest: p.digest, storage: a.storage_bytes as number });
  }

  /** The page's answer, at once, or when its state is another one than now, or after `seconds`. */
  private async progress(c: Conn, client: Client, seconds: number): Promise<PageAnswer> {
    const end = Date.now() + seconds * 1000;
    let first: unknown;
    for (let i = 0; ; i++) {
      const r = await this.o.page({ method: 'progress', client });
      if (!r.ok) return r;
      const { change_key: key, ...result } = r.result;
      if (i === 0) first = key;
      if (key !== first || Date.now() >= end || c.socket.destroyed) return { ok: true, result };
      await new Promise((res) => { setTimeout(res, 400); });
    }
  }
}
