// The boot log: opens the board's serial port for the person, reads it, keeps the text, and sends what the person
// typed or let a program send. Reading and sending are done by a small program (src/helper/serial/serial-read.c).
//
// Only the person opens and closes a port: open() and close() are called from the window's own messages (main.ts),
// as are type(), allowSend(), allowLine() and stopSend(). Assistants and the command line come in through answer():
// they can ask, read the kept text once the person has allowed that, and send a line once they have allowed that
// too. Every way to the board ends in put(), which looks at everything once more. Nothing the board says causes a
// send. No Electron in this file, so the tests run it as it is. Design: docs/dev/serial-log.md, and rule 18 of
// docs/dev/ai-control-security.md.
import { randomBytes } from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';
import { digestOf } from '../ai/board-tasks';
import type { ErrorCode } from '../ai/codes';
import { asData, dataLines, MAX_LINE_CHARS, MAX_LINES_CHARS, MAX_LOG_LINES, MAX_WAIT_SECONDS } from '../ai/protocol';
import { BootLog } from '../job/bootlog';
import { ConsoleScrub, wasSecretAsk } from '../shared/console-scrub';
import type { Lang } from '../shared/i18n';
import type { Who } from '../shared/report';
import { LineMaker, MAX_CHARS, MAX_LINES, SPEEDS, type Line, type LineAsk, type Lines, type Mark, type Port, type Problem, type ProblemCode, type SerialState } from '../shared/serial';
import { badText, BLINDS, isDangerous, KEY_NAMES, KEYS, keyWords, MAX_SEND, placeOf, reasonsFor, STARTS_ANEW, type KeyName, type Reason } from '../shared/serial-send';
import type { Client, PageAnswer } from './ai-server';
import { WINDOW, type Lease, type Resources } from './resources';
import { NOBODY, type PortUse } from './serial-ports';

/** The arguments of send_serial; their shapes were checked (ai/tools.ts). */
interface SendArgs { text?: string; key?: string; enter?: boolean; wait_for?: string; timeout?: number; send_id?: string }

/** A port as the system lists it. */
export interface RawPort { path: string; name: string; usb?: { vid: string; pid: string; serial: string } }

/** The running reader (serial-read.c), or a pretend one. */
export interface Reader {
  onText(cb: (b: Buffer) => void): void;
  /** `code`: the exit code, null when it could not be started. */
  ended: Promise<{ code: number | null; detail: string }>;
  opened: Promise<void>;
  /** Gives the bytes to the port; null, or why they did not go. */
  send(b: Buffer): Promise<string | null>;
  /** Nothing is to be sent for now: the port is open for reading only again (Linux, macOS). */
  quiet(): void;
  stop(): void;
}

export interface SerialOptions {
  ports(): Promise<RawPort[]>;
  read(path: string, speed: number, dtr: boolean): Reader;
  /** Programs that have the port open, as far as the system tells (serial-ports.ts). */
  use(paths: string[], fresh?: boolean): Promise<Map<string, PortUse>>;
  resources: Resources;
  /** The app writes to a board or a disk, or has the board: nobody sends meanwhile. */
  writing(): boolean;
  onState(s: SerialState): void;
  onLines(l: Lines): void;
  lang(): Lang;
  /** The person at this computer, whose name and folder are taken out too. */
  who?: Who;
  /** Something waits for the person. */
  attention?(): void;
  log?(line: string): void;
  /** For the tests: milliseconds. */
  retryMs?: number;
  batchMs?: number;
  goneMs?: number;
  /** How long a permission to send holds without use, how long a question waits, how long the board has to be silent after a line. */
  idleMs?: number;
  askMs?: number;
  settleMs?: number;
}

const EXIT: Record<number, ProblemCode> = { 10: 'busy', 11: 'denied', 12: 'not-there', 13: 'refused' };
/** Requests of one program the person has said no to; then it is not asked for it again in this run. */
const REFUSALS = 2;
/** Lines the person said no to, one after the other: then the permission to send is over. */
const LINE_REFUSALS = 3;
/** Lines and keys of one program in a minute. */
const SENDS_A_MINUTE = 20;
const IDLE_MS = 30 * 60_000;
/** Any program may call the command line, one after the other. */
const CLI_IDLE_MS = 2 * 60_000;
const SETTLE_MS = 600;
const REQUEST_MS = 10 * 60_000;
const RUN = Math.random().toString(36);
/** An assistant that does not connect again in this time has to ask anew; each command of the command line is a connection of its own. */
const GONE_MS = 60_000;
/** Stages whose words hold a name from the board. */
const NAMES_A_SYSTEM = ['firmware-list', 'firmware-starting'];

/** The program the person allowed, not what it calls itself: another one of the same name inherits nothing. */
const keyOf = (c: Client) => (c.program === undefined ? `connection:${c.id}` : `${c.role}:${c.program}`);
const same = (a: RawPort, b: RawPort) => !!a.usb && !!b.usb && a.usb.vid === b.usb.vid && a.usb.pid === b.usb.pid && a.usb.serial === b.usb.serial;
const pause = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

const WORDS = {
  open: { en: 'On the page Boot log (Help menu) the person chooses the port and clicks Open. The question is at the top of the window.', 'zh-CN': '使用者在“启动日志”页面（“帮助”菜单）选择端口，然后点“打开”。窗口顶部有这个问题。' },
  read: { en: 'At the top of the window the person clicks "Let it read" or "No".', 'zh-CN': '使用者在窗口顶部点“允许读取”或“不允许”。' },
  send: { en: 'At the top of the window the person clicks "Let it send" or "No".', 'zh-CN': '使用者在窗口顶部点“允许发送”或“不允许”。' },
  line: { en: 'At the top of the window the person sees the exact line and clicks "Send" or "Do not send".', 'zh-CN': '使用者在窗口顶部会看到要发送的原文，点“发送”或“不发送”。' },
  stays: { en: 'The port stays open until the person closes it.', 'zh-CN': '端口会一直打开，直到使用者关闭它。' },
};

/** Numbered lines within the limits. */
class Kept {
  lines: Line[] = [];
  next = 1;
  private chars = 0;
  get first(): number { return this.lines[0]?.n ?? this.next; }
  add(texts: string[], more: Mark | Partial<Line> = {}): Line[] {
    const own = typeof more === 'string' ? { mark: more } : more;
    const added = texts.map((text): Line => ({ n: this.next++, at: Date.now(), text, ...own }));
    for (const l of added) { this.lines.push(l); this.chars += l.text.length; }
    if (this.lines.length > MAX_LINES || this.chars > MAX_CHARS) {
      // A tenth at once, not one line for each new one.
      let k = 0;
      while (k < this.lines.length - 1 && (this.lines.length - k > MAX_LINES * 0.9 || this.chars > MAX_CHARS * 0.9)) this.chars -= this.lines[k++].text.length;
      this.lines = this.lines.slice(k);
    }
    return added;
  }
  clear(): void { this.lines = []; this.chars = 0; }
}

/** One line or key of a program, from its call to its answer. */
interface Send {
  id: string; key: string; client: number; name: string;
  text: string; keyName: KeyName | null; enter: boolean;
  reasons: Reason[];
  state: 'asking' | 'sent' | 'refused' | 'ended';
  why?: ErrorCode;
  /** The last line before it, in the log for programs. */
  since: number;
  sentAt: number;
  /** What the question was about: when it changed meanwhile, the person is asked anew. */
  before: string;
}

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
  /** Answers of an earlier opening of a port: they end when one is opened again. */
  private readonly earlier = new Set<string>();
  private readonly leaving = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly refusals = new Map<string, number>();
  /** By connection. */
  private readonly viewers = new Map<number, { key: string; leave(): void }>();
  private known: RawPort[] = [];

  /** The one program that may send, and where it may do so without a question for each line; null: nowhere yet. */
  private sender: { key: string; name: string; mcp: boolean; free: boolean; place: string | null; no: number; times: number[]; timer?: ReturnType<typeof setTimeout> } | null = null;
  private sendAsk: { key: string; name: string; cli: boolean; client: number } | null = null;
  /** Who was told no in this run: not asked again until the person changes that. */
  private readonly sendRefused = new Set<string>();
  private now: Send | null = null;
  private readonly past = new Map<string, Send>();
  private askTimer: ReturnType<typeof setTimeout> | undefined;
  /** What was sent to the board's line since the last Enter, by anybody; `blind`: also a key whose effect the app does not know. */
  private line = { text: '', blind: false };
  /** Goes up with every send, every new prompt and every start of the board: a question holds for one of them. */
  private epoch = 0;
  private atPrompt = false;
  /** The board asked for a password and has not gone on since: so many lines may still come between. */
  private owed = 0;
  /** The program whose line was the last thing sent. */
  private lastBy: string | null = null;
  /** Passwords the person sent, until the next prompt: a board may print them back. */
  private secrets: string[] = [];
  private putting = false;

  /** As the board sent it, for the person's window only. */
  private readonly raw = new Kept();
  /** Without what is private in it, for everybody else. */
  private readonly safe = new Kept();
  private readonly scrubber: ConsoleScrub;
  private fresh: Line[] = [];
  private maker = new LineMaker();
  private utf8 = new StringDecoder('utf8');
  private boot = new BootLog();
  private safeBoot = new BootLog();
  private heard: number | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly o: SerialOptions) { this.scrubber = new ConsoleScrub(o.who); }

  // --- for the window -----------------------------------------------------

  state(): SerialState {
    const p = this.open_;
    return { open: p && { port: p.port, speed: p.speed, dtr: p.dtr, since: p.since, askedBy: p.askedBy, status: p.status }, problem: this.problem, request: this.request_, readAsk: this.readAsk(),
      readers: [...this.answers].map(([key, a]) => ({ key, ...a })), sendAsk: this.sendAsk && { key: this.sendAsk.key, name: this.sendAsk.name, cli: this.sendAsk.cli },
      sender: this.sender && { key: this.sender.key, name: this.sender.name, cli: !this.sender.mcp, free: this.sender.free }, lineAsk: this.lineAsk() };
  }

  all(): Lines { const asks = this.asks(); return { lines: this.raw.lines, tail: this.masked(this.maker.tail, true), first: this.raw.first, stage: this.boot.now(), heard: this.heard, asks, asksAfter: asks ? this.lastBy : null }; }

  /** What the board asks that only the person answers. A password that was asked for stays so while other lines come between. */
  private asks(): Lines['asks'] { return this.scrubber.asksFor() ?? (this.owed && !placeOf(this.maker.tail) ? 'secret' : null); }

  /** Without a password the person sent; at the end of an unfinished line also without the beginning of one. */
  private masked(text: string, open = false): string {
    let out = text;
    for (const x of this.secrets) {
      out = out.split(x).join('<not shown>');
      if (open) for (let n = Math.min(x.length - 1, out.length); n > 0; n--) if (out.endsWith(x.slice(0, n))) { out = out.slice(0, -n); break; }
    }
    return out;
  }

  async ports(): Promise<Port[]> {
    this.known = await this.o.ports();
    const use = await this.o.use(this.known.map((p) => p.path)).catch(() => new Map<string, PortUse>());
    return this.known.map((p): Port => {
      const u = use.get(p.path) ?? NOBODY;
      return { ...this.portOf(p), ...(u.names.length ? { usedBy: u.names.join(', ') } : u.maybe ? { use: 'likely' } : u.unseen ? { use: 'unseen' } : {}) };
    });
  }

  /** The person's click on Open. `anyway`: they were told that somebody seems to have it. */
  async open(id: string, speed: number, dtr = false, anyway = false): Promise<void> {
    if (this.open_) return;
    let raw = this.find(id);
    if (!raw) { await this.ports(); raw = this.find(id); }
    if (this.open_) return;
    if (!raw || !Number.isInteger(speed) || speed <= 0) { this.problem = { code: 'not-there' }; this.changed(); return; }
    const askedBy = this.request_?.name ?? null;
    const lease = this.o.resources.acquire({ kind: 'serial', id: raw.path, owner: askedBy ?? WINDOW, purpose: 'boot log' });
    if (!lease.ok) { this.problem = { code: 'busy', holder: lease.heldBy }; this.changed(); return; }
    this.problem = null;
    for (const k of this.earlier) this.answers.delete(k);
    this.earlier.clear();
    this.sendRefused.clear();
    this.line = { text: '', blind: false };
    this.owed = 0; this.secrets = []; this.lastBy = null; this.atPrompt = false;
    this.open_ = { raw, port: this.portOf(raw), speed, dtr, since: Date.now(), askedBy, status: 'opening', reader: null, lease, over: false };
    this.changed();
    await this.start('opened', anyway);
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
    this.raw.clear(); this.safe.clear(); this.fresh = [];
    this.boot = new BootLog(); this.safeBoot = new BootLog();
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
    this.earlier.delete(key);
    this.wants.delete(key);
    if (!yes) { this.leave((v) => v.key === key); if (this.sender?.key === key || this.sendAsk?.key === key) this.endSending(); }
    this.o.log?.(`serial log: reading ${yes ? 'allowed' : 'refused'} for ${name}`);
    this.changed();
  }

  // --- the port -----------------------------------------------------------

  private async start(mark: 'opened' | 'back', anyway = false): Promise<boolean> {
    const p = this.open_!;
    const held = await this.o.use([p.raw.path], true).then((m) => m.get(p.raw.path) ?? NOBODY, () => NOBODY);
    if (p.over) { if (p.status === 'opening') this.gone(p); return false; }
    let end: { code: number | null; detail: string };
    // Opening it would change its speed under the other program, and take half of its text away: not even tried.
    if (held.names.length || (held.maybe && !anyway)) end = { code: 10, detail: '' };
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
    this.problem = { code: held.maybe && !anyway ? 'likely' : end.code === null ? 'helper' : EXIT[end.code] ?? 'refused', ...(held.names.length ? { holder: held.names.join(', ') } : {}),
      ...(end.code === 10 && held.modemManager ? { modemManager: true } : {}), ...(end.detail ? { detail: end.detail.slice(0, 200) } : {}) };
    if (p.status === 'opening') this.gone(p); else this.changed();
    return false;
  }

  /** Unplugged, or the board that carries the adapter was switched off: noted, and opened again when it is back. */
  private async lost(why: { code: number | null; detail: string }): Promise<void> {
    const p = this.open_!;
    p.reader = null;
    p.status = 'waiting';
    // The adapter may come back at another board.
    this.endSending();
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
    this.endSending();
    this.leave(() => true);
    for (const [k, a] of this.answers) if (a.allowed) this.earlier.add(k);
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
    const lines = this.maker.add(text).map((l) => this.masked(l));
    this.fresh.push(...this.raw.add(lines));
    if (this.sender?.free && (lines.some((l) => STARTS_ANEW.test(l)) || STARTS_ANEW.test(this.maker.tail))) this.everyLine();
    this.forAssistants(this.scrubber.push(b).map((l) => this.masked(l)));
    const anew = lines.some((l) => STARTS_ANEW.test(l)), prompt = !!placeOf(this.maker.tail);
    if (anew || (prompt && (!this.atPrompt || lines.length))) this.epoch++;
    this.atPrompt = prompt;
    if (!prompt && (this.scrubber.asksFor() === 'secret' || lines.some(wasSecretAsk))) this.owed = 20; else if (prompt || anew) this.owed = 0; else this.owed = Math.max(0, this.owed - lines.length);
    if (prompt) this.secrets = [];
    this.soon();
  }

  /** Everything an assistant or the command line can read comes through here, and out of ConsoleScrub. */
  private forAssistants(lines: string[]): void {
    this.safe.add(lines);
    if (lines.length) this.safeBoot.add(`${lines.join('\n')}\n`);
  }

  private mark(m: Mark): void {
    this.fresh.push(...this.raw.add(this.maker.end()));
    this.utf8 = new StringDecoder('utf8');
    // Not after a lost connection: the rest of a password may come when it is back, and has to be known for one.
    if (m === 'closed') this.forAssistants(this.scrubber.end());
    this.fresh.push(...this.raw.add([''], m));
    this.safe.add([''], m);
    this.heard = null;
    if (m === 'closed') this.flush(); else this.soon();
  }

  private soon(): void { this.timer ??= setTimeout(() => this.flush(), this.o.batchMs ?? 80); }
  private flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const lines = this.fresh;
    this.fresh = [];
    this.o.onLines({ ...this.all(), lines });
  }

  private changed(): void { this.o.onState(this.state()); }

  // --- assistants and the command line ------------------------------------

  async answer(client: Client, tool: string, args: unknown): Promise<PageAnswer> {
    this.stays(keyOf(client));
    const a = args as { port?: string; speed?: number; since?: number; lines?: number; wait_seconds?: number };
    switch (tool) {
      case 'list_ports': {
        await this.ports();
        return { ok: true, result: { ports: this.known.map((p) => ({ id: this.portOf(p).id, name: asData('port name', p.name, 120), usb: !!p.usb })), speed_of_rockchip_boards: SPEEDS[0], log: this.view(client) } };
      }
      case 'request_port': return this.request(client, a.port, a.speed);
      case 'read_serial': return this.read(client, a.since, a.lines ?? 100, a.wait_seconds ?? 0);
      case 'send_serial': return this.send(client, args as SendArgs);
      case 'release_port': {
        const key = keyOf(client);
        if (this.sender?.key === key || this.sendAsk?.key === key) this.endSending();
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
    if (this.now?.client === client.id && this.now.state === 'asking') this.finish(this.now, 'ended', 'REQUEST_ENDED');
    if (this.sendAsk?.client === client.id) { this.sendAsk = null; this.changed(); }
    // An assistant that is gone sends no more, also when it comes back. A command of the command line is a connection of its own.
    if (client.role === 'mcp' && this.sender?.key === keyOf(client)) this.endSending();
    const key = keyOf(client);
    if (client.role === 'mcp' && this.answers.get(key)?.allowed && !this.leaving.has(key)) {
      const t = setTimeout(() => { this.leaving.delete(key); this.answers.delete(key); this.changed(); }, this.o.goneMs ?? GONE_MS);
      t.unref?.();
      this.leaving.set(key, t);
    }
  }

  private stays(key: string): void { clearTimeout(this.leaving.get(key)); this.leaving.delete(key); }

  /** Assistants were switched off: the answers of this run end with it. */
  forget(): void {
    for (const k of [...this.leaving.keys()]) this.stays(k);
    this.answers.clear(); this.earlier.clear(); this.refusals.clear(); this.wants.clear(); this.leave(() => true); this.sendRefused.clear(); this.endSending();
    if (this.request_) this.endRequest(); else this.changed();
  }

  private view(client: Client): Record<string, unknown> {
    const p = this.open_, r = this.request_;
    return { state: p ? (p.status === 'open' ? 'open' : p.status === 'waiting' ? 'adapter_gone_waiting_for_it' : 'opening') : r?.key === keyOf(client) ? 'waiting_for_person' : 'closed',
      ...(p ? { port: p.port.id, speed: p.speed } : {}), last_line: this.safe.next - 1, ...(this.problem ? { problem: this.problem.code } : {}),
      may_read: this.answers.get(keyOf(client))?.allowed ?? 'not asked yet', may_send: this.sender?.key === keyOf(client) ? (this.sender.free ? 'yes_dangerous_lines_are_asked' : 'yes_every_line_is_asked') : this.sendRefused.has(keyOf(client)) ? false : 'not asked yet' };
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

  /** The person's answer to reading, waited for; an error, or null when it may. */
  private async mayRead(client: Client, end: number): Promise<ErrorCode | null> {
    const key = keyOf(client);
    if (!this.answers.has(key)) {
      const w = this.wants.get(key);
      if (w) w.clients.add(client.id); else { this.wants.set(key, { name: client.name, cli: client.role === 'cli', clients: new Set([client.id]) }); this.changed(); this.o.attention?.(); }
    }
    while (!this.answers.has(key) && this.wants.has(key) && Date.now() < end) await pause(100);
    const said = this.answers.get(key);
    return !said ? 'SERIAL_READ_WAITING' : said.allowed ? null : 'SERIAL_READ_REFUSED';
  }

  private async read(client: Client, since: number | undefined, count: number, seconds: number): Promise<PageAnswer> {
    const key = keyOf(client);
    const end = Date.now() + seconds * 1000;
    const no = await this.mayRead(client, end);
    if (no) return { ok: false, code: no };
    const k = this.safe;
    if (!this.open_ && !k.lines.length) return { ok: false, code: 'SERIAL_NOT_OPEN' };
    // The answer may have changed while this call was on its way.
    if (!this.answers.get(key)?.allowed) return { ok: false, code: 'SERIAL_READ_REFUSED' };
    this.look(client);
    while (since !== undefined && k.next - 1 <= since && Date.now() < end && this.open_) await pause(100);
    // The person may have changed their mind meanwhile.
    if (!this.answers.get(key)?.allowed) return { ok: false, code: 'SERIAL_READ_REFUSED' };
    return { ok: true, result: this.gather(client, since, count) };
  }

  private gather(client: Client, since: number | undefined, count: number): Record<string, unknown> {
    const k = this.safe;
    const size = (l: Line) => Math.min(MAX_LINE_CHARS + 3, l.text.length);
    const got: Line[] = [];
    let room = MAX_LINES_CHARS;
    if (since === undefined) {
      for (let i = k.lines.length - 1; i >= 0 && got.length < count && (room -= size(k.lines[i])) >= 0; i--) got.unshift(k.lines[i]);
    } else {
      for (let i = Math.max(0, since + 1 - k.first); i < k.lines.length && got.length < count && (room -= size(k.lines[i])) >= 0; i++) got.push(k.lines[i]);
    }
    const last = got.at(-1)?.n ?? Math.min(since ?? 0, k.next - 1);
    const waits = last === k.next - 1 ? this.scrubber.waitsAt() : null;
    return {
      ...this.view(client), first_line: got[0]?.n ?? null, next_since: last, more: last < k.next - 1,
      ...(since !== undefined && since + 1 < k.first ? { missed_lines: k.first - since - 1 } : {}),
      ...(this.heard === null ? {} : { seconds_since_last_text: Math.floor((Date.now() - this.heard) / 1000) }),
      board_is_at: this.stage(),
      events: got.filter((l) => l.mark).map((l) => ({ line: l.n, what: { opened: 'port_opened', lost: 'connection_lost_text_may_be_missing', back: 'connected_again', closed: 'port_closed', sent: l.by === client.name ? 'sent_by_you' : l.by === null ? 'sent_by_the_person' : 'sent_by_another_program' }[l.mark!], time: new Date(l.at).toISOString(), ...(l.mark !== 'sent' ? {} : l.note ? { text: { hidden: 'a password, not given out', typed: 'an answer to a question, not given out', failed: 'the line before did not go out, or only a part of it' }[l.note] } : { sent: asData('sent text', l.text, MAX_LINE_CHARS) }) })),
      ...dataLines('board console', got.filter((l) => !l.mark).map((l) => l.text), count),
      ...(waits ? { board_waits_at: asData('board console', waits, MAX_LINE_CHARS) } : {}),
    };
  }

  // --- sending ------------------------------------------------------------

  /** The person's own typing. Not on their list of questions; the same limits as for everybody else. */
  async type(raw: unknown): Promise<string | null> {
    const x = (raw && typeof raw === 'object' ? raw : {}) as { text?: unknown; key?: unknown; enter?: unknown; hide?: unknown };
    const key = KEY_NAMES.find((k) => k === x.key) ?? null;
    const text = typeof x.text === 'string' ? x.text : '';
    if (key ? text : text && badText(text)) return 'BAD_TEXT';
    if (!key && !text) return 'BAD_TEXT';
    // Only at a prompt the app knows is it a command; anywhere else it answers something, and that is the person's own.
    const note = key ? null : x.hide === true || this.asks() === 'secret' ? 'hidden' as const : this.asks() || !placeOf(this.maker.tail) ? 'typed' as const : null;
    return this.put({ by: null, text, key, enter: !key && x.enter !== false, note });
  }

  allowSend(key: unknown, yes: boolean, free: boolean): void {
    const a = this.sendAsk;
    if (!a || a.key !== key) return;
    this.sendAsk = null;
    // The command line is any program of this computer that calls it: each of its lines is asked, and it is not trusted for long.
    if (a.cli) free = false;
    if (yes && this.open_?.status === 'open' && !this.sender && this.answers.get(a.key)?.allowed) {
      this.sender = { key: a.key, name: a.name, mcp: !a.cli, free, place: null, no: 0, times: [] };
      if (free) this.sender.place = placeOf(this.maker.tail)?.id ?? null;
      this.used();
    } else if (!yes) this.sendRefused.add(a.key);
    this.o.log?.(`serial log: sending ${yes ? `allowed${free ? ', not every line asked' : ''}` : 'refused'} for ${a.name}`);
    this.changed();
  }

  /** The person's answer to one line. What it was about is looked at again: the board may be somewhere else now. */
  async allowLine(id: unknown, yes: boolean, free: boolean): Promise<void> {
    const s = this.now, p = this.sender;
    if (!s || s.id !== id || s.state !== 'asking' || !p || p.key !== s.key) return;
    if (!yes) {
      p.no++;
      this.finish(s, 'refused', 'SERIAL_LINE_REFUSED');
      if (p.no >= LINE_REFUSALS) { this.sendRefused.add(p.key); this.endSending(); }
      return;
    }
    if (s.before !== this.context()) { s.id = randomBytes(16).toString('hex'); s.before = this.context(); s.reasons = this.reasons(s); this.ids(s); this.changed(); return; }
    p.no = 0;
    const place = placeOf(this.maker.tail)?.id ?? null;
    if (free && p.mcp) { p.free = true; p.place = place; } else if (p.free && p.place === null) p.place = place;
    await this.go(s);
  }

  /** The person's click on "Stop sending", and every end of the permission: what waits is not sent. */
  stopSend(): void { if (this.sender) this.sendRefused.add(this.sender.key); this.endSending(); }

  private endSending(): void {
    const p = this.sender;
    clearTimeout(p?.timer);
    this.sender = null;
    this.sendAsk = null;
    if (this.now?.state === 'asking') this.finish(this.now, 'ended', 'SERIAL_SEND_REFUSED');
    this.open_?.reader?.quiet();
    if (p) { this.o.log?.(`serial log: sending ended for ${p.name}`); this.changed(); }
  }

  private used(): void {
    const p = this.sender!;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => { if (this.sender === p) this.endSending(); }, this.o.idleMs ?? (p.mcp ? IDLE_MS : CLI_IDLE_MS));
    p.timer.unref?.();
  }
  /** Another system, or the board anew: a word may mean something else there. The permission stays. */
  private everyLine(): void { if (this.sender?.free) { this.sender.free = false; this.sender.place = null; this.changed(); } }

  private context(): string { return JSON.stringify([this.epoch, this.line, placeOf(this.maker.tail), this.asks()]); }
  private lineAsk(): LineAsk | null {
    const s = this.now;
    return s?.state === 'asking' ? { id: s.id, name: s.name, text: s.text, key: s.keyName, enter: s.enter, before: this.before(), reasons: s.reasons } : null;
  }

  /** What stands on the board's line: what was sent there, or what the board shows when that is more. */
  private before(): string { const rest = placeOf(this.maker.tail)?.rest ?? ''; return rest.trim().length > this.line.text.trim().length ? rest : this.line.text; }

  /** Why the person has to see it first; empty when it may go. The board's own line can only add a reason. */
  private reasons(s: Send): Reason[] {
    const p = this.sender!, at = placeOf(this.maker.tail);
    const out = new Set<Reason>();
    if (!p.free || !p.place || at?.id !== p.place) out.add('every');
    if (s.keyName && s.keyName !== 'enter') return [...out];
    if (!at) out.add('place');
    if (this.line.blind || (at && at.rest.trim() !== this.line.text.trim())) out.add('history');
    for (const whole of new Set([`${this.line.text}${s.text}`, `${at?.rest ?? ''}${s.text}`])) for (const r of reasonsFor(whole, at?.id ?? null)) out.add(r);
    return [...out];
  }

  private async send(client: Client, a: SendArgs): Promise<PageAnswer> {
    const key = keyOf(client);
    const end = Date.now() + Math.min(MAX_WAIT_SECONDS, a.timeout ?? 5) * 1000;
    const no = (code: ErrorCode): PageAnswer => ({ ok: false, code });
    if (a.send_id !== undefined) {
      const s = this.past.get(a.send_id);
      if (!s || s.key !== key || a.text !== undefined || a.key !== undefined) return no('BAD_ARGUMENTS');
      return this.outcome(client, s, a.wait_for, end);
    }
    if ((a.text === undefined) === (a.key === undefined) || (a.key !== undefined && a.enter !== undefined)) return no('BAD_ARGUMENTS');
    if (a.text !== undefined && badText(a.text)) return no('SERIAL_TEXT_REFUSED');
    if (this.open_?.status !== 'open') return no('SERIAL_NOT_OPEN');
    const unread = await this.mayRead(client, end);
    if (unread) return no(unread);
    if (this.sender?.key !== key) {
      if (this.sendRefused.has(key)) return no('SERIAL_SEND_REFUSED');
      if (this.sender || (this.sendAsk && this.sendAsk.key !== key)) return no('SERIAL_SEND_BUSY');
      if (!this.sendAsk) { this.sendAsk = { key, name: client.name, cli: client.role === 'cli', client: client.id }; this.changed(); this.o.attention?.(); }
      this.sendAsk.client = client.id;
      const asked = () => this.sendAsk?.key === key, allowed = () => this.sender?.key === key;
      while (asked() && Date.now() < end) await pause(50);
      if (!allowed()) return no(this.sendRefused.has(key) || !asked() ? 'SERIAL_SEND_REFUSED' : 'SERIAL_SEND_WAITING');
    }
    if (this.now) return no('SERIAL_SEND_BUSY');
    const p = this.sender!;
    const stop = this.stopped(a.key === 'ctrl_c');
    if (stop) return no(stop);
    p.times = p.times.filter((t) => Date.now() - t < 60_000);
    if (p.times.length >= SENDS_A_MINUTE) return no('SERIAL_SEND_TOO_FAST');
    p.times.push(Date.now());
    this.used();
    const s: Send = { id: randomBytes(16).toString('hex'), key, client: client.id, name: client.name, text: a.text ?? '', keyName: (a.key as KeyName | undefined) ?? null, enter: a.text !== undefined && a.enter !== false,
      reasons: [], state: 'asking', since: this.safe.next - 1, sentAt: 0, before: this.context() };
    if (p.free && p.place !== null && placeOf(this.maker.tail) && placeOf(this.maker.tail)!.id !== p.place) this.everyLine();
    s.reasons = this.reasons(s);
    this.now = s;
    this.ids(s);
    if (s.reasons.length) {
      clearTimeout(this.askTimer);
      this.askTimer = setTimeout(() => { if (this.now === s && s.state === 'asking') this.finish(s, 'ended', 'REQUEST_ENDED'); }, this.o.askMs ?? REQUEST_MS);
      this.askTimer.unref?.();
      this.changed();
      this.o.attention?.();
    } else await this.go(s);
    return this.outcome(client, s, a.wait_for, end);
  }

  /** A send is found by the id its program was given, also after its question was renewed. */
  private ids(s: Send): void {
    this.past.set(s.id, s);
    while (this.past.size > 50) this.past.delete(this.past.keys().next().value!);
  }

  /** Why nothing of a program can go now, or null. */
  private stopped(interrupt: boolean): ErrorCode | null {
    if (this.open_?.status !== 'open' || !this.open_.reader) return 'SERIAL_NOT_OPEN';
    if (this.o.writing()) return 'SERIAL_SEND_DURING_WRITE';
    if (!this.sender || !this.answers.get(this.sender.key)?.allowed) return 'SERIAL_SEND_REFUSED';
    return this.asks() && !interrupt ? 'SERIAL_AT_LOGIN' : null;
  }

  private async go(s: Send): Promise<void> {
    const stop = this.sender?.key === s.key ? this.stopped(s.keyName === 'ctrl_c') : 'SERIAL_SEND_REFUSED';
    if (stop) { this.finish(s, 'ended', stop); return; }
    s.since = this.safe.next - 1;
    s.sentAt = Date.now();
    s.state = 'sent';
    this.changed();
    const bad = await this.put({ by: s.name, text: s.text, key: s.keyName, enter: s.enter, note: null });
    if (bad) this.finish(s, 'ended', 'SERIAL_SEND_FAILED');
    else setTimeout(() => { if (this.now === s) this.now = null; }, MAX_WAIT_SECONDS * 1000).unref?.();
  }

  private finish(s: Send, state: 'refused' | 'ended', why: ErrorCode): void {
    s.state = state;
    s.why = why;
    if (this.now === s) { this.now = null; clearTimeout(this.askTimer); }
    this.changed();
  }

  /** A line of the log for something that was sent. What the person typed goes through the filter before a program gets it. */
  private noteSent(text: string, by: string | null, note?: 'hidden' | 'typed' | 'failed'): void {
    const mark = { mark: 'sent' as const, by, ...(note ? { note } : {}) };
    this.fresh.push(...this.raw.add([text], mark));
    this.safe.add([by === null && text ? new ConsoleScrub(this.o.who).push(`$ ${text}\n`).join(' ').replace(/^\$ /, '') : text], mark);
    this.soon();
  }

  /** The one place where bytes leave for the board. */
  private async put(x: { by: string | null; text: string; key: KeyName | null; enter: boolean; note: 'hidden' | 'typed' | null }): Promise<string | null> {
    const p = this.open_;
    if (p?.status !== 'open' || !p.reader) return 'NOT_OPEN';
    if (this.o.writing()) return 'WRITING';
    if (this.putting) return 'BUSY';
    if (x.key ? x.text !== '' : badText(x.text)) return 'BAD_TEXT';
    this.putting = true;
    try {
      const said = x.key ? `<${keyWords[x.key]}>` : `${x.text}${x.enter ? '' : ' <no Enter>'}`;
      if (x.note === 'hidden' && x.text.length > 2) this.secrets = [...this.secrets.slice(-3), x.text];
      // In the log before it goes, so nothing goes that is not in it.
      this.noteSent(x.note ? '' : said, x.by, x.note ?? undefined);
      this.epoch++;
      this.lastBy = x.by;
      if (x.note === 'hidden') this.owed = 0;
      const bytes = Buffer.from(x.key ? KEYS[x.key] : `${x.text}${x.enter ? KEYS.enter : ''}`, 'utf8');
      const why = await p.reader.send(bytes);
      if (why) {
        // How much of it stands there now is not known.
        this.line = { text: x.note ? '' : `${this.line.text}${x.text}`.slice(-2 * MAX_SEND), blind: true };
        if (this.open_ === p) this.noteSent('', x.by, 'failed');
        this.o.log?.(`serial log: not sent (${why})`);
      } else if (x.key === 'enter' || x.key === 'ctrl_c' || x.enter) this.line = { text: '', blind: false };
      else if (x.key) this.line.blind ||= BLINDS.includes(x.key);
      else this.line.text = `${this.line.text}${x.note ? '' : x.text}`.slice(-2 * MAX_SEND);
      if (!this.sender) p.reader?.quiet();
      return why && `FAILED ${why.slice(0, 200)}`;
    } finally { this.putting = false; }
  }

  /** Waits for the person's answer, then for the board's; ends early when either said no more. */
  private async outcome(client: Client, s: Send, waitFor: string | undefined, end: number): Promise<PageAnswer> {
    while (s.state === 'asking' && Date.now() < end) await pause(50);
    const lang = this.o.lang();
    if (s.state === 'asking') return { ok: true, result: { state: 'waiting_for_person', send_id: s.id, person_must: WORDS.line[lang], next: 'Call send_serial again with this send_id alone: it waits for the answer and sends nothing twice.' } };
    if (s.state !== 'sent') return { ok: false, code: s.why ?? 'SERIAL_SEND_REFUSED' };
    const said = () => [...this.safe.lines.filter((l) => l.n > s.since && !l.mark && !(s.text && l.text.trimEnd().endsWith(s.text))).map((l) => l.text), this.scrubber.waitsAt() ?? ''];
    const found = () => waitFor !== undefined && said().some((l) => l.includes(waitFor));
    const settled = () => waitFor === undefined && this.heard !== null && this.heard >= s.sentAt && Date.now() - this.heard >= (this.o.settleMs ?? SETTLE_MS);
    while (!found() && !settled() && Date.now() < end && this.open_?.status === 'open') await pause(50);
    const seen = found();
    if (this.now === s && (seen || settled() || waitFor === undefined || this.open_?.status !== 'open')) this.now = null;
    if (!this.answers.get(s.key)?.allowed) return { ok: false, code: 'SERIAL_READ_REFUSED' };
    return { ok: true, result: { ...this.gather(client, s.since, MAX_LOG_LINES), state: 'sent', send_id: s.id, ...(waitFor === undefined ? {} : { found: seen }) } };
  }

  /** Where the board is, in the app's words; a name the board gave a system comes from the scrubbed text. */
  private stage(): Record<string, unknown> {
    const raw = this.boot.now(), safe = this.safeBoot.now();
    const s = raw.stage === safe.stage ? safe : raw;
    if (s === raw && NAMES_A_SYSTEM.includes(raw.stage)) return { stage: raw.stage };
    const zh = this.o.lang() === 'zh-CN';
    return { stage: s.stage, says: asData('app', [zh ? s.text_zh : s.text_en, zh ? s.hint_zh : s.hint_en].filter(Boolean).join(' '), 600) };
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
