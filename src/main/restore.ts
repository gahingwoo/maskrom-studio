// The two restores' downloads and files, on the PC side: Armbian's current
// image for a board (found through Armbian's redirector, checked against its
// .sha and its OpenPGP signature), and a factory update.img the user chose
// (read and its MD5 checked). No Electron here; main.ts passes net.fetch.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { fileSource } from '../helper/board-write';
import { checkFile, markOf, type FileMark } from '../helper/file-mark';
import { readPublicKey, readSignature, signatureVerifier } from '../shared/openpgp';
import { ARMBIAN_INDEX, ARMBIAN_RESTORE, ARMBIAN_SIGNING_KEY, armbianRedirect, isDesktop, minimumDiskBytes, OFFER_ID, parseArmbianFileName, parseArmbianIndex, parseShaLine, xzUncompressedSize, type ArmbianBranch, type ArmbianOffer } from '../woa/armbian-restore';
import type { BoardId } from '../woa/boards';
import { readUpdateImage, type UpdateImage } from '../woa/rkfw';

export type FetchFn = (url: string, init?: { method?: string; signal?: AbortSignal; headers?: Record<string, string> }) => Promise<Response>;

export interface ArmbianImage {
  board: BoardId;
  /** The offer: "Resolute_vendor_gnome". */
  id: string;
  branch: ArmbianBranch;
  file: string;
  /** Where the redirector sent the download (GitHub or a mirror). */
  url: string;
  size: number;
  sha256: string;
  /** The armored detached signature, checked after the download. */
  asc: string;
  version: string;
  kernel: string;
  distro: string;
  variant: string;
  /** When Armbian signed it (the signature's creation time). */
  signed: string | null;
  desktop: boolean;
  /** The decompressed image, from the .xz index at the end of the file; null when the server would not say. */
  imageBytes: number | null;
  /** The smallest disk it is written to (minimumDiskBytes); null with imageBytes. */
  minBytes: number | null;
}

async function text(fetchFn: FetchFn, url: string, signal?: AbortSignal): Promise<string> {
  const r = await fetchFn(url, { signal });
  if (!r.ok) throw new Error(`Armbian answered HTTP ${r.status} for ${url}.`);
  return r.text();
}

/** What Armbian publishes for the board, from its image index (armbian-restore.ts). */
export async function listArmbian(board: BoardId, fetchFn: FetchFn, signal?: AbortSignal): Promise<ArmbianOffer[]> {
  const b = ARMBIAN_RESTORE[board];
  if (!b) throw new Error('Armbian has no image for this board.');
  const r = await fetchFn(ARMBIAN_INDEX, { signal });
  if (!r.ok) throw new Error(`Armbian answered HTTP ${r.status} for ${ARMBIAN_INDEX}.`);
  const offers = parseArmbianIndex(await r.json(), b.slug);
  if (offers.length === 0) throw new Error(`Armbian's image index lists no image for ${b.slug}.`);
  return offers;
}

/** The size of the decompressed image, read from the last 64 KiB of the .img.xz (one ranged request); null if that does not work. */
async function imageBytesOf(fetchFn: FetchFn, url: string, size: number, signal?: AbortSignal): Promise<number | null> {
  try {
    const from = Math.max(0, size - 65536);
    const r = await fetchFn(url, { signal, headers: { Range: `bytes=${from}-${size - 1}` } });
    if (r.status !== 206) return null;
    const tail = new Uint8Array(await r.arrayBuffer());
    return tail.length === size - from ? xzUncompressedSize(tail) : null;
  } catch {
    return null;
  }
}

/**
 * One image of the board (an offer's id), from Armbian's redirector (its
 * nightly one for a nightly offer). Nothing is downloaded but its .sha, .asc
 * and the end of the file.
 */
export async function findArmbian(board: BoardId, id: string, fetchFn: FetchFn, signal?: AbortSignal, nightly = false): Promise<ArmbianImage> {
  const b = ARMBIAN_RESTORE[board];
  if (!b) throw new Error('Armbian has no image for this board.');
  if (!OFFER_ID.test(id)) throw new Error(`Not an Armbian image name: ${id}`);
  const [distro, branch, variant] = id.split('_');
  const redirect = armbianRedirect(b, id, nightly);
  const sha = parseShaLine(await text(fetchFn, `${redirect}.sha`, signal));
  if (!sha) throw new Error('Armbian\'s .sha file for the image could not be read.');
  const name = parseArmbianFileName(sha.file);
  if (!name) throw new Error(`Armbian's current image has a name this app does not know how to read: ${sha.file}`);
  if (name.board.toLowerCase() !== b.slug || name.branch !== branch || name.distro !== distro.toLowerCase()
    || (name.variant !== variant && name.variant !== `${variant}_desktop`)) {
    throw new Error(`Armbian's redirector answered with ${sha.file}, which is not the ${id} image for ${b.slug}.`);
  }
  const asc = await text(fetchFn, `${redirect}.asc`, signal);
  const sig = readSignature(asc);
  const head = await fetchFn(redirect, { method: 'HEAD', signal });
  if (!head.ok) throw new Error(`Armbian answered HTTP ${head.status} for ${redirect}.`);
  const size = Number(head.headers.get('content-length'));
  if (!Number.isFinite(size) || size <= 0) throw new Error('The download server did not say how large the image is.');
  const url = head.url || redirect;
  if (!url.startsWith('https://')) throw new Error(`Armbian's redirector sent the download to ${url}, which is not HTTPS.`);
  // The mirror's own path does not matter: the file must match the .sha and the signature.
  const desktop = isDesktop(variant);
  const imageBytes = await imageBytesOf(fetchFn, url, size, signal);
  return {
    board, id, branch, file: sha.file, url, size, sha256: sha.sha256, asc,
    version: name.version, kernel: name.kernel, distro: name.distro, variant,
    signed: sig.created ? sig.created.toISOString().slice(0, 10) : null,
    desktop, imageBytes, minBytes: imageBytes === null ? null : minimumDiskBytes(imageBytes, desktop),
  };
}

/** What the index says of an image, as far as it says it. */
export type Offered = Partial<Pick<ArmbianOffer, 'size' | 'version' | 'nightly'>>;

/**
 * What tells the file that was found from the one the index offers: "size", "version", or null. The signature only
 * says that Armbian signed the file, and its name comes from the unsigned .sha: any other image of Armbian, an older
 * one or another board's, would pass under the expected name. The index is read from github.armbian.com over TLS,
 * not from the mirror. What the index does not say is not compared.
 */
export function offerDifference(found: { size: number; version: string }, offer: Offered | undefined): 'size' | 'version' | null {
  if (!offer) return null;
  if (typeof offer.size === 'number' && offer.size > 0 && offer.size !== found.size) return 'size';
  if (offer.version && offer.version !== found.version) return 'version';
  return null;
}

/** Builds that are replaced without a new name in the index: there the index may be older than the file for a while. */
const rolling = (o: Offered) => o.nightly === true || /trunk/.test(o.version ?? '');

/**
 * findArmbian, and the file must be the one the index offers. A release that differs is refused. For a build that is
 * replaced often the index is read once more (`reread`), and the file must be the one of the new index.
 */
export async function findOfferedArmbian(board: BoardId, id: string, offer: ArmbianOffer | undefined, fetchFn: FetchFn, signal?: AbortSignal,
  nightly = offer?.nightly ?? false): Promise<{ image: ArmbianImage; reread: boolean }> {
  const image = await findArmbian(board, id, fetchFn, signal, nightly);
  let what = offerDifference(image, offer);
  if (!what) return { image, reread: false };
  if (rolling(offer!)) {
    const fresh = (await listArmbian(board, fetchFn, signal)).find((o) => o.id === id && o.nightly === offer!.nightly);
    what = fresh ? offerDifference(image, fresh) : what;
    if (fresh && !what) return { image, reread: true };
  }
  throw new Error(`The download server offers ${image.file} with another ${what} than Armbian's list of images names for ${id}. Nothing was downloaded. Try again later, or choose another image.`);
}

/** Check the downloaded .img.xz against Armbian's signature; a sentence when it does not match. */
export async function checkArmbianSignature(path: string, asc: string, onBytes?: (done: number) => void, signal?: AbortSignal,
  /** Another key only for the tests. */
  pinned: { fingerprint: string; packet: string } = ARMBIAN_SIGNING_KEY): Promise<string | null> {
  const key = readPublicKey(Uint8Array.from(Buffer.from(pinned.packet, 'base64')));
  if (key.fingerprint !== pinned.fingerprint) throw new Error('The pinned Armbian key does not have its fingerprint.');
  const v = signatureVerifier(readSignature(asc), key);
  let done = 0;
  for await (const c of createReadStream(path, { highWaterMark: 4 << 20, signal })) {
    v.update(c as Buffer);
    done += (c as Buffer).length;
    onBytes?.(done);
  }
  const why = v.verify();
  return why ? `The image's OpenPGP signature does not check out: ${why}` : null;
}

export interface FactoryImage {
  path: string;
  fileName: string;
  size: number;
  info: UpdateImage;
  /** The file as it was when it was read (helper/file-mark.ts). */
  mark: FileMark;
}

export function inspectFactory(path: string): FactoryImage {
  const f = fileSource(path);
  try {
    const mark = markOf(f.fd);
    return { path, fileName: basename(path), size: f.size, info: readUpdateImage(f), mark };
  } finally {
    f.close();
  }
}

/** The MD5 the packer appended after the data: null when it matches (or there is none), else a sentence. */
export async function checkFactoryMd5(img: FactoryImage, onBytes?: (done: number, total: number) => void, signal?: AbortSignal): Promise<string | null> {
  checkFile(img.path, img.mark);
  if (!img.info.md5) return null;
  const h = createHash('md5');
  let done = 0;
  const total = img.info.dataEnd;
  for await (const c of createReadStream(img.path, { start: 0, end: total - 1, highWaterMark: 4 << 20, signal })) {
    h.update(c as Buffer);
    done += (c as Buffer).length;
    onBytes?.(done, total);
  }
  const sum = h.digest('hex');
  return sum === img.info.md5 ? null : `The update.img does not match the MD5 inside it (${sum}, expected ${img.info.md5}). The file is damaged or incomplete.`;
}
