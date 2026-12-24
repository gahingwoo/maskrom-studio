// WinPE made from the user's ISO: the hive editor, the WIM editor, the FAT32
// maker and the kit, on small files made here. The real thing (Microsoft's
// boot.wim, DISM's result beside ours, a start in QEMU) runs in
// .github/workflows/winpe-local.yml.
import { diskpartTexts } from '../src/woa/winpe-local';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { describe, expect, it } from 'vitest';
import { FatVolume } from '../src/woa/fat32';
import { makeFat32 } from '../src/woa/fat32-make';
import { hostBuildFiles } from '../src/woa/host-build';
import { bytesSource } from '../src/woa/pieces';
import { dword, Hive, REG_BINARY, REG_DWORD, REG_SZ, regSz, utf16 } from '../src/woa/regf';
import { winpeRelease } from '../src/woa/releases';
import { WimImageEditor } from '../src/woa/wim-edit';
import { addDriver, buildLocalWinpe, readKit, testSigning } from '../src/woa/winpe-local';
import { tempDir } from './temp';

const enc = (s: string) => new TextEncoder().encode(s);
const str = (b: Uint8Array) => new TextDecoder('utf-16le').decode(b).replace(/\0+$/, '');

/** A hive with a root key and its security, as small as Windows takes it. */
function emptyHive(minor = 5): Uint8Array {
  const b = new Uint8Array(8192), v = new DataView(b.buffer);
  b.set(enc('regf'));
  v.setUint32(4, 1, true); v.setUint32(8, 1, true);
  v.setUint32(20, 1, true); v.setUint32(24, minor, true); v.setUint32(32, 1, true);
  v.setUint32(36, 0x20, true); v.setUint32(40, 4096, true); v.setUint32(44, 1, true);
  b.set(enc('hbin'), 4096); v.setUint32(4096 + 8, 4096, true);
  let at = 4096 + 32;
  v.setInt32(at, -88, true); // the root key
  b.set(enc('nk'), at + 4); v.setUint16(at + 6, 0x2c, true);
  for (const o of [28, 32, 40, 48]) v.setUint32(at + 4 + o, 0xffffffff, true);
  v.setUint32(at + 4 + 44, 0x20 + 88, true);
  v.setUint16(at + 4 + 72, 4, true); b.set(enc('ROOT'), at + 4 + 76);
  at += 88;
  v.setInt32(at, -48, true); // its security
  b.set(enc('sk'), at + 4); v.setUint32(at + 8, 0x20 + 88, true); v.setUint32(at + 12, 0x20 + 88, true); v.setUint32(at + 16, 1, true); v.setUint32(at + 20, 20, true);
  at += 48;
  v.setInt32(at, 8192 - at, true);
  let x = 0;
  for (let i = 0; i < 508; i += 4) x ^= v.getUint32(i, true);
  v.setUint32(508, x, true);
  return b;
}

describe('the registry hive editor', () => {
  it('makes keys and values, and reads them back from the file', () => {
    const h = new Hive(emptyHive());
    h.setValue('ControlSet001\\Services\\dwcsdhc', 'Start', REG_DWORD, dword(0));
    h.setValue('ControlSet001\\Services\\dwcsdhc', 'Group', REG_SZ, regSz('System Bus Extender'));
    h.setValue('a\\b', '', REG_BINARY, new Uint8Array(0));
    h.setValue('a\\b', 'Grüße 板', 0xffff0019, utf16('板'));
    const again = new Hive(h.bytes());
    expect(again.keys('')).toEqual(['a', 'ControlSet001']);
    expect(again.value('controlset001\\SERVICES\\dwcsdhc', 'start')!.data).toEqual(dword(0));
    expect(str(again.value('ControlSet001\\Services\\dwcsdhc', 'Group')!.data)).toBe('System Bus Extender');
    expect(again.values('a\\b')!.map((x) => [x.name, x.type, x.data.length])).toEqual([['', 3, 0], ['Grüße 板', 0xffff0019, 2]]);
    expect(again.keys('a\\c')).toBeNull();
  });
  it('keeps more keys than one list holds in order, and finds each', () => {
    const h = new Hive(emptyHive());
    const names = Array.from({ length: 1200 }, (_, i) => `Dev_${(i * 7919) % 1200}`);
    for (const n of names) h.createKey(`DeviceIds\\${n}`);
    const got = new Hive(h.bytes()).keys('DeviceIds')!;
    expect(got).toHaveLength(1200);
    expect(got).toEqual([...got].sort((a, b) => (a.toUpperCase() < b.toUpperCase() ? -1 : 1)));
    expect(new Set(got)).toEqual(new Set(names));
  });
  it('replaces and deletes a value', () => {
    const h = new Hive(emptyHive(3));
    h.setValue('k', 'v', REG_SZ, regSz('one, a long one'));
    h.setValue('k', 'V', REG_SZ, regSz('two'));
    expect(h.values('k')!.map((x) => str(x.data))).toEqual(['two']);
    expect(h.deleteValue('k', 'v')).toBe(true);
    expect(h.deleteValue('k', 'v')).toBe(false);
    expect(new Hive(h.bytes()).values('k')).toEqual([]);
  });
  it('replaces a path in every text, where it stands', () => {
    const h = new Hive(emptyHive());
    h.setValue('Classes\\CLSID\\{1}\\InprocServer32', '', REG_SZ, regSz('X:\\$Windows.~BT\\Windows\\System32\\vbscript.dll'));
    h.setValue('Classes', 'data', REG_BINARY, regSz('X:\\$windows.~bt\\'));
    h.setValue('Classes', 'other', REG_SZ, regSz('X:\\Windows'));
    const size = h.bytes().length;
    expect(h.replaceText('X:\\$windows.~bt\\', 'X:\\')).toBe(1);
    const again = new Hive(h.bytes());
    expect(again.value('Classes\\CLSID\\{1}\\InprocServer32', '')!.data).toEqual(regSz('X:\\Windows\\System32\\vbscript.dll'));
    expect(str(again.value('Classes', 'data')!.data)).toBe('X:\\$windows.~bt\\');
    expect(h.bytes()).toHaveLength(size);
  });
  it('refuses what is not a clean hive', () => {
    expect(() => new Hive(new Uint8Array(9000))).toThrow(/not a registry hive/);
    const dirty = emptyHive(); dirty[4] = 9;
    expect(() => new Hive(dirty)).toThrow(/not closed properly/);
    const broken = emptyHive(); broken[60] ^= 1;
    expect(() => new Hive(broken)).toThrow(/checksum/);
  });
});

/** A driver as the kit's registry file has it. */
const REG = {
  format: 1, package: 'dwcsdhc.inf_arm64_1', inf: 'dwcsdhc.inf',
  keys: [
    ['ControlSet001\\Services\\dwcsdhc', [['Group', 1, bytesToHex(regSz('System Bus Extender'))], ['Owners', 7, bytesToHex(utf16('oem#.inf\0\0'))], ['Start', 4, '00000000']]],
    ['DriverDatabase\\DeviceIds\\ACPI\\RKCP0D40', [['oem#.inf', 3, '01ff0000']]],
    ['DriverDatabase\\DriverInfFiles\\oem#.inf', [['Active', 1, bytesToHex(regSz('dwcsdhc.inf_arm64_1'))]]],
    ['DriverDatabase\\DriverPackages\\dwcsdhc.inf_arm64_1\\Configurations', []],
  ] as Array<[string, Array<[string, number, string]>]>,
};

describe('a storage driver in the SYSTEM hive', () => {
  it('gets the next free oem number and the next free tag, as DISM gives them', () => {
    const h = new Hive(emptyHive());
    const order = (...t: number[]) => { const b = new Uint8Array(4 + t.length * 4); [t.length, ...t].forEach((x, i) => b.set(dword(x), i * 4)); return b; };
    h.setValue('ControlSet001\\Control\\GroupOrderList', 'System Bus Extender', REG_BINARY, order(7, 3, 1, 2));
    h.setValue('DriverDatabase', 'OemInfMap', REG_BINARY, new Uint8Array([0x80]));
    h.createKey('DriverDatabase\\DriverInfFiles\\oem1.inf');
    expect(addDriver(h, REG)).toBe('oem2');
    expect(str(h.value('ControlSet001\\Services\\dwcsdhc', 'Owners')!.data)).toBe('oem2.inf');
    expect(h.value('ControlSet001\\Services\\dwcsdhc', 'Tag')!.data).toEqual(dword(4));
    expect(h.value('ControlSet001\\Control\\GroupOrderList', 'System Bus Extender')!.data).toEqual(order(7, 3, 1, 2, 4));
    expect(h.value('DriverDatabase', 'OemInfMap')!.data).toEqual(new Uint8Array([0xa0]));
    expect(h.values('DriverDatabase\\DeviceIds\\ACPI\\RKCP0D40')!.map((x) => x.name)).toEqual(['oem2.inf']);
    expect(h.keys('DriverDatabase\\DriverPackages\\dwcsdhc.inf_arm64_1')).toEqual(['Configurations']);
  });
});

describe('test signing in the boot menu', () => {
  it('is turned on for the entry that starts by itself', () => {
    const def = '{7619dcc9-fafe-11d9-b411-000476eba25f}', mgr = '{9dea862c-5cdd-4e70-acc1-f32b344d4795}';
    const h = new Hive(emptyHive(3));
    h.setValue(`Objects\\${mgr}\\Elements\\23000003`, 'Element', REG_SZ, regSz(def));
    h.createKey(`Objects\\${def}\\Elements\\12000004`);
    const b = new Hive(testSigning(h.bytes()));
    expect(b.keys(`Objects\\${def}\\Elements`)).toEqual(['12000004', '16000048', '16000049']);
    expect(b.value(`Objects\\${def}\\Elements\\16000049`, 'Element')!.data).toEqual(new Uint8Array([1]));
    expect(() => testSigning(emptyHive(3))).toThrow(/no entry/);
  });
});

/** An uncompressed WIM with two images, each \Windows\a.txt and \b.txt; the two share b.txt. */
function wim(): Uint8Array {
  const files = [enc('first'), enc('second'), enc('both')];
  const put = (v: DataView, o: number, size: number, flags: number, offset: number) => { v.setUint32(o, size, true); v.setUint8(o + 7, flags); v.setUint32(o + 8, offset, true); v.setUint32(o + 16, size, true); };
  const dentry = (name: string, dir: boolean, sub: number, data?: Uint8Array) => {
    const n = utf16(name), b = new Uint8Array(Math.ceil((102 + n.length + 2) / 8) * 8), v = new DataView(b.buffer);
    v.setUint32(0, b.length, true); v.setUint32(8, dir ? 0x10 : 0x20, true); v.setInt32(12, -1, true); v.setUint32(16, sub, true);
    if (data) b.set(sha1(data), 64);
    v.setUint16(100, n.length, true); b.set(n, 102);
    return b;
  };
  const tree = (a: Uint8Array) => {
    const root = dentry('', true, 0).length, win = dentry('Windows', true, 0).length, b = dentry('b.txt', false, 0, files[2]).length;
    const top = 8 + root + 8, sub = top + win + b + 8;
    const parts = [new Uint8Array([8, 0, 0, 0, 0, 0, 0, 0]), dentry('', true, top), new Uint8Array(8), dentry('Windows', true, sub), dentry('b.txt', false, 0, files[2]), new Uint8Array(8), dentry('a.txt', false, 0, a), new Uint8Array(8)];
    return Uint8Array.from(parts.flatMap((x) => [...x]));
  };
  const blobs: Array<[Uint8Array, number]> = [[files[0], 0], [files[1], 0], [files[2], 0], [tree(files[0]), 2], [tree(files[1]), 2]];
  const image = (i: number) => `<IMAGE INDEX="${i}"><DIRCOUNT>1</DIRCOUNT><FILECOUNT>2</FILECOUNT><TOTALBYTES>9</TOTALBYTES><WINDOWS><ARCH>12</ARCH><VERSION><MAJOR>10</MAJOR><MINOR>0</MINOR><BUILD>22621</BUILD></VERSION></WINDOWS><NAME>PE${i}</NAME></IMAGE>`;
  const xml = utf16(`\ufeff<WIM><TOTALBYTES>1</TOTALBYTES>${image(1)}${image(2)}</WIM>`);
  const total = 208 + blobs.reduce((s, [b]) => s + b.length, 0) + blobs.length * 50 + xml.length;
  const out = new Uint8Array(total), v = new DataView(out.buffer);
  out.set(enc('MSWIM\0\0\0'));
  v.setUint32(8, 208, true); v.setUint32(12, 0x10d00, true); v.setUint16(40, 1, true); v.setUint16(42, 1, true); v.setUint32(44, 2, true);
  let at = 208;
  const rows = blobs.map(([b, flags], i) => { const r = new Uint8Array(50), w = new DataView(r.buffer); put(w, 0, b.length, flags, at); w.setUint16(24, 1, true); w.setUint32(26, i === 2 ? 2 : 1, true); r.set(sha1(b), 30); out.set(b, at); at += b.length; return r; });
  put(v, 48, rows.length * 50, 2, at);
  for (const r of rows) { out.set(r, at); at += 50; }
  put(v, 72, xml.length, 2, at);
  out.set(xml, at);
  return out;
}
const all = (s: { size: number; read(p: number, n: number): Uint8Array }) => s.read(0, s.size);

describe('one image out of a WIM, changed', () => {
  it('keeps that image alone, with the new files in it', () => {
    const e = new WimImageEditor(bytesSource(wim()), 2);
    expect(new TextDecoder().decode(e.read('windows/A.TXT'))).toBe('second');
    e.write('Windows\\System32\\startnet.cmd', enc('wpeinit\r\n'));
    e.write('Windows\\a.txt', enc('changed'));
    expect(e.remove('b.txt')).toBe(true);
    expect(e.remove('nothing')).toBe(false);
    const out = all(e.build().source);
    const again = new WimImageEditor(bytesSource(out), 1);
    expect(again.names('')).toEqual(['Windows']);
    expect(again.names('Windows')!.sort()).toEqual(['System32', 'a.txt']);
    expect(new TextDecoder().decode(again.read('Windows\\a.txt'))).toBe('changed');
    expect(new TextDecoder().decode(again.read('Windows\\System32\\startnet.cmd'))).toBe('wpeinit\r\n');
    expect(new TextDecoder().decode(out)).not.toMatch(/first|both|second/);
    const v = new DataView(out.buffer);
    expect([v.getUint32(44, true), v.getUint32(120, true)]).toEqual([1, 1]);
    expect(() => new WimImageEditor(bytesSource(out), 2)).toThrow(/no image 2/);
    expect(all(e.build().source)).toEqual(out);
  });
  it('says so when a file in it is damaged', () => {
    const b = wim(); b[208] ^= 1;
    expect(() => new WimImageEditor(bytesSource(b), 1).read('Windows/a.txt')).toThrow(/damaged/);
  });
  it.skipIf(spawnSync('wimlib-imagex', ['--version']).status !== 0)('passes wimlib\'s check', () => {
    const e = new WimImageEditor(bytesSource(wim()), 1);
    e.write('x/y.txt', enc('new'));
    const p = join(tempDir('wim-edit-'), 'boot.wim');
    writeFileSync(p, all(e.build().source));
    execFileSync('wimlib-imagex', ['verify', p]);
  });
});

describe('the FAT32 volume', () => {
  const files = [
    { path: 'EFI/Boot/bootaa64.efi', source: bytesSource(new Uint8Array(9000).fill(7)) },
    { path: 'woa-drivers/dwcsdhc/dwcsdhc.inf', source: bytesSource(enc('inf')) },
    { path: 'woa-drivers/dwcmshc/dwcmshc.inf', source: bytesSource(enc('other')) },
    { path: 'woa-drivers-rk3566/a long name, 板.txt', source: bytesSource(new Uint8Array(0)) },
    ...Array.from({ length: 150 }, (_, i) => ({ path: `many/file number ${i}.txt`, source: bytesSource(enc(String(i))) })),
  ];
  const vol = makeFat32(files, { label: 'WINPE', serial: 1, freeBytes: 1 << 20, firstSector: 2048, date: new Date(0x18000000000) });
  it('is read back by the reader the install uses', () => {
    const f = new FatVolume(vol);
    expect(f.readFile('efi/boot/BOOTAA64.EFI')).toEqual(new Uint8Array(9000).fill(7));
    expect(f.listFiles('woa-drivers').sort()).toEqual(['woa-drivers/dwcmshc/dwcmshc.inf', 'woa-drivers/dwcsdhc/dwcsdhc.inf']);
    expect(f.listFiles('woa-drivers-rk3566')).toEqual(['woa-drivers-rk3566/a long name, 板.txt']);
    expect(f.listFiles('many')).toHaveLength(150);
    expect(new TextDecoder().decode(f.readFile('many/file number 149.txt'))).toBe('149');
  });
  it.skipIf(spawnSync('fsck.fat', ['--help'], { env: { ...process.env, PATH: `${process.env.PATH}:/usr/sbin:/sbin` } }).error !== undefined)('passes fsck.fat', () => {
    const p = join(tempDir('fat32-make-'), 'vol.img');
    writeFileSync(p, all(vol));
    execFileSync('fsck.fat', ['-n', p], { env: { ...process.env, PATH: `${process.env.PATH}:/usr/sbin:/sbin` } });
  });
  it('refuses two files with one name', () => {
    expect(() => makeFat32([files[0], { ...files[0], path: 'efi/BOOT/BOOTAA64.efi' }], { label: 'X', serial: 1, freeBytes: 0, firstSector: 0, date: new Date() })).toThrow(/twice/);
  });
});

const kitFiles = (over: Record<string, string> = {}) => {
  const f: Record<string, string> = {
    'kit.json': JSON.stringify({ format: 1, version: '9.9.9', offline: [], registry: [{ dir: 'win11', builds: [22000, 25999] }] }),
    'image/startnet.cmd': 'wpeinit\r\n', 'media/woa-drivers/dwcsdhc/dwcsdhc.inf': 'inf', ...over,
  };
  const list = Object.entries(f).map(([path, s]) => ({ path, data: enc(s) }));
  return [...list, { path: 'SHA256SUMS.txt', data: enc(list.map((x) => `${bytesToHex(sha256(x.data))}  ${x.path}\n`).join('')) }];
};

describe('the kit', () => {
  it('is read, and refused when a file is damaged, unlisted or from the future', () => {
    expect(readKit(kitFiles()).manifest.version).toBe('9.9.9');
    const f = kitFiles(); f[2].data = enc('other');
    expect(() => readKit(f)).toThrow(/damaged/);
    expect(() => readKit([...kitFiles(), { path: 'x', data: enc('') }])).toThrow(/not in its list/);
    expect(() => readKit(kitFiles({ 'kit.json': '{"format":2}' }))).toThrow(/Update the app/);
  });
  it('gives the drivers to a build on this PC without WinPE', () => {
    const files = hostBuildFiles({ target: 'emmc', mode: 'vhd', vhdPath: 'C:\\x.vhd', vhdBytes: 1e10, source: { path: 'C:\\w.wim', kind: 'wim', inner: '' }, index: 1, edition: 'Pro', build: 22631,
      winpe: readKit(kitFiles()), setup: { skipSetup: null, ssh: false, sshKey: '' }, extras: [], appVersion: '0' });
    expect(files.map((x) => x.path)).toContain('woa-drivers/dwcsdhc/dwcsdhc.inf');
  });
  it('needs an ISO', () => {
    expect(() => buildLocalWinpe({ iso: bytesSource(wim()), kit: readKit(kitFiles()), soc: 'RK3576' })).toThrow(/WinPE is made from the Windows ISO/);
  });
  it('is taken before the finished image of a release that has both', () => {
    const asset = (name: string) => ({ name, size: 5, browser_download_url: `https://x/${name}`, digest: `sha256:${'a'.repeat(64)}` });
    const both = winpeRelease({ tag_name: '0.9.0', assets: [asset('woa-rockchip-winpe-0.9.0.img.xz'), asset('rockchip-winpe-kit-0.9.0.zip')] }, new Map());
    expect(both).toMatchObject({ image: null, kit: { file: 'rockchip-winpe-kit-0.9.0.zip' }, problems: [] });
    expect(winpeRelease({ tag_name: '0.8.1', assets: [asset('woa-rk3576-winpe-0.8.1.img.xz')] }, new Map()).image?.file).toBe('woa-rk3576-winpe-0.8.1.img.xz');
  });
});

describe("diskpart's language in the WinPE", () => {
  it('is English: the other texts are taken out, and an image without English ones is refused', () => {
    const dirs = ['drivers', 'en-US', 'zh-CN', 'sr-Latn-RS', 'wbem', 'ja-JP'];
    expect(diskpartTexts(dirs, (l) => l !== 'ja-JP')).toEqual({ remove: ['zh-CN', 'sr-Latn-RS'], refuse: null });
    expect(diskpartTexts(dirs, (l) => l === 'en-US')).toEqual({ remove: [], refuse: null });
    expect(diskpartTexts(dirs, () => false)).toEqual({ remove: [], refuse: null });
    const no = diskpartTexts(dirs, (l) => l === 'zh-CN');
    expect(no.remove).toEqual([]);
    expect(no.refuse).toMatch(/zh-CN only.*English \(United States\) ISO.*Nothing was written\./);
  });
});
