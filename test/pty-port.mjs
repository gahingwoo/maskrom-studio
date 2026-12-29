// A pretend serial port with a board at its other end: a pseudo terminal, made with Python because Node has none.
// Linux and macOS. What the app would send to the board is collected in `sent`; it has to stay empty.
import { spawn } from 'node:child_process';

const PY = `
import os, pty, select, time
m, s = pty.openpty()
os.write(1, (os.ttyname(s) + "\\n").encode())
os.close(s)
# macOS: a write that waits for room may never wake up again, though the reader has emptied the terminal.
os.set_blocking(m, False)
while True:
    r = select.select([0, m], [], [])[0]
    if 0 in r:
        b = os.read(0, 4096)
        if not b: break
        while b:
            try: b = b[os.write(m, b):]
            except BlockingIOError: time.sleep(0.002)
    if m in r:
        try: b = os.read(m, 4096)
        except OSError:
            # Nobody has the port open: look again a little later.
            time.sleep(0.02); continue
        os.write(2, b)
`;

export async function openPty() {
  const p = spawn('python3', ['-c', PY], { stdio: ['pipe', 'pipe', 'pipe'] });
  p.stdin.on('error', () => {});
  const sent = [];
  p.stderr.on('data', (b) => sent.push(b));
  const path = await new Promise((yes, no) => { p.stdout.once('data', (b) => yes(b.toString().trim())); p.once('error', no); p.once('close', () => no(new Error(`no pseudo terminal: ${Buffer.concat(sent)}`))); });
  return {
    path,
    say: (text) => new Promise((r) => { p.stdin.write(text, () => r()); }),
    sent: () => Buffer.concat(sent),
    /** Pulls the adapter out. */
    unplug: () => new Promise((r) => { if (p.exitCode !== null || p.signalCode) { r(); return; } p.once('close', () => r()); p.stdin.end(); setTimeout(() => p.kill('SIGKILL'), 300).unref(); }),
  };
}
