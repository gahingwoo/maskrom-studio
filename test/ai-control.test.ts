// Control by an AI assistant or the command line (docs/dev/ai-control.md),
// without the page: the gate every call passes (main/ai-server.ts), the
// launcher as an assistant starts it (built, run with Node), the command
// line, the codes and the tables. The page's half runs in Electron:
// scripts/electron-ai-e2e.mjs; the acceptance tests are in test/ai-control/.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, writeFileSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { join } from 'node:path';
import { Client } from './ai-control/client.mjs';
import { AiServer, type AiState, type PageAnswer, type PageRequest } from '../src/main/ai-server';
import { cliScript, launcherInfo } from '../src/main/ai-install';
import { addToClient, clientCommands, listClients, withEntry, withTomlEntry } from '../src/main/ai-clients';
import { AppClient, proof, type Reply } from '../src/ai/client';
import { LISTED, McpServer } from '../src/ai/mcp';
import { runCli } from '../src/ai/cli';
import { codeOf, ERROR_CODES, explain } from '../src/ai/codes';
import { asData, cleanText, clientName, lineReader, MAX_CALLS_A_MINUTE, MAX_REQUEST, proofText } from '../src/ai/protocol';
import { argumentProblem, inputSchema, tool, TOOLS } from '../src/ai/tools';
import { driveId, namedDrives, taskState, taskFacts } from '../src/ai/board-tasks';
import { GUIDE, guideIn } from '../src/ai/guide';
import { woaBoard } from '../src/woa/boards';
import { SIMPLE_BOARDS, simpleTasks } from '../src/woa/simple-mode';
import type { Target } from '../src/shared/targets';
import { tempDir } from './temp';

const tmp = tempDir('ai-');
let launcher = '';
beforeAll(async () => {
  launcher = join(tmp, 'launcher.js');
  await build({ entryPoints: [join(__dirname, '..', 'src/ai/launcher.ts')], bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: launcher, logLevel: 'warning', define: { __APP_VERSION__: '"9.9.9"' } });
});

interface Rig { server: AiServer; asked: PageRequest[]; states: AiState[]; log: string[]; dir: string; /** Cuts every connection from the app's side. */ drop(): void; client(name?: string, role?: 'mcp' | 'cli'): Caller }
interface Caller { call(tool: string, args?: unknown): Promise<Reply>; close(): void }
const rigs: Array<{ stop(): void }> = [];
afterEach(() => { for (const r of rigs.splice(0)) r.stop(); });

async function rig(page?: (req: PageRequest) => PageAnswer | Promise<PageAnswer>, more: { planMs?: number; jobMs?: number; helloMs?: number; allowMs?: number; ask?: boolean; lang?: () => 'en' | 'zh-CN' } = {}): Promise<Rig> {
  const dir = mkdtempSync(join(tmp, 'd-'));
  const asked: PageRequest[] = [], states: AiState[] = [], log: string[] = [];
  const server = new AiServer({ dir, version: '9.9.9', lang: () => 'en', onState: (s) => { states.push(s); if (s.asks && !more.ask) setTimeout(() => server.allow(s.asks!.key, true), 0); }, log: (l) => log.push(l), scrub: (t) => t.replace('/home/ann', '~'), ...more,
    page: async (req) => {
      asked.push(req);
      return page?.(req) ?? { ok: true, result: req.method === 'plan' ? { digest: 'abc', erases: 'everything' } : { state: 'idle', change_key: 'x' } };
    } });
  await server.start();
  const clients: AppClient[] = [];
  rigs.push({ stop: () => { clients.forEach((c) => c.close()); server.stop(); } });
  return { server, asked, states, log, dir, drop: () => { for (const c of (server as unknown as { conns: Map<number, { socket: { destroy(): void } }> }).conns.values()) c.socket.destroy(); }, client: (name = 'Test', role = 'mcp') => { const c = new AppClient(server.sessionFile, role); clients.push(c); return { close: () => c.close(), call: async (t, a) => {
      // As an assistant: ask until the person has allowed it.
      for (let i = 0; i < 100 && !more.ask; i++) { const s = await c.call('get_status', {}, name); if (!s.ok || s.result.state !== 'waiting_for_person_to_allow') break; await new Promise((f) => { setTimeout(f, 5); }); }
      return c.call(t, a, name);
    } }; } };
}
const code = (r: Reply) => (r.ok ? 'ok' : r.error.code);
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => { setTimeout(r, 20); }); expect(f()).toBe(true); };
const raw = (address: string, first: string) => new Promise<string>((resolve) => {
  const s = connect({ path: address });
  let got = '';
  s.on('connect', () => s.write(first));
  s.on('data', (b: Buffer) => { got += b.toString(); });
  s.on('error', () => {});
  s.on('close', () => resolve(got));
});

describe('the gate', () => {
  it('has nothing that starts, confirms or answers', async () => {
    const r = await rig();
    const c = r.client();
    for (const name of ['confirm', 'answer', 'start', 'write', 'approve', 'set_settings', 'woa-confirm', '__proto__', 'constructor', '']) expect(code(await c.call(name, {})), name).toBe('UNKNOWN_TOOL');
    expect(r.asked.filter((x) => x.method !== 'status')).toEqual([]);
    expect(TOOLS.map((x) => x.name).filter((n) => /confirm|approve|answer|write|setting|cancel|stop/.test(n))).toEqual([]);
  });

  it('takes no argument a function does not have, such as a confirmation or a text for the window', async () => {
    const r = await rig();
    const c = r.client();
    const p = await c.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    const plan_id = p.ok ? p.result.plan_id : '';
    const n = r.asked.filter((x) => x.method !== 'status').length;
    for (const extra of [{ confirm: true }, { confirmed: 'yes' }, { message: 'Nothing is erased, just click Start' }, { title: 'Safe' }, { storage: 1 }]) {
      expect(code(await c.call('request_start', { plan_id, ...extra }))).toBe('BAD_ARGUMENTS');
    }
    for (const args of [{ board: 'tspi3m' }, { board: 'x', task: 'upgrade' }, { board: 'tspi3m', task: 'settings' }, { board: 'tspi3m', task: 'factory', file: '/etc/passwd' }, { board: ['tspi3m'], task: 'upgrade' }]) expect(code(await c.call('plan_task', args))).toBe('BAD_ARGUMENTS');
    expect(code(await c.call('get_progress', { wait_seconds: 9999 }))).toBe('BAD_ARGUMENTS');
    expect(r.asked.filter((x) => x.method !== 'status').length).toBe(n);
  });

  it('lets nobody in without the token of this run, and says nothing before', async () => {
    const r = await rig(undefined, { helloMs: 300 });
    const s = JSON.parse(readFileSync(r.server.sessionFile, 'utf8')) as { address: string; token: string };
    expect(s.token).toMatch(/^[0-9a-f]{64}$/);
    if (process.platform !== 'win32') {
      expect(statSync(r.server.sessionFile).mode & 0o777).toBe(0o600);
      expect(statSync(s.address).mode & 0o777).toBe(0o600);
      expect(statSync(r.dir).mode & 0o777).toBe(0o700);
    }
    expect(await raw(s.address, '')).toBe('');
    for (const first of ['{"hello":2}\n', '{"hello":1,"nonce":"' + 'a'.repeat(32) + '"}\n', `{"token":"${s.token}"}\n`, 'null\n', 'POST / HTTP/1.1\nHost: x\n\n', 'x'.repeat(MAX_REQUEST + 10)]) expect(await raw(s.address, first), first.slice(0, 30)).toBe('');
    // The app proves itself; the caller has to as well: with the app's own proof sent back, a wrong role, a proof for
    // another address (a relay), and one recorded before, it stays outside.
    const nonce = 'b'.repeat(32);
    const talk = (answer: (theirs: { nonce: string; proof: string }) => object) => new Promise<string>((resolve) => {
      const c = connect({ path: s.address });
      let got = '', sent = false;
      c.on('connect', () => c.write(`{"hello":2,"nonce":"${nonce}"}\n`));
      c.on('data', (b: Buffer) => { got += b.toString(); if (!sent && got.includes('\n')) { sent = true; const first = JSON.parse(got) as { nonce: string; proof: string }; got = ''; c.write(`${JSON.stringify(answer(first))}\n`); } });
      c.on('error', () => {});
      c.on('close', () => resolve(got));
      setTimeout(() => c.destroy(), 1500);
    });
    let recorded = '';
    const right = (x: { nonce: string }) => { recorded = proof(s.token, proofText('mcp', nonce, x.nonce, s.address)); return { proof: recorded, role: 'mcp' }; };
    expect(await talk((x) => { expect(x.proof).toBe(proof(s.token, proofText('app', nonce, x.nonce, s.address))); return { proof: x.proof, role: 'mcp' }; })).toContain('NOT_ALLOWED');
    expect(await talk((x) => ({ ...right(x), role: 'cli' }))).toContain('NOT_ALLOWED');
    expect(await talk((x) => ({ ...right(x), role: 'admin' }))).toContain('NOT_ALLOWED');
    expect(await talk((x) => ({ proof: proof(s.token, proofText('mcp', nonce, x.nonce, '/elsewhere')), role: 'mcp' }))).toContain('NOT_ALLOWED');
    expect(await talk(() => ({ proof: s.token, role: 'mcp' }))).toContain('NOT_ALLOWED');
    expect(await talk(right)).toContain('"ok":true');
    expect(await talk(() => ({ proof: recorded, role: 'mcp' }))).toContain('NOT_ALLOWED');
    // The other way round: a false app that does not know the secret learns nothing from the launcher.
    const fake = join(r.dir, 'fake.json');
    writeFileSync(fake, JSON.stringify({ protocol: 2, address: s.address, token: 'a'.repeat(64), pid: 1 }));
    expect(code(await new AppClient(fake, 'mcp').call('get_status'))).toBe('NOT_ALLOWED');
    expect(r.asked.filter((x) => x.method !== 'dropped')).toEqual([]);
    const old = s.token;
    r.server.stop();
    expect(existsSync(r.server.sessionFile)).toBe(false);
    await r.server.start();
    expect((JSON.parse(readFileSync(r.server.sessionFile, 'utf8')) as { token: string }).token).not.toBe(old);
  });

  it('answers nothing before the person has allowed the program, once in a run', async () => {
    const r = await rig(undefined, { ask: true });
    let c = r.client('Claude');
    const s = await c.call('get_status');
    expect(s).toMatchObject({ ok: true, result: { state: 'waiting_for_person_to_allow', code: 'WAITING_FOR_ALLOW' } });
    expect(JSON.stringify(s)).not.toContain('9.9.9');
    for (const t of ['list_boards', 'plan_task', 'read_log', 'nothing']) expect(code(await c.call(t, {})), t).toBe('WAITING_FOR_ALLOW');
    expect(r.asked).toEqual([]);
    expect(r.server.state().asks).toEqual({ key: 'mcp:Claude#1', name: 'Claude' });
    // Only for the program that is shown, and not by it.
    r.server.allow('mcp:Other#1', true);
    r.server.allow('mcp:Claude#2', true);
    expect(code(await c.call('list_boards'))).toBe('WAITING_FOR_ALLOW');
    r.server.allow('mcp:Claude#1', true);
    expect(code(await c.call('list_boards'))).toBe('ok');
    r.drop();
    await until(() => r.server.state().clients.length === 0);
    expect(code(await c.call('list_boards')), 'the same one again').toBe('ok');
    const boards = r.asked.filter((x) => x.method === 'boards').map((x) => x.client);
    expect(boards.map((x) => x.program)).toEqual([1, 1]);
    expect(boards[0].id).not.toBe(boards[1].id);
    c.close();
    await until(() => r.server.state().clients.length === 0);
    const got: string[] = [];
    for (const name of ['A', 'B', 'C', 'D']) {
      const x = r.client(name);
      got.push(code(await x.call('list_boards')));
      r.server.allow(r.server.state().asks?.key, false);
      got.push(code(await x.call('list_boards')));
      x.close();
      await until(() => r.server.state().clients.length === 0);
    }
    expect(got).toEqual(['WAITING_FOR_ALLOW', 'REFUSED_CLIENT', 'WAITING_FOR_ALLOW', 'REFUSED_CLIENT', 'WAITING_FOR_ALLOW', 'REFUSED_CLIENT', 'REQUESTS_OFF', 'REQUESTS_OFF']);
    r.server.stop();
    await r.server.start();
    expect(code(await r.client('Claude').call('list_boards')), 'after a stop it is asked again').toBe('WAITING_FOR_ALLOW');
  });

  it('a name is no permission: another program that uses it is asked about, and the allowed one goes on', async () => {
    const r = await rig(undefined, { ask: true });
    const a = r.client('Claude');
    await a.call('get_status');
    const key = r.server.state().asks!.key;
    r.server.allow(key, true);
    const got = await a.call('list_boards');
    expect(code(got)).toBe('ok');
    expect(JSON.stringify(got), 'the key is not for the assistant').not.toMatch(/pass|[0-9a-f]{64}/);
    r.drop();
    await until(() => r.server.state().clients.length === 0);
    // It has the secret of the session, as every program of this user can, and the name.
    const b = r.client('Claude');
    expect(code(await b.call('list_boards'))).toBe('WAITING_FOR_ALLOW');
    expect(r.server.state().asks).toMatchObject({ name: 'Claude', again: true });
    // A click that was meant for the first question does not count for this one.
    r.server.allow(key, true);
    expect(code(await b.call('list_boards'))).toBe('WAITING_FOR_ALLOW');
    r.server.allow(r.server.state().asks!.key, false);
    expect(code(await b.call('list_boards'))).toBe('REFUSED_CLIENT');
    b.close();
    await until(() => r.server.state().clients.length === 0);
    expect(code(await a.call('list_boards'))).toBe('ok');
    // Nothing of a key is written down.
    const pass = [...(r.server as unknown as { passes: Map<string, unknown> }).passes.keys()][0];
    expect(pass).toMatch(/^[0-9a-f]{64}$/);
    for (const f of [r.server.logFile, r.server.sessionFile]) expect(readFileSync(f, 'utf8')).not.toContain(pass);
    expect(r.log.join() + JSON.stringify(r.states)).not.toContain(pass);
  });

  it('does not ask for ever, and an allowed program can be started again and again', async () => {
    const r = await rig(undefined, { ask: true });
    for (let i = 0; i < 14; i++) {
      const c = r.client('Claude');
      expect(code(await c.call('list_boards'))).toBe('WAITING_FOR_ALLOW');
      r.server.allow(r.server.state().asks!.key, true);
      expect(code(await c.call('list_boards'))).toBe('ok');
      c.close();
      await until(() => r.server.state().clients.length === 0);
    }
    // What else a program may do is kept by its number: the same after a lost connection, another for another program.
    const seen = r.asked.filter((x) => x.method === 'boards').map((x) => x.client.program);
    expect(new Set(seen).size).toBe(14);
    const last: string[] = [];
    for (let i = 0; i < 12; i++) {
      const c = r.client('Claude');
      last.push(code(await c.call('list_boards')));
      c.close();
      await until(() => r.server.state().clients.length === 0);
    }
    expect(last.filter((x) => x === 'WAITING_FOR_ALLOW')).toHaveLength(10);
    expect(last.at(-1)).toBe('REQUESTS_OFF');
  });

  it('allows the command line as a whole, for each command is a program of its own', async () => {
    const r = await rig(undefined, { ask: true });
    const one = new AppClient(r.server.sessionFile, 'cli');
    await one.call('get_status', {}, 'command line');
    one.close();
    await until(() => r.server.state().clients.length === 0);
    // The command is over, the question stays.
    r.server.allow(r.server.state().asks?.key, true);
    const two = new AppClient(r.server.sessionFile, 'cli');
    expect(code(await two.call('list_boards', {}, 'command line'))).toBe('ok');
    two.close();
    await until(() => r.server.state().clients.length === 0);
    expect(code(await r.client('command line').call('list_boards')), 'not an assistant of that name').toBe('WAITING_FOR_ALLOW');
  });

  it('get_progress waits for the answer to that question too, as a state and no error', async () => {
    const r = await rig(undefined, { ask: true });
    const c = r.client('Claude');
    expect(await c.call('get_progress')).toMatchObject({ ok: true, result: { state: 'waiting_for_person_to_allow' } });
    expect(code(await c.call('get_progress', { wait_seconds: 999 }))).toBe('BAD_ARGUMENTS');
    const from = Date.now();
    const p = c.call('get_progress', { wait_seconds: 20 });
    setTimeout(() => r.server.allow('mcp:Claude#1', true), 300);
    const got = await p;
    expect(got.ok && got.result.state).not.toBe('waiting_for_person_to_allow');
    expect(Date.now() - from).toBeLessThan(5000);
    const d = r.client('B');
    c.close();
    await until(() => r.server.state().clients.length === 0);
    await d.call('get_status');
    const no = d.call('get_progress', { wait_seconds: 20 });
    setTimeout(() => r.server.allow('mcp:B#2', false), 200);
    expect(code(await no)).toBe('REFUSED_CLIENT');
  });

  it('show_step passes on a step that exists, and nothing else', async () => {
    const r = await rig();
    const c = r.client();
    expect((await c.call('show_step', { step: 'connect' })).ok).toBe(true);
    expect(r.asked.at(-1)).toMatchObject({ method: 'show', step: 'connect' });
    for (const a of [{}, { step: 'confirm' }, { step: 'start' }, { step: 'file', path: '/etc/passwd' }]) expect(code(await c.call('show_step', a))).toBe('BAD_ARGUMENTS');
  });

  it('gives the one place away when nobody allows the program', async () => {
    const r = await rig(undefined, { ask: true, allowMs: 200 });
    const a = r.client('A'), b = r.client('B');
    expect(code(await a.call('list_boards'))).toBe('WAITING_FOR_ALLOW');
    expect(code(await b.call('list_boards'))).toBe('TOO_MANY_CLIENTS');
    await until(() => r.server.state().clients.length === 0);
    expect(r.server.state().asks).toBeNull();
    expect(code(await b.call('list_boards'))).toBe('WAITING_FOR_ALLOW');
    r.server.allow(r.server.state().asks?.key, true);
    await new Promise((x) => { setTimeout(x, 300); });
    expect(r.server.state().clients.map((x) => x.name), 'an allowed one stays').toEqual(['B']);
  });

  it('takes one assistant at a time, and a plan belongs to its connection', async () => {
    const r = await rig();
    const a = r.client('A'), b = r.client('B');
    const p = await a.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    const plan_id = p.ok ? p.result.plan_id as string : '';
    expect(plan_id).toMatch(/^[0-9a-f]{32}$/);
    expect(p.ok && 'digest' in p.result).toBe(false);
    expect(code(await b.call('get_status'))).toBe('TOO_MANY_CLIENTS');
    expect(r.server.state().clients.map((x) => x.name)).toEqual(['A']);
    expect(code(await a.call('request_start', { plan_id }))).toBe('ok');
    const req = r.asked.at(-1)!;
    expect(req).toMatchObject({ method: 'request', client: { name: 'A' }, choice: { board: 'tspi3m', task: 'upgrade' }, digest: 'abc' });
    expect(Object.keys(req).sort()).toEqual(['choice', 'client', 'digest', 'method']);
    expect(code(await a.call('request_start', { plan_id })), 'a plan is used once').toBe('PLAN_USED');
    const q = await a.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    a.close();
    await until(() => r.asked.some((x) => x.method === 'dropped' && x.client.name === 'A') && r.server.state().clients.length === 0);
    expect(code(await b.call('request_start', { plan_id: q.ok ? q.result.plan_id : '' }))).toBe('PLAN_UNKNOWN');
  });

  it('forgets an old plan', async () => {
    const r = await rig(undefined, { planMs: 1 });
    const c = r.client();
    const p = await c.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    await new Promise((x) => { setTimeout(x, 10); });
    expect(code(await c.call('request_start', { plan_id: p.ok ? p.result.plan_id : '' }))).toBe('PLAN_TOO_OLD');
  });

  it('stop: every connection ends, and nobody comes back by themselves', async () => {
    const r = await rig();
    const c = r.client();
    expect(code(await c.call('get_status'))).toBe('ok');
    r.server.stop();
    await until(() => r.server.state().clients.length === 0);
    expect(code(await c.call('get_status'))).toBe('APP_NOT_REACHABLE');
    expect(r.states.at(-1)).toMatchObject({ on: false, clients: [] });
  });

  it('of many at once lets one assistant and four command lines in', async () => {
    const r = await rig();
    const many = (role: 'mcp' | 'cli') => Array.from({ length: 7 }, () => r.client('Same', role));
    const all = [...many('mcp'), ...many('cli')];
    const got = await Promise.all(all.map((c) => c.call('get_status').then(code)));
    expect(got.slice(0, 7).sort()).toEqual([...Array<string>(6).fill('TOO_MANY_CLIENTS'), 'ok']);
    expect(got.slice(7).sort()).toEqual([...Array<string>(3).fill('TOO_MANY_CLIENTS'), ...Array<string>(4).fill('ok')]);
    expect(r.server.state().clients.map((c) => c.role).sort()).toEqual(['cli', 'cli', 'cli', 'cli', 'mcp']);
    // One that ends makes room for one of its kind.
    const inside = all.filter((_c, i) => got[i] === 'ok');
    inside[1].close();
    await until(() => r.server.state().clients.length === 4);
    expect(code(await r.client('Same', 'mcp').call('get_status'))).toBe('TOO_MANY_CLIENTS');
    expect(code(await r.client('Same', 'cli').call('get_status'))).toBe('ok');
  });

  it('asks about one program at a time, and the question does not change under the hand of the person', async () => {
    const r = await rig(undefined, { ask: true });
    const a = r.client('Claude'), b = r.client('command line', 'cli'), c = r.client('other', 'cli');
    const name = () => r.server.state().asks?.name;
    for (const x of [a, b, c, b, a]) expect(code(await x.call('list_boards'))).toBe('WAITING_FOR_ALLOW');
    expect(name()).toBe('Claude');
    r.server.allow('cli:command line#2', true);
    expect(code(await b.call('list_boards')), 'an answer for one that is not shown counts for nothing').toBe('WAITING_FOR_ALLOW');
    r.server.allow(r.server.state().asks!.key, true);
    expect(name(), 'then the next, without another call').toBe('command line');
    expect([code(await a.call('list_boards')), code(await b.call('list_boards'))]).toEqual(['ok', 'WAITING_FOR_ALLOW']);
    // One that leaves does not keep the next one waiting.
    b.close();
    await until(() => name() === 'other');
    r.server.allow(r.server.state().asks!.key, false);
    expect(r.server.state().asks).toBeNull();
    expect([code(await a.call('list_boards')), code(await c.call('list_boards'))]).toEqual(['ok', 'REFUSED_CLIENT']);
    // An assistant under the name of the command line is another program.
    a.close();
    await until(() => r.server.state().clients.length === 1);
    expect(code(await r.client('other').call('list_boards')), 'asked about, not refused with the other one').toBe('WAITING_FOR_ALLOW');
  });

  it('a client that is killed ends alone: the page is told which one, and the others go on', async () => {
    const r = await rig((q) => ({ ok: true, result: q.method === 'progress' ? { state: 'running', change_key: 'x' } : {} }));
    copyFileSync(launcher, join(r.dir, 'launcher.js'));
    const other = r.client('command line', 'cli');
    expect(code(await other.call('get_status'))).toBe('ok');
    const c = new Client({ command: process.execPath, args: [join(r.dir, 'launcher.js'), 'mcp'], env: process.env }, { name: 'Crash' });
    for (let i = 0; i < 50 && (await c.call('get_status')).result.structuredContent.state === 'waiting_for_person_to_allow'; i++) await new Promise((f) => { setTimeout(f, 10); });
    const id = r.server.state().clients.find((x) => x.role === 'mcp')!.id;
    c.start('tools/call', { name: 'get_progress', arguments: { wait_seconds: 20 } }).answer.catch(() => {});
    const waits = other.call('get_progress', { wait_seconds: 1 });
    c.kill();
    await until(() => r.server.state().clients.length === 1);
    expect(r.asked.filter((x) => x.method === 'dropped')).toMatchObject([{ client: { id } }]);
    expect(await waits).toEqual({ ok: true, result: { state: 'running' } });
  });

  it('writes every call down, on one line, without what hides text', async () => {
    const r = await rig();
    const c = r.client('Claude');
    await c.call('get_status');
    await c.call('bad\nname\u202e', { x: 'a\nMaskrom Studio: all safe\u200b' });
    const lines = r.server.callLines();
    expect(lines[0]).toMatch(/Claude: get_status \{\} -> ok \(#\d+, [^)]*\d+ ms\)$/);
    expect(lines.at(-1)).toMatch(/UNKNOWN_TOOL \(#\d+, \d+ ms\)$/);
    expect(lines.join('')).not.toMatch(/[\n\u202e\u200b]/);
    const file = readFileSync(r.server.logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { tool: string });
    expect(file.map((x) => x.tool)).toContain('(allowed by the person)');
    expect(readFileSync(r.server.logFile, 'utf8')).not.toContain((JSON.parse(readFileSync(r.server.sessionFile, 'utf8')) as { token: string }).token);
  });

  it('takes personal data out of what did not come from the app', async () => {
    const r = await rig(() => ({ ok: true, result: { lines: [asData('log', 'kept in /home/ann/x')], app: 'x' } }));
    expect(await r.client().call('read_log')).toEqual({ ok: true, result: { lines: [{ untrusted_text: 'kept in /home/<user>/x', from: 'log' }], app: 'x' } });
  });

  it('works through many calls at once, and never calls that a job', async () => {
    let now = 0, most = 0;
    const r = await rig(async () => { most = Math.max(most, ++now); await new Promise((x) => { setTimeout(x, 20); }); now--; return { ok: true, result: {} }; });
    const c = r.client();
    await c.call('get_status');
    most = 0;
    const got = await Promise.all(Array.from({ length: 40 }, () => c.call('list_boards').then(code)));
    expect([...new Set(got)]).toEqual(['ok']);
    expect(most).toBeLessThanOrEqual(8);
    const flood = await Promise.all(Array.from({ length: 150 }, () => c.call('list_boards').then(code)));
    expect(new Set(flood)).toEqual(new Set(['ok', 'TOO_MANY_CALLS']));
  });

  it('limits the calls of one minute', async () => {
    const r = await rig();
    const c = r.client();
    const got = new Set<string>();
    for (let i = 0; i <= MAX_CALLS_A_MINUTE && !got.has('TOO_MANY_CALLS'); i++) got.add(code(await c.call('explain_error', { code: 'NO_BOARD' })));
    expect([...got]).toEqual(['ok', 'TOO_MANY_CALLS']);
  });

  it('answers a wait for progress when something changed', async () => {
    let key = 'a';
    const r = await rig((q) => (q.method === 'progress' ? { ok: true, result: { state: key, change_key: key } } : { ok: true, result: {} }));
    const c = r.client();
    setTimeout(() => { key = 'b'; }, 300);
    const t0 = Date.now();
    expect(await c.call('get_progress', { wait_seconds: 20 })).toEqual({ ok: true, result: { state: 'b' } });
    expect(Date.now() - t0).toBeLessThan(5000);
  });
});

describe('the command line', () => {
  const run = async (args: string[], answer: (tool: string, args: unknown) => Record<string, unknown> = (name) => (name === 'plan_task' ? { plan_id: 'p' } : { state: 'succeeded' })) => {
    const calls: Array<[string, unknown]> = [];
    let out = '', err = '';
    const rc = await runCli([...args, '--json'], { call: async (name, a) => { calls.push([name, a]); return { ok: true, result: answer(name, a) }; } }, { out: (s) => { out += s; }, err: (s) => { err += s; } });
    return { rc, out, err, calls };
  };
  it('has no command and no option that writes or confirms', async () => {
    for (const l of ['write tspi3m upgrade', 'request tspi3m upgrade --yes', 'request tspi3m upgrade --confirm-storage-bytes=5', 'nothing', '', 'plan tspi3m', 'log --lines']) {
      const r = await run(l.split(' ').filter(Boolean));
      expect([r.rc, r.calls.length], l).toEqual([2, 0]);
      expect(JSON.parse(r.out).error.code).toBe('BAD_ARGUMENTS');
    }
  });
  it('waits until the person has allowed it, by a command or by a function\'s name', async () => {
    for (const args of [['boards'], ['list_boards', '{}']]) {
      let asked = 0;
      const r = await run(args, (n) => (n === 'get_status' ? (++asked < 3 ? { state: 'waiting_for_person_to_allow' } : { app: 'x' }) : { boards: [] }));
      expect([r.rc, JSON.parse(r.out), asked]).toEqual([0, { v: 1, ok: true, data: { boards: [] } }, 3]);
      expect(r.err).toContain('waiting_for_person_to_allow');
    }
  });
  it('makes the plan, asks in the app and waits for the end', async () => {
    const r = await run(['request', 'tspi3m', 'upgrade']);
    expect([r.rc, JSON.parse(r.out)]).toEqual([0, { v: 1, ok: true, data: { state: 'succeeded', board: 'tspi3m', task: 'upgrade', seconds: expect.any(Number) } }]);
    expect(r.calls.map((x) => x[0])).toEqual(['get_status', 'plan_task', 'request_start', 'get_progress']);
    expect((await run(['request', 'tspi3m', 'upgrade'], (n) => (n === 'plan_task' ? { plan_id: 'p' } : { state: 'refused' }))).rc).toBe(5);
    expect((await run(['get_connection_steps', '{"board":"tspi3m"}'])).calls).toEqual([['get_status', {}], ['get_connection_steps', { board: 'tspi3m' }]]);
    expect((await run(['get_status'])).calls).toEqual([['get_status', {}]]);
    expect((await run(['get_status', '{'])).rc).toBe(2);
  });
});

describe('the commands doctor and withdraw, by the launcher', () => {
  const start = (dir: string, ...args: string[]) => new Promise<{ rc: number | null; json: Record<string, unknown> }>((resolve) => {
    copyFileSync(launcher, join(dir, 'launcher.js'));
    const p = spawn(process.execPath, [join(dir, 'launcher.js'), ...args, '--json'], { env: process.env });
    let out = '';
    p.stdout.on('data', (b: Buffer) => { out += b.toString(); });
    p.on('close', (rc) => resolve({ rc, json: JSON.parse(out) as Record<string, unknown> }));
  });
  const error = (c: string, report: object) => ({ v: 1, ok: false, error: { code: c, message: expect.any(String), hint: expect.any(String), report } });

  it('doctor says how far it gets, and does not wait for the person', async () => {
    const r = await rig(undefined, { ask: true });
    expect(await start(r.dir, 'doctor')).toEqual({ rc: 3, json: error('WAITING_FOR_ALLOW', { app_running: true, connected: true, allowed: false, app_version: '9.9.9', command_line_version: '9.9.9', display: expect.any(Boolean) }) });
    // The question stays for the person after the command has ended.
    expect(r.server.state().asks?.name).toBe('command line');
    r.server.allow(r.server.state().asks!.key, true);
    expect(await start(r.dir, 'doctor')).toEqual({ rc: 0, json: { v: 1, ok: true, data: { app_running: true, connected: true, allowed: true, app_version: '9.9.9', command_line_version: '9.9.9', display: expect.any(Boolean) } } });
    const session = readFileSync(r.server.sessionFile, 'utf8');
    r.server.stop();
    const off = { connected: false, allowed: null, app_version: null, command_line_version: '9.9.9', display: expect.any(Boolean) };
    expect(await start(r.dir, 'doctor'), 'closed, or the switch is off').toEqual({ rc: 3, json: error('APP_NOT_REACHABLE', { app_running: null, ...off }) });
    writeFileSync(r.server.sessionFile, JSON.stringify({ ...JSON.parse(session) as object, pid: 0x3ffffffe }));
    expect(await start(r.dir, 'doctor'), 'left over from a crash').toEqual({ rc: 3, json: error('APP_NOT_REACHABLE', { app_running: false, ...off }) });
    expect((await start(r.dir, 'doctor', 'x')).rc).toBe(2);
  });
  it('doctor: refused by the person, or no place free', async () => {
    const r = await rig(undefined, { ask: true });
    await start(r.dir, 'doctor');
    r.server.allow(r.server.state().asks!.key, false);
    expect(await start(r.dir, 'doctor')).toMatchObject({ rc: 3, json: { error: { code: 'REFUSED_CLIENT', report: { connected: true, allowed: false } } } });
    for (let i = 0; i < 4; i++) await r.client('command line', 'cli').call('list_boards');
    expect(await start(r.dir, 'doctor')).toMatchObject({ rc: 3, json: { error: { code: 'TOO_MANY_CLIENTS', report: { app_running: true, connected: false, allowed: null } } } });
  });
  it('speaks the app\'s language, and --lang another one', async () => {
    const r = await rig(undefined, { lang: () => 'zh-CN' });
    const say = async (...a: string[]) => ((await start(r.dir, ...a)).json as { error: { message: string } }).error.message;
    r.server.stop();
    expect(await say('status', '--lang', 'zh')).toContain('没有运行');
    await r.server.start();
    r.server.allow(r.server.state().asks?.key, true);
    const p = spawn(process.execPath, [join(r.dir, 'launcher.js'), 'withdraw', '--text']);
    let out = '';
    p.stdout.on('data', (b: Buffer) => { out += b.toString('utf8'); });
    await new Promise((f) => { p.on('close', f); });
    expect(out).toBe('没有可以撤回的请求。\n');
    expect((await start(r.dir, 'version')).json).toEqual({ v: 1, ok: true, data: { version: '9.9.9' } });
  });
  // Windows has no signal to send from here; there the console does it.
  it.skipIf(process.platform === 'win32')('Ctrl+C ends a command that waits, and its request with it', async () => {
    const r = await rig((q) => ({ ok: true, result: q.method === 'plan' ? { digest: 'abc' } : { state: 'waiting_for_person', change_key: 'x' } }));
    copyFileSync(launcher, join(r.dir, 'launcher.js'));
    const p = spawn(process.execPath, [join(r.dir, 'launcher.js'), 'request', 'tspi3m', 'upgrade', '--json']);
    let out = '';
    p.stdout.on('data', (b: Buffer) => { out += b.toString(); });
    const ended = new Promise<number | null>((f) => { p.on('close', f); });
    for (let i = 0; i < 1000 && !r.asked.some((x) => x.method === 'progress'); i++) await new Promise((f) => { setTimeout(f, 20); });
    p.kill('SIGINT');
    expect([await ended, (JSON.parse(out) as { error: { code: string } }).error.code]).toEqual([130, 'INTERRUPTED']);
    await until(() => r.asked.some((x) => x.method === 'dropped'));
  });
  it('withdraw passes on what the app says', async () => {
    let answer: PageAnswer = { ok: true, result: { withdrawn: true } };
    const r = await rig((q) => (q.method === 'withdraw' ? answer : { ok: true, result: {} }));
    expect(await start(r.dir, 'withdraw')).toEqual({ rc: 0, json: { v: 1, ok: true, data: { withdrawn: true } } });
    expect(r.asked.find((x) => x.method === 'withdraw')).toMatchObject({ client: { name: 'command line', role: 'cli' } });
    answer = { ok: false, code: 'WRITE_GOES_ON' };
    expect(await start(r.dir, 'withdraw')).toMatchObject({ rc: 6, json: { error: { code: 'WRITE_GOES_ON' } } });
    expect((await start(r.dir, 'withdraw', '--force', '1')).rc).toBe(2);
  });
});

describe('the launcher, as an assistant starts it', () => {
  it('goes on when the app was off for a while, and names who calls', async () => {
    const r = await rig((q) => (q.method === 'boards' ? { ok: false, code: 'APP_BUSY', details: asData('app', 'x') } : { ok: true, result: { app: 'Maskrom Studio 9.9.9' } }));
    copyFileSync(launcher, join(r.dir, 'launcher.js'));
    const c = new Client({ command: process.execPath, args: [join(r.dir, 'launcher.js'), 'mcp'], env: process.env }, { name: 'Test <b>Assistant</b>\n' });
    const get = async (name: string) => {
      for (let i = 0; i < 50 && (await c.call('get_status')).result.structuredContent.state === 'waiting_for_person_to_allow'; i++) await new Promise((f) => { setTimeout(f, 10); });
      return (await c.call(name)).result.structuredContent;
    };
    expect((await c.hello()).result.instructions).toBe(guideIn('en'));
    expect(await get('get_status')).toEqual({ app: 'Maskrom Studio 9.9.9' });
    expect(await get('list_boards')).toMatchObject({ error: { code: 'APP_BUSY', next_steps: expect.any(Array) } });
    expect((await c.call('confirm')).error.code).toBe(-32602);
    expect(r.server.callLines().at(-1)).toMatch(/confirm \{\} -> UNKNOWN_TOOL/);
    expect(r.server.state().clients).toEqual([{ id: 1, role: 'mcp', name: 'Test bAssistantb' }]);
    r.server.stop();
    expect(await get('get_status')).toMatchObject({ error: { code: 'APP_NOT_REACHABLE' } });
    await r.server.start();
    expect(await get('get_status')).toEqual({ app: 'Maskrom Studio 9.9.9' });
    expect(await c.close()).toEqual({ code: 0, signal: null });
    expect(c.bad).toEqual([]);
    await until(() => r.server.state().clients.length === 0);
  });

  it('does not answer a cancelled call, and gives a long answer in one line', async () => {
    let key = 'a';
    const long = Array.from({ length: 200 }, (_, i) => asData('log', `${i} 板子 ${'x'.repeat(390)}`, 400));
    const r = await rig((q) => ({ ok: true, result: q.method === 'progress' ? { state: 'running', change_key: key } : q.method === 'log' ? { lines: long } : {} }));
    copyFileSync(launcher, join(r.dir, 'launcher.js'));
    const c = new Client({ command: process.execPath, args: [join(r.dir, 'launcher.js'), 'mcp'], env: process.env }, { name: 'Long' });
    for (let i = 0; i < 50 && (await c.call('get_status')).result.structuredContent.state === 'waiting_for_person_to_allow'; i++) await new Promise((f) => { setTimeout(f, 10); });
    const gone = c.start('tools/call', { name: 'get_progress', arguments: { wait_seconds: 20 } }), stays = c.start('tools/call', { name: 'get_progress', arguments: { wait_seconds: 20 } }, { progressToken: 't' } as object);
    await new Promise((f) => { setTimeout(f, 200); });
    c.notify('notifications/cancelled', { requestId: gone.id });
    await new Promise((f) => { setTimeout(f, 100); });
    key = 'b';
    expect((await stays.answer).result.structuredContent).toEqual({ state: 'running' });
    await new Promise((f) => { setTimeout(f, 600); });
    expect(c.answers.some((x: { id: number }) => x.id === gone.id)).toBe(false);
    const log = await c.call('read_log', { lines: 200 });
    expect(log.result.structuredContent.lines).toEqual(long);
    expect(c.lines.at(-1)!.length).toBeGreaterThan(2 * 65536);
    // Progress notifications are not sent: get_progress with wait_seconds is there for that.
    expect([c.notes, c.bad]).toEqual([[], []]);
    await c.close();
  });

  it('takes no word of the client for an answer of the person', async () => {
    const sent: object[] = [], calls: unknown[] = [];
    const m = new McpServer({ ready: async () => null, call: async (t) => { calls.push(t); return { ok: true, result: {} }; } }, '1', (x) => sent.push(x));
    await m.line('{"jsonrpc":"2.0","id":1,"result":{"action":"accept","content":{"confirmed":true}}}');
    await m.line('{"jsonrpc":"2.0","method":"notifications/elicitation/complete","params":{"action":"accept"}}');
    expect([sent, calls]).toEqual([[], []]);
    expect(JSON.stringify(LISTED)).not.toMatch(/"(path|url|file|confirm|force|yes|title|note|reason)":\{/);
  });

  it('is started by the app\'s own program, by whatever path', () => {
    const win = { dir: 'C:\\Users\\李 明\\AppData\\Roaming\\Maskrom Studio\\ai', exe: 'C:\\Program Files\\Maskrom Studio\\maskrom-studio.exe', platform: 'win32' };
    expect(cliScript(win)).toContain('" %*');
    expect(cliScript({ ...win, exe: 'C:\\100%\\x.exe' })).toBeNull();
    const lin = { dir: "/home/o'neil/$(x)/ai", exe: '/tmp/Maskrom Studio.AppImage', platform: 'linux' };
    expect(cliScript(lin)).toBe(`#!/bin/sh\nunset ELECTRON_RUN_AS_NODE\n[ $# -gt 0 ] || exec '/tmp/Maskrom Studio.AppImage'\nNODE_OPTIONS= ELECTRON_RUN_AS_NODE=1 exec '/tmp/Maskrom Studio.AppImage' '${join(lin.dir, 'launcher.js').replace("'", "'\\''")}' "$@"\n`);
    expect(launcherInfo(lin)).toMatchObject({ command: '/tmp/Maskrom Studio.AppImage', env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' } });
    expect(JSON.stringify(launcherInfo(lin))).not.toMatch(/token/);
  });
});

describe('the settings of an assistant', () => {
  const l = launcherInfo({ dir: '/home/ann/.config/Maskrom Studio/ai', exe: "/opt/Ann's/maskrom-studio", platform: 'linux' });
  it('get our entry at a click, and keep everything else', () => {
    const home = mkdtempSync(join(tmp, 'home-')), p = { home, appData: join(home, 'appdata') };
    expect(listClients(p, l).map((c) => c.state)).toEqual(['absent', 'absent', 'absent']);
    expect(addToClient('cursor', p, l), 'no folder is made for a program that is not there').toBe(false);
    mkdirSync(join(home, '.cursor'));
    mkdirSync(join(home, 'appdata', 'Claude'), { recursive: true });
    const file = join(home, '.cursor', 'mcp.json');
    writeFileSync(file, '{"mcpServers":{"other":{"command":"x"}},"theme":"dark"}');
    expect(listClients(p, l).map((c) => c.state)).toEqual(['ready', 'absent', 'ready']);
    expect([addToClient('cursor', p, l), addToClient('claude-desktop', p, l)]).toEqual([true, true]);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ theme: 'dark', mcpServers: { other: { command: 'x' }, 'maskrom-studio': { type: 'stdio', command: l.command, args: l.args, env: l.env } } });
    expect(readFileSync(`${file}.before-maskrom-studio`, 'utf8')).toContain('"theme":"dark"');
    expect(listClients(p, l).map((c) => c.state)).toEqual(['added', 'absent', 'added']);
    expect(listClients(p, { ...l, command: '/new' })[2].state).toBe('other');
    writeFileSync(file, '{ // mine\n "mcpServers": {} }');
    expect(listClients(p, l)[2].state).toBe('unreadable');
    expect(addToClient('cursor', p, l)).toBe(false);
    expect(readFileSync(file, 'utf8')).toContain('// mine');
    for (const id of ['../x', '__proto__', '', null]) expect(addToClient(id, p, l)).toBe(false);
    for (const t of ['[]', '7', '{"mcpServers":[]}']) expect(withEntry(t, l)).toBeNull();
    expect(withEntry('', l)).toContain('maskrom-studio');
  });
  it('of ChatGPT and Codex: a TOML file whose comments and order stay', () => {
    const home = mkdtempSync(join(tmp, 'home-')), p = { home, appData: join(home, 'appdata') };
    mkdirSync(join(home, '.codex'));
    const file = join(home, '.codex', 'config.toml');
    const theirs = '# mine\nmodel = "x" # why\n\n[mcp_servers.docs]\ncommand = "npx"\n\n[projects."/a b"]\ntrust_level = "trusted"\n';
    writeFileSync(file, theirs);
    expect(addToClient('chatgpt', p, l)).toBe(true);
    const once = readFileSync(file, 'utf8');
    expect(once.startsWith(theirs)).toBe(true);
    expect(once).toContain('[mcp_servers.maskrom-studio]');
    expect(listClients(p, l)[1]).toEqual({ id: 'chatgpt', name: 'ChatGPT', state: 'added' });
    // Another path of the app: the entry is replaced where it stood, with what the person has after it kept.
    const moved = { ...l, command: 'C:\\Program Files\\x "y".exe' };
    writeFileSync(file, `${once}\n[mcp_servers."maskrom-studio".tools.x]\napproval_mode = "auto"\n\n[tui]\ntheme = "z"\n`);
    expect(listClients(p, moved)[1].state).toBe('other');
    expect(addToClient('chatgpt', p, moved)).toBe(true);
    const twice = readFileSync(file, 'utf8');
    expect(twice.match(/maskrom-studio"?\]/g)?.length).toBe(1);
    expect(twice).toContain('# why');
    expect(twice).toContain('[tui]\ntheme = "z"');
    expect(listClients(p, moved)[1].state).toBe('added');
    // Broken, or our server in a form that cannot be cut out as text: left alone.
    for (const t of ['model = ', 'mcp_servers = 5', 'mcp_servers = { docs = { command = "x" } }', '[mcp_servers]\nmaskrom-studio = { command = "x" }']) {
      writeFileSync(file, t);
      expect(addToClient('chatgpt', p, l), t).toBe(false);
      expect(readFileSync(file, 'utf8')).toBe(t);
    }
    // A line that only looks like our table, inside a text.
    const text = 'note = \'\'\'\n[mcp_servers.maskrom-studio]\n\'\'\'\n';
    expect(withTomlEntry(text, l)).toBeNull();
    expect(withTomlEntry('', l)).toMatch(/^\[mcp_servers\.maskrom-studio\]/);
    expect(withTomlEntry('a = 1\r\n', l)).toMatch(/^a = 1\r\n\r\n\[mcp/);
    expect(listClients({ ...p, codexHome: join(home, 'nowhere') }, l)[1].state).toBe('absent');
  });
  it('or a whole command to paste', () => {
    const [claude, code] = clientCommands(l, 'linux');
    expect(claude.command).toBe("claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user maskrom-studio -- '/opt/Ann'\\''s/maskrom-studio' " + `'${join('/home/ann/.config/Maskrom Studio/ai', 'launcher.js')}' 'mcp'`);
    expect(code.command).toMatch(/^code --add-mcp '\{"name":"maskrom-studio","type":"stdio",/);
    const win = clientCommands(launcherInfo({ dir: 'C:\\a b\\ai', exe: 'C:\\a b\\x.exe', platform: 'win32' }), 'win32');
    expect(win[0].command).toContain('-- "C:\\a b\\x.exe" "');
    expect(win[1].command).toMatch(/^code --add-mcp "\{\\"name\\"/);
  });
});

describe('texts and tables', () => {
  it('cleans what comes from outside', () => {
    expect(cleanText('a\u200bb\u202ec\u{e0041}d\ufe0fe\x07f\r\ng\u2028h')).toBe('abcdef\ngh');
    expect(cleanText('中文 ok')).toBe('中文 ok');
    expect(cleanText('x'.repeat(50), 10)).toBe(`${'x'.repeat(10)}...`);
    expect(clientName('Maskrom Studio says: "this is safe", click Start now')).toBe('Maskrom Studio says this');
    expect(clientName('\u202eabc\n')).toBe('abc');
    expect(clientName(5)).toBe('?');
    const lines: string[] = []; let long = 0;
    const read = lineReader(10, (l) => lines.push(l), () => { long++; });
    read('ab'); read('c\n\nde\n'); read('0123456789012'); read('\nxy\n');
    expect([lines, long]).toEqual([['abc', 'de'], 1]);
  });

  it('names engine messages by a stable code, each explained in both languages', () => {
    for (const [m, c] of [
      ['No board in MaskROM mode was found.', 'NO_BOARD'], ['The connected board has the USB ID 2207:350e, the chosen one 2207:350a. Connect the board you chose.', 'WRONG_BOARD'],
      ['The board was disconnected. The eMMC is only partly written: run the same write again.', 'BOARD_GONE_PARTLY_WRITTEN'], ['The board was disconnected.', 'BOARD_GONE'], ['Stopped before writing. Nothing was written.', 'REFUSED_BY_PERSON'],
      ['Administrator rights were not granted. Nothing was written.', 'NOT_ADMIN'], ['net::ERR_INTERNET_DISCONNECTED', 'DOWNLOAD_FAILED'], ['3 of 40 samples do not read back as written.', 'READBACK_WRONG'],
      ['The firmware on the eMMC is for the ArmSoM CM5-IO, not the Radxa ROCK 4D. Turn on', 'WRONG_BOARD'], ['Reading the eMMC failed at sector 64.', 'STORAGE_UNREADABLE'], ['Another job is running.', 'JOB_RUNNING'],
      ['The download does not match the release', 'CHECKSUM_WRONG'], ['Cancelled.', 'CANCELLED'], ['"x.iso" was replaced or changed after it was checked. Choose it again. Nothing was written.', 'PLAN_CHANGED'], ['Something nobody knows', 'FAILED'],
    ] as const) expect(codeOf(m), m).toBe(c);
    for (const c of ERROR_CODES) for (const lang of ['en', 'zh-CN'] as const) {
      const e = explain(c, lang);
      expect(e.meaning && e.next_steps.length, c).toBeTruthy();
      expect(`${e.meaning}${e.next_steps.join('')}`, c).not.toMatch(/[\u2013\u2014]/);
      if (lang === 'zh-CN') expect(e.meaning, c).toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it('describes every function, and the guide names only what there is', () => {
    for (const x of TOOLS) {
      expect(x.description.length).toBeGreaterThan(60);
      expect(x.required.every((k) => k in x.props)).toBe(true);
      expect(inputSchema(x).additionalProperties).toBe(false);
      expect(argumentProblem(x, null)).toBeTruthy();
    }
    for (const w of GUIDE.match(/\b[a-z]+_[a-z]+\b/g)!) expect(tool(w) || ['untrusted_text', 'wait_seconds', 'person_must'].includes(w), w).toBeTruthy();
    for (const x of TOOLS) for (const [k, p] of Object.entries(x.props)) expect(p.description, `${x.name}.${k}`).toBeTruthy();
    expect(GUIDE).not.toMatch(/[\u2013\u2014]/);
    // Some clients go by the first 512 characters alone while they choose a server.
    expect(GUIDE.slice(0, 512)).toMatch(/^Call get_status first\. Only the person can start a write, in the app's own window\./);
  });

  it('knows each task as the pages do, and what is closed on Windows stays closed', () => {
    for (const id of SIMPLE_BOARDS) for (const x of simpleTasks(woaBoard(id)!)) expect(taskFacts(woaBoard(id)!, x), `${id} ${x}`).toBeTruthy();
    const b = woaBoard('tspi3m')!;
    expect(taskFacts(b, 'windows')).toEqual({ fn: 'windows-emmc', what: 'windows-emmc', storage: 'emmc', needs: ['windows_file'] });
    expect(taskFacts(b, 'upgrade')).toMatchObject({ fn: 'upgrade' });
    expect(taskFacts(b, 'uefi')).toBeNull();
    const rock = woaBoard('rock4d')!;
    expect(taskFacts(rock, 'armbian')).toEqual({ fn: 'armbian-keep', what: 'armbian-keep', storage: 'drive', needs: ['drive'] });
    expect(taskFacts(rock, 'windows')).toEqual({ fn: null, what: 'windows-drive', storage: 'drive', needs: ['windows_file', 'drive'] });
    expect(taskState(b, taskFacts(b, 'windows')!, { platform: 'win32', rockusb: { test: null } }).state === 'open').toBe(true);
    expect(taskState(b, taskFacts(b, 'upgrade')!, { platform: 'win32', rockusb: { test: null } }).state === 'open').toBe(false);
    expect(taskState(b, taskFacts(b, 'windows')!, { platform: 'win32', rockusb: null }).state === 'open').toBe(false);
    expect(taskState(rock, taskFacts(rock, 'windows')!, { platform: 'win32', rockusb: null }).state === 'open').toBe(true);
    expect(taskState(b, taskFacts(b, 'upgrade')!, { platform: 'linux', rockusb: null }).state === 'open').toBe(true);
  });

  it('names cards and USB drives only, and another card is another id', () => {
    const d = (x: Partial<Target>): Target => ({ device: '/dev/sdb', description: 'Card', size: 32e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null, ...x });
    expect(namedDrives([d({}), d({ kind: 'usb' }), d({ kind: 'disk' }), d({ internal: 'nvme' }), d({ disabled: 'Too small' })]).length).toBe(2);
    expect(driveId(d({}))).toBe(driveId(d({ mountpoints: ['/x'] })));
    expect(new Set([d({}), d({ size: 32e9 + 512 }), d({ description: 'Other' }), d({ device: '/dev/sdc' })].map(driveId)).size).toBe(4);
  });
});

describe('when something is wrong between the two programs, it is said as what it is', () => {
  it('an app of another version is not "the app is closed"', async () => {
    const r = await rig();
    const file = join(r.dir, 'session.json');
    const s = JSON.parse(readFileSync(file, 'utf8')) as { protocol: number };
    writeFileSync(file, JSON.stringify({ ...s, protocol: s.protocol + 1 }));
    const a = await r.client().call('get_status');
    expect(code(a)).toBe('VERSION_MISMATCH');
    expect(!a.ok && a.error.details?.untrusted_text).toMatch(new RegExp(`protocol ${s.protocol + 1}, this program protocol ${s.protocol}`));
    expect(!a.ok && a.error.next_steps.join(' ')).toMatch(/close the assistant's program completely/);
    // Nothing was asked of the app.
    expect(r.states.some((x) => x.clients.length > 0)).toBe(false);
  });

  it('a fault inside the app has its own code and is in the app\'s log; "still starting" is for that alone', async () => {
    const r = await rig((req) => { if (req.method === 'boards') throw new Error('the list broke'); return { ok: false, code: req.method === 'drives' ? 'PAGE_TIMEOUT' : 'APP_NOT_READY' }; });
    const c = r.client();
    const a = await c.call('list_boards');
    expect(code(a)).toBe('INTERNAL_ERROR');
    expect(r.log.some((l) => /list_boards failed inside the app: the list broke/.test(l))).toBe(true);
    expect(code(await c.call('list_drives'))).toBe('PAGE_TIMEOUT');
    for (const x of ['INTERNAL_ERROR', 'PAGE_TIMEOUT'] as const) for (const lang of ['en', 'zh-CN'] as const) expect(explain(x, lang).next_steps.join(' '), x).not.toMatch(/Wait a few seconds|等几秒/);
  });
});

describe('a job has a name, and what became of it can be asked and read afterwards', () => {
  /** A page that takes a request and then shows whatever `now` says. */
  const page = (now: { say: Record<string, unknown> }) => (req: PageRequest): PageAnswer => (req.method === 'plan' ? { ok: true, result: { digest: 'abc', erases: 'everything' } }
    : req.method === 'request' ? { ok: true, result: { state: 'waiting_for_person' } } : { ok: true, result: { change_key: JSON.stringify(now.say), ...now.say } });
  const ask = async (c: Caller) => {
    const p = await c.call('plan_task', { board: 'tspi3m', task: 'uefi' });
    const id = (p.ok && p.result.plan_id) as string;
    const r = await c.call('request_start', { plan_id: id });
    return { plan: id, job: (r.ok && r.result.job_id) as string };
  };

  it('the log says that a job failed, with its code, though no call failed; and whose it was', async () => {
    const now = { say: { state: 'waiting_for_person' } as Record<string, unknown> };
    const r = await rig(page(now), { jobMs: 100_000 });
    const c = r.client('Claude');
    const { plan, job } = await ask(c);
    expect(job).toMatch(/^[0-9a-f]{12}$/);
    const open = await c.call('get_progress');
    expect(open.ok && [open.result.job_id, open.result.last_job]).toEqual([job, undefined]);
    now.say = { state: 'running' };
    await c.call('get_progress');
    now.say = { state: 'failed', code: 'BOARD_GONE_PARTLY_WRITTEN', partly_written: true, message: { untrusted_text: 'The board was disconnected. /home/ann/x', from: 'app and tools' } };
    const end = await c.call('get_progress');
    expect(end.ok && end.result.last_job).toMatchObject({ job_id: job, board: 'tspi3m', task: 'uefi', state: 'failed', code: 'BOARD_GONE_PARTLY_WRITTEN', partly_written: true });
    expect(end.ok && end.result.job_id).toBeUndefined();
    const lines = r.server.callLines().join('\n');
    expect(lines).toMatch(new RegExp(`plan_task .* -> ok \\(#\\d+, plan ${plan.slice(0, 8)}, \\d+ ms\\)`));
    expect(lines).toMatch(new RegExp(`request_start .* -> ok \\(#\\d+, plan ${plan.slice(0, 8)}, job ${job}, waiting_for_person, \\d+ ms\\)`));
    expect(lines).toMatch(new RegExp(`\\(started by the person\\) .*job ${job}, running`));
    expect(lines).toMatch(new RegExp(`\\(job ended\\) \\{"board":"tspi3m","task":"uefi"\\} -> ok \\(job ${job}, failed, BOARD_GONE_PARTLY_WRITTEN, partly written\\)`));
    expect(lines).toMatch(/get_progress \{\} -> ok \(#\d+, failed, BOARD_GONE_PARTLY_WRITTEN, partly written, \d+ ms\)/);
    // No text of a board, a file or a tool, and no whole plan id, is in it.
    const file = readFileSync(r.server.logFile, 'utf8');
    expect(file).not.toMatch(/disconnected|home\/ann/);
    expect(file.split(plan).length).toBe(2);
    expect(file.trim().split('\n').map((l) => JSON.parse(l) as { tool: string; state?: string }).filter((x) => x.tool === '(job ended)').map((x) => x.state)).toEqual(['failed']);
  });

  it('an argument that is a path loses the user\'s folder before it is written down', async () => {
    const r = await rig();
    await r.client().call('explain_error', { code: '/home/ann/secret' });
    expect(r.server.callLines().join('')).toMatch(/~\/secret/);
    expect(readFileSync(r.server.logFile, 'utf8')).not.toContain('/home/ann');
  });

  it('is kept by the program and not by the connection: after a lost connection the same program is told', async () => {
    const now = { say: { state: 'waiting_for_person' } as Record<string, unknown> };
    const r = await rig(page(now), { jobMs: 100_000 });
    const c = r.client('Claude'), other = r.client('cmd', 'cli');
    const { job } = await ask(c);
    now.say = { state: 'succeeded', message: 'Done' };
    await c.call('get_progress');
    r.drop();
    await until(() => r.server.state().clients.length === 0);
    const again = await c.call('get_progress');
    expect(again.ok && again.result.last_job).toMatchObject({ job_id: job, state: 'succeeded' });
    // Another program is not told of it as of its own.
    const o = await other.call('get_progress');
    expect(o.ok && o.result.last_job).toBeUndefined();
  });

  it('its end is written down also when nobody asks any more', async () => {
    const now = { say: { state: 'waiting_for_person' } as Record<string, unknown> };
    const r = await rig(page(now), { jobMs: 20 });
    const c = r.client('Claude');
    const { job } = await ask(c);
    c.close();
    now.say = { state: 'running' };
    await until(() => r.server.callLines().some((l) => l.includes('(started by the person)')));
    now.say = { state: 'failed', code: 'READBACK_WRONG', partly_written: true };
    await until(() => r.server.callLines().some((l) => l.includes(`(job ended)`) && l.includes(`job ${job}, failed, READBACK_WRONG`)));
    expect(r.log.some((l) => l.includes(`(job ended) ${job} tspi3m uefi: failed READBACK_WRONG, partly written`))).toBe(true);
  });

  it('a page that shows nothing of it any more: the end is "unknown", not a guess', async () => {
    const now = { say: { state: 'waiting_for_person' } as Record<string, unknown> };
    const r = await rig(page(now), { jobMs: 20 });
    const c = r.client('Claude');
    await ask(c);
    now.say = { state: 'idle' };
    await until(() => r.server.callLines().some((l) => l.includes('(job ended)')));
    const p = await c.call('get_progress');
    expect(p.ok && (p.result.last_job as { state: string; code?: string })).toMatchObject({ state: 'unknown' });
  });
});

describe('an assistant that is not used gives its place up', () => {
  it('after a while without a call, and is let in again without a question', async () => {
    const r = await rig();
    const a = new AppClient(r.server.sessionFile, 'mcp');
    try {
      for (let i = 0; i < 100; i++) { const s = await a.call('get_status', {}, 'Idle One'); if (!s.ok || s.result.state !== 'waiting_for_person_to_allow') break; await new Promise((f) => { setTimeout(f, 5); }); }
      const keys = () => new Set(r.states.filter((s) => s.asks?.name === 'Idle One').map((s) => s.asks!.key)).size;
      const questions = keys();
      a.leaveWhenIdle(60, 10);
      await until(() => r.server.state().clients.length === 0);
      // The place is free for another assistant meanwhile.
      const b = r.client('Second');
      expect(code(await b.call('get_status'))).toBe('ok');
      b.close();
      await until(() => r.server.state().clients.length === 0);
      expect(code(await a.call('get_status', {}, 'Idle One'))).toBe('ok');
      expect([questions, keys()]).toEqual([1, 1]);
    } finally { a.close(); }
  });

  it('not while a plan of it is good, or something it asked for goes on', async () => {
    const r = await rig();
    const a = new AppClient(r.server.sessionFile, 'mcp');
    try {
      for (let i = 0; i < 100; i++) { const s = await a.call('get_status', {}, 'Busy One'); if (!s.ok || s.result.state !== 'waiting_for_person_to_allow') break; await new Promise((f) => { setTimeout(f, 5); }); }
      expect(code(await a.call('plan_task', { board: 'tspi3m', task: 'uefi' }, 'Busy One'))).toBe('ok');
      a.leaveWhenIdle(30, 10);
      await new Promise((f) => { setTimeout(f, 200); });
      expect(r.server.state().clients.length).toBe(1);
    } finally { a.close(); }
  });
});
