// The USB device behind a disk: ID, maker, product and serial number, for
// usbdisk/identity.ts. Without administrator rights on every system. No
// Electron here, so the tests run it with recorded answers.

import { execFile } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { UsbIdentity } from '../usbdisk/identity';

export type Identities = Record<string, UsbIdentity | null>;

const hex4 = (n: number) => n.toString(16).padStart(4, '0');

/** Linux: the first folder above the disk's that is a USB device. */
export async function linuxIdentity(device: string, sys = '/sys'): Promise<UsbIdentity | null> {
  const name = /^\/dev\/(sd[a-z]+)$/.exec(device)?.[1];
  if (!name) return null;
  let at: string;
  try { at = await realpath(join(sys, 'block', name)); } catch { return null; }
  const text = (file: string) => readFile(join(at, file), 'utf8').then((x) => x.trim(), () => null);
  for (let i = 0; i < 20 && at !== dirname(at); i++, at = dirname(at)) {
    const vid = await text('idVendor');
    const pid = await text('idProduct');
    if (vid && pid) return { id: `${vid}:${pid}`.toLowerCase(), maker: await text('manufacturer'), product: await text('product'), serial: await text('serial') };
  }
  return null;
}

/** Every USB disk of a Windows PC with the USB device above it. */
export const WINDOWS_USB_DISKS = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$out = @(Get-CimInstance Win32_DiskDrive -Filter \"InterfaceType='USB'\" | ForEach-Object {",
  "  $up = (Get-PnpDeviceProperty -InstanceId $_.PNPDeviceID -KeyName 'DEVPKEY_Device_Parent').Data",
  '  [pscustomobject]@{ n = [int]$_.Index; disk = [string]$_.PNPDeviceID; usb = [string]$up } })',
  'ConvertTo-Json -Compress -InputObject $out',
].join('\r\n');

export function parseWindowsUsb(json: string): Identities {
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { return {}; }
  const out: Identities = {};
  for (const r of (Array.isArray(raw) ? raw : [raw]) as Array<{ n?: unknown; disk?: unknown; usb?: unknown } | null>) {
    if (!r || !Number.isInteger(r.n)) continue;
    const usb = /^USB\\VID_([0-9A-F]{4})&PID_([0-9A-F]{4})[^\\]*\\(.*)$/i.exec(String(r.usb));
    const disk = /^USBSTOR\\DISK&VEN_([^&]*)&PROD_([^&\\]*)/i.exec(String(r.disk));
    out[`\\\\.\\physicaldrive${String(r.n)}`] = usb ? { id: `${usb[1]}:${usb[2]}`.toLowerCase(), maker: disk?.[1] ?? null, product: disk?.[2] ?? null, serial: usb[3] } : null;
  }
  return out;
}

/** `ioreg -r -c IOUSBHostDevice -l -w 0`: each USB device, and below it the disks it is. */
export function parseMacUsb(text: string): Identities {
  const out: Identities = {};
  let now: { depth: number; vid?: number; pid?: number; maker?: string; product?: string; serial?: string } | null = null;
  let media: number | null = null;
  let depth = 0;
  for (const line of text.split('\n')) {
    const node = /^([ |]*)\+-o .*<class (\w+)/.exec(line);
    if (node) {
      depth = node[1].length;
      if (node[2] === 'IOUSBHostDevice') now = { depth };
      else if (now && depth <= now.depth) now = null;
      media = node[2] === 'IOMedia' ? depth : null;
      continue;
    }
    if (!now) continue;
    const p = /"([^"]+)" = (?:"(.*)"|(\d+))\s*$/.exec(line);
    if (!p) continue;
    if (depth === now.depth) {
      if (p[1] === 'idVendor') now.vid = Number(p[3]);
      else if (p[1] === 'idProduct') now.pid = Number(p[3]);
      else if (p[1] === 'USB Vendor Name' || p[1] === 'kUSBVendorString') now.maker = p[2];
      else if (p[1] === 'USB Product Name' || p[1] === 'kUSBProductString') now.product = p[2];
      else if (p[1] === 'USB Serial Number' || p[1] === 'kUSBSerialNumberString') now.serial = p[2];
    } else if (media !== null && p[1] === 'BSD Name' && /^disk\d+$/.test(p[2] ?? '') && now.vid !== undefined && now.pid !== undefined) {
      out[`/dev/${p[2]}`] = { id: `${hex4(now.vid)}:${hex4(now.pid)}`, maker: now.maker ?? null, product: now.product ?? null, serial: now.serial ?? null };
    }
  }
  return out;
}

const run = (cmd: string, args: string[]) => new Promise<string>((resolve) => {
  execFile(cmd, args, { timeout: 30_000, windowsHide: true, maxBuffer: 32 << 20 }, (e, out) => resolve(e ? '' : String(out)));
});

/** Null for a disk whose USB device is not known. */
export async function readUsbIdentities(devices: string[], platform: string = process.platform): Promise<Identities> {
  if (!devices.length) return {};
  if (platform === 'linux') return Object.fromEntries(await Promise.all(devices.map(async (d) => [d, await linuxIdentity(d)] as const)));
  const all = platform === 'win32'
    ? parseWindowsUsb(await run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(WINDOWS_USB_DISKS, 'utf16le').toString('base64')]))
    : platform === 'darwin' ? parseMacUsb(await run('/usr/sbin/ioreg', ['-r', '-c', 'IOUSBHostDevice', '-l', '-w', '0'])) : {};
  return Object.fromEntries(devices.map((d) => [d, all[platform === 'win32' ? d.toLowerCase() : d] ?? null]));
}

/** The same, asked once for each disk while it is connected: Windows and macOS start a program for it. */
export function usbIdentities(read: typeof readUsbIdentities = readUsbIdentities): (disks: Array<{ device: string; size: number | null; description: string }>) => Promise<Identities> {
  let kept = new Map<string, UsbIdentity | null>();
  return async (disks) => {
    const key = (d: (typeof disks)[number]) => `${d.device}\0${d.size}\0${d.description}`;
    const next = new Map(disks.filter((d) => kept.get(key(d))).map((d) => [key(d), kept.get(key(d))!] as [string, UsbIdentity | null]));
    const missing = disks.filter((d) => !next.has(key(d)));
    const found = await read(missing.map((d) => d.device));
    for (const d of missing) next.set(key(d), found[d.device] ?? null);
    kept = next;
    return Object.fromEntries(disks.map((d) => [d.device, next.get(key(d)) ?? null]));
  };
}
