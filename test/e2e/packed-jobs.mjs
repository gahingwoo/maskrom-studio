// The packed writer (pkg) with the jobs of src/helper/board-write.ts, up to
// the list of drives. Nothing is written: the device is a loop device, which
// is never offered, or one that is not there.
//   node test/e2e/packed-jobs.mjs [writer] ...
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const win = process.platform === 'win32';
const writers = process.argv.slice(2);
if (!writers.length) writers.push(`build-res/writer/maskrom-studio-writer${win ? '.exe' : ''}`);
const tmp = mkdtempSync(join(tmpdir(), 'packed-jobs-'));
let failures = 0;

/** The writer's last message, or how it ended without one. */
function run(writer, job, n) {
  const token = randomBytes(16).toString('hex');
  const socket = win ? `\\\\.\\pipe\\packed-jobs-${token}` : join(tmp, `${n}.sock`);
  const file = join(tmp, `${n}.json`);
  const text0 = JSON.stringify(job);
  writeFileSync(file, text0);
  const sum = createHash('sha256').update(text0).digest('hex');
  return new Promise((done) => {
    let text = '';
    const server = createServer((s) => { s.on('data', (d) => { text += d; }); s.on('error', () => {}); });
    server.listen(socket, () => {
      const c = spawn(resolve(writer), ['--socket', socket, '--token', token, '--job', file, '--job-sha256', sum], { env: { PATH: process.env.PATH, HOME: process.env.HOME }, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      c.stderr.on('data', (d) => { err += d; });
      const timer = setTimeout(() => c.kill(), 120000);
      c.on('close', (code) => {
        clearTimeout(timer);
        setTimeout(() => {
          server.close();
          const said = text.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.type === 'done');
          done(said ? `${said.reason ?? 'ok'}${said.detail ? ` [${said.detail}]` : ''}` : `no answer, exit ${code}: ${err.trim().split('\n').slice(0, 3).join(' | ')}`);
        }, 200);
      });
    });
  });
}

let loop = null;
if (!win) {
  const backing = join(tmp, 'disk.bin');
  execFileSync('truncate', ['-s', '32G', backing]);
  loop = execFileSync('sudo', ['losetup', '-f', '--show', backing], { encoding: 'utf8' }).trim();
}
try {
  let n = 0;
  for (const w of writers) {
    const cases = [
      ['Windows staged onto a drive of this computer', { kind: 'stage-disk', target: 'sd', device: loop ?? '\\\\.\\PhysicalDrive97', boardId: 'rock4d' }, /is not a drive the imager writes to/],
      // Runs on the board only; elsewhere it must say so.
      ...(win ? [] : [['firmware on the board itself', { kind: 'firmware', device: loop, boardId: 'tspi3m' }, /This is not an RK3576 board/]]),
    ];
    for (const [what, job, want] of cases) {
      const said = await run(w, job, ++n);
      const good = want.test(said);
      if (!good) failures++;
      console.log(`${good ? 'PASS' : 'FAIL'}: ${w}: ${what}: ${said}`);
    }
  }
} finally {
  if (loop) execFileSync('sudo', ['losetup', '-d', loop]);
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
