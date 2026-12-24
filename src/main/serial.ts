// The boot log: opens the board's serial port for the person, reads it and keeps the text. Nothing is ever sent to
// the port. The reading is done by a small program (src/helper/serial/serial-read.c) that opens the port for
// reading only; its stdin is not connected to the port, and closing it is all that is ever done with it.
//
// Only the person opens and closes a port: open() and close() are called from the window's own messages (main.ts).
// Assistants and the command line come in through answer(): they can ask, and read the kept text once the person
// has allowed that too. No Electron in this file, so the tests run it as it is. Design: docs/dev/serial-log.md.
import { StringDecoder } from 'node:string_decoder';
import { digestOf } from '../ai/board-tasks';
import { asData } from '../ai/protocol';
import { BootLog } from '../job/bootlog';
import type { Lang } from '../shared/i18n';
import { LineMaker, MAX_CHARS, MAX_LINES, SPEEDS, type Line, type Lines, type Mark, type Port, type Problem, type ProblemCode, type SerialState } from '../shared/serial';
import type { Client, PageAnswer } from './ai-server';
import { WINDOW, type Lease, type Resources } from './resources';

/** A port as the system lists it. */
export interface RawPort { path: string; name: string; usb?: { vid: string; pid: string; serial: string } }

/** The running reader (serial-read.c), or a pretend one. */
export interface Reader {
  onText(cb: (b: Buffer) => void): void;
  /** `code`: the exit code, null when it could not be started. */
  ended: Promise<{ code: number | null; detail: string }>;
  opened: Promise<void>;
  stop(): void;
}

export interface SerialOptions {
  ports(): Promise<RawPort[]>;
  read(path: string, speed: number, dtr: boolean): Reader;
  /** Programs that have the port open, as far as the system tells (serial-ports.ts). */
  holders(path: string): { names: string[]; modemManager: boolean };
  resources: Resources;
  onState(s: SerialState): void;
  onLines(l: Lines): void;
  lang(): Lang;
  /** Something waits for the person. */
  attention?(): void;
  log?(line: string): void;
  /** For the tests: milliseconds. */
  retryMs?: number;
  batchMs?: number;
}

const EXIT: Record<number, ProblemCode> = { 10: 'busy', 11: 'denied', 12: 'not-there', 13: 'refused' };
/** Requests of one program the person has said no to; then it is not asked for it again in this run. */
const REFUSALS = 2;
const REQUEST_MS = 10 * 60_000;
const RUN = Math.random().toString(36);
const MAX_READ_CHARS = 100_000;
const MAX_READ_LINE = 500;

const keyOf = (c: Client) => `${c.role}:${c.name}`;
const same = (a: RawPort, b: RawPort) => !!a.usb && !!b.usb && a.usb.vid === b.usb.vid && a.usb.pid === b.usb.pid && a.usb.serial === b.usb.serial;
const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

const WORDS = {
  open: { en: 'On the page Boot log (Help menu) the person chooses the port and clicks Open. The question is at the top of the window.', 'zh-CN': '使用者在“启动日志”页面（“帮助”菜单）选择端口，然后点“打开”。窗口顶部有这个问题。' },
  read: { en: 'At the top of the window the person clicks "Let it read" or "No".', 'zh-CN': '使用者在窗口顶部点“允许读取”或“不允许”。' },
  stays: { en: 'The port stays open until the person closes it.', 'zh-CN': '端口会一直打开，直到使用者关闭它。' },
};

export class SerialLog {
  private open_: { raw: RawPort; port: Port; speed: number; dtr: boolean; since: number; askedBy: string | null; status: 'opening' | 'open' | 'waiting'; reader: Reader | null; lease: Lease; over: boolean } | null = null;
  private problem: Problem | null = null;
  private request_: SerialState['request'] = null;
  private requestTimer: ReturnType<typeof setTimeout> | undefined;
  /** The connection that asked: with its end the request ends. */
  private requestBy = 0;
  /** Who wants to read and has no answer yet, by program, with the connections that wait. The first one is on the screen; no other name takes its place under the person's hand. */
  private readonly wants = new Map<string, { name: string; cli: boolean; clients: Set<number> }>();
  private readonly answers = new Map<string, { name: string; allowed: boolean }>();
  private readonly refusals = new Map<string, number>();
  /** By connection. */
  private readonly viewers = new Map<number, { key: string; leave(): void }>();
  private known: RawPort[] = [];

  private lines: Line[] = [];
  private chars = 0;
  private next = 1;
  private fresh: Line[] = [];
  private maker = new LineMaker();
  private utf8 = new StringDecoder('utf8');
  private boot = new BootLog();
  private heard: number | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly o: SerialOptions) {}

  // --- for the window -----------------------------------------------------

  state(): SerialState {
    const p = this.open_;
    return { open: p && { port: p.port, speed: p.speed, dtr: p.dtr, since: p.since, askedBy: p.askedBy, status: p.status }, problem: this.problem, request: this.request_, readAsk: this.readAsk(),
      readers: [...this.answers].map(([key, a]) => ({ key, ...a })) };
  }

  all(): Lines { return { lines: this.lines, tail: this.maker.tail, first: this.first, stage: this.boot.now(), heard: this.heard }; }

  async ports(): Promise<Port[]> {
    this.known = await this.o.ports();
    return this.known.map((p) => this.portOf(p));
  }

  /** The person's click on Open. */
  async open(id: string, speed: number, dtr = false): Promise<void> {
    if (this.open_) return;
    let raw = this.find(id);
    if (!raw) { await this.ports(); raw = this.find(id); }
    if (this.open_) return;
    if (!raw || !Number.isInteger(speed) || speed <= 0) { this.problem = { code: 'not-there' }; this.changed(); return; }
    const askedBy = this.request_?.name ?? null;
    const lease = this.o.resources.acquire({ kind: 'serial', id: raw.path, owner: askedBy ?? WINDOW, purpose: 'boot log' });
    if (!lease.ok) { this.problem = { code: 'busy', holder: lease.heldBy }; this.changed(); return; }
    this.problem = null;
    this.open_ = { raw, port: this.portOf(raw), speed, dtr, since: Date.now(), askedBy, status: 'opening', reader: null, lease, over: false };
    this.changed();
    await this.start('opened');
  }

  /** The person's click on Close, or the end of the app. */
  async close(): Promise<void> {
    const p = this.open_;
    if (!p || p.over) return;
    p.over = true;
    p.reader?.stop();
    await p.reader?.ended;
    if (p.status !== 'opening') this.mark('closed');
    this.gone(p);
  }

  /** The reader's process ends with the app's side of its stdin; this does it at once. */
  stop(): void { if (this.open_) { this.open_.over = true; this.open_.reader?.stop(); } }

  clear(): void {
    this.lines = []; this.fresh = []; this.chars = 0;
    this.boot = new BootLog();
    this.o.onLines(this.all());
  }

  refuseRequest(key: unknown): void {
    if (!this.request_ || this.request_.key !== key) return;
    this.refusals.set(this.request_.key, (this.refusals.get(this.request_.key) ?? 0) + 1);
    this.endRequest();
  }

  /** The person's answer to "may it read the log", or their change of mind on the page. */
  allowRead(key: unknown, yes: boolean): void {
    if (typeof key !== 'string') return;
    // The question on the screen, or an answer the person changes on the page.
    const name = this.readAsk()?.key === key ? this.readAsk()!.name : this.answers.get(key)?.name;
    if (name === undefined) return;
    this.answers.set(key, { name, allowed: yes });
    this.wants.delete(key);
    if (!yes) this.leave((v) => v.key === key);
    this.o.log?.(`serial log: reading ${yes ? 'allowed' : 'refused'} for ${name}`);
    this.changed();
  }

  // --- the port -----------------------------------------------------------

  private async start(mark: 'opened' | 'back'): Promise<boolean> {
    const p = this.open_!;
    const held = this.o.holders(p.raw.path);
    let end: { code: number | null; detail: string };
    // A second reader would take half of the other program's text away, so it is not even tried.
    if (held.names.length) end = { code: 10, detail: '' };
    else {
      const r = this.o.read(p.raw.path, p.speed, p.dtr);
      p.reader = r;
      const first = await Promise.race([r.opened.then(() => null), r.ended]);
      if (!first && !p.over) {
        p.status = 'open';
        this.problem = null;
        if (this.request_) { clearTimeout(this.requestTimer); this.request_ = null; }
        this.mark(mark);
        r.onText((b) => { if (this.open_ === p) this.take(b); });
        void r.ended.then((x) => { if (this.open_ === p && !p.over) void this.lost(x); });
        this.changed();
        return true;
      }
      end = first ?? { code: 0, detail: '' };
    }
    p.reader = null;
    if (p.over) { if (p.status === 'opening') this.gone(p); return false; }
    this.problem = { code: end.code === null ? 'helper' : EXIT[end.code] ?? 'refused', ...(held.names.length ? { holder: held.names.join(', ') } : {}),
      ...(end.code === 10 && held.modemManager ? { modemManager: true } : {}), ...(end.detail ? { detail: end.detail.slice(0, 200) } : {}) };
    if (p.status === 'opening') this.gone(p); else this.changed();
    return false;
  }

  /** Unplugged, or the board that carries the adapter was switched off: noted, and opened again when it is back. */
  private async lost(why: { code: number | null; detail: string }): Promise<void> {
    const p = this.open_!;
    p.reader = null;
    p.status = 'waiting';
    this.o.log?.(`serial log: connection lost (${why.code}, ${why.detail})`);
    this.mark('lost');
    this.changed();
    while (this.open_ === p && !p.over) {
      await pause(this.o.retryMs ?? 1000);
      if (p.over || this.open_ !== p) return;
      const list = await this.o.ports().catch(() => [] as RawPort[]);
      if (p.over || this.open_ !== p) return;
      // The same adapter may come back under another name (ttyUSB1); another adapter under the old name is not it.
      const twins = list.filter((x) => same(x, p.raw));
      const back = twins.find((x) => x.path === p.raw.path) ?? (twins.length === 1 ? twins[0] : p.raw.usb ? undefined : list.find((x) => x.path === p.raw.path && !x.usb));
      if (!back) continue;
      if (back.path !== p.raw.path) {
        const lease = this.o.resources.acquire({ kind: 'serial', id: back.path, owner: p.askedBy ?? WINDOW, purpose: 'boot log' });
        if (!lease.ok) continue;
        p.lease.release();
        this.leave(() => true);
        p.lease = lease;
        p.raw = back;
        p.port = this.portOf(back);
      }
      if (await this.start('back')) return;
    }
  }

  private gone(p: NonNullable<SerialLog['open_']>): void {
    if (this.open_ !== p) return;
    this.open_ = null;
    this.leave(() => true);
    p.lease.release();
    this.changed();
  }

  private find(id: string): RawPort | undefined { return this.known.find((p) => this.portOf(p).id === id); }
  private portOf(p: RawPort): Port { return { id: `p${digestOf(JSON.stringify([RUN, p.path, p.name, p.usb ?? null]))}`, name: p.name, path: p.path }; }

  // --- the text -----------------------------------------------------------

  private take(b: Buffer): void {
    const text = this.utf8.write(b);
    this.boot.add(text);
    this.heard = Date.now();
    for (const l of this.maker.add(text)) this.add(l);
    this.soon();
  }

  private mark(m: Mark): void {
    for (const l of this.maker.end()) this.add(l);
    this.utf8 = new StringDecoder('utf8');
    this.add('', m);
    this.heard = null;
    if (m === 'closed') this.flush(); else this.soon();
  }

  private add(text: string, mark?: Mark): void {
    const l: Line = { n: this.next++, at: Date.now(), text, ...(mark ? { mark } : {}) };
    this.lines.push(l);
    this.fresh.push(l);
    this.chars += text.length;
    if (this.lines.length > MAX_LINES || this.chars > MAX_CHARS) {
      // A tenth at once, not one line for each new one.
      let k = 0;
      while (k < this.lines.length - 1 && (this.lines.length - k > MAX_LINES * 0.9 || this.chars > MAX_CHARS * 0.9)) this.chars -= this.lines[k++].text.length;
      this.lines = this.lines.slice(k);
    }
  }

  private get first(): number { return this.lines[0]?.n ?? this.next; }
  private soon(): void { this.timer ??= setTimeout(() => this.flush(), this.o.batchMs ?? 80); }
  private flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const lines = this.fresh;
    this.fresh = [];
    this.o.onLines({ lines, tail: this.maker.tail, first: this.first, stage: this.boot.now(), heard: this.heard });
  }

  private changed(): void { this.o.onState(this.state()); }

  // --- assistants and the command line ------------------------------------

  async answer(client: Client, tool: string, args: unknown): Promise<PageAnswer> {
    const a = args as { port?: string; speed?: number; since?: number; lines?: number; wait_seconds?: number };
    switch (tool) {
      case 'list_ports': {
        await this.ports();
        return { ok: true, result: { ports: this.known.map((p) => ({ id: this.portOf(p).id, name: asData('port name', p.name, 120), usb: !!p.usb })), speed_of_rockchip_boards: SPEEDS[0], log: this.view(client) } };
      }
      case 'request_port': return this.request(client, a.port, a.speed);
      case 'read_serial': return this.read(client, a.since, a.lines ?? 100, a.wait_seconds ?? 0);
      case 'release_port': {
        const key = keyOf(client);
        const mine = this.request_?.key === key;
        if (mine) this.endRequest();
        this.wants.delete(key);
        this.leave((v) => v.key === key);
        this.changed();
        return { ok: true, result: { withdrawn: mine, log: this.view(client), ...(this.open_ ? { note: WORDS.stays[this.o.lang()] } : {}) } };
      }
      default: return { ok: false, code: 'UNKNOWN_TOOL' };
    }
  }

  /** The connection ended: what it asked and the person has not answered is taken back. An open port stays the person's. */
  clientGone(client: Client): void {
    if (this.request_ && this.requestBy === client.id) this.endRequest();
    const w = this.wants.get(keyOf(client));
    if (w?.clients.delete(client.id) && !w.clients.size) { this.wants.delete(keyOf(client)); this.changed(); }
    this.leave((_v, id) => id === client.id);
  }

  /** Assistants were switched off: the answers of this run end with it. */
  forget(): void {
    this.answers.clear(); this.refusals.clear(); this.wants.clear(); this.leave(() => true);
    if (this.request_) this.endRequest(); else this.changed();
  }

  private view(client: Client): Record<string, unknown> {
    const p = this.open_, r = this.request_;
    return { state: p ? (p.status === 'open' ? 'open' : p.status === 'waiting' ? 'adapter_gone_waiting_for_it' : 'opening') : r?.key === keyOf(client) ? 'waiting_for_person' : 'closed',
      ...(p ? { port: p.port.id, speed: p.speed } : {}), last_line: this.next - 1, ...(this.problem ? { problem: this.problem.code } : {}),
      may_read: this.answers.get(keyOf(client))?.allowed ?? 'not asked yet' };
  }

  private async request(client: Client, id: string | undefined, speed: number | undefined): Promise<PageAnswer> {
    const key = keyOf(client);
    const lang = this.o.lang();
    let port: Port | null = null;
    if (id !== undefined) {
      if (!this.find(id)) await this.ports();
      const raw = this.find(id);
      if (!raw) return { ok: false, code: 'SERIAL_PORT_UNKNOWN' };
      port = this.portOf(raw);
    }
    if (this.open_) return { ok: true, result: { ...this.view(client), ...(port && port.id !== this.open_.port.id ? { note: 'Another port is open than the one you named. Only the person can change that.' } : {}) } };
    if ((this.refusals.get(key) ?? 0) >= REFUSALS) return { ok: false, code: 'SERIAL_REFUSED' };
    if (this.request_ && this.request_.key !== key) return { ok: false, code: 'APP_BUSY', details: asData('app', 'Another program has asked for a serial port, and the person has not answered yet.') };
    this.requestBy = client.id;
    this.request_ = { key, name: client.name, port, speed: speed ?? null };
    clearTimeout(this.requestTimer);
    this.requestTimer = setTimeout(() => this.endRequest(), REQUEST_MS);
    this.requestTimer.unref?.();
    this.changed();
    this.o.attention?.();
    return { ok: true, result: { state: 'waiting_for_person', person_must: WORDS.open[lang] } };
  }

  private endRequest(): void {
    clearTimeout(this.requestTimer);
    this.request_ = null;
    this.changed();
  }

  private async read(client: Client, since: number | undefined, count: number, seconds: number): Promise<PageAnswer> {
    const key = keyOf(client);
    const end = Date.now() + seconds * 1000;
    if (!this.answers.has(key)) {
      const w = this.wants.get(key);
      if (w) w.clients.add(client.id); else { this.wants.set(key, { name: client.name, cli: client.role === 'cli', clients: new Set([client.id]) }); this.changed(); this.o.attention?.(); }
    }
    while (!this.answers.has(key) && this.wants.has(key) && Date.now() < end) await pause(100);
    const said = this.answers.get(key);
    if (!said) return { ok: false, code: 'SERIAL_READ_WAITING' };
    if (!said.allowed) return { ok: false, code: 'SERIAL_READ_REFUSED' };
    if (!this.open_ && !this.lines.length) return { ok: false, code: 'SERIAL_NOT_OPEN' };
    this.look(client);
    const from = since ?? Math.max(this.first - 1, this.next - 1 - count);
    while (since !== undefined && this.next - 1 <= from && Date.now() < end && this.open_) await pause(100);
    // The person may have changed their mind meanwhile.
    if (!this.answers.get(key)?.allowed) return { ok: false, code: 'SERIAL_READ_REFUSED' };
    const got: Line[] = [];
    let size = 0;
    for (let i = Math.max(0, from + 1 - this.first); i < this.lines.length && got.length < count && size < MAX_READ_CHARS; i++) { got.push(this.lines[i]); size += Math.min(MAX_READ_LINE, this.lines[i].text.length); }
    const last = got.at(-1)?.n ?? Math.min(from, this.next - 1);
    const s = this.boot.now();
    const zh = this.o.lang() === 'zh-CN';
    const hint = zh ? s.hint_zh : s.hint_en;
    return { ok: true, result: {
      ...this.view(client), first_line: got[0]?.n ?? null, next_since: last, more: last < this.next - 1,
      ...(from + 1 < this.first ? { missed_lines: this.first - from - 1 } : {}),
      ...(this.heard === null ? {} : { seconds_since_last_text: Math.floor((Date.now() - this.heard) / 1000) }),
      board_is_at: { stage: s.stage, says: asData('app', [zh ? s.text_zh : s.text_en, hint].filter(Boolean).join(' '), 600) },
      events: got.filter((l) => l.mark).map((l) => ({ line: l.n, what: { opened: 'port_opened', lost: 'connection_lost_text_may_be_missing', back: 'connected_again', closed: 'port_closed' }[l.mark!], time: new Date(l.at).toISOString() })),
      log: asData('board', got.filter((l) => !l.mark).map((l) => (l.text.length > MAX_READ_LINE ? `${l.text.slice(0, MAX_READ_LINE)}...` : l.text)).join('\n'), MAX_READ_CHARS + 1000),
      ...(last === this.next - 1 && this.maker.tail ? { unfinished_line: asData('board', this.maker.tail, MAX_READ_LINE) } : {}),
    } };
  }

  private look(client: Client): void {
    if (!this.open_ || this.viewers.has(client.id)) return;
    const v = this.o.resources.view({ kind: 'serial', id: this.open_.raw.path, viewer: client.name, client: client.id });
    if (v) this.viewers.set(client.id, { key: keyOf(client), leave: v.leave });
  }
  private leave(which: (v: { key: string }, client: number) => boolean): void {
    for (const [id, v] of [...this.viewers]) if (which(v, id)) { this.viewers.delete(id); v.leave(); }
  }
  private readAsk(): SerialState['readAsk'] { const [first] = this.wants; return first ? { key: first[0], name: first[1].name, cli: first[1].cli } : null; }
}
