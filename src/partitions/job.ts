// One job of the Partitions page, over the same write flow as every other
// MaskROM job (woa/maskrom-regions.ts, watched by maskrom/checked-runner.ts):
// read the table, back an area up, write a file to it or several files to
// several partitions, erase it, write a new table, restart the board.
//
// The page shows a table; the user chooses; the job runs later. So each job
// first compares the board with what was shown (size, sectors 0 to 33), asks
// for the confirmation with what it found, and checkedRunner asks the board
// for its chip, storage and table once more right before the first write.
//
// Backups never hold made-up data: most loaders answer 0xCC for everything
// past 32 MiB and call it a success. Such an area is refused, and after a
// write the page says how much could be compared.

import { parseList, type Runner } from '../maskrom/sequence';
import type { WatchedRunner } from '../maskrom/checked-runner';
import { STORAGES } from '../maskrom/boards';
import { isSparse, sparseSources } from '../rockusb/factory';
import { keepEmmc, outcome, type JobOutcome } from '../woa/before-write';
import { otherStorageProblem, woaBoard, type WoaBoard } from '../woa/boards';
import { PRIMARY_SECTORS, SECTOR } from '../woa/gpt';
import { BOARD_GONE, readSectors, TRUSTED_READ_BYTES, writeRegions, type Probe, type RegionStage } from '../woa/maskrom-regions';
import { bytesSource, concatSource, type ByteSource } from '../woa/pieces';
import { readSpiPreWriteBackup, type PreWriteBackup } from '../woa/pre-write-backup';
import { spiStorageProblem } from '../woa/spi-image';
import type { Region } from '../woa/stage-layout';
import { hitZones, touches, zonesOf, type Area, type Zone } from './areas';
import { fileProblem, fileWarnings, LOOK_SECTORS, recognise, type Content, type FileWarning } from './content';
import { isBackupHeader, PARAMETER_LBA, PARAMETER_SECTORS, planTable, readTable, TableError, type BoardTable, type Part, type TableChange } from './table';

/** What the page showed when the user chose. */
export interface Shown { head: Uint8Array; capacity: number }
/** An erase of a large area may stop here: enough that nothing recognises the old content. */
export const QUICK_BYTES = 16 * 1024 * 1024;

export type PartsJob = { boardId: string } & (
  | { kind: 'read' }
  | { kind: 'restart' }
  | { kind: 'backup'; shown: Shown; area: Area }
  | { kind: 'write'; shown: Shown; area: Area; fileName: string }
  /** Several files, one for each area, in one run with one question. */
  | { kind: 'files'; shown: Shown; items: Array<{ area: Area; fileName: string }> }
  | { kind: 'erase'; shown: Shown; area: Area; quick: boolean }
  | { kind: 'import'; shown: Shown; fileName: string; file: Uint8Array });

/** What the board holds. */
export interface BoardRead {
  shown: Shown;
  maker: string | null;
  table: BoardTable;
  /** One per partition of the table. */
  contents: Content[];
  zones: Zone[];
  /** Bytes from the start that can be read; the whole storage when the loader reads that far. */
  readable: number;
}

type PlannedFile = { name: string; size: number; content: Content; sparse: boolean };
/** One of several files, and where it goes. */
export interface PlannedItem { area: Area; now: Content | null; file: PlannedFile; bytes: number; compared: number; warnings: FileWarning[] }

/** What is asked before a write. */
export interface PartsPlan {
  kind: 'write' | 'files' | 'erase' | 'import';
  storage: 'emmc' | 'spinor';
  capacity: number;
  area: Area | null;
  /** What is there now; null for a range of sectors and for a table. */
  now: Content | null;
  file: PlannedFile | null;
  /** Several files at once, in the order of the storage; empty otherwise. */
  items: PlannedItem[];
  /** Bytes sent to the board, and how many of them can be read back and compared. */
  bytes: number;
  compared: number;
  /** Named areas the write changes: each needs its own confirmation. */
  zones: Zone[];
  /** For a range of sectors: the partitions it runs into. */
  touched: string[];
  warnings: FileWarning[];
  /** Bytes a backup of what is replaced would have, or null when they cannot be read. */
  backup: number | null;
  changes: TableChange[];
  parts: Part[];
}

export interface Answer { ok: boolean; /** Every named area was ticked. */ zones: boolean; /** Save what is replaced first, into the file opened for it. */ backup: boolean }

export interface PartsIo {
  loader: Uint8Array;
  /** The file to write; for several, one for each item. */
  sources?: ByteSource[];
  random(n: number): Uint8Array;
  /** Keep the partition table and the UEFI settings on the computer; a path, or why not. */
  keep(files: PreWriteBackup['files'], notes: string[]): Promise<{ path: string | null; error?: string }>;
  confirm(plan: PartsPlan): Promise<Answer>;
  /** The backup file, in order; an error text when it could not be written. */
  save(chunk: Uint8Array): Promise<string | null>;
  /** The backup is whole: close the file and check it. Always before the first write. */
  saveEnd(): Promise<string | null>;
  reconnectTimeout?: number;
  afterLoaderMs?: number;
}

export interface PartsHooks {
  stage(stage: RegionStage | 'backup'): void;
  progress(what: 'read' | 'write' | 'check', done: number, total: number): void;
  log(line: string): void;
  sleep(ms: number): Promise<void>;
}

export type PartsResult =
  | { ok: true; read?: BoardRead; /** Bytes written; bytes read back and equal. */ written: number; compared: number }
  | (Extract<JobOutcome, { ok: false }> & { partly?: string });

/** Ends the job with this sentence. */
class Stop extends Error {}
const CHUNK = 2048; // sectors, 1 MiB
/** The loader's transfers: one of them is filler as a whole. */
const FILL_BLOCK = 64 * 1024;

const NOTHING = 'Nothing was written.';
const word = (b: WoaBoard) => (b.spi ? 'SPI NOR flash' : 'eMMC');

function fillerIn(d: Uint8Array): boolean {
  for (let at = 0; at < d.length; at += FILL_BLOCK) if (d.subarray(at, at + FILL_BLOCK).every((x) => x === 0xcc)) return true;
  return false;
}

class Board {
  /** Set once the write is over: from then on a failed read is a failed check. */
  checking = false;
  constructor(private r: Runner, private hooks: PartsHooks, private storage: string) {}

  /** Exactly these sectors; tried three times, since the first read after another command sometimes fails. */
  read = async (lba: number, sectors: number): Promise<Uint8Array> => {
    for (let i = 0; i < 3; i++) {
      const d = await readSectors(this.r, lba, sectors);
      if (d && d.length === sectors * SECTOR) return d;
      if (parseList((await this.r.run(['ld'])).lines) === 'none') throw new Stop(BOARD_GONE);
      await this.hooks.sleep(500);
    }
    throw new Stop(this.checking ? `What was written could not be read back at sector ${lba}. Write it again.` : `Reading the ${this.storage} failed at sector ${lba}. ${NOTHING}`);
  };

  /** Bytes from the start whose reads can be trusted. */
  async readable(capacity: number): Promise<number> {
    if (capacity <= TRUSTED_READ_BYTES) return capacity;
    const last = Math.floor(capacity / SECTOR) - 1;
    const d = await readSectors(this.r, last, 1);
    return d && isBackupHeader(d, last) ? capacity : TRUSTED_READ_BYTES;
  }

  /** What is at the start of an area. */
  async look(a: { firstLba: number; sectors: number }): Promise<Content> {
    const n = Math.min(LOOK_SECTORS, a.sectors);
    if ((a.firstLba + n) * SECTOR <= TRUSTED_READ_BYTES) return recognise(await this.read(a.firstLba, n));
    const d = await readSectors(this.r, a.firstLba, n);
    return !d || d.length !== n * SECTOR || fillerIn(d) ? { kind: 'unreadable' } : recognise(d);
  }
}

/** Whole sectors: the last one filled with zeros. */
function wholeSectors(s: ByteSource): ByteSource {
  const more = (SECTOR - (s.size % SECTOR)) % SECTOR;
  return more ? concatSource([{ kind: 'range', source: s, offset: 0, length: s.size }, { kind: 'zero', length: more }]) : s;
}

const sameHead = (a: Uint8Array | null, b: Uint8Array) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);

export async function runPartsJob(r: WatchedRunner, job: PartsJob, io: PartsIo, hooks: PartsHooks): Promise<PartsResult> {
  const board = woaBoard(job.boardId);
  if (!board) return { ok: false, written: 0, reason: 'Unknown board.' };
  const storage = word(board);
  const b = new Board(r, hooks, storage);
  let read: BoardRead | undefined;
  let regions: Region[] = [];
  let compare = 0;
  let stopped: string | null = null;
  let toConfirm: () => Promise<boolean> = async () => true;
  /** A confirmation that ended the job after all: writeRegions only knows yes and no. */
  const end = (why: string) => { stopped = why; return false; };

  const backUp = async (a: { firstLba: number; sectors: number }, readable: number) => {
    if ((a.firstLba + a.sectors) * SECTOR > readable) throw new Stop(`These sectors lie past the first 32 MiB of the ${storage}, which the loader does not read. ${NOTHING}`);
    hooks.stage('backup');
    hooks.progress('read', 0, a.sectors * SECTOR);
    for (let at = 0; at < a.sectors; at += CHUNK) {
      const n = Math.min(CHUNK, a.sectors - at);
      const d = await b.read(a.firstLba + at, n);
      if ((a.firstLba + at + n) * SECTOR > TRUSTED_READ_BYTES && fillerIn(d)) {
        throw new Stop(`From sector ${a.firstLba + at} the loader answers with filler instead of data, so there is no backup. ${NOTHING}`);
      }
      const bad = await io.save(d);
      if (bad !== null) throw new Stop(`The backup file could not be written: ${bad} ${NOTHING}`);
      hooks.progress('read', (at + n) * SECTOR, a.sectors * SECTOR);
    }
    const bad = await io.saveEnd();
    if (bad !== null) throw new Stop(`The backup file could not be written: ${bad} ${NOTHING}`);
  };

  const plan = async (p: Probe): Promise<{ regions: Region[]; summary: unknown } | { stop: string }> => {
    if (job.kind === 'restart') return { regions: [], summary: null };
    if (p.capacity === null) return { stop: `The board did not report the size of its storage. ${NOTHING}` };
    const where = spiStorageProblem(board, p.capacity) ?? otherStorageProblem(board, p.capacity);
    if (where) return { stop: where };
    const capacity = p.capacity;
    const sectors = Math.floor(capacity / SECTOR);
    const head = p.head && p.head.length === PRIMARY_SECTORS * SECTOR ? p.head : await b.read(0, PRIMARY_SECTORS);
    if (job.kind !== 'read') {
      if (job.shown.capacity !== capacity || !sameHead(head, job.shown.head)) {
        return { stop: `The board's storage or partition table is not the one shown. Read it again. ${NOTHING}` };
      }
    }
    const parameter = async () => ((PARAMETER_LBA + PARAMETER_SECTORS) * SECTOR <= capacity ? b.read(PARAMETER_LBA, PARAMETER_SECTORS) : null);
    let table = readTable(head, sectors);
    if (table.kind === 'none' || table.kind === 'mbr') table = readTable(head, sectors, await parameter());
    const readable = await b.readable(capacity);
    const zones = await zonesOf(board, table, sectors, b.read);

    if (job.kind === 'read') {
      const contents: Content[] = [];
      for (const x of table.parts) contents.push(x.firstLba + x.sectors <= sectors ? await b.look(x) : { kind: 'unreadable' });
      read = { shown: { head, capacity }, maker: p.manufacturer ?? null, table, contents, zones, readable };
      return { regions: [], summary: null };
    }

    for (const a of job.kind === 'files' ? job.items.map((x) => x.area) : job.kind === 'import' ? [] : [job.area]) {
      if (!Number.isSafeInteger(a.firstLba) || !Number.isSafeInteger(a.sectors) || a.firstLba < 0 || a.sectors < 1 || a.firstLba + a.sectors > sectors) {
        return { stop: `Sectors ${a.firstLba} to ${a.firstLba + a.sectors - 1} are not all on this storage, which has ${sectors}. ${NOTHING}` };
      }
      // The place comes from the board's table, not from the page.
      if (a.name !== null && !table.parts.some((x) => x.index === a.index && x.name === a.name && x.firstLba === a.firstLba && x.sectors === a.sectors)) {
        return { stop: `The board's table has no such partition. Read it again. ${NOTHING}` };
      }
      if (job.kind !== 'backup' && table.kind === 'parameter' && a.name !== null) {
        return { stop: `This board has the old Rockchip parameter table, whose partitions are only read here. ${NOTHING}` };
      }
    }
    if (job.kind === 'backup') { await backUp(job.area, readable); return { regions: [], summary: null }; }

    const ask = (x: Partial<PartsPlan> & Pick<PartsPlan, 'kind' | 'bytes' | 'zones'>): PartsPlan => ({
      storage: board.spi ? 'spinor' : 'emmc', capacity, area: null, now: null, file: null, items: [], compared: 0, touched: [], warnings: [], backup: null, changes: [], parts: [], ...x });
    let summary: PartsPlan;
    /** Sectors that change. */
    let changed: { firstLba: number; sectors: number } | null = null;
    const readBack = (list: Region[]) => list.reduce((n, g) => n + Math.max(0, Math.min(g.source.size, readable - g.lba * SECTOR)), 0);
    const holdsTable = { stop: `These sectors hold the partition table. It is only changed with "Import a table". ${NOTHING}` };
    const isTable = (z: Zone) => z.id === 'table' || z.id === 'table-copy';
    /** One file into one area: what is written, and what it changes. */
    const planFile = async (a: Area, fileName: string, src: ByteSource | undefined): Promise<{ stop: string } | { regions: Region[]; changed: { firstLba: number; sectors: number }; item: PlannedItem }> => {
      if (!src) return { stop: `Choose the file again. ${NOTHING}` };
      const room = a.sectors * SECTOR, label = a.name ? `The partition ${a.name}` : `Sectors ${a.firstLba} and on`;
      const now = a.name !== null ? await b.look(a) : null;
      const content = src.size > 0 ? recognise(src.read(0, Math.min(LOOK_SECTORS * SECTOR, src.size))) : { kind: 'unknown' as const };
      const sparse = isSparse(src);
      let list: Region[] = [];
      if (sparse) {
        try { list = sparseSources(src).map((s) => ({ lba: a.firstLba + s.sector, source: s.source, label })); } catch (e) {
          return { stop: `The sparse image cannot be used: ${(e as Error).message}. ${NOTHING}` };
        }
      } else if (src.size > 0) list = [{ lba: a.firstLba, source: wholeSectors(src), label }];
      const reach = sparse ? Math.max(sparseBytes(src), ...list.map((g) => (g.lba - a.firstLba) * SECTOR + g.source.size)) : Math.ceil(src.size / SECTOR) * SECTOR;
      const bad = fileProblem({ kind: content.kind, size: src.size, bytes: reach }, room);
      if (bad === 'large') return { stop: `The file needs ${reach} bytes, and ${a.name ? `the partition ${a.name} has` : 'the chosen sectors have'} ${room}. ${NOTHING}` };
      if (bad || !list.length) return { stop: `The file ${fileName} cannot be written as it is. ${NOTHING}` };
      const others = table.parts.filter((x) => x.name !== a.name).map((x) => x.name);
      return { regions: list, changed: { firstLba: a.firstLba, sectors: Math.ceil(reach / SECTOR) }, item: { area: a, now, file: { name: fileName, size: src.size, content, sparse },
        bytes: list.reduce((n, g) => n + g.source.size, 0), compared: readBack(list), warnings: fileWarnings({ kind: content.kind, name: fileName }, now?.kind ?? null, a.name, others) } };
    };

    if (job.kind === 'import') {
      if (board.spi) return { stop: `The SPI NOR flash of the ${board.name} has a fixed table that belongs to its firmware. ${NOTHING}` };
      if (table.kind === 'parameter') return { stop: `This board has the old Rockchip parameter table, which is only read here. ${NOTHING}` };
      const t = planTable(job.file, head, sectors, io.random);
      if (t.same) return { stop: `The board has this partition table already. ${NOTHING}` };
      // The copy first: an interrupted write leaves the old table valid.
      regions = [
        { lba: t.gpt.backupStart, source: bytesSource(t.gpt.backup), label: 'The copy of the partition table' },
        { lba: 0, source: bytesSource(t.gpt.primary), label: 'The partition table' },
      ];
      const firmware = zones.filter((z) => (z.id === 'firmware' || z.id === 'boot-part')
        && table.parts.some((x) => touches(x, z) && !t.parts.some((y) => y.name === x.name && y.firstLba === x.firstLba && y.sectors === x.sectors)));
      summary = ask({ kind: 'import', file: { name: job.fileName, size: job.file.length, content: { kind: 'disk' }, sparse: false },
        bytes: t.gpt.backup.length + t.gpt.primary.length, zones: [...zones.filter((z) => z.id === 'table'), ...firmware], changes: t.changes, parts: t.parts });
    } else if (job.kind === 'files') {
      const all: Array<Exclude<Awaited<ReturnType<typeof planFile>>, { stop: string }>> = [];
      for (const [i, x] of job.items.entries()) {
        const p = await planFile(x.area, x.fileName, io.sources?.[i]);
        if ('stop' in p) return p;
        all.push(p);
      }
      if (!all.length) return { stop: `Choose the file again. ${NOTHING}` };
      all.sort((x, y) => x.changed.firstLba - y.changed.firstLba);
      // Whole areas, not only what the files fill: the page offers each partition once.
      const twice = all.find((x, i) => i > 0 && all[i - 1].item.area.firstLba + all[i - 1].item.area.sectors > x.item.area.firstLba);
      if (twice) return { stop: `Two of the files go to the same place, from sector ${twice.item.area.firstLba}. ${NOTHING}` };
      const hit = zones.filter((z) => all.some((x) => touches(x.changed, z)));
      if (hit.some(isTable)) return holdsTable;
      // What the board starts with comes last, when the systems it starts are there.
      const early = (x: typeof all[number]) => hitZones(x.changed, zones).length > 0;
      regions = [...all.filter((x) => !early(x)), ...all.filter(early)].flatMap((x) => x.regions);
      summary = ask({ kind: 'files', items: all.map((x) => x.item), bytes: all.reduce((n, x) => n + x.item.bytes, 0), zones: hit });
    } else {
      const a = job.area;
      const room = a.sectors * SECTOR;
      if (job.kind === 'erase') {
        const label = a.name ? `The partition ${a.name}` : `Sectors ${a.firstLba} and on`;
        const now = a.name !== null ? await b.look(a) : null;
        changed = { firstLba: a.firstLba, sectors: Math.ceil((job.quick ? Math.min(QUICK_BYTES, room) : room) / SECTOR) };
        regions = [{ lba: a.firstLba, source: concatSource([{ kind: 'zero', length: changed.sectors * SECTOR }]), label }];
        summary = ask({ kind: 'erase', area: a, now, bytes: changed.sectors * SECTOR, zones: hitZones(changed, zones) });
      } else {
        const p = await planFile(a, job.fileName, io.sources?.[0]);
        if ('stop' in p) return p;
        regions = p.regions;
        changed = p.changed;
        const { now, file, bytes, warnings } = p.item;
        summary = ask({ kind: 'write', area: a, now, file, bytes, zones: hitZones(changed, zones), warnings });
      }
      if (summary.zones.some(isTable)) return holdsTable;
      if (a.name === null) summary.touched = table.parts.filter((x) => touches(changed!, { firstLba: x.firstLba, lastLba: x.firstLba + x.sectors - 1 })).map((x) => x.name || `#${x.index}`);
      if ((changed.firstLba + changed.sectors) * SECTOR <= readable) summary.backup = changed.sectors * SECTOR;
    }
    compare = readable;
    summary.compared = readBack(regions);

    // The table and the UEFI settings always, as before every other write.
    const kept = board.spi ? await readSpiPreWriteBackup(board, p, hooks.log) : await keepEmmc(board.id, { ...p, head }, hooks.log);
    if (!kept) return { stop: `The SPI NOR flash could not be read for the copy kept before writing. ${NOTHING}` };
    if ('stop' in kept) return kept;
    const files = 'backup' in kept ? kept.backup : kept;
    const s = await io.keep(files.files, files.notes);
    if (!s.path) return { stop: `The copy of the partition table and UEFI settings could not be saved on this computer${s.error ? `: ${s.error}` : ''}. ${NOTHING}` };

    toConfirm = async () => {
      const a = await io.confirm(summary);
      if (!a.ok) return false;
      if (summary.zones.length && !a.zones) return end(`The areas named were not confirmed. ${NOTHING}`);
      if (a.backup) {
        if (!changed || summary.backup === null) return end(`These sectors cannot be backed up. ${NOTHING}`);
        await backUp(changed, readable);
        // Reading it took time, and it was read for this table.
        if (!sameHead(await b.read(0, PRIMARY_SECTORS), head)) return end(`The board's storage or partition table is not the one shown. Read it again. ${NOTHING}`);
      }
      return true;
    };
    return { regions, summary };
  };

  const caught = async <T,>(fn: () => Promise<T>, otherwise: (why: string) => T): Promise<T> => {
    try { return await fn(); } catch (e) {
      if (e instanceof Stop || e instanceof TableError) return otherwise(e.message);
      throw e;
    }
  };

  let result = await writeRegions(r, {
    loader: io.loader, readHead: job.kind !== 'restart', spotCheck: false, resetAfter: job.kind === 'restart',
    ...(board.spi ? { storage: { code: STORAGES.spinor.code, label: STORAGES.spinor.label } } : {}),
    ...(io.reconnectTimeout ? { reconnectTimeout: io.reconnectTimeout } : {}),
    ...(io.afterLoaderMs !== undefined ? { afterLoaderMs: io.afterLoaderMs } : {}),
    plan: (p) => caught(() => plan(p), (stop) => ({ stop })),
    confirm: () => caught(() => toConfirm(), end),
  }, {
    stage: (s) => hooks.stage(s), progress: (done, total) => hooks.progress('write', done, total), log: hooks.log, sleep: hooks.sleep, cancelled: () => false,
  });
  if (!result.ok && stopped !== null) result = { ok: false, written: 0, reason: stopped };

  let compared = 0;
  if (result.ok && regions.length) {
    b.checking = true;
    hooks.stage('check');
    const total = regions.reduce((n, g) => n + Math.max(0, Math.min(g.source.size, compare - g.lba * SECTOR)), 0);
    const written = result.written;
    const bad = await caught(async () => {
      for (const g of regions) {
        const last = Math.min(g.source.size, compare - g.lba * SECTOR);
        for (let at = 0; at < last; at += CHUNK * SECTOR) {
          const n = Math.min(CHUNK * SECTOR, last - at);
          const got = await b.read(g.lba + at / SECTOR, Math.ceil(n / SECTOR));
          const want = g.source.read(at, n);
          for (let i = 0; i < n; i++) if (got[i] !== want[i]) return `${g.label} does not read back as written (sector ${g.lba + Math.floor((at + i) / SECTOR)}). Write it again.`;
          compared += n;
          hooks.progress('check', compared, total);
        }
      }
      return null;
    }, (why) => why);
    if (bad !== null) result = { ok: false, written, reason: bad };
    else hooks.log(`Read back and compared ${compared} of ${written} bytes: all equal.`);
  }
  const o = outcome(result, storage, r);
  if (!o.ok) return o;
  return { ok: true, written: o.written, compared, ...(read ? { read } : {}) };
}

/** The size of a sparse image once unpacked, from its header: its end may be a stretch that is not written. */
export function sparseBytes(src: ByteSource): number {
  const d = src.read(0, 28);
  const v = new DataView(d.buffer, d.byteOffset, 28);
  return v.getUint32(12, true) * v.getUint32(16, true);
}
