// An MCP client over stdio with nothing in between: it keeps every line the
// server writes, so that the checks can look at the wire and not at what a
// library made of it. Speaks the current revision (each request carries its
// version, server/discover) and the older ones (initialize).
import { spawn } from 'node:child_process';

export const MODERN = '2026-07-28';
export const LEGACY = '2025-11-25';
const P = 'io.modelcontextprotocol/';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const until = async (fn, ms, step = 50) => {
  const end = Date.now() + ms;
  for (;;) { const x = await fn(); if (x) return x; if (Date.now() >= end) return null; await sleep(step); }
};

export class Timeout extends Error {}

export class Client {
  lines = []; notes = []; bad = []; answers = []; stderr = ''; exit = null; #wait = new Map(); #rest = Buffer.alloc(0); #n = 0;

  constructor(launch, { era = 'modern', name = 'acceptance' } = {}) {
    this.era = era; this.name = name;
    this.child = spawn(launch.command, launch.args, { env: launch.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child.stdin.on('error', () => {});
    this.child.on('error', (e) => { this.stderr += String(e); this.#end({ code: -1, signal: null }); });
    this.child.stderr.on('data', (d) => { this.stderr += d; });
    // 'close', not 'exit': the last lines may still be in the pipe.
    this.child.on('close', (code, signal) => this.#end({ code, signal }));
    this.child.stdout.on('data', (d) => {
      this.#rest = Buffer.concat([this.#rest, d]);
      for (let i; (i = this.#rest.indexOf(10)) >= 0;) { const l = this.#rest.subarray(0, i).toString('utf8'); this.#rest = this.#rest.subarray(i + 1); this.#line(l); }
    });
  }

  #end(how) { if (this.exit) return; this.exit = how; if (this.#rest.length) this.bad.push(`no newline at the end: ${this.#rest.toString().slice(0, 200)}`); for (const w of this.#wait.values()) w.no(new Error(`the launcher ended (${JSON.stringify(how)}): ${this.stderr.slice(-400)}`)); this.#wait.clear(); }

  #line(text) {
    this.lines.push(text);
    let m;
    try { m = JSON.parse(text); } catch { this.bad.push(`not JSON: ${text.slice(0, 200)}`); return; }
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0') { this.bad.push(`not a JSON-RPC 2.0 message: ${text.slice(0, 200)}`); return; }
    if (typeof m.method === 'string') {
      if ('id' in m) this.bad.push(`a request from the server: ${m.method}`);
      this.notes.push({ at: this.lines.length, ...m });
      return;
    }
    if (('result' in m) === ('error' in m)) this.bad.push(`not exactly one of result and error: ${text.slice(0, 200)}`);
    if (m.error && (!Number.isInteger(m.error.code) || typeof m.error.message !== 'string')) this.bad.push(`an error without an integer code and a message: ${text.slice(0, 200)}`);
    this.answers.push({ at: this.lines.length, ...m });
    // An id that comes back as another type still ends the wait: the check on ids names it then.
    const key = this.#wait.has(JSON.stringify(m.id)) ? JSON.stringify(m.id) : [...this.#wait.keys()].find((k) => String(JSON.parse(k)) === String(m.id));
    const w = this.#wait.get(key);
    if (w) { this.#wait.delete(key); w.yes(m); }
  }

  raw(data) { this.child.stdin.write(data); }
  meta(version = MODERN) { return { [`${P}protocolVersion`]: version, [`${P}clientInfo`]: { name: this.name, version: '1.0.0' }, [`${P}clientCapabilities`]: {} }; }
  notify(method, params) { this.raw(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`); }

  /** Sends a request; the id, and the answer as a promise. */
  start(method, params = {}, { id = ++this.#n, ms = 30000, meta, progressToken, bare = false } = {}) {
    let p = params;
    if (!bare && this.era === 'modern') p = { ...params, _meta: meta ?? this.meta() };
    if (progressToken !== undefined) p = { ...p, _meta: { ...p._meta, progressToken } };
    const answer = this.waitFor(id, ms, method);
    this.raw(`${JSON.stringify({ jsonrpc: '2.0', id, method, params: p })}\n`);
    return { id, answer };
  }
  waitFor(id, ms = 30000, what = '') {
    const p = new Promise((yes, no) => {
      if (this.exit) { no(new Error(`the launcher has ended: ${this.stderr.slice(-400)}`)); return; }
      const t = setTimeout(() => { this.#wait.delete(JSON.stringify(id)); no(new Timeout(`no answer to ${what} in ${ms} ms`)); }, ms);
      this.#wait.set(JSON.stringify(id), { yes: (m) => { clearTimeout(t); yes(m); }, no: (e) => { clearTimeout(t); no(e); } });
    });
    p.catch(() => {});
    return p;
  }
  request(method, params, o) { return this.start(method, params, o).answer; }
  call(name, args = {}, o) { return this.request('tools/call', { name, arguments: args }, o); }
  async hello(version = LEGACY) {
    if (this.era === 'modern') return this.request('server/discover');
    const r = await this.request('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: this.name, version: '1.0.0' } });
    if (r.result) this.notify('notifications/initialized');
    return r;
  }
  async tools() {
    const all = []; let cursor;
    for (let i = 0; i < 50; i++) {
      const r = await this.request('tools/list', cursor === undefined ? {} : { cursor });
      if (!r.result) throw new Error(`tools/list: ${JSON.stringify(r.error)}`);
      all.push(...r.result.tools);
      cursor = r.result.nextCursor;
      if (cursor === undefined) return all;
    }
    throw new Error('tools/list never ends');
  }
  /** Closes stdin; how the launcher ended, or null if it did not. */
  async close(ms = 5000) { this.child.stdin.end(); const r = await until(() => this.exit, ms); if (!r) this.child.kill('SIGKILL'); return r; }
  kill() { this.child.kill('SIGKILL'); }
}
