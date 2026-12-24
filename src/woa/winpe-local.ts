// WinPE for the board, made on the user's computer from the user's own
// Windows ISO. Microsoft's terms do not let us hand out WinPE, and nothing
// has to be downloaded from Microsoft for it: the ISO's sources/boot.wim is a
// WinPE with everything the install scripts call (DISM, diskpart, bcdboot,
// wmic, drvload, pnputil), and its efi folder starts it.
//
// woa-rockchip's release has the rest, the kit (rockchip-winpe-kit-*.zip):
// our drivers and scripts, startnet.cmd, and what DISM /Add-Driver writes
// into the registry for the storage drivers (tools/winpe-kit there). Those
// drivers must be in the image, because without them WinPE does not see the
// medium the others are on. The result is what woa-rockchip's WinPE image
// was: a GPT with one FAT32 partition.
//
// No DISM, no mounting, no administrator rights, on every system the same
// bytes. docs/dev/winpe-local.md.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Soc } from '../shared/windows-version';
import { trustedCerts } from './certs';
import { makeFat32, type FatFile } from './fat32-make';
import { buildGpt, SECTOR, TYPE_BASIC_DATA } from './gpt';
import { bytesSource, concatSource, type ByteSource } from './pieces';
import { dword, Hive, REG_BINARY, REG_DWORD, REG_SZ, utf16 } from './regf';
import { extentSource, UdfVolume, type IsoFile } from './udf';
import { readWimInfo } from './wim';
import { WimImageEditor } from './wim-edit';

/** The kit's asset name on a woa-rockchip release. */
export const KIT_ASSET = /^rockchip-winpe-kit-.*\.zip$/;
export const KIT_FORMAT = 1;

type File = { path: string; data: Uint8Array };

/** A driver that is put into the image itself. */
export interface KitOffline {
  /** Its name, and the name of its registry file. */
  dir: string;
  /** Where its files are in the kit: "media/woa-drivers/dwcsdhc". */
  from: string;
  soc: Soc[];
  /** Builds of WinPE it is for, lowest and highest. */
  builds: [number, number];
  /** It takes the NVMe drive, which Windows would give to its own stornvme (woa-rockchip win10-nvme.cmd): "rank" takes stornvme out of the driver database, "off" also turns the service off. */
  stornvme?: 'rank' | 'off';
}

export interface KitManifest {
  format: number;
  version: string;
  offline: KitOffline[];
  /** The folders below registry/, each made by DISM on one Windows release, and the builds each is for. */
  registry: Array<{ dir: string; builds: [number, number] }>;
}

export interface WinpeKit { manifest: KitManifest; files: Map<string, Uint8Array> }

interface DriverRegistry { format: number; package: string; inf: string; keys: Array<[string, Array<[string, number, string]>]> }

export class WinpeError extends Error {}

const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** The kit's zip, unpacked; every file is checked against its own SHA256SUMS.txt. */
export function readKit(entries: File[]): WinpeKit {
  const files = new Map(entries.map((e) => [e.path, e.data]));
  const get = (p: string) => files.get(p) ?? (() => { throw new WinpeError(`The WinPE kit has no ${p}.`); })();
  let listed = 0;
  for (const l of text(get('SHA256SUMS.txt')).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(l);
    if (!m) continue;
    if (bytesToHex(sha256(get(m[2]))) !== m[1]) throw new WinpeError(`${m[2]} in the WinPE kit is damaged.`);
    listed++;
  }
  if (listed !== files.size - 1) throw new WinpeError('The WinPE kit holds files that are not in its list.');
  const manifest = JSON.parse(text(get('kit.json'))) as KitManifest;
  if (manifest.format !== KIT_FORMAT) throw new WinpeError('This WinPE kit is for a newer Maskrom Studio. Update the app.');
  get('image/startnet.cmd');
  return { manifest, files };
}

/** What the install scripts and startnet.cmd call, and what the boot files are. */
const NEEDED = ['drvload.exe', 'Dism.exe', 'diskpart.exe', 'bcdboot.exe', 'bcdedit.exe', 'pnputil.exe', 'reg.exe', 'find.exe', 'wpeinit.exe', 'winpeshl.exe',
  'format.com', 'wbem\\WMIC.exe', 'drivers\\sdport.sys', 'drivers\\sdstor.sys', 'drivers\\msgpioclx.sys', 'Boot\\winload.efi', 'config\\SYSTEM', 'config\\SOFTWARE'];
const SYSTEM32 = 'Windows\\System32';
const CATROOT = `${SYSTEM32}\\CatRoot\\{F750E6C3-38EE-11D1-85E5-00C04FC295EE}`;
const DB = 'DriverDatabase';
const NVME_ID = 'PCI\\CC_010802';

/** Files of the ISO the medium does not need: for starting a DVD, and policies that Microsoft's own WinPE media do not have either. */
const NOT_TAKEN = /(^|\/)(cdboot[^/]*\.efi|efisys[^/]*\.bin|winsipolicy\.p7b|cipolicies\/.*)$/i;

export interface LocalWinpeInput {
  iso: ByteSource;
  kit: WinpeKit;
  soc: Soc;
  /** More files for the image, below X:\ ("woa-boot/usbehci/usbehci_nointerlocked.inf"). */
  inside?: File[];
}

export interface LocalWinpe {
  /** The whole disk image, read from the ISO while it is written. */
  image: ByteSource;
  build: number;
  spBuild: number;
  /** The drivers put into the image. */
  offline: string[];
}

/** boot.wim in an ISO, or a sentence for the user. */
function bootWim(iso: ByteSource): { files: IsoFile[]; wim: ByteSource; udf: UdfVolume } {
  let udf: UdfVolume;
  try { udf = new UdfVolume(iso); } catch (e) { throw new WinpeError(`WinPE is made from the Windows ISO, and this file cannot be read as one: ${(e as Error).message}`); }
  const f = udf.find('sources/boot.wim');
  if (!f) throw new WinpeError('This ISO has no sources\\boot.wim, which the app starts the board with. Use an ISO from Microsoft.');
  return { files: udf.files(''), wim: extentSource(iso, f), udf };
}

export function buildLocalWinpe(o: LocalWinpeInput): LocalWinpe {
  const { files, wim } = bootWim(o.iso);
  const info = readWimInfo(wim);
  // Image 1 is WinPE, image 2 the same with Windows Setup in it: the first with everything is taken.
  let pe: WimImageEditor | null = null, image = info.images[0], lacks = '';
  for (const i of info.images) {
    if (i.arch !== 12) { lacks ||= 'it is not for ARM64'; continue; }
    const x = new WimImageEditor(wim, i.index);
    const no = NEEDED.filter((n) => !x.has(`${SYSTEM32}\\${n}`));
    if (!no.length) { pe = x; image = i; break; }
    lacks ||= no.join(', ');
  }
  if (!pe) throw new WinpeError(`The boot.wim of this ISO cannot install Windows on the board (missing: ${lacks || 'an image'}). Use an ISO from Microsoft.`);
  const build = image.build ?? 0;
  const set = o.kit.manifest.registry.find((r) => build >= r.builds[0] && build <= r.builds[1]);
  if (!set) throw new WinpeError(`The WinPE kit ${o.kit.manifest.version} does not know the WinPE of this ISO (build ${build}).`);

  // --- what is inside the image
  const system = new Hive(pe.read(`${SYSTEM32}\\config\\SYSTEM`));
  const offline = o.kit.manifest.offline.filter((d) => d.soc.includes(o.soc) && build >= d.builds[0] && build <= d.builds[1]);
  const cats: Uint8Array[] = [];
  for (const d of offline) {
    const json = o.kit.files.get(`registry/${set.dir}/${d.dir}.json`);
    if (!json) throw new WinpeError(`The WinPE kit has no registry values for ${d.dir}.`);
    const reg = JSON.parse(text(json)) as DriverRegistry;
    const own = [...o.kit.files].filter(([p]) => p.startsWith(`${d.from}/`));
    const oem = addDriver(system, reg);
    for (const [p, data] of own) {
      const name = p.slice(d.from.length + 1);
      pe.write(`${SYSTEM32}\\DriverStore\\FileRepository\\${reg.package}\\${name}`, data);
      if (name.toLowerCase() === reg.inf.toLowerCase()) pe.write(`Windows\\INF\\${oem}.inf`, data);
      if (/\.cat$/i.test(name)) { pe.write(`${CATROOT}\\${oem}.cat`, data); cats.push(data); }
    }
    if (!own.some(([p]) => p.toLowerCase().endsWith(`/${reg.inf.toLowerCase()}`)) || !own.some(([p]) => /\.sys$/i.test(p))) throw new WinpeError(`The WinPE kit has no files for ${d.dir}.`);
    if (d.stornvme) takeNvme(pe, system, d.stornvme);
  }
  system.replaceText('X:\\$windows.~bt\\', 'X:\\');
  pe.write(`${SYSTEM32}\\config\\SYSTEM`, system.bytes());

  // Our drivers' test certificates: Plug and Play and drvload take a driver without asking only from a trusted publisher.
  for (const [p, data] of o.kit.files) if (p.startsWith('media/') && /\.cat$/i.test(p)) cats.push(data);
  for (const f of o.inside ?? []) if (/\.cat$/i.test(f.path)) cats.push(f.data);
  const software = new Hive(pe.read(`${SYSTEM32}\\config\\SOFTWARE`));
  // Microsoft's image 1 was made for Setup's temporary folder: its COM classes, VBScript among them, point to
  // X:\$windows.~bt\Windows, which is not there when it is started from a medium. wmic, which the install scripts
  // ask for the disks, needs them. Image 2 and the ADK's WinPE have X:\Windows.
  software.replaceText('X:\\$windows.~bt\\', 'X:\\');
  for (const c of trustedCerts(cats)) {
    for (const store of ['ROOT', 'TrustedPublisher']) software.setValue(`Microsoft\\SystemCertificates\\${store}\\Certificates\\${c.thumbprint}`, 'Blob', REG_BINARY, c.blob);
  }
  pe.write(`${SYSTEM32}\\config\\SOFTWARE`, software.bytes());

  pe.write(`${SYSTEM32}\\startnet.cmd`, o.kit.files.get('image/startnet.cmd')!);
  // Without this file an image with Setup or the recovery tools in it would start those.
  pe.write(`${SYSTEM32}\\winpeshl.ini`, new TextEncoder().encode('[LaunchApps]\r\n%SYSTEMROOT%\\System32\\cmd.exe, /k %SYSTEMROOT%\\System32\\startnet.cmd\r\n'));
  // The install scripts read what diskpart says, in English: an image in another language has the English texts too,
  // and Windows takes those when the others are not there. Without them the scripts would not know the disks:
  // refused here, before anything is written.
  const texts = diskpartTexts(pe.names(SYSTEM32) ?? [], (l) => pe.has(`${SYSTEM32}\\${l}\\diskpart.exe.mui`));
  if (texts.refuse) throw new WinpeError(texts.refuse);
  for (const l of texts.remove) pe.remove(`${SYSTEM32}\\${l}\\diskpart.exe.mui`);
  pe.remove('setup.exe');
  pe.remove('sources');
  for (const f of o.inside ?? []) pe.write(f.path, f.data);

  // --- the medium
  const media: FatFile[] = [];
  for (const f of files) {
    if (NOT_TAKEN.test(f.path)) continue;
    const p = f.path.toLowerCase();
    if (!p.startsWith('efi/') && p !== 'boot/boot.sdi' && p !== 'bootmgr.efi') continue;
    const source = f.inline ? bytesSource(f.inline) : extentSource(o.iso, f);
    media.push({ path: f.path, source: p === 'efi/microsoft/boot/bcd' ? bytesSource(testSigning(source.read(0, source.size))) : source });
  }
  for (const need of ['efi/boot/bootaa64.efi', 'efi/microsoft/boot/bcd', 'boot/boot.sdi']) {
    if (!media.some((f) => f.path.toLowerCase() === need)) throw new WinpeError(`This ISO has no ${need}: it does not start ARM64 boards. Use an ARM64 ISO from Microsoft.`);
  }
  for (const [p, data] of o.kit.files) if (p.startsWith('media/')) media.push({ path: p.slice(6), source: bytesSource(data) });
  media.push({ path: 'sources/boot.wim', source: pe.build().source });

  // Numbers taken from the contents, so that the same ISO and kit give the same image everywhere.
  const id = sha256(new TextEncoder().encode(`${o.soc} ${build} ${image.spBuild} ${wim.size} ${text(o.kit.files.get('SHA256SUMS.txt') ?? new Uint8Array(0))}`));
  const guid = (at: number) => { const h = bytesToHex(id.subarray(at, at + 16)); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`; };
  const volume = makeFat32(media, { label: 'WINPE', serial: new DataView(id.buffer, id.byteOffset).getUint32(0, true), freeBytes: 96 << 20, firstSector: 2048, date: new Date(Date.UTC(2026, 0, 1)) });
  const first = 2048, last = first + volume.size / SECTOR - 1;
  const diskSectors = last + 1 + 2048;
  const gpt = buildGpt({ diskSectors, diskGuid: guid(0), keep: null, parts: [{ type: TYPE_BASIC_DATA, guid: guid(16), firstLba: first, lastLba: last, name: 'WINPE', attributes: 0n }] });
  const image0 = concatSource([
    { kind: 'bytes', data: gpt.primary },
    { kind: 'zero', length: first * SECTOR - gpt.primary.length },
    { kind: 'range', source: volume, offset: 0, length: volume.size },
    { kind: 'zero', length: (gpt.backupStart - last - 1) * SECTOR },
    { kind: 'bytes', data: gpt.backup },
  ]);
  return { image: image0, build, spBuild: image.spBuild ?? 0, offline: offline.map((d) => d.dir) };
}

/**
 * diskpart's texts in a WinPE: which languages to take out so that it speaks English, or why the image is refused.
 * `folders` are the names in System32, `has` says whether a language folder holds diskpart.exe.mui.
 */
export function diskpartTexts(folders: string[], has: (language: string) => boolean): { remove: string[]; refuse: string | null } {
  const other = folders.filter((l) => /^[a-z]{2,3}-\w+(-\w+)?$/i.test(l) && l.toLowerCase() !== 'en-us' && has(l));
  if (!other.length) return { remove: [], refuse: null };
  if (has('en-US')) return { remove: other, refuse: null };
  return { remove: [], refuse: `The WinPE in this ISO speaks ${other[0]} only, and the install reads its disk tool in English, so it could not tell the disks of the board apart. Use the English (United States) ISO of this Windows. Nothing was written.` };
}

/** What DISM wrote for this driver, into another WinPE; the name it gets there ("oem0"). */
export function addDriver(system: Hive, reg: DriverRegistry): string {
  if (reg.format !== KIT_FORMAT) throw new WinpeError('This WinPE kit is for a newer Maskrom Studio. Update the app.');
  const taken = new Set((system.keys(`${DB}\\DriverInfFiles`) ?? []).map((n) => n.toLowerCase()));
  const map = system.value(DB, 'OemInfMap')?.data ?? new Uint8Array(0);
  let n = 0;
  while (taken.has(`oem${n}.inf`) || (map[n >> 3] ?? 0) & (0x80 >> (n & 7))) n++;
  const oem = `oem${n}`;
  const own = (s: string) => s.replace(/oem#\.inf/g, `${oem}.inf`);
  const services = new Set<string>();
  for (const [key, values] of reg.keys) {
    const path = own(key);
    system.createKey(path);
    const service = /^(ControlSet001\\Services\\[^\\]+)$/.exec(path)?.[1];
    for (const [name, type, hex] of values) {
      let data: Uint8Array = Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));
      if (type === 1 || type === 2 || type === 7 || type > 0xffff0000) data = utf16(own(new TextDecoder('utf-16le').decode(data)));
      system.setValue(path, own(name), type, data);
      if (service && name === 'Group') services.add(service);
    }
  }
  // Its place in the start order of its group: the lowest number nobody has, at the end of the list.
  for (const s of services) {
    const group = new TextDecoder('utf-16le').decode(system.value(s, 'Group')!.data).replace(/\0+$/, '');
    const order = 'ControlSet001\\Control\\GroupOrderList';
    const old = system.value(order, group)?.data ?? dword(0);
    const v = new DataView(old.buffer, old.byteOffset, old.byteLength);
    const tags = Array.from({ length: Math.min(v.getUint32(0, true), old.length / 4 - 1) }, (_, i) => v.getUint32(4 + i * 4, true));
    let tag = 1;
    while (tags.includes(tag)) tag++;
    tags.push(tag);
    const next = new Uint8Array(4 + tags.length * 4);
    next.set(dword(tags.length));
    tags.forEach((t, i) => next.set(dword(t), 4 + i * 4));
    system.setValue(order, group, REG_BINARY, next);
    system.setValue(s, 'Tag', REG_DWORD, dword(tag));
  }
  const grown = new Uint8Array(Math.max(map.length, (n >> 3) + 1));
  grown.set(map);
  grown[n >> 3] |= 0x80 >> (n & 7);
  system.setValue(DB, 'OemInfMap', REG_BINARY, grown);
  return oem;
}

/** woa-rockchip's win10-nvme.cmd, on hives that are not loaded: our NVMe driver instead of stornvme. */
function takeNvme(pe: WimImageEditor, system: Hive, how: 'rank' | 'off') {
  const key = `${DB}\\DeviceIds\\${NVME_ID}`;
  system.deleteValue(key, 'stornvme.inf');
  const path = `${SYSTEM32}\\config\\DRIVERS`;
  if (pe.has(path)) {
    const drivers = new Hive(pe.read(path));
    if (drivers.deleteValue(key, 'stornvme.inf')) pe.write(path, drivers.bytes());
  }
  if (how === 'off' && system.has('ControlSet001\\Services\\stornvme')) {
    system.setValue('ControlSet001\\Services\\stornvme', 'Start', REG_DWORD, dword(4));
    const over = system.values('ControlSet001\\Services\\stornvme\\StartOverride') ?? [];
    for (const x of over) system.deleteValue('ControlSet001\\Services\\stornvme\\StartOverride', x.name);
  }
}

/** bcdedit /set {default} testsigning on, and nointegritychecks on, in the medium's own BCD. */
export function testSigning(bcd: Uint8Array): Uint8Array {
  const h = new Hive(bcd);
  const mgr = 'Objects\\{9dea862c-5cdd-4e70-acc1-f32b344d4795}\\Elements\\23000003';
  const v = h.value(mgr, 'Element');
  if (!v || v.type !== REG_SZ) throw new WinpeError('The boot menu (BCD) of this ISO has no entry that starts by itself.');
  const def = new TextDecoder('utf-16le').decode(v.data).replace(/\0+$/, '');
  if (!h.has(`Objects\\${def}\\Elements`)) throw new WinpeError('The boot menu (BCD) of this ISO is damaged.');
  for (const e of ['16000048', '16000049']) h.setValue(`Objects\\${def}\\Elements\\${e}`, 'Element', REG_BINARY, new Uint8Array([1]));
  return h.bytes();
}

