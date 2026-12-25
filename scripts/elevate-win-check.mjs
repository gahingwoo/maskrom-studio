// Windows, as in the app: sudo-prompt asks for administrator rights (on a CI runner the answer is always yes), the
// program it starts comes back over the pipe with its token, and writes to a virtual disk, which only an administrator
// can. No pretend elevation takes part. Then a program that cannot be started: said, with the reason.
//   node scripts/elevate-win-check.mjs
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

mkdirSync('build/e2e', { recursive: true });
await build({ stdin: { contents: "export { runHelper, sudoPromptElevate } from './src/main/elevate';", resolveDir: resolve('.'), loader: 'ts' }, bundle: true, format: 'cjs', platform: 'node', outfile: resolve('build/e2e/elevate.cjs'), external: ['@balena/sudo-prompt'], logLevel: 'warning' });
const { runHelper, sudoPromptElevate } = createRequire(import.meta.url)(resolve('build/e2e/elevate.cjs'));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const tmp = mkdtempSync(join(tmpdir(), 'elevate a & b '));
const diskpart = (lines) => { const f = join(tmp, 'dp.txt'); writeFileSync(f, `${lines.join('\r\n')}\r\n`); return execFileSync('diskpart', ['/s', f], { encoding: 'utf8' }); };
const vhd = join(tmp, 'disk.vhd');
writeFileSync(join(tmp, 'helper.mjs'), `
import { connect } from 'node:net';
import { openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
const a = process.argv, get = (k) => a[a.indexOf('--' + k) + 1];
const s = connect(get('socket'), () => {
  s.write(JSON.stringify({ type: 'hello', token: get('token') }) + '\\n');
  let out;
  try { const f = openSync(get('device'), 'r+'); writeSync(f, Buffer.alloc(4096, 0x5a), 0, 4096, 1 << 20); fsyncSync(f); closeSync(f); out = { type: 'done', ok: true, sha256: 'written' }; } catch (e) { out = { type: 'done', ok: false, reason: e.message }; }
  s.end(JSON.stringify(out) + '\\n');
});`);
writeFileSync(join(tmp, 'writer.cmd'), `@"${process.execPath}" "%~dp0helper.mjs" %*\r\n`);
diskpart([`create vdisk file="${vhd}" maximum=16 type=fixed`, 'attach vdisk']);
try {
  const n = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-DiskImage '${vhd}').Number`], { encoding: 'utf8' }).trim(), device = `\\\\.\\PhysicalDrive${n}`;
  const args = (socket, token) => ['--socket', socket, '--token', token, '--device', device];
  const r = await runHelper({ launch: () => ({ exec: join(tmp, 'writer.cmd'), env: {} }), args, onMessage: () => {}, elevate: sudoPromptElevate });
  check(r.ok, `started with administrator rights, and it came back: ${JSON.stringify(r)}`);
  const f = openSync(device, 'r'), b = Buffer.alloc(4096);
  readSync(f, b, 0, 4096, 1 << 20);
  closeSync(f);
  check(b.every((x) => x === 0x5a), 'what it wrote is on the virtual disk');
  const no = await runHelper({ launch: () => ({ exec: join(tmp, 'not there.exe'), env: {} }), args, onMessage: () => {}, elevate: sudoPromptElevate });
  check(!no.ok && /could not be started/.test(no.reason) && !!no.detail, `one that is not there: ${JSON.stringify(no).slice(0, 300)}`);
} finally {
  try { diskpart([`select vdisk file="${vhd}"`, 'detach vdisk']); } catch (e) { console.log(String(e.message)); }
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.log(String(e.message)); }
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
