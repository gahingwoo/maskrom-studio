// The desktop is asked not to mount a board's disk while "Repair Windows" is open (src/main/automount.ts).
import { expect, it } from 'vitest';
import { Automount } from '../src/main/automount';

const pretend = () => {
  const made: Array<{ cmd: string; args: string[]; killed: boolean; end: () => void }> = [];
  return { made, spawn: (cmd: string, args: string[]) => {
    const on: Record<string, () => void> = {}, c = { cmd, args, killed: false, end: () => on.exit?.() };
    made.push(c);
    return { kill: () => { c.killed = true; }, on: (e: string, cb: () => void) => { on[e] = cb; } };
  } };
};

it('asks once, for as long as the page is open and the app runs', () => {
  const p = pretend(), a = new Automount('linux', p.spawn);
  a.hold(true); a.hold(true);
  expect(p.made).toHaveLength(1);
  expect([p.made[0].cmd, ...p.made[0].args].join(' ')).toMatch(/^gnome-session-inhibit .*--inhibit automount tail --pid=\d+ -f \/dev\/null$/);
  a.hold(false); a.hold(false);
  expect(p.made[0].killed).toBe(true);
  a.hold(true);
  p.made[1].end(); // no such session: asked anew the next time
  a.hold(true);
  expect(p.made).toHaveLength(3);
});
it('does nothing on Windows and macOS, and nothing bad without the program', () => {
  const p = pretend();
  for (const x of ['win32', 'darwin']) new Automount(x, p.spawn).hold(true);
  expect(p.made).toEqual([]);
  expect(() => new Automount('linux', () => { throw new Error('ENOENT'); }).hold(true)).not.toThrow();
});
