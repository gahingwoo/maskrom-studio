// Made-up registry hives, their logs and a small Windows for the repair
// tests. Nothing in them comes from a real computer.
import { Hive, dword, REG_BINARY, REG_DWORD, REG_EXPAND_SZ, REG_MULTI_SZ, REG_SZ, regSz } from '../src/woa/regf';
import { headerSum, marvin32 } from '../src/repair/regf-log';

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

/** An empty hive with a root key that Administrators and SYSTEM may use. */
export function emptyHive(): Uint8Array {
  const b = new Uint8Array(8192), v = view(b);
  const put = (at: number, s: string) => b.set(new TextEncoder().encode(s), at);
  put(0, 'regf');
  v.setUint32(4, 1, true); v.setUint32(8, 1, true); v.setUint32(20, 1, true); v.setUint32(24, 5, true); v.setUint32(32, 1, true);
  v.setUint32(36, 0x20, true); v.setUint32(40, 4096, true); v.setUint32(44, 1, true);
  put(4096, 'hbin'); v.setUint32(4096 + 8, 4096, true);
  // Security: owner and group Administrators, full control for Administrators and SYSTEM, passed on to what is below.
  const admins = [1, 2, 0, 0, 0, 0, 0, 5, 32, 0, 0, 0, 32, 2, 0, 0], system = [1, 1, 0, 0, 0, 0, 0, 5, 18, 0, 0, 0];
  const ace = (sid: number[]) => [0, 2, 8 + sid.length, 0, 0x3f, 0, 0x0f, 0, ...sid];
  const aces = [...ace(admins), ...ace(system)];
  const acl = [2, 0, 8 + aces.length, 0, 2, 0, 0, 0, ...aces];
  const sd = [1, 0, 4, 0x80, 20, 0, 0, 0, 36, 0, 0, 0, 0, 0, 0, 0, 52, 0, 0, 0, ...admins, ...admins, ...acl];
  const nk = 4096 + 32, nkSize = 88, sk = nk + nkSize, skSize = (4 + 20 + sd.length + 7) & ~7;
  v.setInt32(nk, -nkSize, true);
  put(nk + 4, 'nk'); v.setUint16(nk + 6, 0x2c, true); v.setUint32(nk + 4 + 16, 0xffffffff, true);
  for (const o of [28, 32, 40, 48]) v.setUint32(nk + 4 + o, 0xffffffff, true);
  v.setUint32(nk + 4 + 44, sk - 4096, true); v.setUint16(nk + 4 + 72, 4, true); put(nk + 4 + 76, 'ROOT');
  v.setInt32(sk, -skSize, true);
  put(sk + 4, 'sk'); v.setUint32(sk + 8, sk - 4096, true); v.setUint32(sk + 12, sk - 4096, true); v.setUint32(sk + 16, 1, true); v.setUint32(sk + 20, sd.length, true);
  b.set(sd, sk + 24);
  const rest = sk + skSize;
  v.setInt32(rest, 8192 - rest, true);
  v.setUint32(508, headerSum(b), true);
  return b;
}

const PACKAGE = (h: string) => `maliwddm.inf_arm64_${h}`;
export const NEW = PACKAGE('f2c68c68f1325507'), OLD = PACKAGE('0123456789abcdef');

/** SYSTEM, with room behind its last bin, as Windows leaves it. */
export function systemHive(bytes = 256 * 1024): Uint8Array {
  const h = new Hive(emptyHive(), { limit: 1 << 20 });
  h.setValue('Select', 'Current', REG_DWORD, dword(1));
  const set = 'ControlSet001\\', services = `${set}Services\\`;
  const service = (name: string, start: number, image: string, inf?: string) => {
    h.setValue(services + name, 'Type', REG_DWORD, dword(1));
    h.setValue(services + name, 'Start', REG_DWORD, dword(start));
    h.setValue(services + name, 'ErrorControl', REG_DWORD, dword(0));
    h.setValue(services + name, 'ImagePath', REG_EXPAND_SZ, regSz(image));
    if (inf) h.setValue(services + name, 'Owners', REG_MULTI_SZ, regSz(`${inf}\0`));
  };
  // Enough keys that the list of services is a real one.
  for (let i = 0; i < 300; i++) h.setValue(`${services}Filler${String(i).padStart(3, '0')}`, 'Start', REG_DWORD, dword(3));
  service('maliwddm', 3, `\\SystemRoot\\System32\\DriverStore\\FileRepository\\${NEW}\\maliwddm.sys`, 'oem9.inf');
  service('rknpu', 3, '\\SystemRoot\\System32\\DriverStore\\FileRepository\\rknpu.inf_arm64_1111111111111111\\rknpu.sys', 'oem19.inf');
  service('dwcsdhc', 0, 'System32\\DriverStore\\FileRepository\\dwcsdhc.inf_arm64_2222222222222222\\dwcsdhc.sys', 'oem5.inf');
  service('sshd', 2, '"C:\\Program Files\\OpenSSH\\sshd.exe"');
  h.setValue(`${set}Control\\ComputerName\\ComputerName`, 'ComputerName', REG_SZ, regSz('ANNS-BOARD'));
  h.setValue(`${set}Enum\\DISPLAY\\DELA0EC\\7&36e02851&0&UID256\\Device Parameters`, 'EDID', REG_BINARY, edid());
  return padded(h.bytes(), bytes);
}

export function softwareHive(): Uint8Array {
  const h = new Hive(emptyHive(), { limit: 1 << 20 });
  const nt = 'Microsoft\\Windows NT\\CurrentVersion';
  h.setValue(nt, 'CurrentBuild', REG_SZ, regSz('22631'));
  h.setValue(nt, 'UBR', REG_DWORD, dword(2428));
  h.setValue(nt, 'RegisteredOwner', REG_SZ, regSz('Ann Example'));
  h.setValue(`${nt}\\ProfileList\\S-1-5-21-1-2-3-1001`, 'ProfileImagePath', REG_EXPAND_SZ, regSz('C:\\Users\\annie'));
  h.setValue(`${nt}\\NetworkList\\Profiles\\{1}`, 'ProfileName', REG_SZ, regSz('Garden Shed 5G'));
  return padded(h.bytes(), 64 * 1024);
}

const padded = (b: Uint8Array, bytes: number) => { const o = new Uint8Array(Math.max(bytes, b.length)); o.set(b); return o; };

/** A log file with these changed pages, one entry each list. */
export function hiveLog(hive: Uint8Array, seq: number, entries: Array<{ bins: number; pages: Array<{ at: number; data: Uint8Array }> }>): Uint8Array {
  const parts = [hive.slice(0, 512)];
  const h = view(parts[0]);
  h.setUint32(4, seq, true); h.setUint32(8, seq, true); h.setUint32(28, 6, true);
  h.setUint32(508, headerSum(parts[0]), true);
  entries.forEach((e, i) => {
    const size = Math.ceil((40 + e.pages.length * 8 + e.pages.reduce((n, p) => n + p.data.length, 0)) / 512) * 512;
    const b = new Uint8Array(size), v = view(b);
    b.set(new TextEncoder().encode('HvLE'));
    v.setUint32(4, size, true); v.setUint32(8, 1, true); v.setUint32(12, seq + i, true); v.setUint32(16, e.bins, true); v.setUint32(20, e.pages.length, true);
    let at = 40 + e.pages.length * 8;
    e.pages.forEach((p, k) => { v.setUint32(40 + k * 8, p.at, true); v.setUint32(44 + k * 8, p.data.length, true); b.set(p.data, at); at += p.data.length; });
    const sum = (o: number, [lo, hi]: [number, number]) => { v.setUint32(o, lo, true); v.setUint32(o + 4, hi, true); };
    sum(24, marvin32(b.subarray(40)));
    sum(32, marvin32(b.subarray(0, 32)));
    parts.push(b);
  });
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0) + 4096);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** The hive as the power cut leaves it: `after` is only in the log. */
export function dirtyHive(before: Uint8Array, after: Uint8Array): { file: Uint8Array; log: Uint8Array } {
  const file = before.slice(), v = view(file);
  const seq = v.getUint32(8, true);
  v.setUint32(4, seq + 1, true);
  v.setUint32(508, headerSum(file), true);
  const bins = view(after).getUint32(40, true);
  const pages = [];
  for (let at = 4096; at < 4096 + bins; at += 4096) {
    const p = after.slice(at, at + 4096);
    if (at + 4096 > before.length || p.some((x, i) => x !== before[at + i])) pages.push({ at: at - 4096, data: p });
  }
  return { file, log: hiveLog(file, seq + 1, [{ bins, pages }]) };
}

const utf8 = (s: string) => new TextEncoder().encode(s);
const inf = (date: string, version: string) => utf8(`[Version]\r\nSignature="$WINDOWS NT$"\r\nDriverVer = ${date},${version}\r\n`);
function driver(): Uint8Array {
  const b = new Uint8Array(12288).fill(0xcc);
  b.fill(0, 0, 512); b.set([0x4d, 0x5a]); b[0x3c] = 0x80; b.set([0x50, 0x45, 0, 0, 0x64, 0xaa], 0x80);
  return b;
}
export function dump(): Uint8Array {
  const b = new Uint8Array(16384);
  b.set(utf8('PAGEDU64'));
  b.set(Uint8Array.from('C:\\Users\\annie\\x.exe', (c) => c.charCodeAt(0)), 9000);
  [...'GARDEN SHED 5G'].forEach((c, i) => { b[10000 + i * 2] = c.charCodeAt(0); });
  b.set(utf8('DumpBlob'), 12288); b.set(utf8('SERIAL-0815'), 13000);
  return b;
}

const utf16le = (s: string) => { const b = new Uint8Array(2 + s.length * 2); b.set([0xff, 0xfe]); for (let i = 0; i < s.length; i++) { b[2 + i * 2] = s.charCodeAt(i) & 255; b[3 + i * 2] = s.charCodeAt(i) >> 8; } return b; };
/** HARDWARE\RESOURCEMAP of a board with 4 GB: one range of 3 GiB as "large", one of 1 GiB less 64 MiB. */
export const MEMORY = (() => {
  const b = new Uint8Array(4 + 16 + 40), v = view(b);
  v.setUint32(0, 1, true); v.setUint32(16, 2, true);
  b[20] = 7; v.setUint16(22, 0x200, true); v.setUint32(32, (3 * 2 ** 30) / 256, true);
  b[40] = 3; v.setUint32(52, 2 ** 30 - (64 << 20), true);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
})();
/** A monitor's EDID with a serial number in the header, as text, and in an extension. */
export function edid(): Uint8Array {
  const b = new Uint8Array(384);
  b.set([0, 255, 255, 255, 255, 255, 255, 0, 0x10, 0xac, 1, 2, 0x12, 0x34, 0x56, 0x78]);
  b.set([0, 0, 0, 0xfc, 0, ...utf8('DELL U2720Q\n ')], 72); b.set([0, 0, 0, 0xff, 0, ...utf8('EDIDSER-4711\n')], 90);
  b[126] = 2; b[128] = 2; b[130] = 4; b.set([0, 0, 0, 0xff, 0, ...utf8('EDIDSER-4712\n')], 132); b[256] = 0x70; b.set(utf8('EDIDSER-4713'), 270);
  return b;
}

/** The files of the pretend Windows (test/fixtures/ntfs/make.sh puts them on a volume). */
export function tree(): Record<string, Uint8Array> {
  const config = 'Windows/System32/config/', store = 'Windows/System32/DriverStore/FileRepository/';
  return {
    [`${config}SYSTEM`]: systemHive(), [`${config}SYSTEM.LOG1`]: new Uint8Array(65536), [`${config}SYSTEM.LOG2`]: new Uint8Array(0),
    [`${config}SOFTWARE`]: softwareHive(),
    [`${store}${NEW}/maliwddm.inf`]: inf('12/22/2026', '13.23.16.746'), [`${store}${NEW}/maliwddm.sys`]: driver(),
    [`${store}${OLD}/maliwddm.inf`]: inf('12/01/2026', '13.2.1.10'), [`${store}${OLD}/maliwddm.sys`]: driver(),
    'Windows/inf/setupapi.dev.log': utf8('>>>  [Device Install - USB\\VID_0781&PID_5581\\4C530001230815]\r\n     cmd: C:\\Users\\annie\\setup.exe\r\n     dvi: ACPI\\RKCP7402\\1 on ANNS-BOARD\r\n'),
    'Windows/Panther/setupact.log': utf8('Info: user annie, network "Garden Shed 5G"\r\n'),
    'Windows/Panther/unattend.xml': utf8('<Password>secret-pw</Password>'),
    'Windows/Minidump/122426-1.dmp': dump(),
    'ProgramData/Microsoft/Wlansvc/Profiles/Interfaces/{1}/{2}.xml': utf8('<WLANProfile><name>Caf&amp;e Net</name><keyMaterial>topsecret</keyMaterial></WLANProfile>'),
    'Windows/Panther/setuperr.log': utf8('Error: Caf&e Net not reachable\r\n'),
    'hiberfil.sys': new Uint8Array(8192),
    'pagefile.sys': new Uint8Array(1 << 20),
    'Windows/LiveKernelReports/WATCHDOG/WATCHDOG-20261228-1.dmp': dump(),
    'Windows/LiveKernelReports/USBHUB3-20261228-2.dmp': new Uint8Array(9 << 20),
    'Windows/System32/LogFiles/Srt/SrtTrail.txt': utf16le('Boot critical file is corrupt.\r\nC:\\Users\\annie\r\n'),
    'Windows/Logs/woa-stage.log': utf8(`Maskrom Studio staged install\r\n    .Translated    REG_RESOURCE_LIST    ${MEMORY}\r\n`),
    'ProgramData/Maskrom Studio/firstboot.log': utf8('first start on ANNS-BOARD\r\n'),
    ...Object.fromEntries(Array.from({ length: 22 }, (_x, i) => [`mali/log/app${String(i).padStart(2, '0')}.log`, utf8(`present ${i}, C:\\Users\\annie\r\n`)])),
  };
}
