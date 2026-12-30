// Reading an image file whatever it is compressed with. No Electron here,
// so the CI write tests can load it too.

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable, type Duplex, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export type Compression = 'xz' | 'gzip' | 'bzip2' | null;

/** By content, not by name (RKDevelopTool-GUI's detect_compression does the same). */
export async function detectCompression(path: string): Promise<Compression> {
  const fh = await open(path, 'r');
  try {
    const b = Buffer.alloc(6);
    await fh.read(b, 0, 6, 0);
    if (b.equals(Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]))) return 'xz';
    if (b[0] === 0x1f && b[1] === 0x8b) return 'gzip';
    if (b.subarray(0, 3).toString('latin1') === 'BZh') return 'bzip2';
    return null;
  } finally {
    await fh.close();
  }
}

function sourceDestination(): typeof import('etcher-sdk/build/source-destination') {
  // Not the index: it loads etcher-sdk's USB boot scanners (see write-helper.ts).
  // require(), not import(): the bundle is CommonJS, esbuild leaves import()
  // of a module outside the bundle as it is, and Node.js then refuses the
  // folder name (ERR_UNSUPPORTED_DIR_IMPORT).
  return require('etcher-sdk/build/source-destination');
}

export interface ImageSource {
  stream: Readable;
  close: () => Promise<void>;
}

/**
 * So much of an .xz file goes to the decoder at once. lzma-native unpacks everything a piece holds before it hands any of
 * it on, whatever the reader does: 7000 bytes for one where the image is empty. etcher-sdk's own pieces are up to 1 MiB,
 * which was 6 GB of memory in the empty part of an image. 4 KiB are 30 MB at most.
 */
const XZ_PIECE = 4 << 10;
const XZ_READ = 1 << 20;

interface Decoder extends Duplex { cleanup?(): void }

/** The contents of an .xz file, one piece after the other: the next one only when what the last one gave is taken. */
async function* unxz(path: string, d: Decoder): AsyncGenerator<Buffer> {
  let failed: Error | null = null, over = false;
  let wake = () => {};
  d.on('error', (e: Error) => { failed ??= e; wake(); });
  d.on('end', () => { over = true; wake(); });
  d.on('readable', () => wake());
  // Nothing happens between the question and the wait, so nothing is missed.
  const event = () => new Promise<void>((resolve) => { wake = resolve; });
  const take = function* () { for (let b = d.read() as Buffer | null; b !== null; b = d.read() as Buffer | null) yield b; };
  const fh = await open(path, 'r');
  try {
    // Read in larger pieces, given in small ones.
    let read = Buffer.alloc(0);
    for (;;) {
      if (read.length === 0) {
        const b = Buffer.allocUnsafe(XZ_READ), { bytesRead } = await fh.read(b, 0, XZ_READ);
        if (bytesRead === 0) break;
        read = b.subarray(0, bytesRead);
      }
      const piece = read.subarray(0, XZ_PIECE);
      read = read.subarray(piece.length);
      let taken = false;
      d.write(piece, () => { taken = true; wake(); });
      while (!taken && !failed) {
        yield* take();
        if (!taken && !failed) await event();
      }
      if (failed) throw failed;
      yield* take();
    }
    d.end();
    while (!over && !failed) {
      yield* take();
      if (!over && !failed) await event();
    }
    if (failed) throw failed;
  } finally {
    await fh.close();
    d.cleanup?.();
  }
}

/** The decompressed image, through etcher-sdk's decompressors (.xz, .gz, .bz2, or as it is). */
export async function openImage(path: string): Promise<ImageSource> {
  const file = new (sourceDestination().File)({ path });
  const inner = await file.getInnerSource();
  const close = () => inner.close().catch(() => {});
  if (await detectCompression(path) === 'xz') {
    const decoder = (inner as unknown as { createTransform(): Decoder }).createTransform();
    return { stream: Readable.from(unxz(path, decoder), { objectMode: false, highWaterMark: 1 << 20 }), close };
  }
  return { stream: await inner.createReadStream() as unknown as Readable, close };
}

/** The first end(head) bytes of a stream, all of it when that is null; leaving the loop early closes the stream. */
async function* cut(rs: AsyncIterable<unknown>, end: (head: Uint8Array) => number | null | Promise<number | null>, count: (c: Buffer) => void): AsyncGenerator<Buffer> {
  const HEAD = 34 * 512;
  let first: Buffer | null = Buffer.alloc(0), left = Infinity;
  for await (const x of rs) {
    let c = x as Buffer;
    if (first) {
      first = Buffer.concat([first, c]);
      if (first.length < HEAD) continue;
      left = await end(first.subarray(0, HEAD)) ?? Infinity;
      c = first;
      first = null;
    }
    if (c.length > left) c = c.subarray(0, left);
    left -= c.length;
    count(c);
    yield c;
    if (left <= 0) return;
  }
  if (first?.length) { count(first); yield first; }
}

export interface UnpackOptions {
  signal?: AbortSignal;
  progress?(bytes: number): void;
  /** How much of the image is wanted, from its first 34 sectors; null: all of it. The rest is not unpacked. */
  end?(head: Uint8Array): number | null;
  /** Its size, where the file does not say it. */
  expected?: number;
  /** Asked with the bytes that will be written, before the first one is: throws when they do not fit. */
  room?(bytes: number): Promise<void>;
  /** Where it goes, for tests: a slow one. */
  sink?(out: string): Writable;
}

/** Unpacks an image into `out`. Memory stays the same whatever the image holds and however slow the disk is. */
export async function unpack(path: string, out: string, o: UnpackOptions = {}): Promise<{ size: number; sha256: string }> {
  const h = createHash('sha256');
  let size = 0;
  const whole = await xzExtractSize(path).catch(() => 0) || o.expected || 0;
  const src = await openImage(path);
  try {
    const wanted = async (head: Uint8Array) => {
      const n = o.end?.(head) ?? null;
      const bytes = n ?? whole;
      if (bytes) await o.room?.(bytes);
      return n;
    };
    const count = (c: Buffer) => { h.update(c); size += c.length; o.progress?.(size); };
    await pipeline(cut(src.stream, wanted, count), (o.sink ?? ((f) => createWriteStream(f)))(out), { signal: o.signal });
  } finally {
    await src.close();
  }
  return { size, sha256: h.digest('hex') };
}

/**
 * The decompressed size of an .xz file from its index, without decompressing.
 * 0 when it cannot be told (gzip and bzip2 do not store it reliably).
 */
export async function xzExtractSize(path: string): Promise<number> {
  const file = new (sourceDestination().File)({ path });
  const inner = await file.getInnerSource();
  try {
    const m = await inner.getMetadata();
    return m.size && !m.isSizeEstimated && Number.isSafeInteger(m.size) ? m.size : 0;
  } finally {
    await inner.close().catch(() => {});
  }
}
