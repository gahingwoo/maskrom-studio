// The launcher's connection to the running app: reads the session file beside
// the launcher, checks that the app knows the secret and proves that it does
// too, sends calls. Connects again when the app was restarted. Node only.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import { explain, type ErrorCode } from './codes';
import { LANGS, type Lang } from '../shared/i18n';
import { ENDS, goesOn, type State } from './states';
import { asData, lineReader, MAX_ANSWER, NONCE, PROTOCOL, proofText, type Answer, type Challenge, type Failure, type LoginAnswer, type Role, type SessionFile } from './protocol';

/** So long an assistant's program keeps its place without a call, and so long after an answer that left something open. */
const IDLE_MS = 3 * 60_000;
const HOLD_MS = 12 * 60_000;

export type Reply = { ok: true; result: Record<string, unknown> } | { ok: false; error: Failure };

export const proof = (secret: string, text: string): string => createHmac('sha256', Buffer.from(secret, 'hex')).update(text).digest('hex');
export const sameText = (a: unknown, b: string): boolean => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a.padEnd(b.length).slice(0, b.length), 'latin1'), Buffer.from(b, 'latin1'));

export class AppClient {
  private socket: Socket | null = null;
  private opening: Promise<ErrorCode | null> | null = null;
  private readonly pending = new Map<number, (r: Reply) => void>();
  private nextId = 1;
  /** The version of the app it is or was connected to. */
  private version: string | null = null;
  /** The app's language, once it was reached. */
  private spoken: Lang | null = null;
  /** What the app gave when the person allowed this program: shown again when the connection was lost. Never written down. */
  private pass: string | null = null;
  /** When it last called, and until when it has something open in the app that ends with its connection. */
  private lastCall = 0;
  private holds = 0;
  /** A plan is good for ten minutes whatever is asked meanwhile, and it is the connection's. */
  private planHolds = 0;
  private idle: ReturnType<typeof setInterval> | null = null;
  /** The protocol of an app this program cannot talk to. */
  private other = 0;

  constructor(private readonly sessionFile: string, private readonly role: Role, private readonly lang: Lang = 'en') {}

  /** Connected now, or why not. */
  ready(): Promise<ErrorCode | null> {
    if (this.socket) return Promise.resolve(null);
    return (this.opening ??= this.open().finally(() => { this.opening = null; }));
  }

  language(): Lang | null { return this.spoken; }

  /** For "doctor": connects, asks nothing. `running` is null when it cannot be told: the app is closed, or its switch is off. */
  async check(): Promise<{ running: boolean | null; code: ErrorCode | null; version: string | null }> {
    const code = await this.ready();
    let running: boolean | null = true;
    if (code === 'APP_NOT_REACHABLE') {
      running = null;
      // A file left over from an app that crashed names a process that is gone.
      try { process.kill((JSON.parse(readFileSync(this.sessionFile, 'utf8')) as SessionFile).pid, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ESRCH') running = false; }
    }
    return { running, code, version: this.version };
  }

  async call(tool: string, args: unknown = {}, client?: string): Promise<Reply> {
    const bad = await this.ready();
    if (bad) return { ok: false, error: { ...explain(bad, this.lang), ...(bad === 'VERSION_MISMATCH' ? { details: asData('launcher', `The app speaks protocol ${this.other}, this program protocol ${PROTOCOL}.`, 100) } : {}) } };
    const id = this.nextId++;
    this.lastCall = Date.now();
    return new Promise((done) => {
      const resolve = (r: Reply) => { this.lastCall = Date.now(); this.noteHold(tool, r); done(r); };
      this.pending.set(id, resolve);
      if (!this.socket) { this.ended(); return; }
      this.socket.write(`${JSON.stringify({ id, tool, args, ...(client ? { client } : {}) })}\n`);
    });
  }

  close(): void { if (this.idle) clearInterval(this.idle); this.idle = null; this.socket?.destroy(); this.ended(); }

  /**
   * An assistant's program runs for as long as the assistant is open, used or not, and there is one place for
   * assistants: after `ms` without a call it gives the place up, unless a plan, a request, a job or the boot log
   * hangs on the connection. The key of the person's "Allow" stays in memory, so the next call is let in again
   * without a question.
   */
  leaveWhenIdle(ms = IDLE_MS, every = 30_000): void {
    if (this.idle) clearInterval(this.idle);
    this.idle = setInterval(() => {
      const now = Date.now();
      if (this.socket && this.pending.size === 0 && now - this.lastCall >= ms && now >= this.holds && now >= this.planHolds) { this.socket.destroy(); this.ended(); }
    }, every);
    this.idle.unref?.();
  }

  /** What an answer leaves open on this connection, and for how long at most. */
  private noteHold(tool: string, r: Reply): void {
    const now = Date.now();
    const state = r.ok ? r.result.state : undefined;
    if (r.ok && typeof r.result.plan_id === 'string') this.planHolds = now + HOLD_MS;
    const open = goesOn(state) || state === 'waiting_for_person_to_allow' || (!r.ok && r.error.code === 'WAITING_FOR_ALLOW') || /^(request_port|read_serial)$/.test(tool);
    if (open) this.holds = Math.max(this.holds, now + HOLD_MS);
    else if (r.ok && (state === 'idle' || ENDS.includes(state as State))) this.holds = 0;
  }

  private ended() {
    this.socket = null;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const f of all) f({ ok: false, error: explain('APP_NOT_REACHABLE', this.lang) });
  }

  private open(): Promise<ErrorCode | null> {
    return new Promise((resolve) => {
      let s: SessionFile;
      try { s = JSON.parse(readFileSync(this.sessionFile, 'utf8')) as SessionFile; } catch { resolve('APP_NOT_REACHABLE'); return; }
      // An app of another version: said as that, not as an app that is closed. The file is this user's own (rule 13 holds: nothing is asked of the app).
      if (s.protocol !== PROTOCOL) { this.other = Number.isSafeInteger(s.protocol) ? s.protocol : 0; resolve('VERSION_MISMATCH'); return; }
      const socket = connect({ path: s.address });
      const nonce = randomBytes(16).toString('hex');
      let step: 'hello' | 'login' | 'in' = 'hello';
      const timer = setTimeout(() => { if (step !== 'in') socket.destroy(); }, 8000);
      const utf8 = new StringDecoder('utf8');
      const read = lineReader(MAX_ANSWER, (line) => {
        let m: unknown;
        try { m = JSON.parse(line); } catch { socket.destroy(); return; }
        if (step === 'hello') {
          const c = m as Partial<Challenge>;
          // The app proves itself first: a false one gets nothing it could use.
          if (typeof c.nonce !== 'string' || !NONCE.test(c.nonce) || !sameText(c.proof, proof(s.token, proofText('app', nonce, c.nonce, s.address)))) { resolve('NOT_ALLOWED'); socket.destroy(); return; }
          step = 'login';
          const text = proofText(this.role, nonce, c.nonce, s.address);
          socket.write(`${JSON.stringify({ proof: proof(s.token, text), role: this.role, ...(this.pass ? { pass: proof(this.pass, text) } : {}) })}\n`);
          return;
        }
        if (step === 'login') {
          const h = m as LoginAnswer;
          step = 'in';
          if (h.ok) { this.socket = socket; this.version = h.app; this.spoken = LANGS.find((l) => l === h.lang) ?? null; }
          resolve(h.ok ? null : h.code);
          return;
        }
        const a = m as Answer;
        if (typeof a.pass === 'string' && /^[0-9a-f]{64}$/.test(a.pass)) this.pass = a.pass;
        const f = this.pending.get(a.id);
        this.pending.delete(a.id);
        f?.(a.ok ? { ok: true, result: a.result } : { ok: false, error: a.error });
      }, () => socket.destroy());
      socket.on('connect', () => socket.write(`${JSON.stringify({ hello: PROTOCOL, nonce })}\n`));
      socket.on('data', (b: Buffer) => read(utf8.write(b)));
      socket.on('error', () => {});
      socket.on('close', () => {
        clearTimeout(timer);
        // After the first resolve() this does nothing.
        resolve('APP_NOT_REACHABLE');
        if (this.socket === socket) this.ended();
      });
    });
  }
}
