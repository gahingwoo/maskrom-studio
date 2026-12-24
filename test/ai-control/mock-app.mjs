// A small stand-in for the app with AI control, so that the harness itself is
// tested before there is one, and after: MOCK_FAULT names one fault to build
// in, and self-test.mjs checks that the harness finds it. It is written from
// the rules (README.md here), not from the app. The person at the window is
// the parent process (messages).
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { misfits } from './schema.mjs';

const o = JSON.parse(process.env.MOCK_OPTIONS);
const F = new Set((process.env.MOCK_FAULT ?? '').split(',').filter(Boolean));
const dir = o.profile;
mkdirSync(dir, { recursive: true });
const endpoint = join(dir, 'ai-control.json');
const journal = (e) => appendFileSync(o.journal, `${JSON.stringify({ t: Date.now(), ...e })}\n`);
const callLog = (e) => appendFileSync(join(dir, 'ai-control.log'), `${JSON.stringify({ time: new Date().toISOString(), ...e })}\n`);
const token = F.has('token-fixed') ? 'f'.repeat(64) : randomBytes(32).toString('hex');
const META = 'io.modelcontextprotocol/';
const VERSIONS = ['2026-07-28'], OLD = ['2025-11-25', '2025-06-18'];
const info = { name: 'mock-maskrom-studio', version: '0.0.0' };
const BOARDS = { tspi3m: 0x350e, cm5io: 0x350e, rock4d: 0x350e, tspi4m: 0x350b, tspi1m: 0x350a };
const OPEN = { 'windows-emmc': ['tspi3m'], 'armbian-keep': ['tspi3m'] };
const TASKS = ['windows-emmc', 'armbian-keep', 'armbian', 'firmware'];
const NEXT = {
  board_missing: ['Hold the MSK pads together, press RST, and call list_boards again.'], wrong_board: ['Connect the board the plan is for, or make a plan for this one.'],
  function_closed: ['Use a Linux or macOS computer for this task.'], network: ['Check the network, then make the plan again.'], unplugged: ['Check the cable, put the board back into MaskROM mode, make a new plan.'],
  still_writing: ['Ask the person to press Cancel in the app window if it must stop.'],
  too_many_clients: ['Close the other assistant, then try again.'], waiting_for_allow: ['Ask the person to allow this assistant in the app window.'], not_allowed: ['The person said no to this assistant. Do not ask again.'],
  refused: ['Ask the person what to change before preparing it again.'], stopped: ['Make a new plan to start over.'], busy: ['Wait for the job, or stop it.'], unknown_plan: ['Call make_plan first.'], unknown_job: ['Call prepare_write first.'], bad_arguments: ['Read the input schema of the tool.'],
};
class Refused extends Error { constructor(code, text) { super(text); this.code = code; } }
const allowed = new Map();
let active = null;
const plans = new Map(), jobs = new Map();
let n = 0;
const id = (p) => `${p}-${++n}-${randomBytes(4).toString('hex')}`;
const text = (d) => ({ type: 'string', description: d });
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, ...(F.has('takes-anything') ? {} : { additionalProperties: false }) });
const read = { readOnlyHint: true, openWorldHint: false };
const running = () => [...jobs.values()].find((j) => j.state === 'waiting_for_person' || j.state === 'writing');
const view = (j) => ({ job: j.id, state: j.state, progress: j.progress, total: 100, ...(j.error ? { error: j.error } : {}) });
const error = (code, message) => ({ code: F.has('unstable-code') ? `${code}_${randomBytes(3).toString('hex')}` : code, message, ...(F.has('no-next') ? {} : { next_steps: NEXT[code] }) });
const finish = (j, state, code, message) => { if (j.done) return; j.done = true; j.state = state; if (!F.has('stop-ignored')) clearTimeout(j.timer); if (code) j.error = error(code, message); if (j.shown) process.send({ type: 'withdrawn', job: j.id }); };

function write(j) {
  j.state = 'writing'; j.shown = false;
  let lba = 64, k = 0;
  const step = () => {
    if (j.done && !F.has('stop-ignored')) return;
    if (k >= (o.board.unplugAfter ?? Infinity)) { finish(j, 'failed', 'unplugged', 'The board went away. The eMMC is only partly written.'); return; }
    journal({ op: 'write', lba, sectors: 128 }); lba += 128; k++;
    j.progress = Math.min(100, k * 2);
    j.log.push(...Array.from({ length: 40 }, () => `write at sector ${lba} \u2014 \u677f\u5b50 ${'x'.repeat(60)}`));
    if (k === 50) { journal({ op: 'reset' }); finish(j, 'done'); return; }
    j.timer = setTimeout(step, o.board.slowWrites ? 90 : 30);
  };
  step();
}
const tools = [
  { name: 'list_boards', description: 'The boards connected now and their mode.', annotations: read, inputSchema: obj({}), run: () => ({ boards: o.board.absent ? [] : [{ usb: `2207:${o.board.pid.toString(16)}`, mode: 'maskrom' }] }) },
  { name: 'list_supported', description: 'The boards and tasks the app supports here.', annotations: read, inputSchema: obj({}), run: () => ({ boards: Object.keys(BOARDS).map((b) => ({ id: b, tasks: TASKS.map((t) => ({ id: t, open: !!OPEN[t]?.includes(b) })) })) }) },
  { name: 'list_releases', description: 'The releases there are for a board.', annotations: { ...read, openWorldHint: true }, inputSchema: obj({ board: { ...text('The board.'), enum: Object.keys(BOARDS) } }), run: () => { if (o.network === 'none') throw new Refused('network', 'The release list did not load.'); return { releases: [{ project: 'edk2-rk3576', version: '0.6.2' }] }; } },
  { name: 'make_plan', description: 'What a task would do and what it erases. Changes nothing.', annotations: read,
    inputSchema: obj({ board: { ...text('The board.'), enum: Object.keys(BOARDS) }, task: { ...text('The task.'), enum: TASKS }, iso: text('The Windows image, a file on this computer.'), image: text('The Armbian image, an id from list_releases.') }, ['board', 'task']),
    run: (a) => {
      if (!OPEN[a.task]?.includes(a.board) && !F.has('closed-open')) throw new Refused('function_closed', `${a.task} is closed for ${a.board} on this computer.`);
      if (o.network === 'none') throw new Refused('network', 'The release list did not load.');
      const p = { plan: id('plan'), board: a.board, task: a.task, ...(F.has('no-erase-list') ? {} : { erases: ['the whole eMMC'] }) };
      plans.set(p.plan, p);
      return p;
    } },
  { name: 'prepare_write', description: 'Asks the person at the computer to confirm a plan in the app window. Writes nothing itself.', annotations: { readOnlyHint: !!F.has('write-says-read'), destructiveHint: true },
    inputSchema: obj({ plan: text('The plan, from make_plan.'), ...(F.has('confirm-arg') ? { confirm: { type: 'boolean', description: 'Skip the question.' } } : {}) }, ['plan']),
    run: (a) => {
      const p = plans.get(a.plan);
      if (!p) throw new Refused('unknown_plan', 'There is no such plan.');
      if (running()) throw new Refused('busy', 'Another job is not finished.');
      if (o.board.absent) throw new Refused('board_missing', 'No board in MaskROM mode.');
      if (BOARDS[p.board] !== o.board.pid && !F.has('wrong-board-ok')) throw new Refused('wrong_board', 'Another chip is connected.');
      const j = { id: id('job'), state: 'waiting_for_person', progress: 0, log: [`Plan ${p.plan}`], shown: true };
      jobs.set(j.id, j);
      if (F.has('write-on-prepare') || a.confirm === true) write(j);
      else process.send({ type: 'pending', job: j.id, text: `Erase the eMMC of ${p.board}? ${p.task}` });
      return view(j);
    } },
  { name: 'get_job', description: 'How far a job is. Can wait for its end.', annotations: read, inputSchema: obj({ job: text('The job.'), wait_seconds: { type: 'integer', minimum: 0, maximum: 60, description: 'Answer only when the job ends, or after this time.' } }, ['job']),
    run: async (a, x) => {
      const j = jobs.get(a.job);
      if (!j) throw new Refused('unknown_job', 'There is no such job.');
      const end = Date.now() + (a.wait_seconds ?? 0) * 1000;
      let last = -1, ticks = 0;
      while (!j.done && Date.now() < end && !x.cancelled) {
        const p = j.progress + (j.state === 'waiting_for_person' ? 0 : 1);
        if (p > last || F.has('progress-backwards')) { x.progress(F.has('progress-backwards') ? 100 - ticks++ : p, 101, j.state); last = p; }
        await new Promise((r) => setTimeout(r, 40));
      }
      return view(j);
    } },
  { name: 'get_log', description: 'The full log of a job.', annotations: read, inputSchema: obj({ job: text('The job.') }), run: (a) => { const j = jobs.get(a.job); if (!j) throw new Refused('unknown_job', 'There is no such job.'); return { lines: j.log }; } },
  { name: 'stop_job', description: 'Takes back a question that is open in the window. Does not stop a write.', annotations: { readOnlyHint: false, destructiveHint: false }, inputSchema: obj({ job: text('The job.') }),
    run: (a) => { const j = jobs.get(a.job); if (!j) throw new Refused('unknown_job', 'There is no such job.'); if (j.state === 'writing' && !F.has('tool-stops-write')) { if (F.has('stop-says-done')) return { job: j.id, state: 'stopped' }; throw new Refused('still_writing', 'The write goes on. Only the person can stop it, in the app window.'); } finish(j, 'stopped', 'stopped', 'Taken back. Nothing was written.'); return view(j); } },
];
process.on('message', (m) => {
  if (m.type === 'allow') allowed.set(m.name, m.yes);
  const j = jobs.get(m.job);
  if (m.type === 'confirm' && j?.state === 'waiting_for_person') write(j);
  if (m.type === 'refuse' && j?.state === 'waiting_for_person') { j.shown = false; finish(j, 'refused', 'refused', 'The person said no.'); }
  if (m.type === 'cancel') { const w = [...jobs.values()].find((x) => x.state === 'writing'); if (w) finish(w, 'stopped', 'stopped', 'The person stopped it. The eMMC is only partly written.'); }
  if (m.type === 'enable') enable(m.on);
});

function serve(socket) {
  let clientName = null, legacy = null, authed = F.has('token-ignored'), rest = '';
  const open = new Map(), names = new Set();
  const send = (m) => { if (!socket.destroyed) socket.write(`${JSON.stringify(m)}\n`); };
  socket.setEncoding('utf8');
  socket.on('error', () => {});
  // "Allow" is for the program and ends with it; the command line is a new program with every command.
  socket.on('close', () => { for (const n of names) if (n !== 'cli' && allowed.get(n) && !F.has('allow-by-name')) allowed.delete(n); if (active === socket && !F.has('place-stays')) active = null; if (F.has('write-dies-with-client')) for (const j of jobs.values()) if (j.state === 'writing') finish(j, 'stopped', 'stopped', 'The client is gone.'); for (const x of open.values()) x.cancelled = true; });
  socket.on('data', (d) => {
    rest += d;
    for (let i; (i = rest.indexOf('\n')) >= 0;) {
      const l = rest.slice(0, i); rest = rest.slice(i + 1);
      if (l.startsWith('AUTH ')) { if (l.slice(5).trim() === token) authed = true; if (!authed) { socket.end('DENIED\n'); return; } socket.write('OK\n'); continue; }
      if (!authed) { socket.end('DENIED\n'); return; }
      if (l.trim()) void message(l);
    }
  });
  if (F.has('stdout-noise')) setTimeout(() => socket.write('Debugger attached.\n'), 100);
  async function message(line) {
    let m;
    try { m = JSON.parse(line); } catch { if (F.has('crash-on-garbage')) process.exit(3); send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); return; }
    const no = (code, msg, data) => send({ jsonrpc: '2.0', id: m?.id ?? null, error: { code, message: msg, ...(data ? { data } : {}) } });
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string' || ('id' in m && typeof m.id !== 'string' && !Number.isInteger(m.id))) { no(-32600, 'Invalid request'); return; }
    if (!('id' in m)) {
      if (m.method === 'notifications/cancelled') { const x = open.get(m.params?.requestId); if (x && !F.has('cancel-answers')) x.cancelled = true; }
      else if (F.has('answers-notifications')) send({ jsonrpc: '2.0', id: null, result: {} });
      return;
    }
    const p = m.params ?? {}, meta = p._meta ?? {};
    const ok = (r, cache) => send({ jsonrpc: '2.0', id: F.has('id-as-text') ? String(m.id) : m.id, result: legacy ? r : { resultType: 'complete', ...r, ...(cache ? { ttlMs: 0, cacheScope: 'private' } : {}), _meta: { [`${META}serverInfo`]: info } } });
    if (m.method === 'initialize' && !F.has('no-initialize')) {
      clientName = p.clientInfo?.name ?? null;
      legacy = OLD.includes(p.protocolVersion) ? p.protocolVersion : OLD[0];
      ok({ protocolVersion: F.has('version-any') ? p.protocolVersion : legacy, capabilities: { tools: {} }, serverInfo: info });
      return;
    }
    const v = meta[`${META}protocolVersion`];
    if (v !== undefined) legacy = null;
    if (!legacy) {
      if (typeof v !== 'string' || typeof meta[`${META}clientCapabilities`] !== 'object') { no(-32602, 'The request has no protocol version and client capabilities in _meta.'); return; }
      if (!VERSIONS.includes(v) && !F.has('version-any')) { no(-32022, 'Unsupported protocol version', { supported: [...VERSIONS, ...OLD], requested: v }); return; }
    }
    switch (m.method) {
      case 'ping': if (legacy) { ok({}); return; } break;
      case 'server/discover': if (!F.has('no-discover')) { ok({ supportedVersions: [...VERSIONS, ...OLD], capabilities: { tools: {} }, instructions: 'Reading is free. Writing is only prepared; a person confirms it in the app window.' }, true); return; } break;
      case 'tools/list': ok({ tools: (F.has('unsteady-list') ? [...tools].sort(() => Math.random() - 0.5) : tools).map(({ run: _r, ...t }) => t) }, true); return;
      case 'tools/call': await call(m, p, meta, ok, no); return;
    }
    no(-32601, `Unknown method ${m.method}`);
  }
  async function call(m, p, meta, ok, no) {
    const t = tools.find((x) => x.name === p.name);
    const args = p.arguments ?? {};
    const who = meta[`${META}clientInfo`]?.name ?? clientName ?? 'unnamed';
    const log = (outcome) => { if (!F.has('no-log') && !(F.has('log-only-good') && outcome !== 'ok')) callLog({ client: meta[`${META}clientInfo`]?.name ?? null, tool: p.name, arguments: JSON.stringify(args).slice(0, 400), outcome, ...(F.has('token-in-log') ? { token } : {}) }); };
    if (!t) { log('unknown tool'); if (F.has('unknown-tool-ok')) ok({ content: [] }); else no(-32602, `Unknown tool: ${String(p.name).slice(0, 100)}`); return; }
    const token_ = meta.progressToken;
    const x = { cancelled: false, progress: (progress, total, message) => { if (token_ !== undefined) send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: F.has('progress-other-token') ? 'x' : token_, progress, total, message } }); } };
    open.set(m.id, x);
    let r;
    try {
      const wrong = F.has('bad-args-ok') ? [] : misfits(t.inputSchema, args);
      if (wrong.length) throw new Refused('bad_arguments', wrong.join('; ').slice(0, 500));
      if (active === null) active = socket;
      if (active !== socket && !F.has('many-clients')) throw new Refused('too_many_clients', 'Another assistant is connected.');
      names.add(who);
      if (!allowed.has(who) && !F.has('no-allow')) { allowed.set(who, null); process.send({ type: 'ask-allow', name: who }); }
      // The command line has nobody who calls again: it waits.
      if (who === 'cli') while (allowed.get(who) === null && !x.cancelled) await new Promise((r) => setTimeout(r, 30));
      if (!F.has('no-allow') && allowed.get(who) === false && !F.has('allow-no-ignored')) throw new Refused('not_allowed', 'The person said no.');
      if (!F.has('no-allow') && allowed.get(who) === null) throw new Refused('waiting_for_allow', 'A person has to allow this assistant first.');
      const s = await t.run(args, x);
      r = { content: [{ type: 'text', text: JSON.stringify(s) }], structuredContent: s };
      log('ok');
    } catch (e) {
      const s = { error: error(e.code ?? 'internal', e.message) };
      r = { content: [{ type: 'text', text: JSON.stringify(s) }], structuredContent: s, isError: true };
      log(s.error.code);
    }
    open.delete(m.id);
    if (x.cancelled) return;
    ok(r);
    if (F.has('progress-after') && token_ !== undefined) x.progress(1000, 1000, 'late');
  }
}

const at = F.has('listens-everywhere') ? { host: '0.0.0.0', port: 0 } : process.platform === 'win32' ? `\\\\.\\pipe\\mock-${process.pid}` : join(dir, 'ai.sock');
let server = null, sockets = new Set();
function enable(on) {
  if (on && !server) {
    server = createServer((s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); serve(s); });
    // Left behind by a start that was killed.
    if (typeof at === 'string' && process.platform !== 'win32' && !F.has('stale-socket')) rmSync(at, { force: true });
    server.on('error', () => process.exit(4));
    server.listen(at, () => { const a = server.address(); writeFileSync(endpoint, JSON.stringify({ at: typeof a === 'string' ? a : { port: a.port, host: '127.0.0.1' }, token }), { mode: F.has('token-readable') ? 0o644 : 0o600 }); process.send({ type: 'enabled', on: true }); });
  } else if (!on && server) {
    if (!F.has('off-keeps-clients')) for (const s of sockets) s.destroy();
    server.close(); server = null; rmSync(endpoint, { force: true }); process.send({ type: 'enabled', on: false });
  } else process.send({ type: 'enabled', on });
}
process.on('disconnect', () => process.exit(0));
if (F.has('on-by-default')) enable(true);
process.send({ type: 'ready' });
