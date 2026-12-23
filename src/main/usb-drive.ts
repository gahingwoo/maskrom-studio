// The computer's side of "Open the board's storage as a USB drive"
// (usbdisk/drive.ts): is the drive there and where are its files, and the
// safe eject, which restarts the board. Both without administrator rights.
// No Electron here, so the tests run it with pretend drives and programs.
//
// For other tasks that work on the open storage (repairing Windows):
// driveForWriting() gives the drive, or says why it cannot be written.

import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { DriveInfo } from '../shared/targets';
import { sessionDisk, type OpenDrive, type SeenDisk } from '../usbdisk/drive';

export type DriveNow = { state: 'none' | 'several' } | ({ state: 'open' } & OpenDrive);
export type Ejected = { ok: true } | { ok: false; why: 'gone' | 'busy' | 'failed'; detail: string };

export interface DriveDeps {
  platform: string;
  drives(): Promise<DriveInfo[]>;
  serials(drives: DriveInfo[]): Promise<Record<string, string | null>>;
  /** Runs a program; `ok` is false for any other end than 0. */
  run(cmd: string, args: string[]): Promise<{ ok: boolean; out: string }>;
  sleep?(ms: number): Promise<void>;
}

export const runProgram: DriveDeps['run'] = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 60_000, windowsHide: true, maxBuffer: 8 << 20 }, (e, stdout, stderr) => resolve({ ok: !e, out: `${stdout}${stderr}`.trim() || (e?.message ?? '') }));
});

/** The drive of the session with this token. */
export async function driveNow(token: Uint8Array, d: DriveDeps): Promise<DriveNow> {
  const all = await d.drives();
  // Asking for serial numbers starts a program on every system: only for the drives that could be it.
  const named = all.filter((x) => sessionDisk([x as SeenDisk], {}, token) !== null);
  if (!named.length) return { state: 'none' };
  const serials = await d.serials(named);
  const x = sessionDisk(named as Array<DriveInfo & SeenDisk>, serials, token);
  if (x === null) return { state: 'none' };
  if (x === 'several') return { state: 'several' };
  return { state: 'open', device: x.device, bytes: x.size!, writable: !x.isReadOnly, places: x.mountpoints.map((m) => ({ path: m.path, label: (m as { label?: string | null }).label ?? null })) };
}

/**
 * The storage is open for writing at this device and these places, or why not. The board itself refuses writes to the
 * firmware and its settings. The caller ends with ejectDrive().
 */
export async function driveForWriting(token: Uint8Array, d: DriveDeps): Promise<OpenDrive | 'none' | 'several' | 'read-only'> {
  const x = await driveNow(token, d);
  if (x.state !== 'open') return x.state;
  if (!x.writable) return 'read-only';
  const { state: _state, ...drive } = x;
  return drive;
}

/** Locks and dismounts every volume that has a letter, then ejects the medium: what Explorer's "Eject" does, for all of them at once. */
export function windowsEject(letters: string[]): string {
  if (!letters.length || letters.some((x) => !/^[A-Z]:$/.test(x))) throw new Error('bad drive letter');
  return [
    "$ErrorActionPreference = 'Stop'",
    "$k = Add-Type -PassThru -Namespace Ms -Name Vol -MemberDefinition '",
    '[DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] public static extern System.IntPtr CreateFile(string n, uint a, uint s, System.IntPtr p, uint d, uint f, System.IntPtr t);',
    '[DllImport("kernel32.dll", SetLastError=true)] public static extern bool DeviceIoControl(System.IntPtr h, uint c, System.IntPtr i, uint n, System.IntPtr o, uint m, out uint r, System.IntPtr v);',
    "'",
    '$z = [IntPtr]::Zero; $r = [uint32]0; $open = @()',
    `foreach ($v in ${letters.map((x) => `'${x}'`).join(', ')}) {`,
    "  $h = $k::CreateFile('\\\\.\\' + $v, 3221225472, 3, $z, 3, 0, $z)",
    "  if ($h -eq [IntPtr](-1)) { Write-Output \"open $v\"; exit 3 }",
    '  $ok = $false',
    '  for ($i = 0; $i -lt 20 -and -not $ok; $i++) { $ok = $k::DeviceIoControl($h, 0x90018, $z, 0, $z, 0, [ref]$r, $z); if (-not $ok) { Start-Sleep -Milliseconds 250 } }',
    "  if (-not $ok) { Write-Output \"in use: $v\"; exit 2 }",
    "  if (-not $k::DeviceIoControl($h, 0x90020, $z, 0, $z, 0, [ref]$r, $z)) { Write-Output \"dismount $v\"; exit 3 }",
    '  $open += $h',
    '}',
    "if (-not $k::DeviceIoControl($open[0], 0x2D4808, $z, 0, $z, 0, [ref]$r, $z)) { Write-Output 'eject'; exit 3 }",
  ].join('\r\n');
}

async function eject(x: OpenDrive, d: DriveDeps): Promise<{ ok: boolean; out: string }> {
  if (d.platform === 'darwin') return d.run('/usr/sbin/diskutil', ['eject', x.device]);
  if (d.platform === 'win32') {
    const letters = [...new Set(x.places.flatMap((p) => /^([A-Za-z]:)\\?$/.exec(p.path)?.[1].toUpperCase() ?? []))];
    if (!letters.length) return { ok: false, out: 'Windows gave this drive no letter.' };
    const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return d.run(shell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(windowsEject(letters), 'utf16le').toString('base64')]);
  }
  // Linux: the desktop's own service, which lets the person at the screen eject a USB drive.
  const name = /^\/dev\/(sd[a-z]+)$/.exec(x.device)?.[1];
  if (!name) return { ok: false, out: `${x.device} is not a USB drive` };
  const listed = await d.run('lsblk', ['--noheadings', '--list', '--paths', '--output', 'NAME,MOUNTPOINT', x.device]);
  if (!listed.ok) return listed;
  for (const line of listed.out.split('\n')) {
    const [part, at] = line.trim().split(/\s+/);
    if (!at) continue;
    const r = await d.run('udisksctl', ['unmount', '--no-user-interaction', '-b', part]);
    if (!r.ok) return r;
  }
  const bus = 'org.freedesktop.UDisks2';
  const said = await d.run('busctl', ['--system', 'get-property', bus, `/org/freedesktop/UDisks2/block_devices/${name}`, `${bus}.Block`, 'Drive']);
  const path = /"(\/org\/freedesktop\/UDisks2\/drives\/[^"]+)"/.exec(said.out)?.[1];
  if (!said.ok || !path) return { ok: false, out: said.out };
  return d.run('busctl', ['--system', 'call', bus, path, `${bus}.Drive`, 'Eject', 'a{sv}', '0']);
}

const BUSY = /busy|in use|could not be unmounted|failed to unmount/i;
/** The board leaves the bus about two seconds after the eject. */
const LEAVES = 20;

/** Ejects the drive of this session: what the computer still holds back is written first, and the board restarts. */
export async function ejectDrive(token: Uint8Array, d: DriveDeps): Promise<Ejected> {
  const x = await driveNow(token, d);
  if (x.state !== 'open') return { ok: false, why: 'gone', detail: x.state };
  const r = await eject(x, d);
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((s) => { setTimeout(s, ms); }));
  for (let i = 0; r.ok && i < LEAVES; i++) {
    if ((await driveNow(token, d)).state === 'none') return { ok: true };
    await sleep(1000);
  }
  return { ok: false, why: BUSY.test(r.out) ? 'busy' : 'failed', detail: r.ok ? 'The drive is still there.' : r.out };
}
