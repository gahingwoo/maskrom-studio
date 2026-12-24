// An Armbian image that is on this computer already (.img.xz, or unpacked
// .img), chosen instead of one of Armbian's list. It is read when it is
// chosen: the partition table, the size, what its name says, and whether it
// is what Armbian published. How that was found out is told, and also when
// nothing tells it. No Electron here.
//
// Checked, in this order: an .asc and a .sha beside the file, which both have
// to be right when they are there; then Armbian's own .sha and signature for
// a file with the name of a published one. An own build has neither, which
// is no error. The file is marked (helper/file-mark.ts), so that what is
// written later is the file that was checked.

import { closeSync, lstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { differsLater, markOf, type FileMark } from '../helper/file-mark';
import { changedText } from '../shared/file-changed';
import type { LocalImage } from '../shared/ipc';
import { ARMBIAN_FIT_LBA, armbianFit, HybridError, readArmbianImage, type HybridFault } from '../woa/armbian-hybrid';
import { ARMBIAN_RESTORE, isDesktop, minimumDiskBytes, otherBoardNamed, parseLocalArmbianName, xzUncompressedSize, type ArmbianFileName } from '../woa/armbian-restore';
import { woaBoard, type BoardId } from '../woa/boards';
import { parsePrimaryGpt, SECTOR } from '../woa/gpt';
import { bytesSource, type ByteSource } from '../woa/pieces';
import { detectCompression, openImage } from './image-source';
import { sha256OfFile } from './local-image';
import type { FetchFn } from './restore';
import { checkArmbianSignature, findArmbian } from './restore';

export interface LocalArmbian {
  path: string;
  name: string;
  mark: FileMark;
  xz: boolean;
  /** Size of the file, and of the image in it. */
  size: number;
  imageBytes: number;
  minBytes: number;
  desktop: boolean;
  /** What the name says; null for a name of one's own. */
  said: ArmbianFileName | null;
  signed: string | null;
  local: Omit<LocalImage, 'named'>;
}

/** So much of the start is unpacked and looked at: past the U-Boot at 8 MiB and the start of the root partition at 16 MiB. */
const HEAD = 20 << 20;

/** The first bytes of a packed image. */
async function headOf(path: string, name: string, want: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let got = 0;
  const src = await openImage(path);
  try {
    for await (const c of src.stream) {
      parts.push(c as Buffer);
      got += (c as Buffer).length;
      if (got >= want) break;
    }
  } catch (e) {
    throw new Error(`"${name}" cannot be unpacked. It is damaged or incomplete: get it again. (${(e as Error).message})`);
  } finally { await src.close(); }
  return Buffer.concat(parts).subarray(0, want);
}

/** What is wrong with the image as a disk image, or null. */
export function diskProblem(head: Uint8Array, size: number, name: string): string | null {
  const none = `"${name}" is not a disk image: it has no partition table.`;
  const short = `"${name}" is incomplete: it is shorter than its partition table says. Get it again.`;
  if (head.length < 34 * SECTOR || head[510] !== 0x55 || head[511] !== 0xaa) return none;
  const u32 = (o: number) => (head[o] | (head[o + 1] << 8) | (head[o + 2] << 16) | (head[o + 3] << 24)) >>> 0;
  const parts = [0, 1, 2, 3].map((i) => 446 + 16 * i).map((o) => ({ type: head[o + 4], end: (u32(o + 8) + u32(o + 12)) * SECTOR, sectors: u32(o + 12) })).filter((p) => p.type !== 0 && p.sectors > 0);
  if (parts.length === 0) return none;
  if (!parts.some((p) => p.type === 0xee)) return parts.some((p) => p.end > size) ? short : null;
  try {
    const t = parsePrimaryGpt(head);
    if (t.partitions.length === 0) return none;
    return t.partitions.some((p) => (p.lastLba + 1) * SECTOR > size) ? short : null;
  } catch (e) { return `The partition table of "${name}" is damaged. Get the file again. (${(e as Error).message})`; }
}

class Later extends Error {}
/**
 * What the image lacks to go beside Windows on one eMMC, or to be started by a UEFI firmware that stays (`parts`), and
 * to be started by it from a card, which only needs the U-Boot (`card`). Null for nothing, and when the start does not tell (the write looks again).
 */
function faults(head: Uint8Array, size: number): { parts: HybridFault | null; card: HybridFault | null } {
  const all = bytesSource(head);
  const source: ByteSource = { size, read: (at, n) => { if (at + n > head.length) throw new Later(); return all.read(at, n); } };
  const of = (look: () => unknown) => { try { look(); return null; } catch (e) { return e instanceof HybridError ? e.fault : null; } };
  return { parts: of(() => readArmbianImage(source)), card: of(() => armbianFit(source, Math.min(size, (ARMBIAN_FIT_LBA << 9) + (8 << 20)))) };
}

/** A file beside the image, when there is one: a file itself, no link, and small. */
function beside(path: string): string | null {
  try {
    const s = lstatSync(path);
    return s.isFile() && s.size <= 65536 ? readFileSync(path, 'utf8') : null;
  } catch { return null; }
}
/** The SHA-256 a .sha file has for the image: the line with its name, else the first one. */
export function shaFor(text: string, name: string): string | null {
  const lines = text.split(/\r?\n/).flatMap((l) => { const m = /^\s*([0-9a-f]{64})(?:\s+\*?(.+?))?\s*$/i.exec(l); return m ? [{ sum: m[1].toLowerCase(), file: basename(m[2] ?? '') }] : []; });
  return (lines.find((x) => x.file === name) ?? lines[0])?.sum ?? null;
}

export interface LocalDeps {
  fetch: FetchFn | null;
  /** The images of Armbian's list that are nightly builds. */
  nightly?: (id: string) => boolean;
  /** Another key only for the tests. */
  key?: { fingerprint: string; packet: string };
  progress?: (bytes: number, total: number) => void;
  signal?: AbortSignal;
}

/** Whether the file is what Armbian published, as far as this can be found out. Throws when it is told to be something else. */
async function check(path: string, name: string, size: number, said: ArmbianFileName | null, board: BoardId, d: LocalDeps): Promise<{ checked: LocalImage['checked']; signed: string | null }> {
  const read = (n: number) => d.progress?.(n, size);
  let sum: string | null = null;
  const hash = async () => (sum ??= await sha256OfFile(path, read, d.signal));
  const asc = beside(`${path}.asc`);
  const shaFile = ['.sha', '.sha256'].map((x) => ({ file: `${name}${x}`, text: beside(`${path}${x}`) })).find((x) => x.text !== null);
  if (shaFile) {
    const want = shaFor(shaFile.text!, name);
    if (!want) throw new Error(`"${shaFile.file}" beside the image has no SHA-256 in it. Get it again, or remove it.`);
    if (await hash() !== want) throw new Error(`"${name}" does not match "${shaFile.file}" beside it. The image is damaged, or it is another one: get it again.`);
  }
  if (asc !== null) {
    let bad: string | null;
    try { bad = await checkArmbianSignature(path, asc, read, d.signal, d.key); } catch (e) { d.signal?.throwIfAborted(); bad = (e as Error).message; }
    if (bad) throw new Error(`"${name}" does not match the signature "${name}.asc" beside it. The image is damaged, or Armbian did not sign it: get it again. (${bad})`);
    return { checked: 'signature', signed: null };
  }
  // A name of Armbian's list: its own .sha and signature, when the network is there.
  const slug = ARMBIAN_RESTORE[board]?.slug;
  if (d.fetch && said && said.board.toLowerCase() === slug && name.endsWith('.img.xz')) {
    const id = `${said.distro[0].toUpperCase()}${said.distro.slice(1)}_${said.branch}_${said.variant.replace(/_desktop$/, '')}`;
    const limit = AbortSignal.any([AbortSignal.timeout(20_000), ...(d.signal ? [d.signal] : [])]);
    const theirs = await findArmbian(board, id, d.fetch, limit, d.nightly?.(id) ?? false).catch(() => null);
    d.signal?.throwIfAborted();
    if (theirs?.file === name) {
      if (await hash() !== theirs.sha256) throw new Error(`"${name}" has the name of an image Armbian published, but it is not that file: its SHA-256 is another one. Download it again.`);
      const bad = await checkArmbianSignature(path, theirs.asc, read, d.signal, d.key);
      if (bad) throw new Error(`"${name}" does not match Armbian's signature. Download it again. (${bad})`);
      return { checked: 'armbian', signed: theirs.signed };
    }
  }
  return { checked: sum ? 'sum' : null, signed: null };
}

/** Reads a chosen file; throws with words for the person when it cannot be used. */
export async function inspectLocalArmbian(path: string, board: BoardId, d: LocalDeps): Promise<LocalArmbian> {
  const name = basename(path);
  let fd: number;
  try {
    if (!statSync(path).isFile()) throw new Error();
    fd = openSync(path, 'r');
  } catch { throw new Error(`"${name}" is not a file that can be read.`); }
  try {
    const mark = markOf(fd);
    const size = mark.size;
    if (size === 0) throw new Error(`"${name}" is empty.`);
    const packed = await detectCompression(path);
    const start = Buffer.alloc(4);
    readSync(fd, start, 0, 4, 0);
    if ((packed && packed !== 'xz') || start.equals(Buffer.from([0x50, 0x4b, 3, 4]))) throw new Error(`"${name}" is packed in another way than .xz. Unpack it first and choose the .img file.`);
    let imageBytes = size;
    if (packed) {
      const tail = Buffer.alloc(Math.min(size, 1 << 20));
      readSync(fd, tail, 0, tail.length, size - tail.length);
      const n = xzUncompressedSize(tail);
      if (!n) throw new Error(`"${name}" is damaged or incomplete: the end of the .xz file is missing. Get it again.`);
      imageBytes = n;
    }
    // Not a Buffer: its slice() is no copy, which the reader of the partition table counts on.
    const head = new Uint8Array(Math.min(HEAD, imageBytes));
    if (packed) head.set(await headOf(path, name, head.length)); else readSync(fd, head, 0, head.length, 0);
    const bad = diskProblem(head, imageBytes, name);
    if (bad) throw new Error(bad);
    const said = parseLocalArmbianName(name);
    const { checked, signed } = await check(path, name, size, said, board, d);
    if (await differsLater(fd, mark)) throw new Error(changedText(name));
    const desktop = said ? isDesktop(said.variant.replace(/_desktop$/, '')) : imageBytes > 4 * 1024 ** 3;
    const other = otherBoardNamed(name, board);
    return {
      path, name, mark, xz: packed === 'xz', size, imageBytes, minBytes: minimumDiskBytes(imageBytes, desktop), desktop, said, signed,
      local: { checked, otherBoard: other === null ? null : woaBoard(other)?.name ?? other, faults: faults(head, imageBytes) },
    };
  } finally { closeSync(fd); }
}

/** Why the chosen file cannot be used any more, or null. */
export async function localArmbianGone(x: LocalArmbian): Promise<string | null> {
  let fd: number;
  try { fd = openSync(x.path, 'r'); } catch { return `"${x.name}" is not there any more, or cannot be read. Choose the file again. Nothing was written.`; }
  try { return await differsLater(fd, x.mark) ? `${changedText(x.name)} Nothing was written.` : null; } catch { return `"${x.name}" is not there any more, or cannot be read. Choose the file again. Nothing was written.`; } finally { closeSync(fd); }
}
