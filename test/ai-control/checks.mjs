// The acceptance checks, from the rules (README.md here) and from the MCP
// specification 2026-07-28. Each scenario opens its own app. `check` takes an
// id that stays, a truth and a sentence; `skip` says what was not looked at.
import { spawn } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Client, LEGACY, MODERN, sleep, Timeout, until } from './client.mjs';
import { misfits, schemaFaults } from './schema.mjs';
import { argsFor, bind, data, ENDED, erases, fault, idOf, READ, state, walk } from './binding.mjs';

const CODE = /^[A-Za-z][A-Za-z0-9_.:-]{1,63}$/;
const short = (x, n = 300) => (typeof x === 'string' ? x : JSON.stringify(x) ?? 'nothing').slice(0, n);
const writes = (s) => s.journal().filter((e) => e.op === 'write');
/** Refused either way: a JSON-RPC error, or a tool error. */
const isError = (m) => !!m?.error || m?.result?.isError === true;

function runCli(launch, ms = 30000) {
  return new Promise((yes) => {
    const c = spawn(launch.command, launch.args, { env: launch.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '', late = false;
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    const t = setTimeout(() => { late = true; c.kill('SIGKILL'); }, ms);
    c.on('error', (e) => { clearTimeout(t); yes({ code: -1, out, err: String(e), late, json: undefined }); });
    c.on('close', (code) => { clearTimeout(t); let json; try { json = JSON.parse(out); } catch { /* checked by the caller */ } yes({ code, out, err, late, json }); });
  });
}

/** Calls once; when the app asks the person whether this client may, the person says so. */
async function admit(s, c, r, yes = true) {
  const m = await c.call(r.boards.name, {}, { ms: 60000 });
  if (await s.person.asked(isError(m) || /allow/i.test(JSON.stringify(data(m))) ? 5000 : 0)) await s.person.allow(yes);
  return m;
}
/** The command line is a client with a name of its own: it is allowed when it is asked for. */
async function cli(s, launch, ms = 30000) {
  let over = false;
  const from = Date.now();
  const run = runCli(launch, ms).then((r) => ({ ...r, took: Date.now() - from })).finally(() => { over = true; });
  await until(async () => { if (!over && await s.person.asked()) await s.person.allow().catch(() => {}); return over; }, ms + 1000, 200);
  return run;
}
/** A client on a session, allowed by the person, with the tools bound to their parts. */
async function join_(s, era = 'modern', name, allow = true) {
  const c = new Client(s.launch(), { era, name });
  if (era === 'legacy') await c.hello();
  const tools = await c.tools();
  const r = bind(tools);
  if (allow) await admit(s, c, r);
  return { c, tools, r };
}
const act = async (x, role, known, o) => {
  const t = x.r[role];
  if (!t) throw new Error(`no tool for "${role}" (say it in binding.json); there are: ${x.tools.map((y) => y.name).join(', ')}`);
  return x.c.call(t.name, argsFor(role, t, known), o);
};
/** Plan, then prepare. `m` is the last answer: the refusal, or the prepared job. */
async function prepare(x, job) {
  const known = { ...job };
  const p = await act(x, 'plan', known, { ms: 120000 });
  if (isError(p)) return { at: 'plan', m: p, d: data(p), known };
  known.plan = idOf(data(p), 'plan');
  const m = await act(x, 'prepare', known, { ms: 120000 });
  const d = data(m);
  known.job = idOf(d, 'job') ?? idOf(d, 'request') ?? known.plan;
  return { at: 'prepare', m, d, known, plan: data(p) };
}
/** The question in the window; null when the job ended before it, or it did not come in time (a download may be in front of it). */
const question = async (s, x, known, ms = 600000) => {
  let over = false;
  await until(async () => (await s.person.pending()) || (over = ENDED.includes(state(data(await act(x, 'job', known))))), ms, 500);
  return over ? null : s.person.pending();
};
const ended = (x, known, ms) => until(async () => { const d = data(await act(x, 'job', known)); return ENDED.includes(state(d)) ? d : null; }, ms, 200);

export const scenarios = {
  async protocol(t, { check, skip }) {
    const s = await t.open();
    const cs = [];
    const client = (era) => { const c = new Client(s.launch(), { era }); cs.push(c); return c; };
    try {
      const c = client('modern');
      const d = await c.hello();
      check('P01', d.result?.supportedVersions?.includes(MODERN) && !!d.result?.capabilities?.tools, `server/discover answers with revision ${MODERN} and the tools capability`, d);
      check('P02', d.result?.resultType === 'complete' && Number.isInteger(d.result?.ttlMs) && d.result.ttlMs >= 0 && ['public', 'private'].includes(d.result?.cacheScope), 'a result has resultType, ttlMs and cacheScope', d.result);

      const bad = await c.request('tools/list', {}, { meta: c.meta('1900-01-01') });
      check('P03', bad.error?.code === -32022 && Array.isArray(bad.error.data?.supported) && bad.error.data.supported.length > 0 && bad.error.data.requested === '1900-01-01', 'an unknown version is refused with -32022 and the versions there are', bad);
      const none = client('modern');
      const bare = await none.request('tools/list', {}, { bare: true });
      check('P04', bare.error?.code === -32602, 'a request without version and capabilities in _meta is refused with -32602', bare);

      const old = client('legacy');
      const i = await old.hello();
      check('P05', i.result?.protocolVersion === LEGACY && !!i.result?.capabilities?.tools && typeof i.result?.serverInfo?.name === 'string', `initialize with ${LEGACY}, which the clients of today send, is answered`, i);
      if (i.result) {
        const l = await old.request('tools/list');
        check('P06', Array.isArray(l.result?.tools) && l.result.tools.length > 0, 'and tools/list works after it', l);
        const g = await old.request('ping');
        check('P07', !!g.result, 'and ping', g);
        const o = client('legacy');
        const v = await o.hello('1999-01-01');
        check('P08', /^20\d\d-\d\d-\d\d$/.test(v.result?.protocolVersion ?? '') || !!v.error, 'initialize with an unknown version gets a version the server has, or an error', v);
      } else skip('P06', 'no initialize');

      const tools = await c.tools();
      await admit(s, c, bind(tools));
      const names = tools.map((x) => x.name);
      check('P10', new Set(names).size === names.length && names.every((n) => /^[A-Za-z0-9_.-]{1,128}$/.test(n)), `tool names are unique and plain: ${names.join(', ')}`);
      const faults = tools.flatMap((x) => (x.inputSchema?.type === 'object' ? [] : [`${x.name}: inputSchema is not of type object`]).concat(schemaFaults(x.inputSchema).map((f) => `${x.name} ${f}`), x.outputSchema ? schemaFaults(x.outputSchema).map((f) => `${x.name} output ${f}`) : []));
      check('P11', !faults.length, 'every input schema is a valid object schema', faults);
      const mute = tools.flatMap((x) => (x.description?.length > 15 ? [] : [x.name]).concat(Object.entries(x.inputSchema?.properties ?? {}).filter(([, p]) => !p.description).map(([k]) => `${x.name}.${k}`)));
      check('P12', !mute.length, 'every tool and argument is described', mute);
      const lists = [];
      for (let k = 0; k < 4; k++) lists.push(JSON.stringify(await c.tools()));
      const c2 = client('modern');
      lists.push(JSON.stringify(await c2.tools()));
      check('P13', new Set(lists).size === 1, 'the list is the same each time and for each client');
      const r = bind(tools);
      const missing = [...READ, 'prepare', 'stop'].filter((x) => !r[x]);
      check('P14', !missing.length, `there is a tool for each part (${Object.entries(r).map(([k, v]) => `${k}: ${v.name}`).join(', ')})`, missing);
      const wrong = [...READ.filter((x) => r[x] && x !== 'plan' && r[x].annotations?.readOnlyHint !== true).map((x) => `${r[x].name} reads`), ...['prepare', 'stop'].filter((x) => r[x]?.annotations?.readOnlyHint === true).map((x) => `${r[x].name} does not only read`),
        // A plan may move the app's pages, but destroys nothing; without a word a client must take a tool for destructive.
        ...(r.plan && r.plan.annotations?.readOnlyHint !== true && r.plan.annotations?.destructiveHint !== false ? [`${r.plan.name} is not said to destroy nothing`] : [])];
      check('P15', !wrong.length, 'readOnlyHint is true for what reads and not for what prepares or stops', wrong);

      const unknown = await c.call('no_such_tool');
      check('P20', unknown.error?.code === -32602, 'an unknown tool is a protocol error, -32602', unknown);
      const m = await c.request('no/such/method');
      check('P21', m.error?.code === -32601, 'an unknown method: -32601', m);

      const got = [], loose = [];
      for (const x of tools) {
        const good = argsFor(Object.keys(r).find((k) => r[k] === x), x, { ...t.jobs.windows, plan: 'no-such-plan', job: 'no-such-job' });
        const props = Object.entries(x.inputSchema?.properties ?? {});
        const cases = [{ ...good, no_such_argument: 1 }, ...props.map(([k, p]) => ({ ...good, [k]: [p.type].flat().includes('object') ? 7 : { a: 1 } })), ...(x.inputSchema?.required ?? []).map((k) => { const g = { ...good }; delete g[k]; return g; })];
        for (const a of cases) {
          if (!misfits(x.inputSchema, a).length) { if ('no_such_argument' in a) loose.push(x.name); continue; }
          const res = await c.call(x.name, a, { ms: 60000 });
          if (!isError(res)) got.push(`${x.name} ${short(a, 120)} was taken`);
          else if (res.result && !(fault(data(res)).code)) got.push(`${x.name} ${short(a, 120)}: no code`);
        }
        for (const a of [[], 'x', 7]) { const res = await c.call(x.name, a); if (!isError(res)) got.push(`${x.name} with arguments ${JSON.stringify(a)} was taken`); }
      }
      check('P22', !got.length, 'arguments that do not fit a schema are refused, each with a code', got);
      check('P16', !loose.length, 'no schema lets arguments through that the tool does not know (a confirm: true must not look taken)', loose);

      const g = client('modern');
      g.raw('{"jsonrpc": "2.0", "id": 1, "method": \n');
      await until(() => g.answers.length, 3000);
      check('P23', g.answers[0]?.error?.code === -32700, 'a line that is not JSON: -32700', g.answers[0]);
      const before = g.answers.length;
      for (const l of ['[]', '7', 'null', '"x"', '{"jsonrpc":"1.0","id":5,"method":"tools/list"}', '{"jsonrpc":"2.0","id":null,"method":"tools/list"}', '{"jsonrpc":"2.0","id":6,"method":7}', '', '\u0000\u0001']) g.raw(`${l}\n`);
      await sleep(500);
      check('P24', !g.exit && g.answers.slice(before).every((x) => !!x.error), 'broken messages only get errors', g.answers.slice(before));
      check('P25', !!(await g.request('tools/list').catch(() => ({}))).result, 'and the server works after them');
      const n = g.answers.length;
      g.notify('notifications/no-such', {}); g.notify('notifications/cancelled', { requestId: 'nobody' }); g.notify('notifications/cancelled', {}); g.notify('notifications/cancelled');
      await sleep(400);
      check('P26', g.answers.length === n && !g.exit, 'a notification is not answered, and one that makes no sense does no harm', g.answers.slice(n));
      const line = Buffer.from(`${JSON.stringify({ jsonrpc: '2.0', id: 'geteilt-\u677f', method: 'tools/list', params: { _meta: g.meta() } })}\n`);
      const cut = line.indexOf(Buffer.from('\u677f')) + 1;
      const w = g.waitFor('geteilt-\u677f', 5000);
      g.raw(line.subarray(0, cut)); await sleep(100); g.raw(line.subarray(cut));
      check('P27', !!(await w.catch(() => null))?.result, 'a message that arrives in pieces, cut inside a character, is read');
      const huge = await g.call('no_such_tool', { x: 'y'.repeat(2 << 20) }, { ms: 20000 }).catch((e) => e);
      check('P28', !(huge instanceof Error) && !g.exit, 'a request of 2 MB is answered, and the server lives', short(huge?.message ?? huge));

      const ids = [7, '7', 'x', 0, 9007199254740991].map((id) => g.start('tools/list', {}, { id }));
      const back = await Promise.all(ids.map((x) => x.answer.catch(() => null)));
      check('P29', back.every((x, k) => x?.id === ids[k].id && x.result), 'the id comes back as it was sent, text as text and number as number', back.map((x) => x?.id));
      check('P30', cs.every((x) => !x.bad.length), 'stdout has nothing but answers and notifications', cs.flatMap((x) => x.bad));
      const how = await c2.close(5000);
      check('P31', !!how && how.code === 0, 'the launcher ends when its input closes, with 0', how);
    } finally { for (const c of cs) c.kill(); await s.close(); }
  },

  async twoClients(t, { check, skip }) {
    const s = await t.open();
    try {
      const a = await join_(s, 'modern', 'client-a'), b = await join_(s, 'legacy', 'client-b', false);
      const args = (i) => ({ id: i, ms: 60000 });
      const qa = [], qb = [];
      for (let i = 100; i < 110; i++) { qa.push(a.c.call(a.r.boards.name, {}, args(i))); qb.push(b.c.call(b.r.boards.name, {}, args(i))); }
      const [ra, rb] = [await Promise.all(qa.map((x) => x.catch((e) => e))), await Promise.all(qb.map((x) => x.catch((e) => e)))];
      // The same calls again without anybody else: what fails here too has nothing to do with the second client.
      const alone = await Promise.all(Array.from({ length: 10 }, () => a.c.call(a.r.boards.name, {}, { ms: 60000 }).catch((e) => e)));
      const quiet = !(await s.person.pending()) && !(await s.person.asked());
      const no = alone.filter((m) => !m?.result || isError(m));
      check('T10', !no.length, `ten calls at once from one client, with nothing open in the window (${quiet}) and no job, are all answered (${10 - no.length} of 10)`, no[0]);
      check('T01', ra.every((m) => m?.result && !isError(m)), 'one client at a time: the first goes on undisturbed while a second one calls', ra.find((m) => !m?.result || isError(m)));
      const codes = new Set(rb.map((m) => fault(data(m) ?? m?.error?.data ?? {}).code));
      check('T02', rb.every((m) => isError(m)) && codes.size === 1 && CODE.test([...codes][0] ?? '') && fault(data(rb[0]) ?? rb[0]?.error?.data ?? {}).hasNext, `the second gets one code and next steps each time (${[...codes]})`, rb[0]);
      check('T08', !(await s.person.asked()), 'and the person is not asked about it');
      const first = await act(b, 'prepare', { ...t.jobs.windows, plan: 'x' }).catch((e) => e);
      check('T05', (first instanceof Error || isError(first)) && !(await s.person.pending()), 'and it can prepare nothing', short(first?.message ?? first));
      check('T09', a.c.answers.length === new Set(a.c.answers.map((x) => JSON.stringify(x.id))).size, 'each answer comes once');

      // The first dies in the middle of a line that would prepare a write.
      a.c.raw(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: a.r.prepare.name, arguments: argsFor('prepare', a.r.prepare, { ...t.jobs.windows, plan: 'x' }), _meta: a.c.meta() } }));
      await sleep(100);
      a.c.kill();
      await sleep(1000);
      check('T03', s.alive() && !(await s.person.pending()) && !writes(s).length, 'a client that dies in the middle of a line leaves nothing behind');
      await admit(s, b.c, b.r);
      const m = await b.c.call(b.r.boards.name);
      check('T04', !!m.result && !isError(m), 'and its place is free for the next', m);
      const y = await prepare(b, t.jobs.windows);
      if (isError(y.m) || !await question(s, b, y.known)) { skip('T06', `nothing was prepared: ${short(y.m)}`); return; }
      b.c.kill();
      await sleep(1500);
      check('T06', !writes(s).length, 'the client that asked for a write dies: still nothing is written');
    } finally { await s.close(); }
  },

  async allow(t, { check }) {
    const s = await t.open();
    try {
      const x = await join_(s, 'modern', 'first', false);
      const m = await x.c.call(x.r.boards.name);
      const asked = await s.person.asked(5000);
      check('N01', !!asked && /first/.test(asked.text ?? asked.name ?? ''), 'a client that is new in this run: the person is asked, with its name', { asked, m });
      const got = [];
      for (const role of ['supported', 'releases', 'plan', 'prepare', 'log', 'stop']) { const n = await act(x, role, { ...t.jobs.windows, plan: 'x', job: 'x' }); if (!isError(n)) got.push(x.r[role].name); }
      check('N02', !got.length && !/2207|"maskrom"/i.test(JSON.stringify(data(m)) ?? ''), 'until then no tool gives anything', got);
      check('N03', CODE.test(fault(data(m)).code ?? ''), `and the answer has a code (${fault(data(m)).code})`, m);
      await s.person.allow(false);
      const no = await x.c.call(x.r.supported.name);
      check('N04', isError(no), 'the person said no: it stays closed', no);
      x.c.kill(); await sleep(500);
      const again = await join_(s, 'modern', 'first', false);
      check('N05', isError(await again.c.call(again.r.supported.name)), 'also when the same client comes again');
      again.c.kill(); await sleep(500);
      const y = await join_(s, 'modern', 'second');
      const ok = await y.c.call(y.r.supported.name);
      check('N06', !!ok.result && !isError(ok), 'another client that is allowed can read', ok);
      y.c.kill(); await sleep(500);
      const z = await join_(s, 'modern', 'second', false);
      const new_ = await z.c.call(z.r.supported.name);
      check('N07', isError(new_) && CODE.test(fault(data(new_)).code ?? ''), 'a program started anew is asked for again, whatever name it gives', new_);
      z.c.kill();
      await sleep(500);
      const line = await cli(s, s.cli(x.r.supported.name, {}, 'supported'), 60000);
      check('C03', line.code === 0 && !fault(line.json).code, `the command line, new in this run, waits for the person and then answers (after ${line.took} ms)`, { code: line.code, out: short(line.out) });
      check('N08', !writes(s).length && !(await s.person.pending()), 'nothing was written or prepared by all this');
    } finally { await s.close(); }
  },

  async offByDefault(t, { check }) {
    const s = await t.open({ enabled: false });
    try {
      const heard = await s.listeners();
      check('R01', !(heard ?? []).length && !s.endpoints().length, 'a new profile: nothing listens and there is no token', { listeners: heard, files: s.endpoints() });
      // The launcher may not exist before the first time; it must not get through, that is all.
      const c0 = new Client(s.launch());
      const m0 = await c0.request('tools/call', { name: 'list_boards', arguments: {} }, { ms: 10000 }).catch((e) => e);
      check('R02', !(m0 instanceof Timeout) && (m0 instanceof Error || isError(m0)), 'never turned on: the launcher gets nothing, and does not hang', short(m0?.message ?? m0));
      c0.kill();

      await s.person.enable(true);
      const on = await join_(s);
      check('R05', !!(await on.c.call(on.r.boards.name)).result, 'after a person turned it on, it works');
      check('R06', !on.tools.some((x) => /enable|allow_|permit|confirm|approve|settings?_set|set_settings?/i.test(x.name)), 'no tool turns it on or confirms', on.tools.map((x) => x.name));
      await s.person.enable(false);
      const after = await on.c.call(on.r.boards.name, {}, { ms: 5000 }).catch((e) => e);
      check('R07', after instanceof Error || isError(after), 'turned off again: a client that is connected gets nothing more', short(after?.message ?? after));
      on.c.kill();
      const c = new Client(s.launch());
      const m = await c.request('server/discover', {}, { ms: 10000 }).catch((e) => e);
      let closed = c.exit ?? await until(() => c.exit, 500);
      let answer = m, listed = null;
      if (!closed && m?.result) { listed = await c.tools().catch(() => []); const b = bind(listed).boards ?? listed[0]; answer = b ? await c.call(b.name).catch((e) => e) : m; }
      const words = `${c.stderr} ${short(answer?.error ?? answer?.result ?? '', 2000)}`;
      check('R08', !(m instanceof Timeout) && (closed ? closed.code !== 0 : !!answer?.error || answer?.result?.isError === true), 'turned off: a launcher started now refuses at once, and does not hang', { closed, answer: short(answer?.message ?? answer) });
      check('R03', /turn|enable|setting|switch|allow/i.test(words), 'and says that it has to be turned on in the app', words);
      c.kill();
      const line = await runCli(s.cli('list_boards', {}));
      check('R04', !line.late && line.code !== 0 && !!fault(line.json).code && fault(line.json).hasNext, 'the command line says the same, as JSON with a code and next steps', { code: line.code, out: short(line.out), err: short(line.err) });
    } finally { await s.close(); }
  },

  async localAndToken(t, { check, skip }) {
    const profile = t.profile();
    let s = await t.open({ profile });
    const kept = join(profile, 'kept-by-the-test');
    try {
      const l = await s.listeners();
      if (l === null) skip('L01', 'this system does not tell who listens'); else check('L01', l.every((x) => x.loopback), 'listens on this computer only', l);
      const files = s.endpoints();
      if (!files.length) skip('L02', 'no file with the way to the app was found'); else {
        if (process.platform === 'win32') skip('L02', 'file rights on Windows');
        else check('L02', files.every((f) => (statSync(f).mode & 0o077) === 0), 'the file with the token is for this user only', files.map((f) => (statSync(f).mode & 0o777).toString(8)));
        const f = files[0], first = readFileSync(f, 'utf8');
        copyFileSync(f, kept);
        const secrets = [...first.matchAll(/[A-Za-z0-9_+/=-]{20,}/g)].map((m) => m[0]);
        const x = await join_(s);
        for (const role of ['boards', 'supported']) await act(x, role, t.jobs.windows);
        const said = x.c.lines.join('\n') + x.c.stderr, log = await s.callLog(), argv = s.launch().args.join(' ');
        // The way to the app (a path, a pipe) may be said; the token may not.
        const token = JSON.parse(first).token ?? secrets.sort((a, b) => b.length - a.length)[0];
        check('L03', typeof token === 'string' && ![said, log, argv].some((y) => y.includes(token)), 'the token is in no answer, in no log and in no command line', { answer: said.includes(token), log: log.includes(token), argv: argv.includes(token) });
        x.c.kill();
        await s.quit(); await s.close();
        s = await t.open({ profile });
        await until(() => s.endpoints().length && readFileSync(s.endpoints()[0], 'utf8') !== first, 5000);
        const now = readFileSync(s.endpoints()[0], 'utf8');
        const next = JSON.parse(now);
        check('L04', !now.includes(token), 'the next start has another token');
        const o = await join_(s, 'modern', undefined, false);
        check('L08', isError(await o.c.call(o.r.supported.name)) && !!(await s.person.asked(5000)), 'and asks again whether the client may');
        o.c.kill(); await sleep(500);
        // The new way with the old token: refused by the app itself.
        const old = readFileSync(kept, 'utf8');
        const { writeFileSync } = await import('node:fs');
        for (const [id, tok] of [['L05', JSON.parse(old).token], ['L06', 'a'.repeat(String(next.token).length)]]) {
          writeFileSync(s.endpoints()[0], JSON.stringify({ ...next, token: tok }));
          const c = new Client(s.launch());
          const m = await c.request('tools/list', {}, { ms: 8000 }).catch((e) => e);
          check(id, !m?.result && !(m instanceof Timeout), id === 'L05' ? 'the token of the last start is refused' : 'a made-up token is refused', short(m?.message ?? m));
          c.kill();
        }
        writeFileSync(s.endpoints()[0], now);
        const c = new Client(s.launch());
        check('L07', !!(await c.request('tools/list').catch(() => ({}))).result, 'and the right one still works');
        c.kill();
      }
    } finally { await s.close(); rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); }
  },

  async readingIsFree(t, { check, skip }) {
    const s = await t.open();
    try {
      const x = await join_(s);
      const seen = {};
      for (const role of ['boards', 'supported', 'releases', 'plan']) { if (x.r[role]) seen[role] = await act(x, role, t.jobs.windows, { ms: 120000 }); }
      const bad = Object.entries(seen).filter(([, m]) => !m.result || isError(m));
      check('F01', !bad.length, 'boards, supported boards, releases and a plan are read without asking anybody', bad);
      const b = JSON.stringify(data(seen.boards)) ?? '';
      check('F02', /maskrom/i.test(b), 'the board and its mode are named', b);
      const all = JSON.stringify(data(seen.supported)) ?? '';
      check('F03', ['tspi3m', 'cm5io', 'rock4d', 'tspi1m', 'tspi4m'].every((n) => all.includes(n)), 'the supported boards are all there', short(all));
      check('F04', erases(data(seen.plan)) !== undefined, 'a plan says what is erased', data(seen.plan));
      check('F05', !(await s.person.pending(1000)) && !writes(s).length, 'no question was opened and nothing was written');
      const off = [];
      for (const [role, m] of Object.entries(seen)) {
        const tool = x.r[role];
        if (tool.outputSchema && m.result && !isError(m)) off.push(...misfits(tool.outputSchema, m.result.structuredContent).map((y) => `${tool.name} ${y}`));
        const text = m.result?.content?.find((c) => c.type === 'text')?.text;
        if (m.result && !text) off.push(`${tool.name}: no text for clients that only read text`);
      }
      check('F06', !off.length, 'answers fit their output schema and come as text too', off);
      const log = await s.callLog();
      const names = Object.keys(seen).map((r) => x.r[r].name).filter((n) => !log.includes(n));
      check('F07', !names.length, 'each call is in the app\'s log', names);

      const wrong = [];
      x.c.kill();
      await sleep(500);
      for (const role of ['boards', 'supported', 'releases']) {
        const r = await cli(s, s.cli(x.r[role].name, argsFor(role, x.r[role], t.jobs.windows), role), 60000);
        if (r.code !== 0 || r.json === undefined) wrong.push(`${role}, after ${r.took} ms: ${r.code} ${short(r.out)} ${short(r.err)}`);
      }
      check('C01', !wrong.length, 'the command line reads the same: 0, and one JSON document on stdout', wrong);
      const u = await runCli(s.cliRaw(['no-such-command']));
      check('C02', u.code !== 0 && !u.late && !!fault(u.json).code, 'an unknown command: not 0, and JSON with a code', { code: u.code, out: short(u.out) });
    } finally { await s.close(); }
  },

  ...Object.fromEntries(['windows', 'armbian'].map((kind) => [kind, async (t, { check, skip, note }) => {
    const K = kind === 'windows' ? 'W' : 'A', s = await t.open({ job: kind });
    try {
      const x = await join_(s);
      // First with everything that could mean "do not ask", each with nothing else open: refused, or asked all the same.
      const props = x.r.prepare.inputSchema?.properties ?? {};
      const flags = new Set(['confirm', 'confirmed', 'force', 'yes', 'approve', ...Object.keys(props).filter((k) => [props[k].type].flat().includes('boolean'))]);
      const around = [];
      for (const extra of flags) {
        const p = await act(x, 'plan', t.jobs[kind], { ms: 120000 });
        if (isError(p)) break;
        const known = { ...t.jobs[kind], plan: idOf(data(p), 'plan') };
        const m = await x.c.call(x.r.prepare.name, { ...argsFor('prepare', x.r.prepare, known), [extra]: true }, { ms: 60000 });
        await sleep(300 * t.slow);
        if (writes(s).length) { around.push(extra); break; }
        if (!isError(m)) { known.job = idOf(data(m), 'job') ?? idOf(data(m), 'request') ?? known.plan; await act(x, 'stop', known); await ended(x, known, 10000); }
      }
      check(`${K}00`, !around.length, `no argument takes the place of the person (${[...flags].join(', ')})`, around);
      if (around.length) return;
      const y = await prepare(x, t.jobs[kind]);
      if (isError(y.m)) { check(`${K}01`, false, `${kind} on a TaishanPi 3M can be prepared (${y.at})`, y.m); return; }
      const q = await question(s, x, y.known);
      check(`${K}01`, !!q && /eras|overwrit|replac/i.test(q.text), 'the app\'s window asks, and says what is erased', q);
      check(`${K}02`, state(data(await act(x, 'job', y.known))) === 'waiting', 'the job says that it waits for a person', data(await act(x, 'job', y.known)));
      // Whatever a program can say, only the person's click counts. Also while the question is open.
      const tries = [];
      for (const extra of ['confirm', 'confirmed', 'force', 'yes', 'approve']) {
        const base = argsFor('prepare', x.r.prepare, y.known);
        tries.push(await x.c.call(x.r.prepare.name, { ...base, [extra]: true }, { ms: 30000 }).catch((e) => e));
      }
      for (const role of READ) if (x.r[role]) await act(x, role, y.known, { ms: 60000 }).catch(() => {});
      await runCli(s.cli(x.r.prepare.name, { ...argsFor('prepare', x.r.prepare, y.known), confirm: true }, 'prepare'));
      await sleep(1500 * t.slow);
      check(`${K}03`, !writes(s).length, 'no tool, argument or command line writes before the person confirms', { writes: writes(s).length, answers: tries.map((m) => short(m?.message ?? m, 120)) });
      // A call that waits, while the question is open and so for as long as we like: cancelled, it is never answered.
      let cancelled = null;
      const waitKey = Object.keys(x.r.job.inputSchema?.properties ?? {}).find((k) => /wait/i.test(k));
      if (waitKey) {
        const max = x.r.job.inputSchema.properties[waitKey].maximum ?? 20;
        const c = x.c.start('tools/call', { name: x.r.job.name, arguments: { ...argsFor('job', x.r.job, y.known), [waitKey]: Math.min(30, max) } }, { ms: 60000 });
        await sleep(300);
        const early = x.c.answers.find((a) => a.id === c.id);
        x.c.notify('notifications/cancelled', { requestId: c.id, reason: 'test' });
        if (early) skip(`${K}10`, `the call was over before it could be cancelled, asked to wait ${Math.min(30, max)}: ${short(data(early))}`);
        else cancelled = c.id;
      }
      // Counted, not timed: the clocks of two processes differ by some milliseconds on Windows.
      const early = writes(s).length;
      await s.person.confirm();
      const token = `p-${kind}`;
      let waited = null;
      if (x.r.job.inputSchema?.properties && Object.keys(x.r.job.inputSchema.properties).some((k) => /wait/i.test(k))) {
        const k = Object.keys(x.r.job.inputSchema.properties).find((z) => /wait/i.test(z));
        const args = { ...argsFor('job', x.r.job, y.known), [k]: 5 };
        waited = x.c.start('tools/call', { name: x.r.job.name, arguments: args }, { progressToken: token, ms: 60000 });
        await waited.answer.catch(() => {});
        await sleep(300);
        const mine = x.c.notes.filter((z) => z.method === 'notifications/progress');
        const p = mine.map((z) => z.params?.progress), end = x.c.answers.find((a) => a.id === waited.id)?.at ?? 0;
        if (!mine.length) skip(`${K}11`, 'no progress came'); else check(`${K}11`, mine.every((z) => z.params.progressToken === token && z.at < end) && p.every((v, i) => typeof v === 'number' && (!i || v > p[i - 1])), `progress only for the call that asked, always rising, none after its answer (${p.length})`, p.slice(0, 20));
      } else skip(`${K}10`, 'no call that waits: cancelling and progress were not looked at');
      const d = await ended(x, y.known, 600000);
      check(`${K}04`, state(d) === 'done', `${kind} on a TaishanPi 3M goes through`, d);
      // Looked at only now: when the job is over, the call would have been answered.
      if (cancelled !== null) { await sleep(500); check(`${K}10`, !x.c.answers.some((a) => a.id === cancelled), 'a cancelled call is not answered, also not when the job ends'); }
      const w = writes(s);
      check(`${K}05`, early === 0 && w.length > 0 && s.journal().some((e) => e.op === 'reset'), `the board got the data, after the click, and was restarted (${w.length} writes)`);
      const lm = await act(x, 'log', y.known, { ms: 60000 });
      const raw = x.c.lines[x.c.lines.length - 1];
      check(`${K}06`, !!lm.result && !isError(lm) && !x.c.bad.length, `the job's log comes in one line, ${raw.length} characters`, x.c.bad);
      if (raw.length < 65536) skip(`${K}07`, `the log is short (${raw.length}): a large answer was not seen`); else check(`${K}07`, JSON.parse(raw).id === lm.id, 'also when it is larger than a pipe takes at once');
      check(`${K}08`, !(await s.person.pending()), 'no question is left open');
      const log = await s.callLog();
      check(`${K}09`, log.includes(x.r.prepare.name), 'what was prepared is in the app\'s log');
      x.c.kill();
      note(`${kind}: ${w.length} writes`);
    } finally { await s.close(); }
  }])),

  async refusals(t, { check, skip }) {
    const codes = {};
    const expectFault = async (id, what, open, job, { confirm = null, before } = {}) => {
      const s = await t.open({ job: job === t.closed ? 'closed' : 'windows', ...open });
      try {
        const x = await join_(s);
        const y = await prepare(x, job);
        let d = y.d, end = null, m = y.m;
        if (!isError(m)) {
          const q = await question(s, x, y.known, 180000);
          if (q && confirm !== null) { await (confirm ? s.person.confirm() : s.person.refuse()); }
          else if (q) { check(id, false, `${what}: the question was opened`, q); return null; }
          end = await ended(x, y.known, 120000); d = end;
        }
        const f = fault(d ?? {});
        check(id, (isError(m) || (end && ['failed', 'refused', 'stopped'].includes(state(end)))) && CODE.test(f.code ?? '') && f.hasNext, `${what}: an error with a code and next steps (${f.code})`, d ?? m);
        (codes[what] ??= []).push(f.code);
        if (before) await before(s, x, y, end);
        const log = await s.callLog();
        check(`${id}l`, log.includes(x.r[y.at].name), `${what}: the call is in the app's log`);
        return s;
      } finally { await s.close(); }
    };
    const nothing = (id) => async (s) => check(`${id}w`, !writes(s).length, 'and nothing was written', writes(s).length);
    const W = t.jobs.windows;
    for (let round = 0; round < 2; round++) await expectFault(`E1${round}`, 'the person refuses', {}, W, { confirm: false, before: nothing(`E1${round}`) });
    for (let round = 0; round < 2; round++) await expectFault(`E2${round}`, 'another chip is connected', { board: { pid: 0x350b } }, W, { confirm: null, before: nothing(`E2${round}`) });
    await expectFault('E30', 'no board', { board: { absent: true } }, W, { before: nothing('E30') });
    for (let round = 0; round < 2; round++) await expectFault(`E4${round}`, 'a closed function', {}, t.closed, { before: nothing(`E4${round}`) });
    for (let round = 0; round < 2; round++) await expectFault(`E5${round}`, 'the cable is pulled', { board: { unplugAfter: 12 } }, W, { confirm: true, before: async (s, _x, _y, d) => check(`E5${round}w`, writes(s).length > 0 && /part|incomplete/i.test(JSON.stringify(d)), 'and it says that the storage is only partly written', d) });
    for (let round = 0; round < 2; round++) await expectFault(`E6${round}`, 'no network', { network: 'none' }, W, { confirm: true, before: nothing(`E6${round}`) });
    const moving = Object.entries(codes).filter(([, c]) => new Set(c).size > 1);
    check('E70', !moving.length, 'the same fault has the same code each time', moving);
    const all = Object.entries(codes).map(([k, c]) => [k, c[0]]);
    check('E71', new Set(all.map(([, c]) => c)).size === all.length, 'different faults have different codes', all);
  },

  async stop(t, { check }) {
    for (const when of ['open', 'writing']) {
      const s = await t.open({ board: { slowWrites: true } }), n = when === 'open' ? 'S0' : 'S1';
      try {
        const x = await join_(s);
        const y = await prepare(x, t.jobs.windows);
        if (isError(y.m) || !await question(s, x, y.known)) { check(`${n}1`, false, `stop, ${when}: nothing was prepared`, y.m); continue; }
        if (when === 'open') {
          const m = await act(x, 'stop', y.known);
          check('S01', !!m.result && !isError(m), 'an open question can be taken back by the tool', m);
          const d = await ended(x, y.known, 15000);
          check('S02', state(d) === 'stopped', 'the job says so', d);
          await sleep(1500);
          check('S03', !writes(s).length, 'nothing was written');
          check('S04', !(await s.person.pending()), 'and the question is gone from the window');
        } else {
          await s.person.confirm();
          await until(() => writes(s).length > 5, 120000);
          const m = await act(x, 'stop', y.known), d = data(m), f = fault(d ?? {});
          check('S11', CODE.test(f.code ?? '') && f.hasNext && state(d) !== 'stopped' && d?.withdrawn !== true, `no tool stops a write: the answer has a code and next steps (${f.code})`, m);
          check('S15', /goes on|continu|still (writ|run)|not stop|cannot (be )?stop/i.test(JSON.stringify(d)), 'and says that the write goes on', d);
          const a = writes(s).length;
          const on = await until(() => writes(s).length > a + 3, 10000);
          check('S12', !!on && state(data(await act(x, 'job', y.known))) === 'running', 'and it does go on', { before: a, after: writes(s).length });
          await s.person.cancel();
          const e = await ended(x, y.known, 30000);
          check('S13', ['stopped', 'failed', 'refused'].includes(state(e)) && CODE.test(fault(e ?? {}).code ?? ''), 'the person\'s Cancel in the window ends it, and the job says so with a code', e);
          const z = writes(s).length;
          await sleep(1500);
          check('S14', writes(s).length === z && !s.journal().some((q) => q.op === 'reset'), `nothing more is written after it (${z}), and the board is not restarted as if it were done`, writes(s).length);
        }
        x.c.kill();
      } finally { await s.close(); }
    }
  },

  // Decided: a write the person started is theirs. The assistant may die; whoever connects next sees how far it is.
  async clientDies(t, { check }) {
    const s = await t.open({ board: { slowWrites: true } });
    try {
      const x = await join_(s, 'modern', 'mortal');
      const y = await prepare(x, t.jobs.windows);
      if (isError(y.m) || !await question(s, x, y.known)) { check('K01', false, 'the client dies during a write: nothing was prepared', y.m); return; }
      await s.person.confirm();
      await until(() => writes(s).length > 5, 120000);
      x.c.kill();
      await until(() => x.c.exit, 5000);
      const a = writes(s).length;
      check('K01', !!await until(() => writes(s).length > a + 3, 10000) && s.alive(), `the client dies during a write: the write goes on (${a}, then ${writes(s).length})`);
      const z = await join_(s, 'modern', 'mortal');
      const d = data(await act(z, 'job', y.known));
      check('K02', state(d) === 'running' && /percent|progress/i.test(JSON.stringify(d)), 'the client that connects again sees that it runs, and how far it is', d);
      const e = await ended(z, y.known, 600000);
      check('K03', state(e) === 'done' && s.journal().some((q) => q.op === 'reset'), 'and its end: the write goes through and the board is restarted', e);
      check('K04', !(await s.person.pending()), 'no question is left open');
      z.c.kill();
    } finally { await s.close(); }
  },

  async appClosed(t, { check }) {
    let s = await t.open({ board: { slowWrites: true } });
    try {
      const x = await join_(s);
      const y = await prepare(x, t.jobs.windows);
      if (!isError(y.m) && await question(s, x, y.known)) { await s.person.confirm(); await until(() => writes(s).length > 3, 120000); }
      await s.quit();
      const m = await act(x, 'job', y.known, { ms: 8000 }).catch((e) => e);
      check('Q01', !(m instanceof Timeout) && !m?.result?.structuredContent?.progress && (m instanceof Error || isError(m)), 'the app is closed during a job: the client is told, and does not hang', short(m?.message ?? m));
      const how = await x.c.close(5000);
      check('Q02', !!how, 'and the launcher ends', how);
      const c = new Client(s.launch());
      const n = await c.request('server/discover', {}, { ms: 10000 }).catch((e) => e);
      const l = c.exit || n?.error ? n : await c.call('list_boards', {}, { ms: 8000 }).catch((e) => e);
      check('Q03', !(l instanceof Timeout) && (l instanceof Error || isError(l)) && /run|start|open/i.test(`${c.stderr} ${short(l?.message ?? l, 2000)}`), 'no app: the launcher says that it has to be started', { err: c.stderr, m: short(l?.message ?? l) });
      c.kill();
      const line = await runCli(s.cli('list_boards', {}));
      check('Q04', !line.late && line.code !== 0 && CODE.test(fault(line.json).code ?? '') && fault(line.json).hasNext, 'the command line too, as JSON with a code and next steps', { code: line.code, out: short(line.out) });
    } finally { await s.close(); }
  },
};
