// The Model Context Protocol side of the launcher: the table of tools.ts over
// stdio. Speaks revision 2026-07-28 (server/discover, the version with each
// request) and the older ones that begin with initialize. Written for this
// app: the official TypeScript SDK that has the new revision is under
// Apache-2.0, and the app was GPL-2.0-only at the time. It holds no
// state and decides nothing; every call goes to the running app, which
// checks it again.
import { StringDecoder } from 'node:string_decoder';
import type { AppClient, Reply } from './client';
import type { Lang } from '../shared/i18n';
import { guideIn, PROMPT } from './guide';
import { inputSchema, tool, TOOLS } from './tools';

export const MODERN = '2026-07-28';
export const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const META = 'io.modelcontextprotocol/';
const MAX_LINE = 4 << 20;
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);

/** What the client is shown; the same each time and for each client. */
export const LISTED = TOOLS.map((x) => ({ name: x.name, title: x.title, description: x.description, inputSchema: inputSchema(x),
  annotations: { title: x.title, readOnlyHint: x.readOnly, destructiveHint: false, idempotentHint: x.readOnly, openWorldHint: ['plan_task', 'download', 'list_releases'].includes(x.name) } }));

/** One client on stdio: `line` takes what it sends, `send` gives out one message. */
export class McpServer {
  private legacy = false;
  private client = '?';
  private readonly cancelled = new Set<string>();
  private readonly open = new Set<string>();

  constructor(private readonly app: Pick<AppClient, 'call' | 'ready'> & Partial<Pick<AppClient, 'language'>>, private readonly version: string, private readonly send: (m: Obj) => void, private readonly system: Lang = 'en') {}

  /** The instructions in the app's language; in that of the system when the app is closed or does not say it at once. */
  private async guide(): Promise<string> {
    await Promise.race([this.app.ready().catch(() => null), new Promise((r) => { setTimeout(r, 1500).unref?.(); })]);
    return guideIn(this.app.language?.() ?? this.system);
  }

  tooLong(): void { this.send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'The message is too long.' } }); }

  async line(text: string): Promise<void> {
    if (!text.trim()) return;
    let m: unknown;
    try { m = JSON.parse(text); } catch { this.send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    const id = isObj(m) && (typeof m.id === 'string' || Number.isInteger(m.id)) ? m.id as string | number : null;
    const no = (code: number, message: string, data?: Obj) => this.send({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
    if (!isObj(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string' || ('id' in m && id === null)) {
      // An answer to a request this server never sends (an elicitation's, say) counts for nothing.
      if (isObj(m) && !('method' in m) && ('result' in m || 'error' in m)) return;
      no(-32600, 'Invalid request');
      return;
    }
    const p = isObj(m.params) ? m.params : {};
    const key = JSON.stringify(id);
    if (!('id' in m)) {
      const gone = JSON.stringify(p.requestId ?? null);
      if (m.method === 'notifications/cancelled' && this.open.has(gone)) this.cancelled.add(gone);
      return;
    }
    const meta = isObj(p._meta) ? p._meta : {};
    const ok = (result: Obj, cache = false) => this.send({ jsonrpc: '2.0', id, result: this.legacy ? result
      : { resultType: 'complete', ...result, ...(cache ? { ttlMs: 0, cacheScope: 'private' } : {}), _meta: { [`${META}serverInfo`]: this.info() } } });
    const v = meta[`${META}protocolVersion`];
    if (m.method === 'initialize' && v === undefined) {
      this.legacy = true;
      this.name(p.clientInfo);
      ok({ protocolVersion: LEGACY.includes(p.protocolVersion as string) ? p.protocolVersion : LEGACY[0], capabilities: { tools: {}, prompts: {} }, serverInfo: this.info(), instructions: await this.guide() });
      return;
    }
    if (v !== undefined) this.legacy = false;
    if (!this.legacy) {
      if (typeof v !== 'string' || !isObj(meta[`${META}clientCapabilities`])) { no(-32602, 'The request does not name the protocol version and the client capabilities in _meta.'); return; }
      if (v !== MODERN) { no(-32022, 'Unsupported protocol version', { supported: [MODERN, ...LEGACY], requested: v }); return; }
      this.name(meta[`${META}clientInfo`]);
    }
    switch (m.method) {
      case 'server/discover': if (this.legacy) break; ok({ supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {}, prompts: {} }, instructions: await this.guide() }, true); return;
      case 'ping': if (!this.legacy) break; ok({}); return;
      case 'tools/list':
        // Listed without the app too, for an assistant that starts first; not to one the app turns away.
        if (await this.app.ready() === 'NOT_ALLOWED') { no(-32603, 'Maskrom Studio did not accept this connection. Restart the assistant.'); return; }
        ok({ tools: LISTED }, true); return;
      case 'prompts/list': ok({ prompts: [{ name: PROMPT.name, title: PROMPT.title, description: PROMPT.description }] }, true); return;
      case 'prompts/get':
        if (p.name !== PROMPT.name) { no(-32602, 'There is no such prompt.'); return; }
        ok({ description: PROMPT.description, messages: [{ role: 'user', content: { type: 'text', text: PROMPT.text } }] }, true); return;
      case 'tools/call': {
        this.open.add(key);
        const known = !!tool(p.name);
        // An unknown one goes to the app too, for its log, without what came with it.
        const r = await this.app.call(known ? p.name as string : String(p.name).slice(0, 100), known ? this.fits(p.arguments) : {}, this.client);
        this.open.delete(key);
        if (this.cancelled.delete(key)) return;
        if (!known) { no(-32602, 'There is no such tool. Only the listed ones exist, and none confirms or starts a write.'); return; }
        ok(this.result(r));
        return;
      }
      default:
    }
    no(-32601, 'There is no such method.');
  }

  private info(): Obj { return { name: 'maskrom-studio', title: 'Maskrom Studio', version: this.version }; }
  private name(i: unknown) { if (isObj(i)) this.client = String((typeof i.title === 'string' && i.title) || i.name || '?').slice(0, 100); }
  /** Arguments larger than any function takes are not passed on; the app refuses the stand-in. */
  private fits(a: unknown): unknown { return a === undefined ? {} : JSON.stringify(a).length > 8192 ? { too_long: true } : a; }
  private result(r: Reply): Obj {
    const answer: Obj = r.ok ? r.result : { error: r.error };
    return { content: [{ type: 'text', text: JSON.stringify(answer) }], structuredContent: answer, ...(r.ok ? {} : { isError: true }) };
  }
}

/** The server on this process's stdin and stdout; `end` when the client closed its side. */
export function serveMcp(app: AppClient, version: string, end: () => void, lang: Lang = 'en'): void {
  const server = new McpServer(app, version, (m) => process.stdout.write(`${JSON.stringify(m)}\n`), lang);
  const utf8 = new StringDecoder('utf8');
  let rest = '', skipping = false;
  process.stdin.on('data', (b: Buffer) => {
    rest += utf8.write(b);
    for (let i = rest.indexOf('\n'); i >= 0; i = rest.indexOf('\n')) {
      const line = rest.slice(0, i);
      rest = rest.slice(i + 1);
      if (skipping) { skipping = false; continue; }
      void server.line(line);
    }
    if (rest.length > MAX_LINE) { if (!skipping) server.tooLong(); skipping = true; rest = ''; }
  });
  process.stdin.on('end', end);
  process.stdin.on('error', end);
  process.stdout.on('error', end);
}
