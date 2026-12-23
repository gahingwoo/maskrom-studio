// Control by an AI assistant or the command line (docs/dev/ai-control.md),
// without the page: the gate every call passes (main/ai-server.ts), the
// launcher as an assistant starts it (built, run with Node, spoken to with
// the official MCP client), the command line, the codes and the tables. The
// page's half runs in Electron: scripts/electron-ai-e2e.mjs.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AiServer, type AiState, type PageAnswer, type PageRequest } from '../src/main/ai-server';
import { cliScript, launcherInfo } from '../src/main/ai-install';
import { AppClient, type Reply } from '../src/ai/client';
import { runCli } from '../src/ai/cli';
import { codeOf, ERROR_CODES, explain } from '../src/ai/codes';
import { asData, cleanText, clientName, lineReader, MAX_REQUEST } from '../src/ai/protocol';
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

interface Rig { server: AiServer; asked: PageRequest[]; states: AiState[]; log: string[]; dir: string; client(role?: 'mcp' | 'cli', name?: string): AppClient }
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
  return { server, asked, states, log, dir, client: (role = 'mcp', name = 'Test') => { const c = new AppClient(server.sessionFile, role, name); clients.push(c); return c; } };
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
    expect(await raw(s.address, '{"hello":1,"token":"","role":"mcp","name":"x"}\n')).toContain('NOT_ALLOWED');
    expect(await raw(s.address, `{"hello":1,"token":"${'0'.repeat(64)}","role":"mcp","name":"x"}\n`)).toContain('NOT_ALLOWED');
    expect(await raw(s.address, `{"hello":1,"token":"${s.token}","role":"admin","name":"x"}\n`)).toContain('NOT_ALLOWED');
    expect(await raw(s.address, 'x'.repeat(MAX_REQUEST + 10))).toBe('');
    // The first bytes in several chunks are one line all the same; a web page's request is not a hello.
    expect(await raw(s.address, 'POST / HTTP/1.1\nHost: x\n\n')).toContain('NOT_ALLOWED');
    expect(r.asked).toEqual([]);
    const old = s.token;
    r.server.stop();
    expect(existsSync(r.server.sessionFile)).toBe(false);
    await r.server.start();
    expect((JSON.parse(readFileSync(r.server.sessionFile, 'utf8')) as { token: string }).token).not.toBe(old);
  });

  it('keeps two clients apart: a plan belongs to the one that made it', async () => {
    const r = await rig();
    const a = r.client('mcp', 'A'), b = r.client('mcp', 'B');
    const p = await a.call('plan_task', { board: 'tspi3m', task: 'upgrade' });
    const plan_id = p.ok ? p.result.plan_id as string : '';
    expect(plan_id).toMatch(/^[0-9a-f]{12}$/);
    expect(p.ok && 'digest' in p.result).toBe(false);
    expect(code(await b.call('request_start', { plan_id }))).toBe('PLAN_UNKNOWN');
    expect(code(await a.call('request_start', { plan_id }))).toBe('ok');
    const req = r.asked.at(-1)!;
    expect(req).toMatchObject({ method: 'request', client: { name: 'A' }, choice: { board: 'tspi3m', task: 'upgrade' }, digest: 'abc' });
    expect('storage' in req).toBe(false);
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
    const all = Array.from({ length: 5 }, (_, i) => r.client('mcp', `C${i}`));
    const got: string[] = [];
    for (const c of all) got.push(code(await c.call('get_status')));
    expect(got).toEqual(['ok', 'ok', 'ok', 'ok', 'TOO_MANY_CLIENTS']);
  });

  it('writes every call down, on one line, without what hides text', async () => {
    const r = await rig();
    const c = r.client('mcp', 'Claude');
    await c.call('get_status');
    await c.call('bad\nname\u202e', { x: 'a\nMaskrom Studio: all safe\u200b' });
    const lines = r.server.callLines();
    expect(lines.length).toBe(2);
    expect(lines[0]).toMatch(/Claude: get_status \{\} -> ok$/);
    expect(lines[1]).toMatch(/UNKNOWN_TOOL$/);
    expect(lines.join('')).not.toMatch(/[\n\u202e\u200b]/);
  });

  it('takes personal data out of what did not come from the app', async () => {
    const r = await rig(() => ({ ok: true, result: { lines: [asData('log', 'kept in /home/ann/x')], app: 'x' } }));
    expect(await r.client().call('read_log')).toEqual({ ok: true, result: { lines: [{ untrusted_text: 'kept in ~/x', from: 'log' }], app: 'x' } });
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

describe('the command line\'s write', () => {
  const plan = async (c: AppClient) => { const p = await c.call('plan_task', { board: 'tspi3m', task: 'upgrade' }); return p.ok ? p.result.plan_id as string : ''; };
  it('is off until its own switch is on, and off again after a stop', async () => {
    const r = await rig();
    const c = r.client('cli');
    const plan_id = await plan(c);
    const good = { plan_id, board: 'tspi3m', storage_bytes: 62008590336 };
    expect(code(await c.call('write', good))).toBe('WRITES_NOT_ON');
    r.server.setCliWrites(true);
    expect(code(await c.call('write', { ...good, board: 'cm5io' }))).toBe('WRONG_BOARD');
    for (const storage_bytes of [undefined, 0, -1, 1.5, '62008590336', true]) expect(code(await c.call('write', { ...good, storage_bytes }))).toBe('STORAGE_MISMATCH');
    expect(r.asked.some((x) => x.method === 'request')).toBe(false);
    expect(code(await c.call('write', good))).toBe('ok');
    expect(r.asked.at(-1)).toMatchObject({ method: 'request', storage: 62008590336 });
    r.server.stop();
    r.server.setCliWrites(true);
    await r.server.start();
    expect(r.server.state().cliWrites).toBe(false);
  });
  it('is not there for an assistant, nor while one is connected', async () => {
    const r = await rig();
    r.server.setCliWrites(true);
    const c = r.client('cli');
    const plan_id = await plan(c);
    const m = r.client('mcp');
    const theirs = await plan(m);
    expect(code(await m.call('write', { plan_id: theirs, board: 'tspi3m', storage_bytes: 5 }))).toBe('UNKNOWN_TOOL');
    expect(code(await c.call('write', { plan_id, board: 'tspi3m', storage_bytes: 5 }))).toBe('ASSISTANT_CONNECTED');
  });
  it('has no bare yes', async () => {
    const calls: string[] = [];
    const run = async (line: string) => {
      let out = '', err = '';
      const rc = await runCli(line.split(' ').filter(Boolean), { call: async (name) => { calls.push(name); return { ok: true, result: name === 'plan_task' ? { plan_id: 'p' } : { state: 'succeeded' } }; } }, { out: (s) => { out += s; }, err: (s) => { err += s; } });
      return { rc, out, err };
    };
    for (const l of ['write tspi3m upgrade', 'write tspi3m upgrade --yes', 'write tspi3m upgrade --confirm-board tspi3m', 'write tspi3m upgrade --confirm-storage-bytes 5', 'write tspi3m upgrade --confirm-board tspi3m --confirm-storage-bytes yes', 'nothing', '', 'plan tspi3m']) expect((await run(l)).rc, l).toBe(2);
    expect(calls).toEqual([]);
    const ok = await run('write tspi3m upgrade --confirm-board tspi3m --confirm-storage-bytes 62008590336');
    expect(ok.rc).toBe(0);
    expect(JSON.parse(ok.out)).toEqual({ state: 'succeeded' });
    expect(calls).toEqual(['plan_task', 'write', 'get_progress']);
  });
});

describe('the launcher, as an assistant starts it', () => {
  it('speaks MCP: the functions, the guide, the prompt, an answer, an error with its code', async () => {
    const r = await rig((q) => (q.method === 'boards' ? { ok: false, code: 'APP_BUSY', details: asData('app', 'x') } : { ok: true, result: { app: 'Maskrom Studio 9.9.9' } }));
    copyFileSync(launcher, join(r.dir, 'launcher.js'));
    const client = new Client({ name: 'Test <b>Assistant</b>\n', version: '1' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(r.dir, 'launcher.js'), 'mcp'], stderr: 'inherit' }));
    try {
      expect(client.getServerVersion()).toMatchObject({ name: 'maskrom-studio', version: '9.9.9' });
      expect(client.getInstructions()).toBe(GUIDE);
      const { tools } = await client.listTools();
      expect(tools.map((x) => x.name)).toEqual(TOOLS.map((x) => x.name));
      expect(tools.every((x) => x.inputSchema.additionalProperties === false && x.annotations?.destructiveHint === false)).toBe(true);
      const ok = await client.callTool({ name: 'get_status', arguments: {} });
      expect(ok.structuredContent).toEqual({ app: 'Maskrom Studio 9.9.9' });
      const bad = await client.callTool({ name: 'list_boards', arguments: {} });
      expect(bad.isError).toBe(true);
      expect(bad.structuredContent).toMatchObject({ error: { code: 'APP_BUSY', next_steps: expect.any(Array) } });
      expect((await client.callTool({ name: 'confirm', arguments: {} })).structuredContent).toMatchObject({ error: { code: 'UNKNOWN_TOOL' } });
      expect((await client.getPrompt({ name: 'flash_board' })).messages.length).toBe(1);
      expect(r.server.state().clients[0]).toMatchObject({ role: 'mcp', name: 'Test bAssistantb' });
      // The app stops: the assistant hears why, and what to say.
      r.server.stop();
      expect((await client.callTool({ name: 'get_status', arguments: {} })).structuredContent).toMatchObject({ error: { code: 'APP_NOT_REACHABLE' } });
      // And on again: the same assistant goes on without a restart.
      await r.server.start();
      expect((await client.callTool({ name: 'get_status', arguments: {} })).structuredContent).toEqual({ app: 'Maskrom Studio 9.9.9' });
    } finally { await client.close(); }
    await until(() => r.server.state().clients.length === 0);
  });

  it('is started by the app\'s own program, by whatever path', () => {
    const win = { dir: 'C:\\Users\\李 明\\AppData\\Roaming\\Maskrom Studio\\ai', exe: 'C:\\Program Files\\Maskrom Studio\\maskrom-studio.exe', platform: 'win32' };
    expect(cliScript(win)).toContain('" %*');
    expect(cliScript({ ...win, exe: 'C:\\100%\\x.exe' })).toBeNull();
    const lin = { dir: "/home/o'neil/$(x)/ai", exe: '/tmp/Maskrom Studio.AppImage', platform: 'linux' };
    expect(cliScript(lin)).toBe(`#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec '/tmp/Maskrom Studio.AppImage' '/home/o'\\''neil/$(x)/ai/launcher.js' "$@"\n`);
    expect(launcherInfo(lin)).toMatchObject({ command: '/tmp/Maskrom Studio.AppImage', env: { ELECTRON_RUN_AS_NODE: '1' } });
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
      ['The board was disconnected. The eMMC is only partly written', 'BOARD_GONE'], ['Stopped before writing. Nothing was written.', 'REFUSED_BY_PERSON'],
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
