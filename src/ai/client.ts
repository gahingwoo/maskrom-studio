// The launcher's connection to the running app: reads the session file beside
// the launcher, says the token, sends calls. Connects again when the app was
// restarted. Node only.
import { readFileSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { StringDecoder } from 'node:string_decoder';
import { explain, type ErrorCode } from './codes';
import type { Lang } from '../shared/i18n';
import { lineReader, MAX_ANSWER, PROTOCOL, type Answer, type Failure, type Hello, type HelloAnswer, type Role, type SessionFile } from './protocol';

export type Reply = { ok: true; result: Record<string, unknown> } | { ok: false; error: Failure };

export class AppClient {
  private socket: Socket | null = null;
  private opening: Promise<ErrorCode | null> | null = null;
  private readonly pending = new Map<number, (r: Reply) => void>();
  private nextId = 1;

  constructor(private readonly sessionFile: string, private readonly role: Role, public name: string, private readonly lang: Lang = 'en') {}

  private fail(code: ErrorCode): Reply { return { ok: false, error: explain(code, this.lang) }; }

  async call(tool: string, args: Record<string, unknown> = {}): Promise<Reply> {
    if (!this.socket) {
      const bad = await (this.opening ??= this.open().finally(() => { this.opening = null; }));
      if (bad) return this.fail(bad);
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.socket?.write(`${JSON.stringify({ id, tool, args })}\n`);
      if (!this.socket) this.ended();
    });
  }

  close(): void { this.socket?.end(); this.socket?.destroy(); this.ended(); }

  private ended() {
    this.socket = null;
    const all = [...this.pending.values()];
    this.pending.clear();
    for (const f of all) f(this.fail('APP_NOT_REACHABLE'));
  }

  private open(): Promise<ErrorCode | null> {
    return new Promise((resolve) => {
      let s: SessionFile;
      try { s = JSON.parse(readFileSync(this.sessionFile, 'utf8')) as SessionFile; } catch { resolve('APP_NOT_REACHABLE'); return; }
      const socket = connect({ path: s.address });
      let greeted = false;
      const timer = setTimeout(() => { if (!greeted) socket.destroy(); }, 8000);
      const utf8 = new StringDecoder('utf8');
      const read = lineReader(MAX_ANSWER, (line) => {
        let m: unknown;
        try { m = JSON.parse(line); } catch { socket.destroy(); return; }
        if (!greeted) {
          greeted = true;
          const h = m as HelloAnswer;
          if (h.ok) this.socket = socket;
          resolve(h.ok ? null : h.code);
          return;
        }
        const a = m as Answer;
        const f = this.pending.get(a.id);
        this.pending.delete(a.id);
        f?.(a.ok ? { ok: true, result: a.result } : { ok: false, error: a.error });
      }, () => socket.destroy());
      socket.on('connect', () => socket.write(`${JSON.stringify({ hello: PROTOCOL, token: s.token, role: this.role, name: this.name } satisfies Hello)}\n`));
      socket.on('data', (b: Buffer) => read(utf8.write(b)));
      socket.on('error', () => {});
      socket.on('close', () => {
        clearTimeout(timer);
        if (!greeted) resolve('APP_NOT_REACHABLE');
        if (this.socket === socket) this.ended();
      });
    });
  }
}
