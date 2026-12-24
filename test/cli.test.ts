// The command line (src/ai/cli.ts) against a pretend app: every command, as
// text in both languages (whole outputs in test/cli/*.txt; renew them with
// "npx vitest run test/cli.test.ts -u" and read the difference) and as JSON.
// The launcher, a socket and a person: test/ai-control.test.ts and
// scripts/electron-ai-e2e.mjs.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Reply } from '../src/ai/client';
import { runCli, type Io } from '../src/ai/cli';
import { completion, SHELLS } from '../src/ai/cli-complete';
import { CLI_CODES, cliError, COMMANDS, exitOf, type CliCode } from '../src/ai/cli-text';
import { fit, table, width } from '../src/ai/cli-view';
import { ERROR_CODES } from '../src/ai/codes';
import { tool, argumentProblem } from '../src/ai/tools';
import type { Lang } from '../src/shared/i18n';
import { SIMPLE_BOARDS } from '../src/woa/simple-mode';
import { tempDir } from './temp';

type Obj = Record<string, unknown>;
type Answer = Obj | CliCode | Reply;
const data = (untrusted_text: string, from = 'app') => ({ untrusted_text, from });
const PLAN = { plan_id: 'p1', board: 'JLCLab (LCKFB) TaishanPi 3M', task: 'Windows', erases: data('Everything on the eMMC'), details: [{ what: 'Windows', value: data('Win11_23H2_Arm64.iso') }, { what: 'Firmware', value: data('0.6.3') }],
  storage: { kind: 'board_emmc', sizes_sold_gb: [32, 64], note: 'later' }, disk_space: { needed: '3.1 GB', free: '40 GB', enough: true }, connected: { state: 'ready', chip: 'RK3576', could_be: ['TaishanPi 3M', 'CM5-IO'] } };
const NO_FILE = { ...PLAN, plan_id: undefined, missing: [{ what: 'windows_file', how: 'x', addresses: [{ address: 'https://example.com/a.iso', name: 'Windows 11 23H2 ARM64', recommended: true }] }] };
const RUN = { state: 'running', stages: [{ step: data('Send the loader'), percent: 100 }, { step: data('Write Windows'), percent: 42.7, time_left: '3 min' }] };
const LOG = { state: 'open', port: 'p1', speed: 1500000, last_line: 3, may_read: true };
const APP: Record<string, Answer> = {
  get_status: { app: 'Maskrom Studio 0.5.0', computer: 'Linux arm64', free_space_gb: 40, internet: true, language: 'en', simple_mode: true, connected: { state: 'ready', chip: 'RK3576', could_be: ['TaishanPi 3M', 'CM5-IO'] }, board_on_the_page: 'TaishanPi 3M', activity: 'idle' },
  list_boards: { boards: [
    { id: 'tspi3m', name: 'JLCLab (LCKFB) 泰山派 3M', chip: 'RK3576', tasks: [{ id: 'windows', name: 'Install Windows', erases: 'Everything on the eMMC', open_on_this_computer: true }, { id: 'upgrade', name: 'Update the firmware', erases: 'Nothing else', open_on_this_computer: false }] },
    { id: 'rock4d', name: 'Radxa ROCK 4D', chip: 'RK3576', tasks: [{ id: 'armbian', name: 'Install Armbian', erases: 'The card', open_on_this_computer: true }] }] },
  get_connection_steps: { board: 'JLCLab (LCKFB) TaishanPi 3M', steps: ['Unplug power.', 'Hold RECOVERY and plug in USB.'], cable: 'USB-C, the port beside HDMI', driver: 'Nothing to install.', when_it_worked: 'The app shows the board.' },
  list_drives: { drives: [{ id: 'd01', name: data('Generic SD/MMC'), size: '31.9 GB', kind: 'sd_card' }, { id: 'd02', name: data('金士顿 U 盘'), size: '64 GB', kind: 'usb_drive', drive_letters: ['E:'] }] },
  list_ports: { ports: [{ id: 'p1', name: data('USB Serial\u001b[31m CH340'), usb: true }], speed_of_rockchip_boards: 1500000, log: { ...LOG, state: 'closed', port: undefined } },
  list_releases: { firmware: { project: 'edk2-rk3576', version: data('0.6.3'), size: '8 MB' }, windows_tools: { project: 'woa-rockchip', version: data('0.8.1'), size: '540 MB' }, windows_file: { addresses: [{ address: 'https://example.com/a.iso', name: 'Windows 11 23H2 ARM64', recommended: true }, { address: 'https://example.com/b.iso', name: 'Windows 11 24H2 ARM64' }] },
    armbian: [{ id: 'gnome-edge', desktop: data('GNOME'), kernel: data('7.3 (edge)'), download: '1.2 GB', recommended: true }, { id: 'cli-vendor', desktop: null, kernel: data('6.1 (vendor)'), download: '600 MB', recommended: false }] },
  plan_task: PLAN, download: { state: 'downloading' }, request_start: { state: 'preparing' },
  get_progress: { state: 'succeeded', message: 'Windows is on the board.', checked: 'Read back and compared.', next: ['Unplug USB.', 'Connect a screen and power.'] },
  read_log: { lines: [data('first'), data('  indented')], left_out: 5 },
  withdraw_request: { withdrawn: true },
  request_port: { state: 'waiting_for_person', person_must: 'x' }, release_port: { withdrawn: true, log: LOG, note: 'x' },
  read_serial: { ...LOG, first_line: 1, next_since: 3, more: false, board_is_at: { stage: 'uefi', says: data('The firmware runs.') }, events: [], lines: [data('U-Boot SPL'), data('  BL31: \u001b\u0007ok')] },
  send_serial: { ...LOG, state: 'sent', send_id: 's1', first_line: 4, next_since: 5, more: false, board_is_at: { stage: 'linux', says: data('Linux runs.') }, events: [], lines: [data('=> lsblk'), data('mmcblk0  58.2G')] },
};

/** One command; an answer in a list is given once, the last one for ever. As a script asks, with --json, unless the test says whether it is a terminal. */
async function run(line: string | string[], answers: Record<string, Answer | Answer[]> = {}, io: Partial<Io> = {}, lang: Lang = 'en') {
  const calls: Array<[string, Obj]> = [];
  let out = '', err = '';
  const left: Record<string, Answer | Answer[]> = { ...APP, ...answers };
  const next = (name: string): Reply => {
    const x = left[name];
    const a = Array.isArray(x) ? (x.length > 1 ? x.shift()! : x[0]) : x;
    if (typeof a === 'string') return { ok: false, error: { code: a as never, meaning: 'for an assistant', next_steps: ['for an assistant'] } };
    return a && 'ok' in a ? a as Reply : { ok: true, result: a as Obj };
  };
  const call = async (name: string, args: unknown): Promise<Reply> => {
    // What the app would refuse is a fault of the command line.
    expect(argumentProblem(tool(name)!, args), name).toBeNull();
    calls.push([name, args as Obj]);
    return next(name);
  };
  const words = typeof line === 'string' ? line.split(' ').filter(Boolean) : line;
  const argv = io.tty === undefined && !words.includes('--text') && !words.includes('--json') ? [...words, '--json'] : words;
  const rc = await runCli(argv, { call, check: async () => ({ running: true, code: null, version: '0.5.0' }) }, { out: (s) => { out += s; }, err: (s) => { err += s; }, ...io }, lang, '0.5.0');
  return { rc, out, err, calls, tools: calls.map(([n]) => n).filter((n) => n !== 'get_status'), json: () => JSON.parse(out) as { ok: boolean; data: Obj; error: Obj } };
}
const slow = { state: 'waiting_for_person', on_the_screen: 'x' };

describe('as text', () => {
  const LINES: Array<[string, Record<string, Answer | Answer[]>?]> = [
    ['help'], ['help request'], ['help serial'], ['version'], ['status'], ['boards'], ['boards tspi3m'], ['connect tspi3m'], ['devices'], ['images tspi3m'],
    ['plan tspi3m windows'], ['plan tspi3m windows', { plan_task: NO_FILE }], ['plan tspi3m windows --iso /home/me/win.iso'], ['plan tspi3m windows --iso /home/me/no.iso', { plan_task: 'ISO_NOT_USED' }], ['download tspi3m windows', { get_progress: [{ state: 'downloading', percent: 12.5 }, APP.get_progress] }],
    ['request tspi3m windows', { plan_task: [NO_FILE, PLAN], get_progress: [{ state: 'waiting_for_choice', person_must: 'Choose the Windows file', page: 'What to do', button: 'Choose' }, { state: 'idle' }, { state: 'preparing', stages: [] }, slow, RUN, APP.get_progress] }],
    ['request tspi3m windows', { get_progress: [slow, { state: 'refused', code: 'REFUSED_BY_PERSON' }] }], ['request tspi3m upgrade --until-started', { get_progress: [slow, RUN] }],
    ['request tspi3m upgrade', { request_start: 'NO_BOARD' }], ['install tspi3m windows', { get_progress: [slow, RUN, APP.get_progress] }], ['help install'],
    ['wait board', { get_status: [{ connected: { state: 'none' } }, { connected: { state: 'none' } }, APP.get_status] }], ['wait board --gone', { get_status: [APP.get_status, APP.get_status, { connected: { state: 'none' } }] }], ['request tspi3m upgrade', { plan_task: { ok: false, error: { code: 'APP_BUSY', meaning: '', next_steps: [], details: data('A request is open already.') } } }],
    ['wait', { get_progress: { state: 'idle' } }], ['wait', { get_progress: [RUN, { state: 'failed', code: 'WRITE_FAILED', message: data('Writing failed'), detail: data('USB error 5'), partly_written: true }] }],
    ['withdraw'], ['log'], ['serial ports'], ['serial request p1', { list_ports: [{ log: { state: 'waiting_for_person' } }, { log: LOG }] }], ['serial read'], ['serial release'], ['help serial send'], ['serial send lsblk'], ['serial send --key ctrl_c'], ['serial send reboot', { send_serial: ['SERIAL_SEND_WAITING', { state: 'waiting_for_person', send_id: 's1' }, 'SERIAL_LINE_REFUSED'] }], ['serial send'],
    ['doctor'], ['explain NO_BOARD'], ['status', { get_status: 'APP_NOT_REACHABLE' }], ['boards', { get_status: [{ state: 'waiting_for_person_to_allow' }, APP.get_status] }],
    ['open', {}], ['flash tspi3m'], ['bords'], ['plan tspi3m'], ['plan tspi9 windows'], ['log --lines 900'], ['serial type x'], ['request tspi3m upgrade --yes'],
  ];
  for (const lang of ['en', 'zh-CN'] as const) it(`every command, whole (${lang})`, async () => {
    let all = '';
    for (const [line, answers] of LINES) {
      const r = await run(line, structuredClone(answers ?? {}), { tty: true }, lang);
      all += `$ maskrom-studio ${line}\n${r.out}${r.err ? `--- stderr\n${r.err}` : ''}--- exit ${r.rc}\n\n`;
    }
    // eslint-disable-next-line no-control-regex
    expect(all).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f]/);
    await expect(all).toMatchFileSnapshot(join(__dirname, 'cli', `${lang}.txt`));
  }, 120000);
  it('every command is in the list above or has its own test', () => {
    const seen = LINES.map(([l]) => l);
    for (const c of COMMANDS.filter((x) => !x.hidden && !['open', 'mcp', 'completion'].includes(x.name))) expect(seen.some((l) => l === c.name || l.startsWith(`${c.name} `)), c.name).toBe(true);
  });
  it('a file is named from the folder the command runs in; an address is not made into one', async () => {
    const whole = (p: string) => (p.startsWith('/') || p.includes('://') ? p : `/home/me/${p}`);
    for (const [given, sent] of [['win.iso', '/home/me/win.iso'], ['/a/win.iso', '/a/win.iso'], ['https://example.com/a.iso', 'https://example.com/a.iso']]) {
      const r = await run(['request', 'tspi3m', 'windows', '--iso', given], {}, { whole });
      expect(r.calls.find(([n]) => n === 'plan_task')![1]).toEqual({ board: 'tspi3m', task: 'windows', iso: sent });
    }
  });
  it('one line of progress on a terminal, colour only there and only when wanted', async () => {
    const answers = () => ({ get_progress: [RUN, { ...RUN, stages: [{ step: data('Write 视窗系统'.repeat(10)), percent: 50 }] }, APP.get_progress] as Answer[] });
    const r = await run('wait', answers(), { tty: true, errTty: true, color: true, columns: () => 40 });
    expect(r.err).toMatch(/^\r[^\n]*42%[^\n]*\u001b\[K\r[^\n]*\.\.\.\u001b\[K\r\u001b\[K$/);
    for (const x of r.err.split('\r')) expect(width(x.replace('\u001b[K', ''))).toBeLessThan(40);
    expect(r.out).toContain('\u001b[32mDone\u001b[0m');
    expect(r.calls.filter(([n]) => n === 'get_progress').slice(1).every(([, a]) => a.wait_seconds === 1)).toBe(true);
    expect((await run('wait', answers(), { tty: true, errTty: true })).out).not.toContain('\u001b');
    expect((await run('wait --json', answers(), { tty: true, errTty: true, color: true })).out + r.calls.length).not.toContain('\u001b');
  });
  it('columns stand under each other with Chinese in them', () => {
    expect(table({ lang: 'en', color: false }, ['A', 'B'], [['泰山派', 'x'], ['abc', 'y']])).toBe('A       B\n泰山派  x\nabc     y\n');
    expect([width('a泰e\u0301'), fit('泰山派泰山派', 9)]).toEqual([4, '泰山派...']);
  });
});

describe('as JSON', () => {
  it('only with --json, on a terminal or not; the envelope is always the same, and one line where a script reads it', async () => {
    const r = await run('boards');
    expect([r.rc, r.json()]).toEqual([0, { v: 1, ok: true, data: APP.list_boards }]);
    expect(r.out.trim()).not.toContain('\n');
    const onTerminal = await run('boards --json', {}, { tty: true });
    expect([JSON.parse(onTerminal.out), onTerminal.out.trim().includes('\n')]).toEqual([r.json(), true]);
    // A pipe to tee or grep gets the text of the terminal, without colour.
    for (const line of ['boards', 'boards --text']) expect((await run(line, {}, { tty: false, color: false })).out, line).toMatch(/^Board +Name/);
    const e = await run('boards', { list_boards: 'APP_NOT_READY' });
    expect([e.rc, e.json(), e.err]).toEqual([6, { v: 1, ok: false, error: cliError('APP_NOT_READY', 'en') }, '']);
    const u = await run('nothing-like-it');
    expect([u.rc, Object.keys(u.json()), Object.keys(u.json().error)]).toEqual([2, ['v', 'ok', 'error'], ['code', 'message', 'hint']]);
    for (const line of ['install tspi3m windows', 'wait board', 'status', 'boards tspi3m', 'connect tspi3m', 'devices', 'images tspi3m', 'plan tspi3m windows', 'download tspi3m windows', 'request tspi3m windows', 'wait', 'withdraw', 'log', 'serial ports', 'serial read', 'serial release', 'doctor', 'explain NO_BOARD', 'version', 'progress', 'drives', 'ports', 'releases tspi3m', 'get_status', 'list_drives {}', 'download {"plan_id":"p1"}']) {
      const x = await run(line);
      expect([x.rc, x.json().ok, Object.keys(x.json())], line).toEqual([0, true, ['v', 'ok', 'data']]);
    }
  });
  it('has the same keys in both languages; the message follows --lang', async () => {
    const [en, zh] = [await run('request tspi3m upgrade --lang en', { request_start: 'NO_BOARD' }), await run('request tspi3m upgrade --lang=zh_CN.UTF-8', { request_start: 'NO_BOARD' })].map((x) => x.json());
    expect(Object.keys(en.error)).toEqual(Object.keys(zh.error));
    expect([en.error.code, zh.error.code]).toEqual(['NO_BOARD', 'NO_BOARD']);
    expect(String(zh.error.message)).toMatch(/开发板/);
    expect((await run('nothing', {}, {}, 'zh-CN')).json().error.message).toBe('没有命令“nothing”。');
    expect((await run('status --lang fr')).rc).toBe(2);
  });
  it('the names of before go on', async () => {
    expect((await run('releases tspi3m')).tools).toEqual(['list_releases']);
    expect((await run('ports')).tools).toEqual(['list_ports']);
    expect((await run('drives')).json().data).toEqual(APP.list_drives);
    expect((await run('progress')).tools).toEqual(['get_progress']);
    expect((await run(['get_connection_steps', '{"board":"tspi3m"}'])).calls.at(-1)).toEqual(['get_connection_steps', { board: 'tspi3m' }]);
  });
});

describe('a request', () => {
  it('waits for the choice in the app, plans again, asks once, waits for the end', async () => {
    const choice = { state: 'waiting_for_choice', person_must: 'Choose the Windows file' };
    const r = await run('request tspi3m windows', { plan_task: [NO_FILE, PLAN], get_progress: [choice, choice, choice, { state: 'idle' }, slow, RUN, APP.get_progress!] as Answer[] });
    expect([r.rc, r.json().data.state]).toEqual([0, 'succeeded']);
    expect(r.tools).toEqual(['plan_task', 'get_progress', 'get_progress', 'get_progress', 'get_progress', 'plan_task', 'request_start', 'get_progress', 'get_progress', 'get_progress']);
    expect(r.err.trim().split('\n').map((x) => (JSON.parse(x) as Obj).state)).toEqual(['waiting_for_choice', 'waiting_for_choice', 'waiting_for_choice', 'waiting_for_choice', 'waiting_for_person', 'running']);
  });
  it('does not ask when the person started the job on the pages meanwhile', async () => {
    const r = await run('request tspi3m windows', { plan_task: NO_FILE, get_progress: [{ state: 'waiting_for_choice' }, RUN, RUN, APP.get_progress] as Answer[] });
    expect([r.rc, r.tools.includes('request_start')]).toEqual([0, false]);
  });
  it('names why it was not done', async () => {
    const blocked = { ...PLAN, plan_id: undefined, blocked: { code: 'FILE_REFUSED', message: data('This ISO is for x64.') } };
    const cases: Array<[Record<string, Answer | Answer[]>, CliCode]> = [
      [{ plan_task: blocked }, 'FILE_REFUSED'], [{ plan_task: { ...PLAN, plan_id: undefined } }, 'PLAN_NOT_READY'], [{ plan_task: [{ state: 'waiting_for_person', change_to: data('x') }], get_progress: [slow, { state: 'idle', code: 'CHOICE_KEPT' }] }, 'CHOICE_KEPT'],
      [{ get_progress: { state: 'refused' } }, 'REFUSED_BY_PERSON'], [{ get_progress: { state: 'ended' } }, 'REQUEST_ENDED'], [{ get_progress: { state: 'failed', code: 'BOARD_GONE' } }, 'BOARD_GONE'], [{ get_progress: { state: 'idle' } }, 'NOT_STARTED'], [{ request_start: 'REQUESTS_OFF' }, 'REQUESTS_OFF']];
    for (const [answers, code] of cases) {
      const r = await run('request tspi3m windows', answers);
      expect([r.rc, r.json().error.code]).toEqual([exitOf(code), code]);
    }
  });
  it('ends with --timeout and with Ctrl+C, whatever it waits for', async () => {
    const never = { ok: true } as Reply;
    const hangs = (io: Partial<Io>, line: string) => {
      let out = '';
      return runCli(line.split(' '), { call: (n) => (n === 'get_progress' ? new Promise<Reply>(() => {}) : Promise.resolve(n === 'plan_task' ? { ok: true, result: PLAN } : { ...never, result: {} } as Reply)) }, { out: (s) => { out += s; }, err: () => {}, ...io }).then((rc) => [rc, (JSON.parse(out) as { error: Obj }).error.code]);
    };
    expect(await hangs({}, 'request tspi3m windows --timeout 1 --json')).toEqual([124, 'TIMEOUT']);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    expect(await hangs({ stop: stop.signal }, 'wait --json')).toEqual([130, 'INTERRUPTED']);
    const end = new AbortController();
    setTimeout(() => end.abort('SIGTERM'), 50);
    expect(await hangs({ stop: end.signal }, 'wait --json')).toEqual([143, 'INTERRUPTED']);
  });
  it('"install" is the same request, and its result is one line that names the board, the task and the time', async () => {
    const [i, q] = [await run('install tspi3m windows'), await run('request tspi3m windows')];
    expect([i.tools, i.rc]).toEqual([q.tools, 0]);
    expect(i.tools).toEqual(['plan_task', 'request_start', 'get_progress']);
    expect(i.out.trim()).not.toContain('\n');
    expect(i.json().data).toMatchObject({ state: 'succeeded', message: 'Windows is on the board.', board: 'tspi3m', task: 'windows', seconds: 0 });
    const no = await run('install tspi3m windows', { get_progress: [slow, { state: 'refused', code: 'REFUSED_BY_PERSON' }] });
    expect([no.rc, no.out.trim().includes('\n'), no.json().error]).toMatchObject([5, false, { code: 'REFUSED_BY_PERSON', board: 'tspi3m', task: 'windows' }]);
    expect((await run('plan tspi3m windows')).json().data.seconds).toBeUndefined();
  });
  it('opens an app that is closed, once, and says so when there is no screen for a window', async () => {
    let opened = 0;
    const r = await run('install tspi3m windows', { get_status: ['APP_NOT_REACHABLE', APP.get_status] as Answer[] }, { open: async () => { opened++; return true; } });
    expect([r.rc, opened, r.err.trim().split('\n')[0]]).toEqual([0, 1, '{"state":"opening_app"}']);
    opened = 0;
    expect([(await run('install tspi3m windows', {}, { open: async () => { opened++; return true; } })).rc, opened]).toEqual([0, 0]);
    expect([(await run('boards', { get_status: 'APP_NOT_REACHABLE', list_boards: 'APP_NOT_REACHABLE' }, { open: async () => { opened++; return true; } })).rc, opened]).toEqual([3, 0]);
    for (const line of ['install tspi3m windows', 'open']) {
      const n = await run(line, { get_status: 'APP_NOT_REACHABLE' }, { open: async () => 'no-display' as const });
      expect([n.rc, n.json().error.code], line).toEqual([3, 'NO_DISPLAY']);
    }
  });
  it('looks for a job again when the app stops answering, and does not call a write that was running "not started"', async () => {
    const back = await run('wait', { get_progress: [RUN, 'APP_NOT_REACHABLE', RUN, APP.get_progress] as Answer[] }, { retrySeconds: 2 });
    expect([back.rc, back.json().data.state]).toEqual([0, 'succeeded']);
    for (const after of ['APP_NOT_REACHABLE', { state: 'idle' }] as Answer[]) {
      const lost = await run('install tspi3m windows', { get_progress: [RUN, 'APP_NOT_REACHABLE', after] as Answer[] }, { retrySeconds: 1 });
      expect([lost.rc, lost.json().error]).toMatchObject([1, { code: 'APP_CLOSED_DURING_JOB', partly_written: null, board: 'tspi3m' }]);
    }
    // Before Start nothing was written: the app is not reached, and that is all.
    const before = await run('install tspi3m windows', { get_progress: [slow, 'APP_NOT_REACHABLE'] as Answer[] }, { retrySeconds: 1 });
    expect([before.rc, before.json().error.code]).toEqual([3, 'APP_NOT_REACHABLE']);
  });
  it('gives a script the fields of progress that the documentation names, and no others', async () => {
    const r = await run('wait', { get_progress: [{ ...RUN, yours: true, change_key: 'run', keep: 'x', on_the_screen: 'y', job: data('Install Windows') }, APP.get_progress] as Answer[] });
    expect(r.err.trim().split('\n').map((x) => JSON.parse(x) as Obj)).toEqual([{ state: 'running', job: data('Install Windows'), stages: [{ step: data('Send the loader'), percent: 100 }, { step: data('Write Windows'), percent: 42.7, time_left: '3 min' }] }]);
    expect(Object.keys(r.json().data)).toEqual(['state', 'message', 'checked', 'next']);
  });
  it('waits for a board, and for it to be unplugged', async () => {
    const none = { connected: { state: 'none' } };
    const here = await run('wait board', { get_status: [none, none, APP.get_status] as Answer[] });
    expect([here.rc, (here.json().data.board as Obj).state, here.err.trim()]).toEqual([0, 'ready', '{"state":"waiting_for_board"}']);
    const gone = await run('wait board --gone', { get_status: [APP.get_status, APP.get_status, none] as Answer[] });
    expect([gone.rc, (gone.json().data.board as Obj).state]).toEqual([0, 'none']);
    expect((await run('wait board --timeout 1', { get_status: none })).rc).toBe(124);
  });
  it('the exit code says what a script does next', () => {
    const of = (...c: CliCode[]) => c.map(exitOf);
    expect(of('FAILED', 'WRITE_FAILED', 'BOARD_GONE_PARTLY_WRITTEN', 'APP_CLOSED_DURING_JOB', 'FILE_REFUSED')).toEqual([1, 1, 1, 1, 1]);
    expect(of('APP_NOT_REACHABLE', 'WAITING_FOR_ALLOW', 'REQUESTS_OFF', 'NO_DISPLAY')).toEqual([3, 3, 3, 3]);
    expect(of('NO_BOARD', 'SEVERAL_BOARDS', 'WRONG_BOARD', 'NO_DRIVER')).toEqual([4, 4, 4, 4]);
    expect(of('REFUSED_BY_PERSON', 'REQUEST_ENDED', 'CHOICE_KEPT', 'NOT_STARTED')).toEqual([5, 5, 5, 5]);
    expect(of('APP_BUSY', 'TOO_MANY_CALLS', 'TIMEOUT', 'INTERRUPTED')).toEqual([6, 6, 124, 130]);
  });
});

describe('the rule: nothing here starts, confirms or opens', () => {
  it('no command, option or function does', async () => {
    for (const l of ['write tspi3m upgrade', 'start', 'confirm', 'flash', 'request tspi3m upgrade --yes', 'request tspi3m upgrade --force', 'request tspi3m upgrade --confirm=1', 'serial open', 'serial close', 'serial type x', 'serial write x', 'withdraw --force', 'mcp --json', '']) {
      const r = await run(l);
      expect([r.rc, r.calls.length, r.json().ok], l).toEqual([2, 0, false]);
    }
    // It asks for each line (serial-send.test.ts); there is no option to go without.
    expect([...COMMANDS.map((c) => c.name), ...COMMANDS.flatMap((c) => c.options)].filter((x) => /yes|confirm|force|write|start$|allow|send|close/.test(x))).toEqual(['serial send']);
  });
});

describe('the boot log', () => {
  it('follows as one document a line, asks again when a new opening needs it, and ends with the port', async () => {
    const read = APP.read_serial as Obj;
    const answers = () => ({ read_serial: ['SERIAL_READ_WAITING', read, { ...read, first_line: null, next_since: 3, lines: [] }, 'SERIAL_READ_WAITING', { ...read, state: 'closed', first_line: 4, next_since: 5, events: [{ line: 5, what: 'port_closed' }], lines: [data('last')] }] as Answer[] });
    const r = await run('serial read --follow', answers());
    expect(r.rc).toBe(0);
    expect(r.out.trim().split('\n').map((x) => (JSON.parse(x) as { ok: boolean }).ok)).toEqual([true, true]);
    expect(r.calls.filter(([n]) => n === 'read_serial').map(([, a]) => a.since)).toEqual([undefined, undefined, 3, 3, 3]);
    const e = await run('serial read --follow', { read_serial: [read, 'SERIAL_NOT_OPEN'] as Answer[] });
    expect(e.out.trim().split('\n').map((x) => (JSON.parse(x) as { ok: boolean }).ok)).toEqual([true, false]);
    const t = await run('serial read --follow --text', answers());
    expect(t.out).toBe('U-Boot SPL\n  BL31: ok\nlast\n');
    expect(t.err).toContain('[port closed]');
  });
});

describe('the rest', () => {
  it('open opens the window and nothing else', async () => {
    const r = await run('open', {}, { open: async () => true });
    expect([r.rc, r.calls]).toEqual([0, []]);
    expect(r.json().data).toEqual({ opening: true, reachable: true });
    expect((await run('open')).json().error.code).toBe('CANNOT_OPEN_APP');
  });
  it('every code has a message and a next step for a person, none of them written for an assistant', () => {
    for (const c of [...ERROR_CODES, ...CLI_CODES] as CliCode[]) for (const lang of ['en', 'zh-CN'] as const) {
      const { message, hint } = cliError(c, lang);
      expect(message.length > 3 && hint.length > 3, c).toBe(true);
      expect(message + hint, c).not.toMatch(/the person|使用者|get_status|plan_task|list_\w|wait_seconds|\bdetails\b/);
      if (lang === 'en') expect(message + hint, c).not.toMatch(/[\u4e00-\u9fff]/);
      for (const [, name] of (message + hint).matchAll(/maskrom-studio ((?:serial )?[a-z]+)/g)) expect(COMMANDS.some((x) => x.name === name), `${c}: ${name}`).toBe(true);
    }
  });
  it('completion knows the commands, and its scripts are right for the shells that are here', async () => {
    const dir = tempDir('complete-');
    for (const s of SHELLS) {
      expect((await run(`completion ${s}`)).out).toBe(completion(s));
      for (const c of ['request', 'until-started', 'tspi3m', 'upgrade', 'release']) expect(completion(s), `${s} ${c}`).toContain(c);
      const file = join(dir, `c.${s}`);
      writeFileSync(file, completion(s));
      if (s !== 'powershell' && process.platform !== 'win32') { const p = spawnSync(s, ['-n', file], { encoding: 'utf8' }); if (!p.error) expect([p.status, p.stderr], s).toEqual([0, '']); }
    }
    const ask = (...words: string[]) => spawnSync('bash', ['-c', `source "$1"; shift; COMP_WORDS=("$@"); COMP_CWORD=$(($# - 1)); _maskrom_studio; echo "\${COMPREPLY[@]}"`, 'x', join(dir, 'c.bash'), 'maskrom-studio', ...words], { encoding: 'utf8' });
    if (process.platform !== 'linux') return;
    expect(ask('re').stdout.trim()).toBe('request');
    expect(ask('serial', 're').stdout.trim()).toBe('request read release');
    expect(ask('plan', '').stdout.trim()).toBe(SIMPLE_BOARDS.join(' '));
    expect(ask('plan', '--lang', 'en', 'tspi3m', 'up').stdout.trim()).toBe('upgrade');
    expect(ask('request', 'tspi3m', 'upgrade', '--u').stdout.trim()).toBe('--until-started');
    expect(ask('log', '--lang', 'z').stdout.trim()).toBe('zh-CN');
  });
});
