// Starts the privileged disk helper for a write through USB disk mode and
// gives it requests one at a time. Linux and Windows: the elevated writer
// (elevate.ts, one question for the rights) over a local socket. macOS:
// maskrom-studio-rawdisk --session, which has Apple's authopen open the one
// disk; nothing of the app runs as root there.

import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex, Readable, Writable } from 'node:stream';
import { FrameReader, frame } from '../rockusb/frames';
import { commandLine, type HelperLaunch } from './elevate';
import { rawdiskArgs, RAWDISK_EXIT } from './mac-write';
import { NoRights, type Helper } from './usb-disk';

const DENIED = /did not grant permission|cancel|dismissed|Request dismissed|Error executing command as another user/i;

/** Requests and answers over a byte stream. `end` rejects what waits when the other side is gone. */
export function overStream(out: Writable, input: Readable): { ask: Helper['ask']; end(why: string): void } {
  let waiting: { resolve(a: Uint8Array): void; reject(e: Error): void } | null = null;
  let gone: string | null = null;
  const end = (why: string) => { gone ??= why; waiting?.reject(new Error(gone)); waiting = null; };
  const reader = new FrameReader((a) => { const w = waiting; waiting = null; w?.resolve(a); });
  input.on('data', (d: Buffer) => { try { reader.push(d); } catch (e) { end((e as Error).message); } });
  out.on('error', () => end('the disk helper is gone'));
  return {
    end,
    ask: (r) => new Promise((resolve, reject) => {
      if (gone !== null) { reject(new Error(gone)); return; }
      if (waiting) { reject(new Error('a request is still running')); return; }
      waiting = { resolve, reject };
      out.write(frame(r));
    }),
  };
}

export interface ElevatedOptions {
  launch: (dir: string) => HelperLaunch;
  elevate: (cmd: string, env: Record<string, string>) => Promise<void>;
}

/** Linux and Windows. Resolves once the helper has said its token. */
export async function elevatedDiskHelper(o: ElevatedOptions): Promise<Helper> {
  const dir = mkdtempSync(join(tmpdir(), 'maskrom-studio-disk-'));
  const token = randomBytes(16).toString('hex');
  const path = process.platform === 'win32' ? `\\\\.\\pipe\\maskrom-studio-${randomBytes(8).toString('hex')}` : join(dir, 'helper.sock');
  let peer: Socket | null = null;
  let stream: ReturnType<typeof overStream> | null = null;
  const server = createServer();
  const cleanup = () => { server.close(); peer?.destroy(); rmSync(dir, { recursive: true, force: true }); };
  const hello = new Promise<void>((resolve) => {
    server.on('connection', (s) => {
      if (peer) { s.destroy(); return; }
      let head = Buffer.alloc(0);
      const first = (d: Buffer) => {
        head = Buffer.concat([head, d]);
        const i = head.indexOf(10);
        if (i < 0) { if (head.length > 4096) s.destroy(); return; }
        s.off('data', first);
        let said: { type?: string; token?: string } = {};
        try { said = JSON.parse(head.subarray(0, i).toString()) as typeof said; } catch { /* not ours */ }
        if (said.type !== 'hello' || said.token !== token || peer) { s.destroy(); return; }
        peer = s;
        stream = overStream(s as Duplex, s as Duplex);
        s.on('close', () => stream!.end('the disk helper is gone'));
        resolve();
      };
      s.on('data', first);
      s.on('error', () => s.destroy());
    });
  });
  await new Promise<void>((r) => server.listen(path, r));
  const l = o.launch(dir);
  const ran = o.elevate(commandLine(l, ['--socket', path, '--token', token, '--disk-session']), l.env);
  try {
    // The command ends only with the helper: before its token that is a refusal or a failure.
    await Promise.race([hello, ran.then(() => { throw new Error('the disk helper ended at once'); })]);
  } catch (e) {
    cleanup();
    const m = String((e as Error)?.message ?? e);
    throw DENIED.test(m) ? new NoRights(m) : new Error(m);
  }
  ran.catch(() => {}).finally(() => { stream!.end('the disk helper is gone'); cleanup(); });
  return { ask: stream!.ask, close: () => { peer?.destroy(); } };
}

/** Tests: a pretend helper that takes and gives the frames on its standard streams. */
export async function pipedDiskHelper([exec, ...args]: string[], env: NodeJS.ProcessEnv): Promise<Helper> {
  const child = spawn(exec, args, { env, stdio: ['pipe', 'pipe', 'inherit'] });
  const stream = overStream(child.stdin, child.stdout);
  child.on('error', () => stream.end('the disk helper did not start'));
  child.on('close', () => stream.end('the disk helper is gone'));
  return { ask: stream.ask, close: () => { child.stdin.end(); } };
}

const diskutil = (args: string[]) => new Promise<string | null>((resolve) => {
  execFile('/usr/sbin/diskutil', args, (err, stdout, stderr) => resolve(err ? `${stdout}${stderr}`.trim() || err.message : null));
});

/** macOS: one disk per process, one password dialog per disk. */
export async function macDiskHelper(o: { path: string; device: string; bytes: number; description: string }): Promise<Helper> {
  const busy = await diskutil(['unmountDisk', o.device]);
  if (busy) throw new Error(`the disk could not be unmounted: ${busy}`);
  const child = spawn(o.path, ['--session', ...rawdiskArgs(o.device, o.bytes, o.description)], { stdio: ['pipe', 'pipe', 'pipe'] });
  let said = '';
  const stream = overStream(child.stdin, child.stdout);
  await new Promise<void>((resolve, reject) => {
    child.stderr.on('data', (d: Buffer) => { said = (said + d.toString()).slice(-4000); if (/^opened \d+ \d+$/m.test(said)) resolve(); });
    child.on('error', reject);
    child.on('close', (code) => {
      stream.end(`the disk helper ended (${code})`);
      reject(code === RAWDISK_EXIT.auth ? new NoRights(said.trim()) : new Error(said.trim() || `exit status ${code}`));
    });
  });
  return {
    ask: stream.ask,
    // The input's end closes the disk; macOS then forgets it when the board has left.
    close: () => { child.stdin.end(); setTimeout(() => child.kill('SIGKILL'), 2000).unref(); },
  };
}
