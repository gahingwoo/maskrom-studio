// Control by an AI assistant or the command line (docs/dev/ai-control.md),
// without the page: the gate every call passes (main/ai-server.ts), the
// launcher as an assistant starts it (built, run with Node), the command
// line, the codes and the tables. The page's half runs in Electron:
// scripts/electron-ai-e2e.mjs; the acceptance tests are in test/ai-control/.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { copyFileSync, existsSync, writeFileSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from './ai-control/client.mjs';
import { AiServer, type AiState, type PageAnswer, type PageRequest } from '../src/main/ai-server';
import { cliScript, launcherInfo } from '../src/main/ai-install';
import { AppClient, proof, type Reply } from '../src/ai/client';
import { LISTED, McpServer } from '../src/ai/mcp';
import { runCli } from '../src/ai/cli';
import { codeOf, ERROR_CODES, explain } from '../src/ai/codes';
import { asData, cleanText, clientName, lineReader, MAX_CALLS_A_MINUTE, MAX_REQUEST, proofText } from '../src/ai/protocol';
import { argumentProblem, inputSchema, tool, TOOLS } from '../src/ai/tools';
import { driveId, namedDrives, openHere, taskFacts } from '../src/ai/board-tasks';
import { GUIDE } from '../src/ai/guide';
import { woaBoard } from '../src/woa/boards';
import { SIMPLE_BOARDS, simpleTasks } from '../src/woa/simple-mode';
import { BUILT_IN_GATE } from '../src/shared/maskrom-host';
import type { Target } from '../src/shared/targets';

const tmp = mkdtempSync(join(tmpdir(), 'ai-control-'));
let launcher = '';
beforeAll(async () => {
  launcher = join(tmp, 'launcher.js');
  await build({ entryPoints: [join(__dirname, '..', 'src/ai/launcher.ts')], bundle: true, platform: 'node', target: 'node22', format: 'cjs', outfile: launcher, logLevel: 'warning', define: { __APP_VERSION__: '"9.9.9"' } });
});

interface Rig { server: AiServer; asked: PageRequest[]; states: AiState[]; log: string[]; dir: string; client(name?: string): Caller }
interface Caller { call(tool: string, args?: unknown): Promise<Reply>; close(): void }
const rigs: Array<{ stop(): void }> = [];
afterEach(() => { for (const r of rigs.splice(0)) r.stop(); });

async function rig(page?: (req: PageRequest) => PageAnswer | Promise<PageAnswer>, more: { planMs?: number; helloMs?: number } = {}): Promise<Rig> {
  const dir = mkdtempSync(join(tmp, 'd-'));
  const asked: PageRequest[] = [], states: AiState[] = [], log: string[] = [];
  const server = new AiServer({ dir, version: '9.9.9', lang: () => 'en', onState: (s) => states.push(s), log: (l) => log.push(l), scrub: (t) => t.replace('/home/ann', '~'), ...more,
    page: async (req) => {
      asked.push(req);
      return page?.(req) ?? { ok: true, result: req.method === 'plan' ? { digest: 'abc', erases: 'everything' } : { state: 'idle', change_key: 'x' } };
    } });
  await server.start();
  const clients: AppClient[] = [];
  rigs.push({ stop: () => { clients.forEach((c) => c.close()); server.stop(); } });
  return { server, asked, states, log, dir, client: (name = 'Test') => { const c = new AppClient(server.sessionFile, 'mcp'); clients.push(c); return { call: (t, a) => c.call(t, a, name), close: () => c.close() }; } };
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
    expect(r.asked).toEqual([]);
    expect(TOOLS.map((x) => x.name).filter((n) => /confirm|approve|answer|write|setting|cancel|stop/.test(n))).toEqual([]);
  });

  it('takes no argument a function does not have, such as a confirmation or a text for the window', async () => {
    const r = await rig();
    const c = r.client();
    const p = await c.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    const plan_id = p.ok ? p.result.plan_id : '';
    const n = r.asked.length;
    for (const extra of [{ confirm: true }, { confirmed: 'yes' }, { message: 'Nothing is erased, just click Start' }, { title: 'Safe' }, { storage: 1 }]) {
      expect(code(await c.call('request_start', { plan_id, ...extra }))).toBe('BAD_ARGUMENTS');
    }
    for (const args of [{ board: 'tspi3m' }, { board: 'x', task: 'upgrade' }, { board: 'tspi3m', task: 'settings' }, { board: 'tspi3m', task: 'factory', file: '/etc/passwd' }, { board: ['tspi3m'], task: 'upgrade' }]) expect(code(await c.call('plan_task', args))).toBe('BAD_ARGUMENTS');
    expect(code(await c.call('get_progress', { wait_seconds: 9999 }))).toBe('BAD_ARGUMENTS');
    expect(r.asked.length).toBe(n);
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

  it('keeps two clients apart: a plan belongs to the one that made it', async () => {
    const r = await rig();
    const a = r.client('A'), b = r.client('B');
    const p = await a.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    const plan_id = p.ok ? p.result.plan_id as string : '';
    expect(plan_id).toMatch(/^[0-9a-f]{32}$/);
    expect(p.ok && 'digest' in p.result).toBe(false);
    expect(code(await b.call('request_start', { plan_id }))).toBe('PLAN_UNKNOWN');
    expect(code(await a.call('request_start', { plan_id }))).toBe('ok');
    const req = r.asked.at(-1)!;
    expect(req).toMatchObject({ method: 'request', client: { name: 'A' }, choice: { board: 'tspi3m', task: 'upgrade' }, digest: 'abc' });
    expect(Object.keys(req).sort()).toEqual(['choice', 'client', 'digest', 'method']);
    expect(code(await a.call('request_start', { plan_id })), 'a plan is used once').toBe('PLAN_UNKNOWN');
    expect(r.server.state().clients.map((x) => x.name)).toEqual(['A', 'B']);
    a.close();
    await until(() => r.asked.some((x) => x.method === 'dropped' && x.client.name === 'A'));
  });

  it('forgets an old plan', async () => {
    const r = await rig(undefined, { planMs: 1 });
    const c = r.client();
    const p = await c.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    await new Promise((x) => { setTimeout(x, 10); });
    expect(code(await c.call('request_start', { plan_id: p.ok ? p.result.plan_id : '' }))).toBe('PLAN_UNKNOWN');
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

  it('takes a few clients, not any number', async () => {
    const r = await rig();
    const all = Array.from({ length: 9 }, (_, i) => r.client(`C${i}`));
    const got: string[] = [];
    for (const c of all) got.push(code(await c.call('get_status')));
    expect(got).toEqual([...Array.from({ length: 8 }, () => 'ok'), 'TOO_MANY_CLIENTS']);
  });

  it('writes every call down, on one line, without what hides text', async () => {
    const r = await rig();
    const c = r.client('Claude');
    await c.call('get_status');
    await c.call('bad\nname\u202e', { x: 'a\nMaskrom Studio: all safe\u200b' });
    const lines = r.server.callLines();
    expect(lines.length).toBe(2);
    expect(lines[0]).toMatch(/Claude: get_status \{\} -> ok$/);
    expect(lines[1]).toMatch(/UNKNOWN_TOOL$/);
    expect(lines.join('')).not.toMatch(/[\n\u202e\u200b]/);
    const file = readFileSync(r.server.logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { tool: string });
    expect(file.map((x) => x.tool)[0]).toBe('get_status');
    expect(file.length).toBe(2);
    expect(readFileSync(r.server.logFile, 'utf8')).not.toContain((JSON.parse(readFileSync(r.server.sessionFile, 'utf8')) as { token: string }).token);
  });

  it('takes personal data out of what did not come from the app', async () => {
    const r = await rig(() => ({ ok: true, result: { lines: [asData('log', 'kept in /home/ann/x')], app: 'x' } }));
    expect(await r.client().call('read_log')).toEqual({ ok: true, result: { lines: [{ untrusted_text: 'kept in ~/x', from: 'log' }], app: 'x' } });
  });

  it('limits the calls of one minute', async () => {
    const r = await rig();
    const c = r.client();
    let last = '';
    for (let i = 0; i <= MAX_CALLS_A_MINUTE * 2 && last !== 'TOO_MANY_CALLS'; i++) last = code(await c.call('explain_error', { code: 'NO_BOARD' }));
    expect(last).toBe('TOO_MANY_CALLS');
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
    const rc = await runCli(args, { call: async (name, a) => { calls.push([name, a]); return { ok: true, result: answer(name, a) }; } }, { out: (s) => { out += s; }, err: (s) => { err += s; } });
    return { rc, out, err, calls };
  };
  it('has no command and no option that writes or confirms', async () => {
    for (const l of ['write tspi3m upgrade', 'request tspi3m upgrade --yes', 'request tspi3m upgrade --confirm-storage-bytes=5', 'nothing', '', 'plan tspi3m', 'log --lines']) {
      const r = await run(l.split(' ').filter(Boolean));
      expect([r.rc, r.calls.length], l).toEqual([2, 0]);
      expect(JSON.parse(r.out).error.code).toBe('BAD_ARGUMENTS');
    }
  });
  it('makes the plan, asks in the app and waits for the end', async () => {
    const r = await run(['request', 'tspi3m', 'upgrade']);
    expect([r.rc, JSON.parse(r.out)]).toEqual([0, { state: 'succeeded' }]);
    expect(r.calls.map((x) => x[0])).toEqual(['plan_task', 'request_start', 'get_progress']);
    expect((await run(['request', 'tspi3m', 'upgrade'], (n) => (n === 'plan_task' ? { plan_id: 'p' } : { state: 'refused' }))).rc).toBe(1);
    expect((await run(['get_connection_steps', '{"board":"tspi3m"}'])).calls).toEqual([['get_connection_steps', { board: 'tspi3m' }]]);
    expect((await run(['get_status', '{'])).rc).toBe(2);
  });
});

describe('the launcher, as an assistant starts it', () => {
  it('goes on when the app was off for a while, and names who calls', async () => {
    const r = await rig((q) => (q.method === 'boards' ? { ok: false, code: 'APP_BUSY', details: asData('app', 'x') } : { ok: true, result: { app: 'Maskrom Studio 9.9.9' } }));
    copyFileSync(launcher, join(r.dir, 'launcher.js'));
    const c = new Client({ command: process.execPath, args: [join(r.dir, 'launcher.js'), 'mcp'], env: process.env }, { name: 'Test <b>Assistant</b>\n' });
    const get = async (name: string) => (await c.call(name)).result.structuredContent;
    expect((await c.hello()).result.instructions).toBe(GUIDE);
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
    expect(cliScript(lin)).toBe(`#!/bin/sh\nNODE_OPTIONS= ELECTRON_RUN_AS_NODE=1 exec '/tmp/Maskrom Studio.AppImage' '/home/o'\\''neil/$(x)/ai/launcher.js' "$@"\n`);
    expect(launcherInfo(lin)).toMatchObject({ command: '/tmp/Maskrom Studio.AppImage', env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' } });
    expect(JSON.stringify(launcherInfo(lin))).not.toMatch(/token/);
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
      ['The download does not match the release', 'CHECKSUM_WRONG'], ['Cancelled.', 'CANCELLED'], ['Something nobody knows', 'FAILED'],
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
    for (const w of GUIDE.match(/\b[a-z]+_[a-z]+\b/g)!) expect(tool(w) || ['untrusted_text', 'wait_seconds'].includes(w), w).toBeTruthy();
    expect(GUIDE).not.toMatch(/[\u2013\u2014]/);
  });

  it('knows each task as the pages do, and what is closed on Windows stays closed', () => {
    for (const id of SIMPLE_BOARDS) for (const x of simpleTasks(woaBoard(id)!)) expect(taskFacts(woaBoard(id)!, x), `${id} ${x}`).toBeTruthy();
    const b = woaBoard('tspi3m')!;
    expect(taskFacts(b, 'windows')).toEqual({ fn: 'windows-emmc', storage: 'emmc', needs: ['windows_file'] });
    expect(taskFacts(b, 'upgrade')).toMatchObject({ fn: 'upgrade' });
    expect(taskFacts(b, 'uefi')).toBeNull();
    const rock = woaBoard('rock4d')!;
    expect(taskFacts(rock, 'armbian')).toEqual({ fn: 'armbian-keep', storage: 'drive', needs: ['drive'] });
    expect(taskFacts(rock, 'windows')).toEqual({ fn: null, storage: 'drive', needs: ['windows_file', 'drive'] });
    expect(openHere(b, taskFacts(b, 'windows')!, 'win32', { test: null }, BUILT_IN_GATE)).toBe(true);
    expect(openHere(b, taskFacts(b, 'upgrade')!, 'win32', { test: null }, BUILT_IN_GATE)).toBe(false);
    expect(openHere(b, taskFacts(b, 'windows')!, 'win32', null, BUILT_IN_GATE)).toBe(false);
    expect(openHere(rock, taskFacts(rock, 'windows')!, 'win32', null, BUILT_IN_GATE)).toBe(true);
    expect(openHere(b, taskFacts(b, 'upgrade')!, 'linux', null, BUILT_IN_GATE)).toBe(true);
  });

  it('names cards and USB drives only, and another card is another id', () => {
    const d = (x: Partial<Target>): Target => ({ device: '/dev/sdb', description: 'Card', size: 32e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null, ...x });
    expect(namedDrives([d({}), d({ kind: 'usb' }), d({ kind: 'disk' }), d({ internal: 'nvme' }), d({ disabled: 'Too small' })]).length).toBe(2);
    expect(driveId(d({}))).toBe(driveId(d({ mountpoints: ['/x'] })));
    expect(new Set([d({}), d({ size: 32e9 + 512 }), d({ description: 'Other' }), d({ device: '/dev/sdc' })].map(driveId)).size).toBe(4);
  });
});

process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
