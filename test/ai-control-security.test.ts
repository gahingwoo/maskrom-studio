// Cases of docs/dev/ai-control-security.md that test/ai-control.test.ts does not have, against the real server.
import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiServer, type AiState, type PageRequest } from '../src/main/ai-server';
import { proof } from '../src/ai/client';
import { LISTED } from '../src/ai/mcp';
import { asData, MAX_CALLS_A_MINUTE, PROTOCOL, proofText, type SessionFile } from '../src/ai/protocol';
import { scrub } from '../src/shared/report';

const ends: Array<() => void> = [];
afterEach(() => { for (const f of ends.splice(0)) f(); });
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });

async function rig(result: (q: PageRequest) => Record<string, unknown> = () => ({ state: 'idle' })) {
  const dir = mkdtempSync(join(tmpdir(), 'ai-sec-'));
  const states: AiState[] = [];
  const server = new AiServer({ dir, version: '9.9.9', lang: () => 'en', log: () => {}, onState: (s) => states.push(s), page: async (q) => ({ ok: true, result: result(q) }) });
  await server.start();
  ends.push(() => { server.stop(); rmSync(dir, { recursive: true, force: true }); });
  return { server, states, inner: server as unknown as { server: Server; conns: Map<number, { socket: Socket }> }, session: JSON.parse(readFileSync(server.sessionFile, 'utf8')) as SessionFile };
}
/** A client written from the protocol, right or with a wrong proof; it keeps its own end open. */
async function peer(s: SessionFile, right = true): Promise<Socket> {
  const socket = connect({ path: s.address, allowHalfOpen: true });
  ends.push(() => socket.destroy());
  socket.on('error', () => {});
  const nonce = randomBytes(16).toString('hex');
  await new Promise<void>((resolve) => {
    let step = 0;
    socket.on('data', (b: Buffer) => {
      if (step++ > 0) { resolve(); return; }
      const c = JSON.parse(b.toString()) as { nonce: string };
      const p = proof(s.token, proofText('mcp', nonce, c.nonce, s.address));
      socket.write(`${JSON.stringify({ role: 'mcp', proof: right ? p : p.replace(/./g, '0') })}\n`);
    });
    socket.write(`${JSON.stringify({ hello: PROTOCOL, nonce })}\n`);
  });
  return socket;
}

describe('limits (E4)', () => {
  it('a refused connection does not stay open', async () => {
    const r = await rig();
    for (let i = 0; i < 20; i++) await peer(r.session, false);
    await wait(1000);
    const open = await new Promise<number>((res) => { r.inner.server.getConnections((_e, n) => res(n)); });
    expect(open).toBe(0);
  });

  it('calls over the limit cost the app nothing more', async () => {
    const r = await rig();
    const s = await peer(r.session);
    s.resume();
    for (let i = 0; i < 5000; i++) s.write(`${JSON.stringify({ id: i, tool: 'explain_error', args: { code: 'NO_BOARD' } })}\n`);
    await wait(3000);
    const lines = readFileSync(r.server.logFile, 'utf8').trim().split('\n').length;
    // A minute may end in between.
    expect(lines).toBeLessThan(MAX_CALLS_A_MINUTE * 2 + 100);
    expect(r.states.length).toBeLessThan(MAX_CALLS_A_MINUTE * 2 + 100);
  });

  it('a client that does not read cannot fill the memory of the app', async () => {
    const r = await rig(() => ({ lines: Array.from({ length: 200 }, () => asData('log', 'x'.repeat(400), 400)) }));
    const s = await peer(r.session);
    s.pause();
    for (let i = 0; i < 500; i++) { s.write(`${JSON.stringify({ id: i, tool: 'read_log', args: {} })}\n`); if (i % 5 === 0) await wait(2); }
    await wait(1000);
    const kept = [...r.inner.conns.values()].reduce((n, c) => n + c.socket.writableLength, 0);
    expect(kept).toBeLessThan(4 << 20);
  });
});

describe('what a client is told', () => {
  it('plan_task changes the page, so it is not announced as only reading', () => {
    expect(LISTED.find((x) => x.name === 'plan_task')!.annotations.readOnlyHint).toBe(false);
  });

  it.each([
    ['a network password', 'psk=hunter22zz', 'hunter22zz'],
    ['a network name', 'ssid="Home Net 5G"', 'Home Net'],
    ['a password of several words', 'password: "correct horse battery"', 'battery'],
    ['a serial number of lsusb', '  iSerial                 3 0123456789ABCDEF', '0123456789ABCDEF'],
    ['a token in a header', 'Authorization: Bearer eyJhbGciOi.abc.def', 'eyJhbGciOi'],
    ['a new kind of GitHub token', 'github_pat_11ABCDEFG0123456789_abcdefghijklmnop', 'abcdefghijklmnop'],
    ['a Windows product key', 'key is AAAAA-BBBBB-CCCCC-DDDDD-EEEEE', 'CCCCC'],
    ['another user\'s folder with a space', 'C:\\Users\\Bob Leeman\\w.iso', 'Leeman'],
  ])('%s does not pass the filter (H1)', (_what, text, secret) => {
    expect(scrub(text, { home: '/home/ann', user: 'ann' })).not.toContain(secret);
  });
});
