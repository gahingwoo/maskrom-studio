// While the page "Repair Windows" is open, a GNOME desktop is asked not to open
// new disks by itself. It would mount the board's Windows partition, and Linux'
// NTFS driver then writes that partition's journal anew before the app has read
// it. GNOME has a way for programs to ask this (gnome-session-inhibit): it needs
// no rights and lasts as long as the command it runs, here one that ends with
// this app, however the app ends. Elsewhere nothing happens: the app unmounts
// the disk before it reads, as ever.

import { spawn as nodeSpawn } from 'node:child_process';

type Child = { kill(): unknown; on(event: 'error' | 'exit', cb: () => void): unknown; unref?(): void };
export type Spawn = (cmd: string, args: string[]) => Child;
const start: Spawn = (cmd, args) => nodeSpawn(cmd, args, { stdio: 'ignore' });

export class Automount {
  private child: Child | null = null;
  constructor(private platform: string, private spawn: Spawn = start) {}

  hold(on: boolean): void {
    if (!on) { const c = this.child; this.child = null; c?.kill(); return; }
    if (this.child || this.platform !== 'linux') return;
    try {
      const c = this.spawn('gnome-session-inhibit', ['--app-id', 'com.gahingwoo.MaskromStudio', '--reason', 'Maskrom Studio reads the disk of a board', '--inhibit', 'automount',
        'tail', `--pid=${process.pid}`, '-f', '/dev/null']);
      this.child = c;
      const gone = () => { if (this.child === c) this.child = null; };
      c.on('error', gone);
      c.on('exit', gone);
    } catch { /* another desktop */ }
  }
}
