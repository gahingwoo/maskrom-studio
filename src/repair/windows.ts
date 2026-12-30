// "Repair Windows": finds the Windows on the board's storage, says what can
// be done with it, and does one thing at a time. The storage is a raw disk
// here (the board shows it over USB), on every system the same way: nothing
// is mounted. On the Windows partition only the contents of files that are
// there are written over, in their place (patch.ts). New files, the driver
// package, go onto the EFI partition (esp.ts).
//
// Refused: BitLocker, a sleeping Windows, a volume Windows wants to check, a
// registry that cannot be brought to one certain state, and a journal entry
// that may have moved the file (ntfs-journal.ts).

import { dword, Hive, NoRoom, REG_DWORD, REG_EXPAND_SZ, REG_SZ, regSz } from '../woa/regf';
import { parsePrimaryGpt, SECTOR, TYPE_BASIC_DATA, TYPE_ESP, type GptPartition } from '../woa/gpt';
import type { ZipEntry } from '../woa/zip';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { compareVersions } from '../shared/update';
import { addKey, goBack, goForward, removeKey, TASK_FOLDER, TASK_SERVICE, type SshKey } from './boot-task';
import { driverVer, newer, OFF, ON, OUR_DRIVERS, REPORT_SERVICES, type DriverId, type DriverVersion } from './drivers';
import { eventLines } from './evtx';
import { Ntfs, volumeKind, type File } from './ntfs';
import { newerChanges, readJournal, type Journal } from './ntfs-journal';
import { Esp, EspError } from './esp';
import { apply, fill, plan, type DiskIo, type Fresh, type Piece } from './patch';
import { cleanDump, cleanText, privateNames, readText } from './private';
import { displayText, memoryMb, readBcd } from './report-parts';
import { HiveRefused, recoverHive } from './regf-log';
import { ESP_SCRIPT, ESP_ZIP, readVersion, TOOLS_PACKAGE, updateCommand, UPDATE_ROOM, updateScript, VERSION_FILE } from './update-task';

/** Why nothing is done: repair.no.<reason> on the page. */
export type Reason = 'no-table' | 'no-windows' | 'several' | 'bitlocker' | 'sleeping' | 'check' | 'journal' | 'registry' | 'moved' | 'no-room' | 'no-esp' | 'esp-odd' | 'esp-full' | 'disk-full' | 'task-waits' | 'no-sshd' | 'odd-file' | 'started-since';
export class Refused extends Error { constructor(readonly reason: Reason, detail = '') { super(detail || reason); } }

export interface DriverState {
  id: DriverId;
  service: string;
  on: boolean;
  /** The graphics driver's file was made unusable, because the registry could not be changed. */
  byFile: boolean;
  version: DriverVersion | null;
  /** What Windows would take without the package in use. */
  before: DriverVersion | null;
  /** Taken out with this app before, and kept on the board: its version. */
  kept: string | null;
}

export interface WindowsState {
  build: string;
  /** Why the registry cannot be changed; then only the logs and the graphics driver's file are left. */
  registry: Reason | null;
  drivers: DriverState[];
  sshd: boolean;
  /** A repair that Windows has not done yet. */
  waiting: boolean;
  /** The driver package in use, when something wrote it down: `release` is what the release was called. */
  package: { version: string; release: string | null } | null;
}

export type Action =
  | { do: 'driver'; service: string; on: boolean }
  | { do: 'back'; service: string }
  | { do: 'forward'; service: string }
  | { do: 'key-in' | 'key-out'; key: SshKey }
  /** The driver package for Windows' next start. `noGraphics`: without the graphics driver for that start. */
  | { do: 'update'; board: string; label: string; zip: Uint8Array; noGraphics: boolean }
  | { do: 'forget-task' };

/** What a change replaces, to keep on the computer before anything is written. */
/** `fresh`: written before the rest, into places that no file has. */
export interface Change { fresh?: Fresh[]; pieces: Piece[]; originals: Array<{ name: string; data: Uint8Array }>; what: string[] }

const CONFIG = 'Windows\\System32\\config\\';
const STORE = 'Windows\\System32\\DriverStore\\FileRepository';
const text = (v: { data: Uint8Array } | null | undefined) => (v ? new TextDecoder('utf-16le').decode(v.data).replace(/\0+$/, '') : null);
const num = (v: { data: Uint8Array } | null | undefined) => (v && v.data.length === 4 ? new DataView(v.data.buffer, v.data.byteOffset, 4).getUint32(0, true) : null);

interface Loaded { file: File; raw: Uint8Array; hive: Hive; replayed: number; logs: Array<{ name: string; data: Uint8Array }> }

export class BoardWindows {
  private system: Loaded | null = null;
  private set = 'ControlSet001';
  private partitions: GptPartition[] = [];
  private constructor(private io: DiskIo, readonly vol: Ntfs, private journal: Journal | null, private log: (l: string) => void, private why: Reason | null) {}

  /** Looks at the disk. Throws Refused when there is no Windows here that may be touched. */
  static async open(io: DiskIo, log: (l: string) => void): Promise<BoardWindows> {
    let table;
    try { table = parsePrimaryGpt(await io.read(0, 34 * SECTOR)); } catch (e) { throw new Refused('no-table', (e as Error).message); }
    const found: Ntfs[] = [];
    let locked = false;
    for (const p of table.partitions.filter((x) => x.type === TYPE_BASIC_DATA)) {
      const start = p.firstLba * SECTOR, bytes = (p.lastLba - p.firstLba + 1) * SECTOR;
      const kind = volumeKind(await io.read(start, 4096));
      log(`Partition ${p.index}: ${kind}.`);
      if (kind === 'bitlocker') locked = true;
      if (kind !== 'ok') continue;
      try {
        const v = await Ntfs.open(io.read, start, bytes);
        if (await v.file(`${CONFIG}SYSTEM`)) found.push(v);
      } catch (e) { log(`Partition ${p.index}: ${(e as Error).message}`); }
    }
    if (locked && !found.length) throw new Refused('bitlocker');
    if (!found.length) throw new Refused('no-windows');
    if (found.length > 1) throw new Refused('several');
    const v = found[0];
    if (await v.hibernated()) throw new Refused('sleeping');
    if (await v.marked()) throw new Refused('check');
    const jf = await v.journal();
    const journal = jf.size <= 256 << 20 ? readJournal(await v.read(jf), v.cluster, v.start) : null;
    log(`Journal: ${journal ? (journal.clean ? 'finished' : `not finished, ${journal.changes.length} places in it`) : 'not known'}.`);
    const w = new BoardWindows(io, v, journal, log, null);
    w.partitions = table.partitions;
    try {
      w.system = await w.hive('SYSTEM');
      const now = num(w.system.hive.value('Select', 'Current'));
      if (!now || now > 9) throw new HiveRefused('no current control set');
      w.set = `ControlSet00${now}`;
      w.certain(w.system.file);
    } catch (e) {
      w.why = e instanceof Refused ? e.reason : 'registry';
      log(`Registry: ${(e as Error).message}`);
    }
    return w;
  }

  /** The list of the file's clusters is the last word, or this throws. */
  private certain(f: File, o: { sizes?: boolean } = {}): void {
    if (!this.journal) throw new Refused('journal');
    const n = newerChanges(this.journal, f, o);
    if (n.length) throw new Refused('moved', `the journal has ${n.length} newer entries about ${f.name} (${[...new Set(n.map((c) => `operation ${c.op}`))].join(', ')})`);
  }

  private async hive(name: string): Promise<Loaded> {
    const file = await this.vol.file(CONFIG + name);
    if (!file) throw new HiveRefused(`${name} is not there`);
    if (file.size > 1 << 30) throw new HiveRefused(`${name} is larger than a registry can be`);
    const raw = await this.vol.read(file);
    const logs = [];
    const head = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const closed = raw.length >= 512 && head.getUint32(4, true) === head.getUint32(8, true);
    for (const l of ['.LOG1', '.LOG2']) {
      const f = await this.vol.file(CONFIG + name + l);
      if (!f) continue;
      // A log whose newest part is somewhere else would lead to an older registry.
      if (!closed) this.certain(f, { sizes: true });
      const data = await this.vol.readAll(f);
      if (data.length) logs.push({ name: name + l, data });
    }
    const r = recoverHive(raw, logs.map((l) => l.data));
    provePages(r.bytes);
    if (r.applied) this.log(`${name}: ${r.applied} changes from its logs.`);
    if (r.bytes.length > raw.length) throw new HiveRefused(`${name} got larger than its file`);
    return { file, raw, hive: new Hive(r.bytes, { limit: Math.min(file.size, file.written) & ~4095 }), replayed: r.applied, logs };
  }

  private service(name: string): string { return `${this.set}\\Services\\${name}`; }

  /** One that was called off stays there, switched off. */
  private taskWaits(h: Hive): boolean { return num(h.value(this.service(TASK_SERVICE), 'Start')) === 2; }

  async state(): Promise<WindowsState> {
    const h = this.system?.hive ?? null;
    const drivers: DriverState[] = [];
    const store = await this.vol.list(STORE) ?? [];
    const kept = await this.vol.list(TASK_FOLDER) ?? [];
    for (const d of OUR_DRIVERS) for (const s of d.services) {
      const start = h ? num(h.value(this.service(s), 'Start')) : null;
      // Without the registry only the graphics driver is offered, by its file.
      if (h ? start !== ON && start !== OFF : d.id !== 'graphics') continue;
      const folder = h ? /FileRepository\\([^\\]+)\\/i.exec(text(h.value(this.service(s), 'ImagePath')) ?? '')?.[1] ?? null : null;
      const versions = await this.versions(s, store);
      if (!h && !versions.length) continue;
      const version = versions.find((v) => v.folder.toLowerCase() === folder?.toLowerCase()) ?? (h && folder ? await this.versionInInf(h, s, folder) : null);
      if (!version) this.log(`${s}: no version. ImagePath names ${folder ?? 'no folder of the driver store'}; read: ${versions.map((v) => `${v.folder} ${v.version}`).join(', ') || 'none'}; in the store: ${store.filter((f) => this.infOf(s, f.name)).map((f) => f.name).join(', ') || 'none'}.`);
      const others = version ? versions.filter((v) => v !== version && sameInf(v.folder, version.folder)) : [];
      const next = others.reduce<DriverVersion | null>((a, b) => (!a || newer(b, a) ? b : a), null);
      const off = d.id === 'graphics' ? await this.fileOff(s, versions) : false;
      drivers.push({
        id: d.id, service: s, on: (h ? start === ON : true) && !off, byFile: off, version,
        before: next && version && newer(version, next) ? next : null,
        kept: kept.find((k) => k.folder && k.name.toLowerCase().startsWith(`${s.toLowerCase()}-`))?.name.slice(s.length + 1) ?? null,
      });
    }
    let build = '';
    try {
      const v = (await this.hive('SOFTWARE')).hive;
      build = text(v.value('Microsoft\\Windows NT\\CurrentVersion', 'CurrentBuild')) ?? '';
      const ubr = num(v.value('Microsoft\\Windows NT\\CurrentVersion', 'UBR'));
      if (build && ubr !== null) build += `.${ubr}`;
    } catch (e) { this.log(`SOFTWARE: ${(e as Error).message}`); }
    return { build, registry: this.why, drivers, sshd: !!h?.has(this.service('sshd')), waiting: !!h && this.taskWaits(h), package: await this.package() };
  }

  /** What an install or an update of ours wrote down, or a later update of Rockchip Tools. */
  private async package(): Promise<WindowsState['package']> {
    const found = [];
    for (const path of [VERSION_FILE, TOOLS_PACKAGE]) {
      try {
        const f = await this.vol.file(path), v = f && f.size < 1 << 16 ? readVersion(readText(await this.vol.read(f))) : null;
        if (v) found.push({ version: v.version, release: v.release });
      } catch (e) { this.log(`${path}: ${(e as Error).message}`); }
    }
    const plain = (v: string) => /^\d+(\.\d+)+/.test(v);
    return found.reduce<WindowsState['package']>((a, b) => (!a || (plain(a.version) && plain(b.version) && compareVersions(b.version, a.version) > 0) ? b : a), null);
  }

  /** The EFI partition this Windows starts from. */
  private async esp(): Promise<Esp> {
    let why = '';
    for (const p of this.partitions.filter((x) => x.type === TYPE_ESP)) {
      try {
        const e = await Esp.open(this.io.read, p.firstLba * SECTOR, (p.lastLba - p.firstLba + 1) * SECTOR);
        if (e.has('EFI/Microsoft/Boot/BCD')) return e;
      } catch (e) { if (!(e instanceof EspError)) throw e; why = e.message; this.log(`Partition ${p.index}: ${why}`); }
    }
    throw why ? new Refused('esp-odd', why) : new Refused('no-esp');
  }

  private async versions(service: string, store: Array<{ name: string; folder: boolean }>): Promise<DriverVersion[]> {
    const out: DriverVersion[] = [];
    for (const f of store) {
      const inf = f.folder ? this.infOf(service, f.name) : null;
      if (!inf) continue;
      try {
        const file = await this.vol.file(`${STORE}\\${f.name}\\${inf}.inf`);
        const v = file && file.size < 1 << 20 ? driverVer(readText(await this.vol.read(file))) : null;
        if (v) out.push({ folder: f.name, ...v }); else this.log(`${f.name}: ${file ? `${inf}.inf (${file.size} bytes) has no DriverVer` : `there is no ${inf}.inf in it`}.`);
      } catch (e) { this.log(`${f.name}: ${(e as Error).message}`); }
    }
    return out;
  }

  /** The INF's name when this folder of the driver store is a package of the service, else null. It need not be the service's: bcmwlwifi.inf has bcmwlsdio. */
  private infOf(service: string, folder: string): string | null {
    const infs = { bcmwlsdio: ['bcmwlwifi', 'bcmwlsdio'] }[service.toLowerCase()] ?? [service.toLowerCase()];
    return infs.find((i) => folder.toLowerCase().startsWith(`${i}.inf_`)) ?? null;
  }

  /** The version from Windows' other copy of the INF, Windows\\INF\\oemN.inf, when the package's own cannot be read. Only when the service names one: of several it is not known which is in use. */
  private async versionInInf(h: Hive, service: string, folder: string): Promise<DriverVersion | null> {
    const owners = (text(h.value(this.service(service), 'Owners')) ?? '').split('\0').filter((x) => /^oem\d+\.inf$/i.test(x));
    if (owners.length !== 1) return null;
    try {
      const f = await this.vol.file(`Windows\\INF\\${owners[0]}`);
      const v = f && f.size < 1 << 20 ? driverVer(readText(await this.vol.read(f))) : null;
      return v ? { folder, ...v } : null;
    } catch (e) { this.log(`${owners[0]}: ${(e as Error).message}`); return null; }
  }

  // --- the driver's file, when the registry cannot be changed --------------------------

  /** Without its first letter Windows cannot load the file; nothing else in it changes, and it can be put back. */
  private async sysFile(folder: string, service: string): Promise<{ f: File; off: boolean } | null> {
    const f = await this.vol.file(`${STORE}\\${folder}\\${service}.sys`);
    if (!f || f.packed || f.inline || f.size < 4096) return null;
    const b = await this.vol.read(f, 0, 4096), v = new DataView(b.buffer);
    const pe = v.getUint32(0x3c, true);
    if (b[1] !== 0x5a || (b[0] !== 0x4d && b[0] !== 0x6d) || pe > 4000 || v.getUint32(pe, true) !== 0x4550) return null;
    return { f, off: b[0] === 0x6d };
  }

  private async fileOff(service: string, versions: DriverVersion[]): Promise<boolean> {
    for (const v of versions) if ((await this.sysFile(v.folder, service))?.off) return true;
    return false;
  }

  private async byFile(service: string, on: boolean): Promise<Change> {
    const pieces: Piece[] = [];
    const originals = [];
    for (const v of await this.versions(service, await this.vol.list(STORE) ?? [])) {
      const s = await this.sysFile(v.folder, service);
      if (!s || s.off === !on) continue;
      this.certain(s.f);
      const [p] = this.vol.places(s.f, 0, SECTOR);
      const old = await this.io.read(p.at, SECTOR), next = old.slice();
      next[0] = on ? 0x4d : 0x6d;
      pieces.push({ at: p.at, old, new: next });
      originals.push({ name: `${v.folder}-${service}.sys`, data: await this.vol.read(s.f) });
    }
    if (!pieces.length) throw new Refused('odd-file');
    return { pieces, originals, what: [`the first byte of ${service}.sys`] };
  }

  // --- changes ---------------------------------------------------------------------

  /** Works out one change. Nothing is written yet. */
  async change(a: Action): Promise<Change> {
    try { return await this.make(a); } catch (e) { throw e instanceof NoRoom ? new Refused('no-room') : e; }
  }

  private async make(a: Action): Promise<Change> {
    if (a.do === 'driver') {
      const d = OUR_DRIVERS.find((x) => x.services.includes(a.service));
      if (!d) throw new Error('Not a driver of ours.');
      if (d.id === 'graphics' && (this.why || (a.on && await this.fileOff(a.service, await this.versions(a.service, await this.vol.list(STORE) ?? []))))) return this.byFile(a.service, a.on);
    }
    if (this.why || !this.system) throw new Refused(this.why ?? 'registry');
    // A fresh copy: the one that is shown stays what is on the disk.
    const { file, raw, logs } = this.system;
    const h = (await this.hive('SYSTEM')).hive;
    const what: string[] = [];
    let esp: { fresh: Fresh[]; pieces: Piece[] } | null = null;
    const start = (service: string, n: number) => {
      const now = num(h.value(this.service(service), 'Start'));
      if (now !== ON && now !== OFF) throw new Error(`${service} has another start type.`);
      h.setValue(this.service(service), 'Start', REG_DWORD, dword(n));
      what.push(`HKLM\\SYSTEM\\${this.service(service)}: Start ${now} -> ${n}`);
    };
    const task = (command: string) => {
      const k = this.service(TASK_SERVICE);
      if (this.taskWaits(h)) throw new Refused('task-waits');
      h.setValue(k, 'Type', REG_DWORD, dword(0x10));
      h.setValue(k, 'Start', REG_DWORD, dword(2));
      h.setValue(k, 'ErrorControl', REG_DWORD, dword(0));
      h.setValue(k, 'ObjectName', REG_SZ, regSz('LocalSystem'));
      h.setValue(k, 'DisplayName', REG_SZ, regSz('Maskrom Studio: one repair, then it deletes itself'));
      h.setValue(k, 'ImagePath', REG_EXPAND_SZ, regSz(command));
      what.push(`HKLM\\SYSTEM\\${k} (new): ${command}`);
    };
    if (a.do === 'driver') start(a.service, a.on ? ON : OFF);
    else if (a.do === 'key-in' || a.do === 'key-out') {
      if (!h.has(this.service('sshd'))) throw new Refused('no-sshd');
      task(a.do === 'key-in' ? addKey(a.key) : removeKey(a.key));
    } else if (a.do === 'back' || a.do === 'forward') {
      const s = (await this.state()).drivers.find((x) => x.service === a.service);
      if (a.do === 'back') {
        if (!s?.version || !s.before) throw new Error('There is no version before this one.');
        const inf = text(h.value(this.service(a.service), 'Owners'))?.split('\0')[0] ?? '';
        task(goBack(a.service, inf, s.version.version));
        // Off until then: it may be the driver that stops Windows. The older package switches it on again.
        if (s.on) start(a.service, OFF);
      } else {
        if (!s?.kept) throw new Error('No newer version is kept on the board.');
        task(goForward(a.service, s.kept));
      }
    } else if (a.do === 'update') {
      // Before anything else: the one repair at a time.
      if (this.taskWaits(h)) throw new Refused('task-waits');
      if (await this.vol.free() < UPDATE_ROOM) throw new Refused('disk-full');
      const graphics = OUR_DRIVERS.find((x) => x.id === 'graphics')!.services[0], now = num(h.value(this.service(graphics), 'Start'));
      if (a.noGraphics && now === ON) start(graphics, OFF);
      const script = new TextEncoder().encode(updateScript({ board: a.board, label: a.label, sha256: bytesToHex(sha256(a.zip)), graphics: now === OFF || (a.noGraphics && now === ON) }));
      esp = await (await this.esp()).put([{ name: ESP_SCRIPT, data: script }, { name: ESP_ZIP, data: a.zip }]);
      if (!esp) throw new Refused('esp-full');
      task(updateCommand(bytesToHex(sha256(script))));
      // Its count of tries, from one before that was called off.
      h.setValue(this.service(TASK_SERVICE), 'Tries', REG_DWORD, dword(0));
      what.push(`EFI partition: ${ESP_SCRIPT}, ${ESP_ZIP} (driver package ${a.label}, ${a.zip.length} bytes)`);
    } else if (a.do === 'forget-task') {
      const k = this.service(TASK_SERVICE);
      if (!this.taskWaits(h)) throw new Error('No repair is waiting.');
      // A service that is off is never looked at; the key itself is harmless and is used again.
      h.setValue(k, 'Start', REG_DWORD, dword(OFF));
      what.push(`HKLM\\SYSTEM\\${k}: Start -> ${OFF}`);
      // The package goes with it. If that cannot be done it only takes room.
      esp = await this.esp().then((e) => e.put([], [ESP_SCRIPT, ESP_ZIP])).catch((e: unknown) => { this.log((e as Error).message); return null; });
    }
    const made = h.bytes();
    provePages(made);
    const next = raw.slice();
    next.set(made);
    this.certain(file);
    const pieces = plan(this.vol, file, raw, next);
    proveRuns(file, raw, made, pieces);
    // The registry comes last: it is what makes Windows look for the package.
    return { ...(esp?.fresh.length ? { fresh: esp.fresh } : {}), pieces: [...esp?.pieces ?? [], ...pieces], originals: [{ name: 'SYSTEM', data: raw }, ...logs], what };
  }

  /** Writes a change and looks at the Windows again from the disk. */
  async write(c: Change, progress?: (done: number, total: number) => void): Promise<BoardWindows> {
    if (c.fresh) await fill(this.io, c.fresh, progress);
    await apply(this.io, c.pieces);
    this.log(`Written and read back: ${c.pieces.length} places, ${c.pieces.reduce((n, p) => n + p.new.length, 0)} bytes. ${c.what.join('; ')}`);
    return BoardWindows.open(this.io, this.log);
  }

  // --- the report ------------------------------------------------------------------

  /** The logs, with what is personal taken out. */
  async collect(app: string, progress: (done: number, total: number) => void): Promise<ZipEntry[]> {
    const out: ZipEntry[] = [], notes: string[] = [];
    const software = await this.hive('SOFTWARE').then((x) => x.hive, (e) => { notes.push(`SOFTWARE: ${(e as Error).message}`); return null; });
    const system = this.system?.hive ?? null;
    const names = privateNames([
      ...keys(software, 'Microsoft\\Windows NT\\CurrentVersion\\ProfileList').map((k) => text(software!.value(k, 'ProfileImagePath'))?.split('\\').pop()),
      text(system?.value(`${this.set}\\Control\\ComputerName\\ComputerName`, 'ComputerName')),
      text(system?.value(`${this.set}\\Services\\Tcpip\\Parameters`, 'NV Hostname')),
      ...['RegisteredOwner', 'RegisteredOrganization'].map((n) => text(software?.value('Microsoft\\Windows NT\\CurrentVersion', n))),
      ...['LastLoggedOnUser', 'LastLoggedOnDisplayName', 'LastLoggedOnSAMUser'].map((n) => text(software?.value('Microsoft\\Windows\\CurrentVersion\\Authentication\\LogonUI', n))?.split('\\').pop()),
      ...keys(software, 'Microsoft\\Windows NT\\CurrentVersion\\NetworkList\\Profiles').flatMap((k) => [text(software!.value(k, 'ProfileName')), text(software!.value(k, 'Description'))]),
      ...(await this.vol.list('Users') ?? []).filter((x) => x.folder).map((x) => x.name),
      ...await this.wifiNames(),
    ]);
    const add = (path: string, s: string) => { out.push({ path, data: new TextEncoder().encode(cleanText(s, names)) }); };

    const jobs: Array<{ path: string; as: string; kind: 'text' | 'events' | 'dump'; max: number }> = [];
    const log = (path: string, as: string, max = 8 << 20) => jobs.push({ path, as, kind: 'text', max });
    log('Windows\\inf\\setupapi.dev.log', 'setupapi.dev.log');
    log('Windows\\inf\\setupapi.setup.log', 'setupapi.setup.log');
    for (const [dir, as] of [['Windows\\Panther', 'Panther'], ['Windows\\Panther\\UnattendGC', 'Panther/UnattendGC'], ['Windows\\System32\\Sysprep\\Panther', 'Sysprep'], ['ProgramData\\Maskrom Studio', 'MaskromStudio'], [TASK_FOLDER, 'Repair'], ['Windows\\Setup\\Scripts', 'Scripts'], ['Windows\\Logs', 'Logs'], ['Windows\\Logs\\DISM', 'Logs/DISM']]) {
      // Only logs: unattend.xml has accounts and passwords.
      for (const f of await this.vol.list(dir) ?? []) if (!f.folder && /\.log$/i.test(f.name)) log(`${dir}\\${f.name}`, `${as}/${plain(f.name)}`);
    }
    log('Windows\\System32\\LogFiles\\Srt\\SrtTrail.txt', 'SrtTrail.txt');
    log('ProgramData\\Maskrom Studio\\install-left-out.txt', 'MaskromStudio/install-left-out.txt');
    // What the graphics driver and the tools of the drivers write: a file for each program, so only the newest.
    for (const f of newest(await this.vol.list('mali\\log') ?? [], 20)) jobs.push({ path: `mali\\log\\${f.name}`, as: `mali-log/${plain(f.name)}`, kind: 'text', max: 1 << 20 });
    const events = 'Windows\\System32\\winevt\\Logs';
    for (const f of await this.vol.list(events) ?? []) if (EVENT_LOGS.test(f.name)) jobs.push({ path: `${events}\\${f.name}`, as: `events/${plain(f.name.replace(/%4/g, '-').replace(/\.evtx$/i, '.txt'))}`, kind: 'events', max: 64 << 20 });
    const live = await this.under('Windows\\LiveKernelReports', 3);
    if (live.length) add('LiveKernelReports.txt', live.map((f) => `${day(f.time)}  ${String(f.size).padStart(12)}  ${f.name}`).join('\r\n'));
    for (const f of newest(live.filter((x) => /\.dmp$/i.test(x.name) && x.size > 0 && x.size < SMALL_DUMP), 5)) jobs.push({ path: `Windows\\LiveKernelReports\\${f.name}`, as: `LiveKernelReports/${plain(f.name)}`, kind: 'dump', max: SMALL_DUMP });
    const dumps = (await this.vol.list('Windows\\Minidump') ?? []).filter((f) => /\.dmp$/i.test(f.name)).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(0, 5);
    for (const f of dumps) jobs.push({ path: `Windows\\Minidump\\${f.name}`, as: `Minidump/${plain(f.name)}`, kind: 'dump', max: 8 << 20 });

    for (const [i, j] of jobs.entries()) {
      progress(i, jobs.length);
      try {
        const f = await this.vol.file(j.path);
        if (!f || !f.size) continue;
        if (j.kind !== 'text' && f.size > j.max) { notes.push(`${j.as}: left out, ${f.size} bytes`); continue; }
        // Of a long log the end counts. UTF-16 needs an even start.
        const from = Math.max(0, f.size - j.max) & ~1;
        const b = await this.vol.read(f, from, f.size - from);
        if (j.kind === 'text') add(j.as, (from ? '(the start is left out)\r\n' : '') + (from && isWide(b) ? new TextDecoder('utf-16le').decode(b) : readText(b)));
        else if (j.kind === 'events') { const l = eventLines(b); if (l.length) add(j.as, `${l.join('\r\n')}\r\n`); } else out.push({ path: j.as, data: cleanDump(b, names) });
      } catch (e) { notes.push(`${j.as}: ${(e as Error).message}`); }
    }
    progress(jobs.length, jobs.length);

    const state = await this.state();
    add('drivers.txt', [
      ...state.drivers.map((d) => `${d.service}: ${d.on ? 'on' : 'off'}${d.byFile ? ' (its file)' : ''}, ${d.version ? `version ${d.version.version} of ${d.version.date}` : 'version not known'}${d.before ? `, before: version ${d.before.version} of ${d.before.date}` : ''}`),
      '', ...(await this.vol.list(STORE) ?? []).filter((f) => REPORT_SERVICES.some((s) => f.name.toLowerCase().startsWith(`${s.toLowerCase()}.inf_`)) || /^(bcmwl|dwc|rk|mali)/i.test(f.name)).map((f) => f.name),
    ].join('\r\n'));
    if (system) add('registry.txt', this.registryText(system));
    const displays = system ? displayText(system, this.set) : '';
    if (displays) add('displays.txt', displays);
    for (const p of this.partitions.filter((x) => x.type === TYPE_ESP)) {
      try { const b = await readBcd(this.io.read, p.firstLba * SECTOR, this.partitions); if (b) { add('bcd.txt', b); break; } } catch (e) { notes.push(`bcd.txt: ${(e as Error).message}`); }
    }
    add('memory.txt', await this.memoryText());
    add('about.txt', [`Maskrom Studio ${app}`, `Windows ${state.build || '?'}`, `Registry: ${state.registry ?? 'can be changed'}`, `Journal: ${this.journal ? (this.journal.clean ? 'finished' : 'not finished') : 'not known'}`,
      'User, computer and network names, addresses, serial numbers and keys were taken out.', ...notes].join('\r\n'));
    return out;
  }

  /** The files in a folder and the ones below it, by their path from there. */
  private async under(folder: string, deep: number): Promise<Array<{ name: string; size: number; time: number }>> {
    const out: Array<{ name: string; size: number; time: number }> = [];
    for (const e of await this.vol.list(folder) ?? []) {
      if (!e.folder) out.push({ name: e.name, size: e.size, time: e.time });
      else if (deep) for (const x of await this.under(`${folder}\\${e.name}`, deep - 1)) out.push({ ...x, name: `${e.name}\\${x.name}` });
    }
    return out;
  }

  /** The memory is in no file of Windows: the installer of this app writes it down, and the page file has a size. */
  private async memoryText(): Promise<string> {
    const f = await this.vol.file('Windows\\Logs\\woa-stage.log').catch(() => null);
    const mb = f && f.size < 32 << 20 ? memoryMb(readText(await this.vol.read(f))) : null;
    const root = await this.vol.list('') ?? [];
    return [`Memory: ${mb ? `${mb} MB` : 'not known: this install did not write it down'}`,
      ...['pagefile.sys', 'swapfile.sys', 'hiberfil.sys'].map((n) => { const e = root.find((x) => x.name.toLowerCase() === n); return `${n}: ${e ? `${Math.round(e.size / 1048576)} MB` : 'not there'}`; })].join('\r\n');
  }

  private async wifiNames(): Promise<string[]> {
    const out: string[] = [], base = 'ProgramData\\Microsoft\\Wlansvc\\Profiles\\Interfaces';
    for (const i of await this.vol.list(base).catch(() => null) ?? []) for (const f of i.folder ? await this.vol.list(`${base}\\${i.name}`) ?? [] : []) {
      if (!/\.xml$/i.test(f.name)) continue;
      const file = await this.vol.file(`${base}\\${i.name}\\${f.name}`);
      const x = file && file.size < 1 << 16 ? readText(await this.vol.read(file)) : '';
      for (const m of x.matchAll(/<name>([^<]+)<\/name>/g)) out.push(m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'));
    }
    return out;
  }

  private registryText(h: Hive): string {
    const out: string[] = [];
    const show = (path: string, deep: number) => {
      const values = h.values(path);
      if (!values) return;
      out.push('', `[${path}]`);
      for (const v of values) {
        const d = v.type === REG_DWORD ? String(num(v)) : [REG_SZ, REG_EXPAND_SZ, 7].includes(v.type) ? text(v)!.replace(/\0/g, ' | ')
          : [...v.data.subarray(0, 64)].map((x) => x.toString(16).padStart(2, '0')).join(' ');
        out.push(`${v.name || '(default)'} = ${d}`);
      }
      if (deep) for (const k of h.keys(path) ?? []) show(`${path}\\${k}`, deep - 1);
    };
    for (const s of REPORT_SERVICES) show(this.service(s), 2);
    const classes = `${this.set}\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}`;
    for (const k of h.keys(classes) ?? []) if (/^\d{4}$/.test(k)) show(`${classes}\\${k}`, 0);
    show(`${this.set}\\Control\\GraphicsDrivers`, 0);
    show(`${this.set}\\Control\\CrashControl`, 0);
    return out.join('\r\n');
  }
}

const SMALL_DUMP = 8 << 20;
const newest = <T extends { time: number; folder?: boolean }>(all: T[], n: number): T[] => all.filter((x) => !x.folder).sort((a, b) => b.time - a.time).slice(0, n);
const day = (ms: number) => (Number.isFinite(ms) && Math.abs(ms) < 8.64e15 ? new Date(ms).toISOString().slice(0, 19).replace('T', ' ') : '?');

/** What helps with a driver or a start that fails. Not: Security, WLAN, PowerShell, network profiles, accounts, OpenSSH. */
const EVENT_LOGS = /^(System|Application|Setup|HardwareEvents|Microsoft-Windows-(Kernel-(PnP|Boot|Dump|WHEA|Power|ShimEngine)|UserPnp|DeviceSetupManager|DriverFrameworks|Dxg|Display|Ntfs|Partition|Storage|Storport|CodeIntegrity|Audio|Diagnosis-DPS|Resource-Exhaustion|AppReadiness|Winlogon|User Profile Service|ModernDeployment|Provisioning-Diagnostics|WindowsUpdateClient)[^\\]*)\.evtx$/i;

/**
 * A file name of the board's Windows as a name in the report's archive. NTFS made by somebody else can hold a name
 * with a slash or of dots only, which would leave the folder when the archive is unpacked.
 */
export const plain = (name: string): string => name.replace(/[^\w.%+() -]/g, '_').replace(/^\.+/, '_').slice(0, 120) || '_';
const keys = (h: Hive | null, path: string): string[] => (h?.keys(path) ?? []).map((k) => `${path}\\${k}`);
const isWide = (b: Uint8Array) => b.length > 64 && b.subarray(0, 64).filter((x, i) => i % 2 === 1 && x === 0).length > 16;
const sameInf = (a: string, b: string) => a.toLowerCase().split('.inf_')[0] === b.toLowerCase().split('.inf_')[0];

/** Every bin of a hive says where in the hive it is: the proof that the clusters read are this file's, in this order. */
export function provePages(b: Uint8Array): void {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const end = 4096 + v.getUint32(40, true);
  if (end > b.length || end % 4096) throw new HiveRefused('its size is wrong');
  for (let at = 4096; at < end;) {
    const size = v.getUint32(at + 8, true);
    if (v.getUint32(at, true) !== 0x6e696268 || v.getUint32(at + 4, true) !== at - 4096 || size < 4096 || size % 4096 || at + size > end) throw new HiveRefused(`no bin at ${at}`);
    // Inside a bin the chain of cells has to end exactly where it ends.
    for (let c = at + 32; c < at + size;) {
      const n = Math.abs(v.getInt32(c, true));
      if (n < 8 || n % 8 || c + n > at + size) throw new HiveRefused(`no cell at ${c}`);
      c += n;
    }
    at += size;
  }
}

/**
 * The logs hide what the clusters themselves hold, so this looks at the file as it is on the disk: each stretch of
 * clusters that is written to must have at least one bin of this hive in its right place, and the first one the header.
 */
export function proveRuns(f: File, raw: Uint8Array, hive: Uint8Array, pieces: Piece[]): void {
  const r = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), h = new DataView(hive.buffer, hive.byteOffset, hive.byteLength);
  const good = f.runs.map(() => false);
  const run = (at: number) => f.runs.findIndex((x) => at >= x.from && at < x.from + x.bytes);
  if (r.getUint32(0, true) === 0x66676572) good[0] = true;
  for (let at = 4096; at < hive.length; at += h.getUint32(at + 8, true)) {
    if (at + 32 <= raw.length && r.getUint32(at, true) === 0x6e696268 && r.getUint32(at + 4, true) === at - 4096) good[run(at)] = true;
  }
  for (const p of pieces) {
    const i = f.runs.findIndex((x) => x.at !== null && p.at >= x.at && p.at < x.at + x.bytes);
    if (i < 0 || !good[i]) throw new Refused('registry', 'a part of the file could not be proven to be the registry');
  }
}
