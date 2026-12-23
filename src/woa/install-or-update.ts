// "Install or update the boot firmware" (Simple mode): what the board holds
// decides, once it has answered. This board's edk2-rk3576 firmware is there:
// the caller updates it (planUpgrade, or the SPI NOR's "uefi-keep"). It is
// not there: the whole image is planned instead, in the same run, with a
// summary that carries what was found, so the page asks before the eMMC (or
// the SPI NOR flash) is erased. A read that failed is neither: `stop`.
//
// Whether a read failed is recorded where it happens (watched()), because
// readFirmware() and the other layout readers answer "not there" and "could
// not be read" alike with a sentence.

import { readFirmware, SECTOR } from './edk2-image';
import { woaBoard, firmwareTargets, WOA_BOARDS, type WoaBoard } from './boards';
import { firmwareRegions, type FirmwareSummary } from './firmware-plan';
import { isSplHeader, SPL_LBA } from './fresh-firmware';
import { findFirmwarePartition, parsePrimaryGpt, PRIMARY_SECTORS, type GptPartition } from './gpt';
import { TRUSTED_READ_BYTES, type Probe } from './maskrom-regions';
import { readOtherUefiLayout } from './other-uefi';
import type { ByteSource } from './pieces';
import { withFlashSettings, type FlashSettings } from './settings-board';
import { readSpiBoard } from './spi-image';
import type { Region } from './stage-layout';
import { checkNewImage, interrupted } from './upgrade-plan';

/** What a fresh install would erase, for its confirmation. */
export interface Found {
  /** damaged: a GPT whose checksums do not match; none: no table (`data` says whether anything else is there). */
  table: 'gpt' | 'damaged' | 'mbr' | 'none';
  partitions: Array<{ name: string; bytes: number }>;
  /** A boot loader at sector 64 (RKNS). */
  loader: boolean;
  /** The first sectors are not blank. */
  data: boolean;
  /** The firmware there is another board's: its name. */
  other: string | null;
  /** SPI NOR: this board's firmware, but what is in its settings area is not a variable store. */
  badSettings: boolean;
}

export type Installed =
  | { state: 'ours'; probe: Probe }
  | { state: 'absent'; probe: Probe; found: Found; failed: () => string | null }
  | { stop: string };

export type FreshInstallSummary = FirmwareSummary & { kind: 'firmware'; applied?: string[]; fresh: { found: Found; next: string | null } };

const blank = (b: Uint8Array) => b.every((x) => x === 0) || b.every((x) => x === 0xff);

/** The probe with reads that note a failure (an error, too few bytes, the loader's 0xCC filler) and keep what was read. */
function watched(p: Probe, where: string): { probe: Probe; read: NonNullable<Probe['read']>; failed: () => string | null } {
  let bad: number | null = null;
  const have = new Map<string, Uint8Array>();
  const usable = (b: Uint8Array | null | undefined, lba: number, n: number): b is Uint8Array => !!b && b.length === n * SECTOR
    && !((lba + n) * SECTOR <= TRUSTED_READ_BYTES && b.every((x) => x === 0xcc));
  // The first read after the loader sometimes fails: a table that did not come is asked for again, with read()'s retries.
  if (usable(p.head, 0, PRIMARY_SECTORS)) have.set(`0:${PRIMARY_SECTORS}`, p.head);
  const read = async (lba: number, n: number) => {
    const key = `${lba}:${n}`;
    const known = have.get(key);
    if (known) return known;
    const b = p.read ? await p.read(lba, n) : null;
    if (!usable(b, lba, n)) { bad ??= lba; return null; }
    have.set(key, b);
    return b;
  };
  return {
    probe: { ...p, read }, read,
    failed: () => (bad === null ? null : `Reading the ${where} failed at sector ${bad}, so what is on it is not known. Nothing was written.`),
  };
}

/** The partitions a storage's first 34 sectors name. */
export function tableOn(head: Uint8Array): Pick<Found, 'table' | 'partitions'> {
  const found: Pick<Found, 'table' | 'partitions'> = { table: 'none', partitions: [] };
  const list = (ps: GptPartition[]) => ps.map((x) => ({ name: x.name || '(no name)', bytes: (x.lastLba - x.firstLba + 1) * SECTOR }));
  try {
    return { ...found, table: 'gpt', partitions: list(parsePrimaryGpt(head).partitions) };
  } catch { /* not a valid GPT */ }
  if (new TextDecoder().decode(head.subarray(SECTOR, SECTOR + 8)) === 'EFI PART') return { ...found, table: 'damaged' };
  if (head[510] === 0x55 && head[511] === 0xaa) {
    const v = new DataView(head.buffer, head.byteOffset, SECTOR);
    const parts = [0, 1, 2, 3].map((i) => 446 + i * 16).filter((o) => head[o + 4] !== 0 && head[o + 4] !== 0xee);
    if (parts.length) return { ...found, table: 'mbr', partitions: parts.map((o) => ({ name: '(no name)', bytes: v.getUint32(o + 12, true) * SECTOR })) };
  }
  return found;
}

const describe = (head: Uint8Array, spl: Uint8Array): Found =>
  ({ ...tableOn(head), loader: isSplHeader(spl), data: !blank(head) || !blank(spl), other: null, badSettings: false });

/**
 * Is this board's edk2-rk3576 firmware there, where an update expects it? For the boards edk2-rk3576 builds for.
 * `image`: the new one. Firmware whose write was interrupted counts as there: an update repairs it and keeps the rest.
 */
export async function checkInstalled(board: WoaBoard, p: Probe, image?: ByteSource): Promise<Installed> {
  const where = board.spi ? 'SPI NOR flash' : 'eMMC';
  const w = watched(p, where);
  const { read, failed } = w;
  const head = await read(0, PRIMARY_SECTORS);
  if (!head) return { stop: failed()! };
  const probe: Probe = { ...w.probe, head };

  let other: string | null = null;
  let badSettings = false;
  let usable: boolean;
  if (board.spi) {
    const s = await readSpiBoard(read, board);
    if (typeof s === 'string' || failed()) return { stop: failed() ?? String(s) };
    const fw = typeof s.installed === 'string' ? null : s.installed;
    other = fw?.board && fw.board !== board.id ? fw.board : null;
    badSettings = !!fw && !other && s.settings === 'other';
    usable = (!!fw && !other && !badSettings) || (!fw && s.settings === 'store' && s.loader);
  } else {
    let layout = false;
    try { layout = typeof findFirmwarePartition(parsePrimaryGpt(head)) !== 'string'; } catch { /* no table */ }
    const fw = await readFirmware(async (o, n) => read(o / SECTOR, Math.ceil(n / SECTOR)));
    if (failed()) return { stop: failed()! };
    other = typeof fw !== 'string' && fw.board && fw.board !== board.id ? fw.board : null;
    usable = layout && typeof fw !== 'string' && !other;
    if (layout && typeof fw === 'string' && image) {
      const next = await checkNewImage(image, board.id);
      usable = typeof next !== 'string' && await interrupted(read, next.nvdata);
    }
  }
  if (usable) return { state: 'ours', probe };

  // Another SoC's firmware: the chosen board cannot be the connected one.
  if (!other) {
    for (const b of WOA_BOARDS.filter((x) => x.otherUefi && x.soc !== board.soc)) {
      if (typeof await readOtherUefiLayout(b, read) !== 'string') { other = b.id; break; }
    }
  }
  const spl = await read(SPL_LBA, 1);
  if (!spl || failed()) return { stop: failed()! };
  const others = other ? woaBoard(other)! : null;
  if (others && others.soc !== board.soc) {
    return { stop: `The firmware on the ${where} is for the ${others.name} (${others.soc}), but the ${board.name} has an ${board.soc}. Check which board is connected. Nothing was written.` };
  }
  return { state: 'absent', probe, found: { ...describe(head, spl), other: others?.name ?? null, badSettings }, failed };
}

/** The whole image over what checkInstalled() found: Advanced mode's "UEFI firmware, whole image", with `fresh` for its own confirmation. */
export async function planFreshInstall(board: WoaBoard, image: ByteSource, c: Extract<Installed, { state: 'absent' }>, settings: FlashSettings | undefined,
  log: (line: string) => void): Promise<{ regions: Region[]; summary: FreshInstallSummary } | { stop: string }> {
  // A read that failed while the copy kept on the computer was made: that copy may lack the settings.
  const failed = c.failed();
  if (failed) return { stop: failed };
  let next: string | null = null;
  if (!board.spi) {
    const info = await checkNewImage(image, board.id);
    if (typeof info === 'string') return { stop: `${info} Nothing was written.` };
    if (!isSplHeader(image.read(SPL_LBA * SECTOR, SECTOR))) return { stop: `The firmware image has no boot loader at sector ${SPL_LBA} (no RKNS header). Nothing was written.` };
    next = info.version;
  }
  const target = firmwareTargets(board).find((t) => t.id === 'uefi')!;
  const r = await firmwareRegions(board, target, image, c.probe);
  if ('stop' in r) return r;
  log(`This board's firmware was not found, so a fresh install of the whole image is offered: ${JSON.stringify(c.found)}`);
  const s = settings ? await withFlashSettings(board, target, image, r.regions, c.probe.read, settings, log) : null;
  if (s && 'stop' in s) return s;
  return {
    regions: s?.regions ?? r.regions,
    summary: { kind: 'firmware', ...r.summary, ...(s ? { applied: s.variables } : {}), fresh: { found: c.found, next: next ?? r.summary.spi?.next ?? null } },
  };
}
