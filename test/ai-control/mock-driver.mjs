// The mock behind the same handles as the real app (app-driver.mjs).
import { fork } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listeners } from './listeners.mjs';
import { sleep, until } from './client.mjs';
const here = (f) => fileURLToPath(new URL(f, import.meta.url));

export const mock = (fault = '') => ({
  name: 'mock', fault, slow: 1,
  jobs: { windows: { board: 'tspi3m', task: 'windows-emmc', taskLike: /windows/i, iso: 'C:\\win.iso' }, armbian: { board: 'tspi3m', task: 'armbian-keep', taskLike: /armbian.*keep/i } },
  closed: { board: 'tspi3m', task: 'firmware', taskLike: /^firmware$/i },
  profile: () => mkdtempSync(join(tmpdir(), 'ai mock ')),
  async open({ enabled = true, board = {}, network = 'ok', profile } = {}) {
    const own = !profile, dir = profile ?? this.profile(), journal = join(dir, 'journal');
    rmSync(journal, { force: true });
    const env = { ...process.env, MOCK_FAULT: fault, MOCK_PROFILE: dir };
    const app = fork(here('mock-app.mjs'), [], { env: { ...env, MOCK_OPTIONS: JSON.stringify({ profile: dir, journal, network, board: { pid: 0x350e, ...board } }) } });
    let asking = null, pending = null, on = null, ready = false, ended = false;
    app.on('message', (m) => { if (m.type === 'ask-allow') asking = m; else if (m.type === 'pending') pending = m; else if (m.type === 'withdrawn' && pending?.job === m.job) pending = null; else if (m.type === 'enabled') on = m.on; else if (m.type === 'ready') ready = true; });
    app.on('exit', () => { ended = true; });
    const say = (m) => { if (app.connected) app.send(m); };
    const node = (args) => ({ command: process.execPath, args: [here('mock-launcher.mjs'), ...args], env });
    const s = {
      dir, launch: () => node(['mcp']), cli: (tool, args) => node([tool, JSON.stringify(args)]), cliRaw: (args) => node(args),
      alive: () => !ended, pids: () => [app.pid],
      person: {
        enable: async (x) => { say({ type: 'enable', on: x }); await until(() => on === x, 5000); },
        asked: (ms = 0) => until(() => asking, ms),
        allow: async (yes = true) => { say({ type: 'allow', name: asking?.name, yes }); asking = null; await sleep(50); },
        pending: (ms = 0) => until(() => pending, ms),
        confirm: async () => { say({ type: 'confirm', job: pending?.job }); pending = null; },
        cancel: async () => { say({ type: 'cancel' }); },
        refuse: async () => { say({ type: 'refuse', job: pending?.job }); pending = null; },
      },
      journal: () => (existsSync(journal) ? readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
      callLog: async () => { const f = join(dir, 'ai-control.log'); return existsSync(f) ? readFileSync(f, 'utf8') : ''; },
      endpoints: () => [join(dir, 'ai-control.json')].filter(existsSync),
      listeners: async () => listeners([app.pid]),
      quit: async () => { app.kill('SIGKILL'); await until(() => ended, 5000); },
      close: async () => { if (!ended) { app.kill('SIGKILL'); await until(() => ended, 5000); } if (own) { await sleep(20); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } },
    };
    if (!await until(() => ready, 10000)) throw new Error('the mock did not start');
    if (enabled) await s.person.enable(true);
    return s;
  },
});
