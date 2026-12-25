// What the boot log needs from the system: the ports there are, who has one open, and the program that reads it.
// Electron's own list of serial ports (Chromium's, for Web Serial) has their names on every system, and listing
// opens nothing. Web Serial itself is not used to read: on Windows Chromium switches DTR and RTS on when it opens
// a port, which can reset a board, and it opens for writing too (docs/dev/serial-log.md).
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import type { WebContents } from 'electron';
import type { RawPort, Reader } from './serial';

/** The names of the programs of this user that have `path` open. Others' programs cannot be looked into. */
export function linuxHolders(path: string, proc = '/proc'): { names: string[]; modemManager: boolean } {
  const names = new Set<string>();
  let modemManager = false;
  let real = path;
  try { real = realpathSync(path); } catch { /* gone; opening says so */ }
  for (const pid of readdirSync(proc).filter((x) => /^\d+$/.test(x))) {
    let comm = '';
    try { comm = readFileSync(`${proc}/${pid}/comm`, 'utf8').trim(); } catch { continue; }
    if (comm === 'ModemManager') modemManager = true;
    let fds: string[] = [];
    try { fds = readdirSync(`${proc}/${pid}/fd`); } catch { continue; }
    for (const fd of fds) {
      try { if (readlinkSync(`${proc}/${pid}/fd/${fd}`) === real) { names.add(comm); break; } } catch { /* closed meanwhile */ }
    }
  }
  return { names: [...names], modemManager };
}

export function startReader(exe: { command: string; args?: string[]; env?: NodeJS.ProcessEnv }, path: string, speed: number, dtr: boolean): Reader {
  const p = spawn(exe.command, [...(exe.args ?? []), path, String(speed), ...(dtr ? ['dtr'] : [])], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, ...(exe.env ? { env: exe.env } : {}) });
  let said = '';
  /** The answers to what was sent, in order. */
  const waiting: Array<(why: string | null) => void> = [];
  let half = '';
  /** Goes up when nothing more is to be sent: a long line stops at its next part. */
  let stops = 0;
  let isOpen: () => void = () => {};
  const opened = new Promise<void>((r) => { isOpen = r; });
  p.stderr.on('data', (b: Buffer) => {
    const lines = (half + b.toString()).split('\n');
    half = lines.pop()!;
    for (const l of lines.map((x) => x.trimEnd())) {
      if (l === 'open') isOpen(); else if (l === 'sent') waiting.shift()?.(null); else if (l.startsWith('not sent: ')) waiting.shift()?.(l.slice(10)); else said = `${said}${l}\n`.slice(-1000);
    }
  });
  p.stdin.on('error', () => {});
  const ended = new Promise<{ code: number | null; detail: string }>((resolve) => {
    p.on('error', (e) => resolve({ code: null, detail: e.message }));
    p.on('close', (code) => { for (const f of waiting.splice(0)) f('the port was closed'); resolve({ code: code ?? 0, detail: `${said}${half}`.trim() }); });
  });
  return {
    opened, ended,
    onText: (cb) => { p.stdout.on('data', cb); },
    send: async (b) => {
      const mine = stops;
      // The length is one byte; a line can be longer in UTF-8.
      for (let at = 0; at < b.length; at += 255) {
        const part = b.subarray(at, at + 255);
        if (p.exitCode !== null || !p.stdin.writable) return 'the port was closed';
        if (stops !== mine) return 'it was stopped';
        const why = await new Promise<string | null>((done) => {
          // The program answers within three seconds; one that hangs does not hold the window.
          const late = setTimeout(() => done('no answer from the port'), 8000);
          waiting.push((x) => { clearTimeout(late); done(x); });
          p.stdin.write(Buffer.concat([Buffer.from([0x73, part.length]), part]));
        });
        if (why) return why;
      }
      return null;
    },
    quiet: () => { stops++; if (p.exitCode === null && p.stdin.writable) p.stdin.write('q'); },
    // The end of its stdin ends it; a system call that hangs in a driver does not hold it for ever.
    stop: () => { p.stdin.end(); setTimeout(() => { if (p.exitCode === null) p.kill('SIGKILL'); }, 1000).unref(); },
  };
}

interface ElectronPort { portName: string; displayName?: string; vendorId?: string; productId?: string; serialNumber?: string }

/** Electron's list in the words of the app; ports without hardware behind them left out. */
export function namedPorts(list: ElectronPort[], platform: string, sys = '/sys/class/tty'): RawPort[] {
  const out = new Map<string, RawPort>();
  for (const x of list) {
    // macOS has each port twice; the "cu" one is for calling out and does not wait for a carrier.
    const base = platform === 'darwin' ? x.portName.replace(/^tty\./, 'cu.') : x.portName;
    if (platform === 'win32' ? !/^COM\d{1,3}$/.test(base) : !/^[\w.+-]+$/.test(base)) continue;
    if (platform === 'linux' && !x.vendorId) { try { if (readFileSync(`${sys}/${base}/type`, 'utf8').trim() === '0') continue; } catch { /* no such file: shown */ } }
    if (platform === 'darwin' && /^cu\.(Bluetooth-Incoming-Port|debug-console|wlan-debug)$/.test(base)) continue;
    const path = platform === 'win32' ? base : `/dev/${base}`;
    if (out.has(path) && !x.displayName) continue;
    out.set(path, { path, name: (x.displayName ?? '').replace(/_/g, ' ').replace(` (${base})`, '').trim() || base,
      ...(x.vendorId ? { usb: { vid: x.vendorId, pid: x.productId ?? '', serial: x.serialNumber ?? '' } } : {}) });
  }
  // What was plugged in comes first: built-in ports are rarely the board's.
  return [...out.values()].sort((a, b) => Number(!!b.usb) - Number(!!a.usb) || a.path.localeCompare(b.path, 'en', { numeric: true }));
}

/** Asks Chromium for its list through the app's page. Nothing is ever chosen, so the page gets no port. */
export class PortList {
  /** The page may ask only while this runs (usb.ts). */
  asking = false;
  private running: Promise<RawPort[]> | null = null;
  private got: ((l: ElectronPort[]) => void) | null = null;

  constructor(private readonly page: () => WebContents | null, private readonly platform: string = process.platform) {}

  /** 'select-serial-port' with the list. */
  seen(list: ElectronPort[]): void { this.got?.(list); }

  list(): Promise<RawPort[]> { return (this.running ??= this.ask().finally(() => { this.running = null; })); }

  private async ask(): Promise<RawPort[]> {
    const wc = this.page();
    if (!wc) return [];
    this.asking = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const list = await new Promise<ElectronPort[]>((resolve) => {
        this.got = resolve;
        // Chromium gathers its first list at low priority: on a busy computer that took 11 seconds. Later ones come at once.
        timer = setTimeout(() => resolve([]), 40_000);
        wc.mainFrame.executeJavaScript('navigator.serial.requestPort().then(() => {}, () => {})', true).then(() => resolve([]), () => resolve([]));
      });
      return namedPorts(list, this.platform);
    } finally { clearTimeout(timer); this.asking = false; this.got = null; }
  }
}
