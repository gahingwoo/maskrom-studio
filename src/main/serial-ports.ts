// What the boot log needs from the system: the ports there are, who has one open, and the program that reads it.
// Electron's own list of serial ports (Chromium's, for Web Serial) has their names on every system, and listing
// opens nothing. Web Serial itself is not used to read: on Windows Chromium switches DTR and RTS on when it opens
// a port, which can reset a board, and it opens for writing too (docs/dev/serial-log.md).
import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { WebContents } from 'electron';
import type { RawPort, Reader } from './serial';

/** Who has a port open, as far as the system tells without the port being touched. */
export interface PortUse {
  /** The programs; one of another user by its command line or its lock file. */
  names: string[];
  modemManager: boolean;
  /** The driver says that somebody has it, and nobody was found: likely a program of another user. */
  maybe: boolean;
  /** Programs of other users could not be seen, and nothing else tells either. */
  unseen: boolean;
}
export const NOBODY: PortUse = { names: [], modemManager: false, maybe: false, unseen: false };

const read = (path: string): string | null => { try { return readFileSync(path, 'latin1'); } catch { return null; } };
const LOCKS = ['/run/lock', '/var/lock', '/var/spool/lock', '/var/spool/uucp'];

/** The program that wrote the lock file terminal programs agree on (LCK..ttyUSB0): its process number, as text or as four bytes. Null when there is none, or it has ended. */
function lockedBy(name: string, dirs: string[], proc: string): string | null {
  for (const d of dirs) {
    const text = read(`${d}/LCK..${name}`);
    if (text === null) continue;
    const pid = /^\s*(\d+)/.exec(text)?.[1] ?? (text.length === 4 ? String(Buffer.from(text, 'latin1').readUInt32LE()) : null);
    const comm = pid && pid !== '0' ? read(`${proc}/${pid}/comm`)?.trim() : null;
    if (comm) return comm;
  }
  return null;
}

/**
 * Whether a USB serial adapter is open, from the power management of its USB device: usb-serial (FTDI, CP210x, CH34x,
 * PL2303...) keeps its interface awake from the first open() to the last close(), and an idle interface sleeps.
 * Read from /sys, which touches nothing. Null for other drivers (cdc-acm sleeps while it is open), for an adapter
 * with other things in it, and where the kernel does not say.
 */
export function usbSerialOpen(name: string, sys: string): boolean | null {
  try {
    const port = realpathSync(`${sys}/class/tty/${name}/device`), usb = dirname(dirname(port));
    if (!existsSync(`${port}/tty`) || !/\/usb\d+\//.test(`${port}/`)) return null;
    const parts = readdirSync(usb).filter((x) => /:\d+\.\d+$/.test(x));
    // One interface with one port, and this driver: then what is awake is the port.
    if (parts.length !== 1 || !/^ttyUSB\d+$/.test(basename(port)) || readdirSync(join(usb, parts[0])).filter((x) => /^ttyUSB\d+$/.test(x)).length !== 1) return null;
    const kids = read(`${usb}/power/runtime_active_kids`);
    return kids === null || !/^\d+\s*$/.test(kids) ? null : Number(kids) > 0;
  } catch { return null; }
}

/**
 * Linux: all ports in one look. Programs of this user by their open files; of other users, whose files cannot be
 * seen, by a command line that names the port; lock files; and what the adapter's driver tells. Opens no port.
 */
export async function linuxUse(paths: string[], o: { proc?: string; sys?: string; locks?: string[] } = {}): Promise<Map<string, PortUse>> {
  const { proc = '/proc', sys = '/sys', locks = LOCKS } = o;
  const real = new Map(paths.map((p) => { try { return [p, realpathSync(p)]; } catch { return [p, p]; /* gone; opening says so */ } }));
  const names = new Map(paths.map((p) => [p, new Set<string>()]));
  let modemManager = false, hidden = false, n = 0;
  for (const pid of readdirSync(proc).filter((x) => /^\d+$/.test(x))) {
    // Hundreds of programs with thousands of files: the window goes on meanwhile.
    if (++n % 8 === 0) await new Promise((r) => { setImmediate(r); });
    const comm = read(`${proc}/${pid}/comm`)?.trim();
    if (comm === undefined) continue;
    if (comm === 'ModemManager') modemManager = true;
    let fds: string[] | null = null;
    try { fds = readdirSync(`${proc}/${pid}/fd`); } catch { /* another user's */ }
    if (fds) {
      for (const fd of fds) {
        let to: string;
        try { to = readlinkSync(`${proc}/${pid}/fd/${fd}`); } catch { continue; /* closed meanwhile */ }
        if (to.startsWith('/dev/')) for (const p of paths) if (to === real.get(p)) names.get(p)!.add(comm);
      }
      continue;
    }
    const line = read(`${proc}/${pid}/cmdline`);
    // A thread of the kernel has none, and no files.
    if (!line) continue;
    hidden = true;
    for (const p of paths) if (line.split(/[\0\s=,:]/).some((w) => w === p || w === real.get(p) || w === basename(p))) names.get(p)!.add(comm);
  }
  return new Map(paths.map((p) => {
    const by = names.get(p)!, lock = lockedBy(basename(p), locks, proc);
    if (lock) by.add(lock);
    const open = usbSerialOpen(basename(p), sys);
    return [p, { names: [...by], modemManager, maybe: !by.size && open === true, unseen: !by.size && open === null && hidden }];
  }));
}

/** macOS: the same from lsof, which looks at the open files of this user's programs; it opens no port. */
export async function macUse(paths: string[], run: (args: string[]) => Promise<string> = lsof): Promise<Map<string, PortUse>> {
  const out = new Map(paths.map((p) => [p, { ...NOBODY, names: [] as string[], unseen: true }]));
  // A port has two names there; a program may have it by either.
  const both = (p: string) => [p, p.replace(/^\/dev\/cu\./, '/dev/tty.')];
  let name = '';
  for (const l of (await run(['-nP', '-F', 'cn', '--', ...paths.flatMap(both)]).catch(() => '')).split('\n')) {
    if (l[0] === 'c') name = l.slice(1);
    if (l[0] === 'n') for (const p of paths) if (both(p).includes(l.slice(1)) && name && !out.get(p)!.names.includes(name)) { const u = out.get(p)!; u.names.push(name); u.unseen = false; }
  }
  return out;
}
const lsof = (args: string[]) => new Promise<string>((done) => { execFile('/usr/sbin/lsof', args, { timeout: 4000 }, (_e, out) => done(out ?? '')); });

let last: { key: string; at: number; use: Promise<Map<string, PortUse>> } | null = null;
/**
 * Who has these ports. The page asks every few seconds for its list; before a port is opened it is looked at anew
 * (`fresh`). Windows refuses a second program by itself, before anything of the port is changed.
 */
export async function portUse(paths: string[], fresh = false, platform: string = process.platform): Promise<Map<string, PortUse>> {
  if (!paths.length || !['linux', 'darwin'].includes(platform)) return new Map(paths.map((p) => [p, NOBODY]));
  const key = paths.join('\n');
  if (fresh || last?.key !== key || Date.now() - last.at > 5000) last = { key, at: Date.now(), use: platform === 'linux' ? linuxUse(paths) : macUse(paths) };
  return last.use;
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
