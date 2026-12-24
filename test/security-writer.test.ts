// The writer with administrator rights takes a job and an image from folders of the user. It uses them only when
// they are what the app checked, and looks at the file it has open, not at the path (helper/write-helper.ts).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, NotChecked, openChecked, parseArgs, readJob, runWrite, type HelperMessage } from '../src/helper/write-helper';

const sum = (b: string | Uint8Array) => createHash('sha256').update(b).digest('hex');
let dir = '';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'writer-test-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

describe('the job file', () => {
  const job = JSON.stringify({ kind: 'spinor', device: '/dev/mtd0', boardId: 'rock-4d', image: '/tmp/fw.img' });
  it('is taken when it is the text the app wrote', () => {
    const f = join(dir, 'job.json');
    writeFileSync(f, job);
    expect(readJob(f, sum(job))).toMatchObject({ kind: 'spinor', device: '/dev/mtd0' });
  });
  it('is refused when another one stands in its place, or the app gave no sum', () => {
    const f = join(dir, 'job.json');
    writeFileSync(f, job);
    const asked = sum(job);
    // Another program of the user, after the app wrote it and before the password was given.
    writeFileSync(join(dir, 'other.json'), job.replace('/dev/mtd0', '/dev/mmcblk0'));
    renameSync(join(dir, 'other.json'), f);
    expect(() => readJob(f, asked)).toThrow(NotChecked);
    expect(() => readJob(f, asked)).toThrow(/Nothing was written/);
    expect(() => readJob(f, '')).toThrow(NotChecked);
  });
  it('the writer says so to the app and ends without a write', async () => {
    const f = join(dir, 'job.json');
    writeFileSync(f, job);
    const asked = sum(job);
    writeFileSync(f, job.replace('/dev/mtd0', '/dev/mmcblk0'));
    const path = process.platform === 'win32' ? `\\\\.\\pipe\\writer-test-${process.pid}` : join(dir, 's');
    const said: HelperMessage[] = [];
    const server = createServer((s) => {
      let buf = '';
      s.on('data', (d) => { buf += d.toString(); });
      s.on('end', () => { for (const l of buf.split('\n').filter(Boolean)) said.push(JSON.parse(l) as HelperMessage); s.end(); });
    });
    await new Promise<void>((r) => server.listen(path, r));
    try {
      expect(await main(['--job', f, '--job-sha256', asked, '--socket', path, '--token', 't'])).toBe(1);
      await new Promise((r) => setTimeout(r, 100));
    } finally { server.close(); }
    expect(said).toEqual([{ type: 'hello', token: 't' }, { type: 'done', ok: false, reason: 'The job file is not the one the app wrote. Nothing was written.' }]);
  });
});

describe('the image file', () => {
  const good = Buffer.alloc(3 << 20, 'good image ');
  const bad = Buffer.alloc(3 << 20, 'another one');
  it('is refused with a wrong sum, before anything is opened for writing', () => {
    const f = join(dir, 'a.img');
    writeFileSync(f, bad);
    expect(() => openChecked(f, sum(good))).toThrow(/not the one the app checked\. Nothing was written/);
  });
  it.runIf(process.platform === 'linux')('swapped by a rename after the check: what is read is still the checked file', () => {
    const f = join(dir, 'a.img');
    writeFileSync(f, good);
    const c = openChecked(f, sum(good));
    try {
      writeFileSync(join(dir, 'b.img'), bad);
      renameSync(join(dir, 'b.img'), f);
      expect(sum(readFileSync(f))).toBe(sum(bad));
      // The path the writing code is given is the open file.
      expect(c.path).toMatch(/^\/proc\/self\/fd\/\d+$/);
      expect(sum(readFileSync(c.path))).toBe(sum(good));
      expect(c.same()).toBe(true);
    } finally { c.close(); }
  });
  it('where the path is opened again (Windows), a swapped or changed file is seen before the write', () => {
    const f = join(dir, 'a.img');
    writeFileSync(f, good);
    const c = openChecked(f, sum(good), 'win32');
    try {
      expect(c.path).toBe(f);
      expect(c.same()).toBe(true);
      writeFileSync(join(dir, 'b.img'), bad);
      renameSync(join(dir, 'b.img'), f);
      expect(c.same()).toBe(false);
    } finally { c.close(); }
  });
  it('changed in place after the check is seen too', async () => {
    const f = join(dir, 'a.img');
    writeFileSync(f, good);
    const c = openChecked(f, sum(good));
    try {
      await new Promise((r) => setTimeout(r, 20));
      writeFileSync(f, bad);
      expect(c.same()).toBe(false);
    } finally { c.close(); }
  });
  it('a badly formed sum is refused, and a drive that is not there ends without a write', async () => {
    const f = join(dir, 'a.img');
    writeFileSync(f, bad);
    const args = ['--socket', 's', '--token', 't', '--image', f, '--device', '/dev/loop987654', '--extract-size', '5', '--extract-sha256', '0'.repeat(64)];
    expect(() => parseArgs([...args, '--expect', 'x', '--image-sha256', 'zz'])).toThrow(/bad --image-sha256/);
    // A device that is not there: the answer must be about the image, which is looked at first only when the drive is known.
    const said: HelperMessage[] = [];
    const drive = { size: 8, model: null, serial: null, instance: null, table: null };
    const a = { socket: 's', token: 't', image: f, device: '/dev/null-not-a-drive', extractSize: 5, extractSha256: '0'.repeat(64), expect: drive, allowLoop: false, allowInternal: false };
    await runWrite({ ...a, imageSha256: sum(good) }, (m) => said.push(m));
    expect(said.every((m) => m.type === 'done' && !m.ok)).toBe(true);
    expect(said.some((m) => m.type === 'progress')).toBe(false);
  }, 60000);
});
