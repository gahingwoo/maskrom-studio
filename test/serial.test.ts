// The boot log: the text (shared/serial.ts), the port and who may what (main/serial.ts), and the program that reads
// (src/helper/serial/serial-read.c) against a pseudo terminal. The page and the whole way: scripts/electron-serial-e2e.mjs.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/ai/cli';
import type { Reply } from '../src/ai/client';
import { TOOLS } from '../src/ai/tools';
import type { Client } from '../src/main/ai-server';
import { Resources, WINDOW } from '../src/main/resources';
import { SerialLog, type RawPort, type Reader, type SerialOptions } from '../src/main/serial';
import { linuxUse, macUse, namedPorts, startReader, usbSerialOpen, type PortUse } from '../src/main/serial-ports';
import { asFile, LineMaker, MAX_CHARS, MAX_LINE, MAX_LINES, plainText, type Lines, type SerialState } from '../src/shared/serial';
import { openPty } from './pty-port.mjs';
import { tempDir } from './temp';

const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const until = async (f: () => unknown, what = '') => { for (let i = 0; i < 300; i++) { if (f()) return; await wait(10); } throw new Error(`not seen: ${what || f}`); };
const root = join(__dirname, '..');

describe('the text of a board', () => {
  it('loses colours, cursor moves and control characters, and nothing else', () => {
    expect(plainText('\x1b[1;32mU-Boot\x1b[0m 2026\x07 \x1b]0;title\x07ok\t|')).toBe('U-Boot 2026 ok        |');
    expect(plainText('\x1b[2J\x1b[1;1HMenu\x1b[5;3HExit')).toBe('\nMenu\nExit');
    expect(plainText('启动 \u202egnp.exe\u200b \ufeffx')).toBe('启动 gnp.exe x');
  });
  it('becomes the same lines however it is cut into pieces', () => {
    const text = 'DDR V1.09\r\n\x1b[31mred\x1b[0m\r\n\r\nx\n\rU-Boot SPL\r\n10%\r20%\rdone\nlogin: ';
    const want = ['DDR V1.09', 'red', '', 'x', 'U-Boot SPL', '10%', '20%', 'done'];
    for (const size of [1, 2, 3, 7, 1000]) {
      const m = new LineMaker();
      const got: string[] = [];
      for (let i = 0; i < text.length; i += size) got.push(...m.add(text.slice(i, i + size)));
      expect(got, String(size)).toEqual(want);
      expect(m.tail).toBe('login: ');
      expect(m.end()).toEqual(['login: ']);
    }
  });
  it('without a line end does not grow for ever', () => {
    const m = new LineMaker();
    const got = m.add('x'.repeat(MAX_LINE * 3 + 5));
    expect(got.every((l) => l.length <= MAX_LINE)).toBe(true);
    expect(got.join('').length + m.tail.length).toBe(MAX_LINE * 3 + 5);
  });
  it('is saved with the time of each line and the gaps', () => {
    expect(asFile([{ n: 1, at: 0, text: '', mark: 'lost' }, { n: 2, at: 0, text: 'a' }], 'b')).toMatch(/^\[\d\d:\d\d:00\.000\] --- connection lost, text may be missing here ---\n\[\d\d:\d\d:00\.000\] a\nb\n$/);
  });
});

/** A reader the test plays. */
class FakeReader implements Reader {
  text: (b: Buffer) => void = () => {};
  end: (x: { code: number | null; detail: string }) => void = () => {};
  stopped = false;
  ended = new Promise<{ code: number | null; detail: string }>((r) => { this.end = r; });
  opened: Promise<void>;
  constructor(code?: number) { this.opened = code === undefined ? Promise.resolve() : new Promise(() => {}); if (code !== undefined) this.end({ code, detail: 'why' }); }
  onText(cb: (b: Buffer) => void) { this.text = cb; }
  sent: string[] = [];
  why: string | null = null;
  async send(b: Buffer) { this.sent.push(b.toString()); return this.why; }
  quiet() {}
  stop() { this.stopped = true; this.end({ code: 0, detail: '' }); }
  say(s: string) { this.text(Buffer.from(s)); }
}
const ftdi: RawPort = { path: '/dev/ttyUSB0', name: 'FT232R USB UART', usb: { vid: '1027', pid: '24577', serial: 'A1' } };
const probe: RawPort = { path: '/dev/ttyACM0', name: 'Debug Probe', usb: { vid: '11914', pid: '12', serial: 'B2' } };
/** What the system tells of the ports, for the rig. */
const usedBy = (u: Partial<PortUse>) => ({ use: async (paths: string[]) => new Map(paths.map((p) => [p, { names: [], modemManager: false, maybe: false, unseen: false, ...u }])) });
const claude = { id: 1, name: 'Claude', role: 'mcp' as const, program: 1 };
const textOf = (r: Record<string, unknown>) => ((r.lines ?? []) as Array<{ untrusted_text: string }>).map((x) => x.untrusted_text).join('\n');

function rig(more: Partial<SerialOptions> = {}) {
  const r = { ports: [ftdi, probe], readers: [] as FakeReader[], asked: [] as unknown[][], codes: [] as Array<number | undefined>, state: null as SerialState | null, lines: [] as Lines[], resources: new Resources(), log: null as unknown as SerialLog };
  r.log = new SerialLog({
    ports: async () => r.ports, read: (...a) => { r.asked.push(a); const x = new FakeReader(r.codes.shift()); r.readers.push(x); return x; }, use: async () => new Map(),
    resources: r.resources, writing: () => false, onState: (s) => { r.state = s; }, onLines: (l) => { r.lines.push(l); }, lang: () => 'en', retryMs: 5, batchMs: 1, ...more,
  });
  const id = async (path = ftdi.path) => (await r.log.ports()).find((p) => p.path === path)!.id;
  const call = async (tool: string, args: object = {}, who: Client = claude) => { const a = await r.log.answer(who, tool, args); return a.ok ? a.result : { code: a.code } as Record<string, unknown>; };
  return { ...r, r, id, call };
}

describe('the port', () => {
  it('is opened by the window, held in the table of resources, and let go when closed', async () => {
    const { r, id } = rig();
    await r.log.open(await id(), 1500000);
    expect(r.asked).toEqual([['/dev/ttyUSB0', 1500000, false]]);
    expect(r.resources.list()).toMatchObject([{ kind: 'serial', id: '/dev/ttyUSB0', owner: WINDOW }]);
    expect(r.state!.open).toMatchObject({ status: 'open', askedBy: null, port: { name: 'FT232R USB UART' } });
    r.readers[0].say('hello\nwor');
    await until(() => r.lines.some((l) => l.tail === 'wor'));
    await r.log.close();
    expect(r.readers[0].stopped).toBe(true);
    expect(r.resources.list()).toEqual([]);
    expect(r.state!.open).toBeNull();
    expect(r.log.all().lines.map((l) => l.mark ?? l.text)).toEqual(['opened', 'hello', 'wor', 'closed']);
  });
  it('that is busy is not tried a second time and names who has it', async () => {
    const { r, id } = rig(usedBy({ names: ['picocom'] }));
    await r.log.open(await id(), 1500000);
    expect(r.asked).toEqual([]);
    expect(r.state).toMatchObject({ open: null, problem: { code: 'busy', holder: 'picocom' } });
    expect(r.resources.list()).toEqual([]);
    const b = rig(usedBy({ modemManager: true }));
    b.r.codes.push(10);
    await b.r.log.open(await b.id(), 1500000);
    expect(b.r.state!.problem).toMatchObject({ code: 'busy', modemManager: true });
    const c = rig();
    c.r.resources.acquire({ kind: 'serial', id: ftdi.path, owner: 'other', purpose: 'x' });
    await c.r.log.open(await c.id(), 1500000);
    expect(c.r.state!.problem).toMatchObject({ code: 'busy', holder: 'other' });
  });
  it.each([[11, 'denied'], [12, 'not-there'], [13, 'refused'], [null, 'helper']] as const)('says why it did not open (%s)', async (code, name) => {
    const { r, id } = rig();
    r.codes.push(code as never);
    await r.log.open(await id(), 1500000);
    expect(r.state).toMatchObject({ open: null, problem: { code: name } });
  });
  it('that goes away is opened again when it is back, under another name too, with the gap marked', async () => {
    const { r, id } = rig();
    await r.log.open(await id(), 115200);
    r.readers[0].say('one\n');
    r.ports = [probe];
    r.readers[0].end({ code: 14, detail: 'gone' });
    await until(() => r.state?.open?.status === 'waiting');
    await wait(30);
    // Another adapter under the old name is not it.
    r.ports = [{ ...probe, path: ftdi.path }];
    await wait(30);
    expect(r.asked).toHaveLength(1);
    r.ports = [{ ...ftdi, path: '/dev/ttyUSB1' }];
    await until(() => r.state?.open?.status === 'open');
    expect(r.asked[1]).toEqual(['/dev/ttyUSB1', 115200, false]);
    expect(r.resources.list().map((h) => h.id)).toEqual(['/dev/ttyUSB1']);
    r.readers[1].say('two\n');
    await until(() => r.log.all().lines.at(-1)?.text === 'two');
    expect(r.log.all().lines.map((l) => l.mark ?? l.text)).toEqual(['opened', 'one', 'lost', 'back', 'two']);
  });
  it('can be closed while it is gone, and is not opened again then', async () => {
    const { r, id } = rig();
    await r.log.open(await id(), 1500000);
    r.ports = [];
    r.readers[0].end({ code: 14, detail: '' });
    await until(() => r.state?.open?.status === 'waiting');
    await r.log.close();
    r.ports = [ftdi];
    await wait(40);
    expect(r.asked).toHaveLength(1);
    expect(r.resources.list()).toEqual([]);
  });
  it('keeps a log that fits the limits, and its numbers go on after Clear', async () => {
    const { r, id } = rig();
    await r.log.open(await id(), 1500000);
    r.readers[0].say('x\n'.repeat(MAX_LINES + 10));
    let a = r.log.all();
    expect(a.lines.length).toBeLessThanOrEqual(MAX_LINES);
    expect(a.first).toBeGreaterThan(1);
    expect(a.lines.at(-1)!.n).toBe(MAX_LINES + 11);
    r.readers[0].say(`${'y'.repeat(4000)}\n`.repeat(3000));
    a = r.log.all();
    expect(a.lines.reduce((n, l) => n + l.text.length, 0)).toBeLessThanOrEqual(MAX_CHARS);
    const last = a.lines.at(-1)!.n;
    r.log.clear();
    expect(r.log.all().lines).toEqual([]);
    r.readers[0].say('z\n');
    expect(r.log.all().lines[0].n).toBe(last + 1);
  });
});

describe('an assistant and the boot log', () => {
  it('has five functions, and none that opens or closes', () => {
    expect(TOOLS.map((t) => t.name).filter((n) => /port|serial/.test(n))).toEqual(['list_ports', 'request_port', 'read_serial', 'send_serial', 'release_port']);
    // message_user has a text: it is shown to the person in the window and goes to no port. send_serial asks for each: serial-send.test.ts.
    expect(JSON.stringify(TOOLS.filter((x) => !['message_user', 'send_serial'].includes(x.name)))).not.toMatch(/"(send|data|bytes|text|break|dtr|rts)":/);
  });
  it('asks; the person opens; nothing opens by itself', async () => {
    const { r, id, call } = rig();
    const ports = (await call('list_ports')).ports as Array<{ id: string; name: { untrusted_text: string } }>;
    expect(ports[0].name.untrusted_text).toBe('FT232R USB UART');
    expect(JSON.stringify(ports)).not.toMatch(/ttyUSB|A1/);
    expect(await call('request_port', { port: 'nope' })).toEqual({ code: 'SERIAL_PORT_UNKNOWN' });
    expect(await call('request_port', { port: ports[0].id, speed: 115200 })).toMatchObject({ state: 'waiting_for_person' });
    await wait(20);
    expect(r.asked).toEqual([]);
    expect(r.state!.request).toMatchObject({ name: 'Claude', port: { id: ports[0].id }, speed: 115200 });
    // The person takes another one.
    await r.log.open(await id(probe.path), 1500000);
    expect(r.state).toMatchObject({ request: null, open: { askedBy: 'Claude', port: { path: probe.path } } });
    expect(r.resources.list()[0].owner).toBe('Claude');
    expect(await call('request_port', { port: ports[0].id })).toMatchObject({ state: 'open', note: expect.stringMatching(/Another port/) });
    // Its end and its release leave the port to the person.
    expect(await call('release_port')).toMatchObject({ withdrawn: false, log: { state: 'open' } });
    r.log.clientGone(claude);
    expect(r.state!.open!.status).toBe('open');
  });
  it('is not heard a third time after two refusals, and its request ends with it', async () => {
    const { r, call } = rig();
    for (let i = 0; i < 2; i++) { await call('request_port'); r.log.refuseRequest(r.state!.request!.key); }
    expect(await call('request_port')).toEqual({ code: 'SERIAL_REFUSED' });
    const other = { ...claude, id: 9, program: 2, name: 'Other' };
    await call('request_port', {}, other);
    expect((await call('request_port', {}, { ...claude, id: 2, program: 3, name: 'Third' })).code).toBe('APP_BUSY');
    r.log.refuseRequest('mcp:1');
    expect(r.state!.request).not.toBeNull();
    r.log.clientGone(other);
    expect(r.state!.request).toBeNull();
  });
  it('reads nothing before the person allows it, and nothing after they changed their mind', async () => {
    const { r, id, call } = rig();
    await r.log.open(await id(), 1500000);
    r.readers[0].say('U-Boot SPL 2026\nsecret of the board\n');
    expect(await call('read_serial')).toEqual({ code: 'SERIAL_READ_WAITING' });
    expect(r.state!.readAsk).toMatchObject({ name: 'Claude', cli: false });
    expect(JSON.stringify(await call('list_ports'))).not.toContain('secret');
    const waiting = call('read_serial', { wait_seconds: 5 });
    r.log.allowRead('mcp:Nobody', true);
    r.log.allowRead(r.state!.readAsk!.key, true);
    const got = await waiting;
    expect(got).toMatchObject({ state: 'open', first_line: 1, next_since: 3, more: false, lines: [{ untrusted_text: 'U-Boot SPL 2026', from: 'board console' }, { untrusted_text: 'secret of the board', from: 'board console' }], events: [{ line: 1, what: 'port_opened' }] });
    expect(r.resources.list()[0].viewers).toEqual(['Claude']);
    const more = call('read_serial', { since: 3, wait_seconds: 5 });
    r.log.allowRead('mcp:1', false);
    r.readers[0].say('later\n');
    expect(await more).toEqual({ code: 'SERIAL_READ_REFUSED' });
    expect(r.resources.list()[0].viewers).toEqual([]);
  });
  it('beside the command line: one question at a time, each program its own answer, each connection its own end', async () => {
    const { r, id, call } = rig();
    const one = { id: 5, name: 'command line', role: 'cli' as const, program: 0 }, two = { ...one, id: 6 };
    await r.log.open(await id(), 1500000);
    await call('read_serial'); await call('read_serial', {}, one); await call('read_serial', {}, two);
    expect(r.state!.readAsk!.name).toBe('Claude');
    r.log.allowRead('cli:0', true);
    expect(r.state!.readers).toEqual([]);
    r.log.allowRead('mcp:1', false);
    expect(r.state!.readAsk).toMatchObject({ name: 'command line', cli: true });
    r.log.clientGone(one);
    expect(r.state!.readAsk).not.toBeNull();
    r.log.allowRead('cli:0', true);
    expect((await call('read_serial', {}, two)).state).toBe('open');
    expect(await call('read_serial')).toEqual({ code: 'SERIAL_READ_REFUSED' });
    expect(r.resources.list()[0].viewers).toEqual(['command line']);
    r.log.clientGone(one);
    expect(r.resources.list()[0].viewers).toHaveLength(1);
    r.log.clientGone(two);
    expect(r.resources.list()[0].viewers).toEqual([]);
  });
  it('gets only what is new, in pieces, and hears what it missed', async () => {
    const { r, id, call } = rig();
    expect((await call('read_serial')).code).toBe('SERIAL_READ_WAITING');
    r.log.allowRead('mcp:1', true);
    expect(await call('read_serial')).toEqual({ code: 'SERIAL_NOT_OPEN' });
    await r.log.open(await id(), 1500000);
    r.readers[0].say(Array.from({ length: 250 }, (_x, i) => `l${i}\n`).join(''));
    const a = await call('read_serial', { since: 0, lines: 200 });
    expect(a).toMatchObject({ first_line: 1, next_since: 200, more: true });
    const b = await call('read_serial', { since: 200, lines: 200 });
    expect(b).toMatchObject({ first_line: 201, next_since: 251, more: false });
    const later = call('read_serial', { since: 251, wait_seconds: 5 });
    await wait(20);
    r.readers[0].say('new\nlogin: ');
    expect(await later).toMatchObject({ first_line: 252, seconds_since_last_text: 0, lines: [{ untrusted_text: 'new' }], board_waits_at: { untrusted_text: 'login:' } });
    r.readers[0].say('x\n'.repeat(MAX_LINES));
    expect((await call('read_serial', { since: 252 })).missed_lines).toBeGreaterThan(0);
    // A number from an earlier run of the app does not hang or fail.
    expect(await call('read_serial', { since: 999_999_999 })).toMatchObject({ first_line: null, more: false });
  });
  it('never gets a secret of the log, wherever the reads cut it, while the person sees all of it', async () => {
    const secrets = ['hunter2-Correct', 'MyHomeNet5G', 'sup3rs3cretpsk', 'ann.example', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC'];
    const log = Buffer.from(['armbian login: root', 'Password: hunter2-Correct', '启动 done', 'wpa_supplicant: ssid="MyHomeNet5G" psk="sup3rs3cretpsk"', 'mail ann.example@example.org',
      '-----BEGIN PRIVATE KEY-----', 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', '-----END PRIVATE KEY-----', 'the end', ''].join('\r\n'));
    // One cut at every place, then one byte at a time; the last way with the adapter pulled out in the middle of the password.
    const at = log.indexOf('hunter2') + 3;
    const ways: Array<{ pieces: Buffer[]; pull?: boolean }> = [...Array.from({ length: log.length }, (_x, i) => ({ pieces: [log.subarray(0, i), log.subarray(i)] })), { pieces: [...log].map((b) => Buffer.from([b])) }, { pieces: [log.subarray(0, at), log.subarray(at)], pull: true }];
    for (const { pieces, pull } of ways) {
      const { r, id, call } = rig();
      const seen: unknown[] = [];
      const look = async () => { seen.push(await call('read_serial', { lines: 200 }), await call('read_serial', { since: 0, lines: 200 }), await call('list_ports')); };
      await call('read_serial');
      r.log.allowRead('mcp:1', true);
      await r.log.open(await id(), 1500000);
      for (const p of pieces) {
        r.readers.at(-1)!.text(p);
        if (pieces.length === 2) await look();
        if (pull && r.readers.length === 1) { r.readers[0].end({ code: 14, detail: '' }); await until(() => r.readers.length === 2); }
      }
      await look();
      await r.log.close();
      await look();
      const all = JSON.stringify(seen);
      for (const x of [...secrets, 'hunter2', '-Correct', 'psk="sup', 'MIIEv']) expect(all.includes(x), `${x} (${pieces.length} pieces, ${pieces[0].length})`).toBe(false);
      expect(textOf(seen.at(-2) as Record<string, unknown>)).toMatch(/启动 done[^]*the end/);
      if (!pull) for (const x of secrets) expect(r.log.all().lines.some((l) => l.text.includes(x)), x).toBe(true);
    }
  }, 60_000);
  it('an unfinished line is not given out, and the end of the port gives out the last one, filtered', async () => {
    const { r, id, call } = rig();
    await call('read_serial'); r.log.allowRead('mcp:1', true);
    await r.log.open(await id(), 1500000);
    r.readers[0].say('ok\nPassword: hunt');
    const a = await call('read_serial');
    expect(JSON.stringify(a)).not.toContain('hunt');
    expect(a.board_waits_at).toMatchObject({ untrusted_text: 'Password:' });
    await r.log.close();
    const b = await call('read_serial');
    expect(JSON.stringify(b)).not.toContain('hunt');
    expect(textOf(b)).toMatch(/^ok\nPassword: </);
  });
  it('a permission is the program\'s, not its name\'s; it survives a lost connection, not a new opening and not its end', async () => {
    const { r, id, call } = rig({ goneMs: 60 });
    await r.log.open(await id(), 1500000);
    r.readers[0].say('x\n');
    await call('read_serial'); r.log.allowRead('mcp:1', true);
    const again = { ...claude, id: 7 }, twin = { ...claude, id: 8, program: 2 };
    expect((await call('read_serial', {}, twin)).code).toBe('SERIAL_READ_WAITING');
    expect((await call('read_serial', {}, { id: 9, name: 'Claude', role: 'mcp' as const })).code).toBe('SERIAL_READ_WAITING');
    r.log.clientGone(claude);
    expect((await call('read_serial', {}, again)).state).toBe('open');
    await wait(90);
    expect((await call('read_serial', {}, again)).state, 'it was back in time').toBe('open');
    await r.log.close();
    expect((await call('read_serial', {}, again)).state, 'what it could read already').toBe('closed');
    await r.log.open(await id(), 1500000);
    expect((await call('read_serial', {}, again)).code, 'another opening').toBe('SERIAL_READ_WAITING');
    r.log.clientGone(twin);
    while (r.state!.readAsk && r.state!.readAsk.key !== 'mcp:1') r.log.allowRead(r.state!.readAsk.key, false);
    r.log.allowRead('mcp:1', true);
    r.log.clientGone(again);
    await wait(90);
    expect((await call('read_serial', {}, again)).code, 'gone for long').toBe('SERIAL_READ_WAITING');
  });
  it('loses the answers of the person when assistants are switched off', async () => {
    const { r, call } = rig();
    await call('read_serial');
    r.log.allowRead('mcp:1', true);
    r.log.forget();
    expect((await call('read_serial')).code).toBe('SERIAL_READ_WAITING');
  });
});

describe('the command line', () => {
  const run = async (argv: string[], answers: Record<string, Reply[]>) => {
    const out: string[] = [], calls: Array<[string, unknown]> = [];
    const code = await runCli(argv, { call: async (name, args) => { calls.push([name, args]); if (name === 'get_status') return { ok: true, result: {} }; const l = answers[name]; return l.length > 1 ? l.shift()! : l[0]; } }, { out: (s) => out.push(s), err: () => {} });
    return { code, out: out.join(''), calls: calls.filter(([n]) => n !== 'get_status') };
  };
  const ok = (result: Record<string, unknown>): Reply => ({ ok: true, result });
  it('asks and waits for the person, follows until the port is closed, and never opens', async () => {
    const r = await run(['serial', 'request', 'p1', '--speed', '115200'], { request_port: [ok({ state: 'waiting_for_person' })], list_ports: [ok({ log: { state: 'waiting_for_person' } }), ok({ log: { state: 'open' } })] });
    expect(r.code).toBe(0);
    expect(r.calls[0]).toEqual(['request_port', { port: 'p1', speed: 115200 }]);
    expect((await run(['serial', 'request'], { request_port: [ok({ state: 'waiting_for_person' })], list_ports: [ok({ log: { state: 'closed' } })] })).code).toBe(5);
    const f = await run(['serial', 'read', '--since', '4', '--follow'], { read_serial: [ok({ first_line: 5, next_since: 9, events: [], state: 'open' }), ok({ first_line: null, next_since: 9, events: [], state: 'closed', more: false })] });
    expect(f.code).toBe(0);
    expect(f.out.trim().split('\n')).toHaveLength(1);
    expect(f.calls.map(([, a]) => (a as { since: number }).since)).toEqual([4, 9]);
    for (const bad of [['serial'], ['serial', 'send'], ['serial', 'type', 'x'], ['serial', 'open'], ['serial', 'close'], ['serial', 'read', 'x'], ['serial', 'release', '--follow']]) expect((await run(bad, {})).code, bad.join(' ')).toBe(2);
  });
});

describe('the list of ports', () => {
  it('has names first, plugged in ones on top, and each port once', () => {
    expect(namedPorts([{ portName: 'ttyAMA0' }, { portName: 'ttyUSB10', displayName: 'CP2102_USB_to_UART', vendorId: '1', productId: '2' }, { portName: 'ttyUSB9', vendorId: '1' }, { portName: '../sda' }], 'linux', '/nowhere').map((p) => [p.path, p.name]))
      .toEqual([['/dev/ttyUSB9', 'ttyUSB9'], ['/dev/ttyUSB10', 'CP2102 USB to UART'], ['/dev/ttyAMA0', 'ttyAMA0']]);
    expect(namedPorts([{ portName: 'tty.usbserial-1', vendorId: '1' }, { portName: 'cu.usbserial-1', displayName: 'FT232R', vendorId: '1' }, { portName: 'cu.Bluetooth-Incoming-Port' }], 'darwin').map((p) => [p.path, p.name])).toEqual([['/dev/cu.usbserial-1', 'FT232R']]);
    expect(namedPorts([{ portName: 'COM7', displayName: 'USB Serial Port (COM7)', vendorId: '1' }, { portName: 'LPT1' }], 'win32').map((p) => [p.path, p.name])).toEqual([['COM7', 'USB Serial Port']]);
  });
  it('leaves out the ports Linux only has a number for', () => {
    const sys = tempDir('tty-');
    for (const [n, t] of [['ttyS0', '4'], ['ttyS1', '0']]) { mkdirSync(join(sys, n)); writeFileSync(join(sys, n, 'type'), `${t}\n`); }
    expect(namedPorts([{ portName: 'ttyS0' }, { portName: 'ttyS1' }], 'linux', sys).map((p) => p.name)).toEqual(['ttyS0']);
  });
  // Nothing here opens a port: made-up /proc, /sys and lock files.
  it.skipIf(process.platform === 'win32')('finds the program that has a port: of this user, of another by its command line or lock file, and ModemManager', async () => {
    const dir = tempDir('proc-'), proc = join(dir, 'proc'), lock = join(dir, 'lock');
    mkdirSync(lock);
    const program = (pid: string, comm: string, fd: string | null, cmdline = '') => {
      mkdirSync(join(proc, pid), { recursive: true });
      writeFileSync(join(proc, pid, 'comm'), `${comm}\n`); writeFileSync(join(proc, pid, 'cmdline'), cmdline);
      if (fd !== null) { mkdirSync(join(proc, pid, 'fd')); if (fd) symlinkSync(fd, join(proc, pid, 'fd', '3')); }
    };
    program('10', 'picocom', '/dev/ttyNONE'); program('11', 'ModemManager', '');
    const use = async (p: string) => (await linuxUse([p], { proc, sys: join(dir, 'sys'), locks: [lock] })).get(p);
    expect(await use('/dev/ttyNONE')).toEqual({ names: ['picocom'], modemManager: true, maybe: false, unseen: false });
    expect(await use('/dev/ttyOTHER')).toEqual({ names: [], modemManager: true, maybe: false, unseen: false });
    // Another user's: its files cannot be seen, its command line can. A thread of the kernel has none.
    program('12', 'kworker/0:1', null); expect((await use('/dev/ttyOTHER'))!.unseen).toBe(false);
    program('13', 'minicom', null, 'minicom\0-D\0/dev/ttyOTHER\0-b\x001500000\0'); program('14', 'agetty', null, 'agetty\0--noclear\0ttyS3\0linux\0');
    expect(await use('/dev/ttyOTHER')).toMatchObject({ names: ['minicom'], unseen: false });
    expect((await use('/dev/ttyS3'))!.names).toEqual(['agetty']);
    expect(await use('/dev/ttyOTHE')).toMatchObject({ names: [], unseen: true });
    // The lock file of terminal programs: as text, as four bytes, and one whose program has ended.
    program('15', 'cu', null); program('16', 'kermit', null);
    writeFileSync(join(lock, 'LCK..ttyA'), '        15\n'); const four = Buffer.alloc(4); four.writeUInt32LE(16); writeFileSync(join(lock, 'LCK..ttyB'), four); writeFileSync(join(lock, 'LCK..ttyC'), '      9999\n');
    expect([(await use('/dev/ttyA'))!.names, (await use('/dev/ttyB'))!.names, (await use('/dev/ttyC'))!.names]).toEqual([['cu'], ['kermit'], []]);
  });
  it.skipIf(process.platform === 'win32')('knows from the driver whether a USB serial adapter is open, and says nothing where it cannot', async () => {
    const sys = tempDir('sys-');
    const adapter = (usb: string, kids: string | null, parts: string[][]) => {
      const dev = join(sys, 'devices', 'pci0', 'usb1', usb);
      mkdirSync(join(dev, 'power'), { recursive: true });
      if (kids !== null) writeFileSync(join(dev, 'power', 'runtime_active_kids'), `${kids}\n`);
      parts.forEach((names, i) => { for (const n of names.length ? names : ['']) { const d = join(dev, `${usb}:1.${i}`, n); mkdirSync(n ? join(d, 'tty') : d, { recursive: true }); if (n) { mkdirSync(join(sys, 'class', 'tty', n), { recursive: true }); symlinkSync(d, join(sys, 'class', 'tty', n, 'device')); } } });
    };
    adapter('1-1', '1', [['ttyUSB0']]); adapter('1-2', '0', [['ttyUSB1']]); adapter('1-3', '1', [['ttyUSB2'], ['ttyUSB3']]); adapter('1-4', null, [['ttyUSB4']]); adapter('1-5', '1', [['ttyUSB5'], []]);
    expect(['ttyUSB0', 'ttyUSB1', 'ttyUSB2', 'ttyUSB4', 'ttyUSB5', 'ttyACM0', 'ttyS0'].map((n) => usbSerialOpen(n, sys))).toEqual([true, false, null, null, null, null, null]);
    const proc = join(sys, 'proc'); mkdirSync(join(proc, '20'), { recursive: true }); writeFileSync(join(proc, '20', 'comm'), 'x\n'); writeFileSync(join(proc, '20', 'cmdline'), 'x\0');
    const all = await linuxUse(['/dev/ttyUSB0', '/dev/ttyUSB1', '/dev/ttyACM0'], { proc, sys, locks: [] });
    expect([...all.values()].map((u) => [u.maybe, u.unseen])).toEqual([[true, false], [false, false], [false, true]]);
  });
  it('asks lsof on a Mac, for both names of a port', async () => {
    const asked: string[][] = [];
    const all = await macUse(['/dev/cu.usbserial-1', '/dev/cu.usbserial-2'], async (a) => { asked.push(a); return 'p51\ncscreen\nf5\nn/dev/tty.usbserial-1\np60\ncCoolTerm\nf3\nn/dev/cu.other\n'; });
    expect(asked[0]).toEqual(expect.arrayContaining(['/dev/cu.usbserial-1', '/dev/tty.usbserial-1']));
    expect([...all.values()].map((u) => [u.names, u.unseen])).toEqual([[['screen'], false], [[], true]]);
    expect((await macUse(['/dev/cu.x'], async () => { throw new Error(); })).get('/dev/cu.x')).toMatchObject({ names: [], unseen: true });
  });
  it('the port is not opened when somebody seems to have it, unless the person says so; the list tells it before', async () => {
    const { r, id } = rig(usedBy({ maybe: true }));
    expect((await r.log.ports())[0]).toMatchObject({ use: 'likely' });
    await r.log.open(await id(), 1500000);
    expect([r.asked, r.state!.problem?.code]).toEqual([[], 'likely']);
    await r.log.open(await id(), 1500000, false, true);
    expect(r.state!.open!.status).toBe('open');
    const b = rig(usedBy({ names: ['cat'] }));
    expect((await b.r.log.ports())[0]).toMatchObject({ usedBy: 'cat' });
    // A program that is known is never disturbed, whatever was clicked.
    await b.r.log.open(await b.id(), 1500000, false, true);
    expect([b.r.asked, b.r.state!.problem]).toEqual([[], { code: 'busy', holder: 'cat' }]);
  });
});

describe('the source', () => {
  // Comments may speak of sending; code may not do it.
  const code = (f: string) => readFileSync(join(root, f), 'utf8').replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, '');
  it('sends in one place only, and is open for reading only until then', () => {
    const c = code('src/helper/serial/serial-read.c');
    expect(c).not.toMatch(/O_RDWR|GENERIC_ALL|TransmitCommChar|SetCommBreak|EscapeCommFunction|tcsendbreak|TIOCSBRK|TCSBRK|TIOCSTI|TIOCMSET|TIOCMBIS|TIOCMBIC|tcflow|TCXONC|dup2?\(/);
    expect(c.match(/open\(argv\[1\], O_RDONLY/g)).toHaveLength(1);
    // Once more for writing, when something is to be sent. Windows has one opening for both.
    expect(c.match(/open\(path, O_WRONLY/g)).toHaveLength(1);
    expect(c.match(/CreateFileA\(path, GENERIC_READ \| GENERIC_WRITE, 0,/g)).toHaveLength(1);
    expect(c.match(/\bwrite\([^,]+,/g)).toEqual(['write(tx,', 'write(1,']);
    expect(c.match(/\bWriteFile\([^,]+,/g)).toEqual(['WriteFile(port,', 'WriteFile(out,']);
    // One call from the app, behind every check (serial.ts put()).
    expect(code('src/main/serial.ts').match(/reader\.send\(/g)).toHaveLength(1);
    expect(code('src/main/serial-ports.ts').match(/stdin\.write\(/g)).toHaveLength(2);
    for (const f of ['src/main/serial.ts', 'src/renderer/serial-page.tsx', 'src/renderer/serial-send.tsx']) expect(code(f), f).not.toMatch(/stdin\.write|\.writable|getWriter|setSignals|createWriteStream|writeFile/);
  });
  it('opens and closes for the window only', () => {
    const main = code('src/main/main.ts');
    expect(main.match(/serial\.(open|close)\(/g)).toEqual(['serial.open(', 'serial.close(']);
    expect(main).toMatch(/if \(fromPage\(e\) && [^\n]*serial\.open\(/);
    expect(main).toMatch(/if \(fromPage\(e\)\) await serial\.close\(/);
    expect(code('src/main/ai-server.ts')).not.toMatch(/serial\??\.(open|close)/);
  });
});

describe.skipIf(process.platform === 'win32')('the program that reads', () => {
  const dir = tempDir('serial-');
  const exe = join(dir, 'reader');
  const ptys: Array<{ unplug(): Promise<void> }> = [];
  const pty = async () => { const p = await openPty(); ptys.push(p); return p; };
  beforeAll(() => { execFileSync('cc', ['-O2', '-Wall', '-Wextra', '-Werror', '-o', exe, join(root, 'src/helper/serial/serial-read.c')]); });
  afterEach(async () => { for (const p of ptys.splice(0)) await p.unplug(); });

  // Five times: with a pretend board that waited in its write, macOS hung in most runs, but not in all.
  it('passes every byte on at 1500000, sends none, and keeps others out', { repeats: 4 }, async () => {
    const p = await pty();
    const r = startReader({ command: exe }, p.path, 1500000, false);
    await r.opened;
    let got = Buffer.alloc(0);
    r.onText((b) => { got = Buffer.concat([got, b]); });
    const text = Array.from({ length: 20000 }, (_x, i) => `line ${i} 启动\r\n`).join('');
    const size = Buffer.byteLength(text);
    let said = false;
    void p.say(text).then(() => { said = true; });
    await until(() => got.length >= size).catch(() => { throw new Error(`${got.length} of ${size} bytes came through; the board ${said ? 'has sent all' : 'is still sending'}`); });
    expect(got.toString()).toBe(text);
    // A second one is kept out by the system. The pseudo terminals of macOS do not do that (its CI, 2026-12-24); for real
    // ports Apple's SerialPortSample describes TIOCEXCL as here.
    if (process.getuid!() !== 0 && process.platform !== 'darwin') expect(spawnSync(exe, [p.path, '115200'], { input: '' }).status).toBe(10);
    r.stop();
    expect((await r.ended).code).toBe(0);
    expect(spawnSync(exe, [p.path, '115200'], { input: '' }).status).toBe(0);
    expect(p.sent().length).toBe(0);
  });
  it('ends with the port, with the app, and says why it cannot open', async () => {
    const p = await pty();
    const r = startReader({ command: exe }, p.path, 115200, false);
    await r.opened;
    await p.unplug();
    expect((await r.ended).code).toBe(14);
    expect((await startReader({ command: exe }, '/dev/ttyNOTHERE', 115200, false).ended).code).toBe(12);
    // No terminal: macOS says "no such device" of it.
    expect((await startReader({ command: exe }, '/dev/null', 115200, false).ended).code).toBe(process.platform === 'darwin' ? 12 : 13);
    expect((await startReader({ command: exe }, '/etc/hosts', 115200, false).ended).code).toBe(2);
    expect((await startReader({ command: join(dir, 'none') }, '/dev/x', 1, false).ended).code).toBeNull();
    // The app was killed: its end of the pipe is gone, and the port is free again.
    const q = await pty();
    const app = spawn(process.execPath, ['-e', `const p=require('child_process').spawn(${JSON.stringify(exe)},[${JSON.stringify(q.path)},'115200'],{stdio:['pipe','ignore','pipe']});p.stderr.once('data',()=>console.log(p.pid));setInterval(()=>{},1000)`], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
    const pid = Number(await new Promise<string>((res) => { app.stdout.once('data', (b: Buffer) => res(b.toString())); }));
    app.kill('SIGKILL');
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 'the reader ends');
  });
  it.runIf(process.platform === 'linux')('is not even started while another program reads the port', async () => {
    const p = await pty();
    const fd = openSync(p.path, 'r+');
    const { r } = rig({ ports: async () => [{ path: p.path, name: 'x' }], use: async (x) => linuxUse(x), read: (...a) => startReader({ command: exe }, ...a) });
    await r.log.open((await r.log.ports())[0].id, 1500000);
    expect(r.state!.problem?.code).toBe('busy');
    expect(r.state!.problem?.holder).toBeTruthy();
    closeSync(fd);
    await r.log.open((await r.log.ports())[0].id, 1500000);
    expect(r.state!.open!.status).toBe('open');
    await p.say('U-Boot SPL 2017.09 (Dec 01 2026)\r\n');
    await until(() => r.log.all().lines.some((l) => /U-Boot SPL/.test(l.text)));
    await r.log.close();
    expect(p.sent().length).toBe(0);
  });
});
