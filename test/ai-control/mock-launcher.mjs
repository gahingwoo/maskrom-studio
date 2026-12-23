// The mock's launcher: `mcp` joins stdin and stdout to the running app; any
// other command is one tool call with a JSON answer.
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
const F = new Set((process.env.MOCK_FAULT ?? '').split(',').filter(Boolean));
const [cmd, ...rest] = process.argv.slice(2);
const off = { error: { code: 'app_not_reachable', message: 'Maskrom Studio is not running, or AI control is off.', next_steps: ['Start the app and turn on AI control in its settings.'] } };
const fail = () => {
  if (F.has('launcher-hangs')) { setInterval(() => {}, 1000); return; }
  if (cmd === 'mcp') process.stderr.write(`${off.error.message} ${off.error.next_steps[0]}\n`); else process.stdout.write(`${JSON.stringify(off)}\n`);
  process.exitCode = 3;
  process.stdin.destroy();
};
let e;
try { e = JSON.parse(readFileSync(join(process.env.MOCK_PROFILE, 'ai-control.json'), 'utf8')); } catch { /* off */ }
if (!e) fail();
else {
  const s = connect(e.at);
  let ok = false;
  s.on('error', () => { if (!ok) fail(); });
  s.write(`AUTH ${e.token}\n`);
  if (cmd === 'mcp') {
    let head = Buffer.alloc(0);
    s.on('data', (d) => {
      if (ok) { process.stdout.write(d); return; }
      head = Buffer.concat([head, d]);
      const i = head.indexOf(10);
      if (i < 0) return;
      if (head.subarray(0, i).toString() !== 'OK') { fail(); s.destroy(); return; }
      ok = true;
      if (head.length > i + 1) process.stdout.write(head.subarray(i + 1));
      process.stdin.on('data', (x) => s.write(x));
      process.stdin.on('end', () => { if (!F.has('launcher-stays')) s.end(); else setInterval(() => {}, 1000); });
    });
    s.on('close', () => { if (ok && !F.has('launcher-stays')) { process.stdin.destroy(); if (F.has('launcher-hangs')) setInterval(() => {}, 1000); } });
  } else {
    const P = 'io.modelcontextprotocol/';
    let args = {};
    try { args = JSON.parse(rest[0] ?? '{}'); } catch { /* refused by the schema */ }
    s.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: cmd, arguments: args, _meta: { [`${P}protocolVersion`]: '2026-07-28', [`${P}clientInfo`]: { name: 'cli', version: '0' }, [`${P}clientCapabilities`]: {} } } })}\n`);
    let all = '';
    s.setEncoding('utf8');
    s.on('data', (d) => {
      all += d;
      const l = all.split('\n');
      if (l.length < 3) return;
      const m = JSON.parse(l[1]);
      if (F.has('cli-noise')) process.stdout.write('Connecting...\n');
      process.stdout.write(`${JSON.stringify(m.result?.structuredContent ?? { error: { code: 'unknown_command', message: m.error.message, next_steps: ['See --help.'] } })}\n`);
      process.exitCode = F.has('cli-exit-0') ? 0 : m.error || m.result.isError ? 1 : 0;
      s.destroy();
    });
  }
}
