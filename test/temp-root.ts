// Once per run of the suite: one directory that holds every temp directory of the tests, removed at the end.
// Left behind when a run is killed, it is removed by the next one. One evening of runs had left 7 GB in /tmp.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const NAME = /^mst-(\d+)-/;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const remove = (dir: string) => { try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* the next run tries again */ } };

export default function setup(): () => void {
  const tmp = tmpdir();
  for (const n of readdirSync(tmp)) {
    const pid = Number(NAME.exec(n)?.[1]);
    if (pid && !alive(pid)) remove(join(tmp, n));
  }
  // Short: a socket's path may have 104 characters on macOS.
  const root = mkdtempSync(join(tmp, `mst-${process.pid}-`));
  process.env.MST_TEMP = root;
  return () => remove(root);
}
