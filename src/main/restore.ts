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
import { ARMBIAN_INDEX, ARMBIAN_RESTORE, ARMBIAN_SIGNING_KEY, armbianRedirect, isDesktop, minimumDiskBytes, namesImage, OFFER_ID, parseArmbianFileName, parseArmbianIndex, parseShaLine, xzUncompressedSize, type ArmbianBranch, type ArmbianOffer } from '../woa/armbian-restore';
import { prereleaseOffers, releasedOffers, withPrereleases } from '../woa/armbian-prerelease';
import type { BoardId } from '../woa/boards';
import type { GithubRelease } from '../woa/releases';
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
  /** The armored detached signature, checked after the download. Null only for an image of a pre-release that has none. */
  asc: string | null;
  /** From a pre-release: size and SHA-256 are what GitHub says of the file. */
  prerelease?: boolean;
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

/** Armbian's and GitHub's small files and answers: after this long without one, the next address is asked. */
const ANSWER_MS = 30_000;
const hostOf = (url: string) => { try { return new URL(url).hostname; } catch { return url; } };

/** What `ask` gets, or an error that says who did not answer in time. */
async function inTime<R>(url: string, signal: AbortSignal | undefined, ask: (signal: AbortSignal) => Promise<R>): Promise<R> {
  const late = AbortSignal.timeout(ANSWER_MS);
  try {
    return await ask(signal ? AbortSignal.any([signal, late]) : late);
  } catch (e) {
    if (late.aborted && !signal?.aborted) throw new Error(`ETIMEDOUT: ${hostOf(url)} did not answer in ${ANSWER_MS / 1000} seconds.`);
    throw e;
  }
}

function text(fetchFn: FetchFn, url: string, signal?: AbortSignal, who = 'Armbian'): Promise<string> {
  return inTime(url, signal, async (within) => {
    const r = await fetchFn(url, { signal: within });
    if (!r.ok) throw new Error(`${who} answered HTTP ${r.status} for ${url}.`);
    return r.text();
  });
}

/** The day the signature was made. It is checked against the file after the download; one that cannot be read is no image to offer. */
function signedOn(asc: string): string | null {
  try {
    return readSignature(asc).created?.toISOString().slice(0, 10) ?? null;
  } catch (e) {
    throw new Error(`The OpenPGP signature of the image could not be read: ${(e as Error).message} Nothing was downloaded. Try again later, or choose another image.`);
  }
}

const notListed = (slug: string) => `Armbian's image index lists no image for ${slug}.`;

/** The index's images of the board; none is an answer too. */
async function readIndex(board: BoardId, fetchFn: FetchFn, signal?: AbortSignal): Promise<{ slug: string; offers: ArmbianOffer[] }> {
  const b = ARMBIAN_RESTORE[board];
  if (!b) throw new Error('Armbian has no image for this board.');
  const r = await fetchFn(ARMBIAN_INDEX, { signal });
  if (!r.ok) throw new Error(`Armbian answered HTTP ${r.status} for ${ARMBIAN_INDEX}.`);
  let json: unknown;
  try { json = JSON.parse(await r.text()); } catch (e) {
    if (e instanceof SyntaxError) throw new Error('Armbian\'s image index could not be read. Try again later.');
    throw e;
  }
  return { slug: b.slug, offers: parseArmbianIndex(json, b.slug) };
}

/** What Armbian publishes for the board, from its image index (armbian-restore.ts). */
export async function listArmbian(board: BoardId, fetchFn: FetchFn, signal?: AbortSignal): Promise<ArmbianOffer[]> {
  const { slug, offers } = await readIndex(board, fetchFn, signal);
  if (offers.length === 0) throw new Error(notListed(slug));
  return offers;
}

/** How long a list that is there already waits for the pre-releases. */
const PRERELEASE_WAIT_MS = 8000;

/**
 * The index's images, then newer ones of a pre-release (armbian-prerelease.ts; `releases` gives the list). Without an
 * answer of the index there is no list: whether it has the board decides what Simple mode offers. Pre-releases that
 * cannot be read are an error only for a board that has nothing else.
 */
export async function listWithPrereleases(board: BoardId, fetchFn: FetchFn, releases: () => Promise<GithubRelease[]>, waitMs = PRERELEASE_WAIT_MS): Promise<ArmbianOffer[]> {
  const asked = releases().then((list) => ({ list }), (e: unknown) => ({ error: String((e as Error)?.message ?? e) }));
  const { slug, offers } = await readIndex(board, fetchFn);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<{ error: string }>((r) => { timer = setTimeout(() => r({ error: 'no answer in time' }), waitMs); });
  const got = await (offers.length ? Promise.race([asked, late]) : asked);
  clearTimeout(timer);
  if ('error' in got) {
    if (offers.length === 0) throw new Error(`${notListed(slug)} Whether a pre-release has one could not be read from GitHub: ${got.error}`);
    console.log(`armbian: the pre-releases are left out: ${got.error}`);
    return offers;
  }
  const all = withPrereleases(offers, prereleaseOffers(got.list, slug), releasedOffers(got.list, slug));
  if (all.length === 0) throw new Error(notListed(slug));
  return all;
}

/** The image of a pre-release as it was offered: the file must be there with the size GitHub names. Its SHA-256 is checked after the download. */
export async function findPrerelease(board: BoardId, offer: ArmbianOffer, fetchFn: FetchFn, signal?: AbortSignal): Promise<ArmbianImage> {
  const { file, url, sha256, asc: ascUrl } = offer.prerelease!;
  // Beside the image in the release: when it is there, it has to be right.
  const asc = ascUrl ? await text(fetchFn, ascUrl, signal, 'GitHub') : null;
  const signed = asc === null ? null : signedOn(asc);
  const head = await inTime(url, signal, (within) => fetchFn(url, { method: 'HEAD', signal: within }));
  if (!head.ok) throw new Error(`GitHub answered HTTP ${head.status} for ${file}. Armbian may have replaced the pre-release: read the list again.`);
  if (Number(head.headers.get('content-length')) !== offer.size) throw new Error(`GitHub has ${file} with another size than its list of files names. Nothing was downloaded. Try again later, or choose another image.`);
  const imageBytes = await imageBytesOf(fetchFn, url, offer.size, signal);
  return {
    board, id: offer.id, branch: offer.branch, file, url, size: offer.size, sha256, asc, prerelease: true,
    version: offer.version, kernel: offer.kernel, distro: offer.distro, variant: offer.variant, signed,
    desktop: offer.desktop, imageBytes, minBytes: imageBytes === null ? null : minimumDiskBytes(imageBytes, offer.desktop),
  };
}

/** The size of the decompressed image, read from the last 64 KiB of the .img.xz (one ranged request); null if that does not work. */
async function imageBytesOf(fetchFn: FetchFn, url: string, size: number, signal?: AbortSignal): Promise<number | null> {
  try {
    const from = Math.max(0, size - 65536);
    const tail = await inTime(url, signal, async (within) => {
      const r = await fetchFn(url, { signal: within, headers: { Range: `bytes=${from}-${size - 1}` } });
      if (r.status === 206) return new Uint8Array(await r.arrayBuffer());
      await r.body?.cancel().catch(() => {});
      return null;
    });
    if (!tail) return null;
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
export async function findArmbian(board: BoardId, id: string, fetchFn: FetchFn, signal?: AbortSignal, nightly = false): Promise<ArmbianImage & { asc: string }> {
  const b = ARMBIAN_RESTORE[board];
  if (!b) throw new Error('Armbian has no image for this board.');
  if (!OFFER_ID.test(id)) throw new Error(`Not an Armbian image name: ${id}`);
  const [distro, branch, variant] = id.split('_');
  const redirect = armbianRedirect(b, id, nightly);
  const sha = parseShaLine(await text(fetchFn, `${redirect}.sha`, signal));
  if (!sha) throw new Error('Armbian\'s .sha file for the image could not be read.');
  const name = parseArmbianFileName(sha.file);
  if (!name) throw new Error(`Armbian's current image has a name this app does not know how to read: ${sha.file}`);
  if (!namesImage(name, b.slug, { distro: distro.toLowerCase(), branch, variant })) {
    throw new Error(`Armbian's redirector answered with ${sha.file}, which is not the ${id} image for ${b.slug}.`);
  }
  const asc = await text(fetchFn, `${redirect}.asc`, signal);
  const signed = signedOn(asc);
  const head = await inTime(redirect, signal, (within) => fetchFn(redirect, { method: 'HEAD', signal: within }));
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
    signed, desktop, imageBytes, minBytes: imageBytes === null ? null : minimumDiskBytes(imageBytes, desktop),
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

/** GitHub hands a release file out from its own hosts; Armbian's archive goes to one of its mirrors. */
const GITHUB_HOST = /(^|\.)(github\.com|githubusercontent\.com)$/;

/**
 * The file of an index entry from the address the entry itself gives (armbian-restore.ts directOf), whose place and
 * name were checked there: its .sha must name it, and it must have the size of the index.
 */
export async function findDirect(board: BoardId, offer: ArmbianOffer, fetchFn: FetchFn, signal?: AbortSignal): Promise<ArmbianImage & { asc: string }> {
  const d = offer.direct!;
  const name = parseArmbianFileName(d.file), sha = parseShaLine(await text(fetchFn, d.sha, signal));
  if (!sha || !name) throw new Error('Armbian\'s .sha file for the image could not be read.');
  if (sha.file !== d.file || (d.sha256 && d.sha256 !== sha.sha256)) throw new Error(`Armbian's .sha file is not the one of ${d.file}.`);
  const asc = await text(fetchFn, d.asc, signal), signed = signedOn(asc);
  const head = await inTime(d.url, signal, (within) => fetchFn(d.url, { method: 'HEAD', signal: within }));
  const github = hostOf(d.url) === 'github.com';
  if (!head.ok) throw new Error(`${github ? 'GitHub' : 'Armbian'} answered HTTP ${head.status} for ${d.url}.`);
  const from = head.url || d.url;
  if (!from.startsWith('https://') || (github && !GITHUB_HOST.test(hostOf(from)))) throw new Error(`The download of ${d.file} was sent to ${hostOf(from)}, where it does not belong.`);
  if (Number(head.headers.get('content-length')) !== offer.size) throw new Error(differs(d.file, 'size', offer.id));
  const imageBytes = await imageBytesOf(fetchFn, d.url, offer.size, signal);
  // Not `from`: GitHub's own address of a file is good for an hour only.
  return {
    board, id: offer.id, branch: offer.branch, file: d.file, url: d.url, size: offer.size, sha256: sha.sha256, asc,
    version: name.version, kernel: name.kernel, distro: name.distro, variant: offer.variant, signed,
    desktop: offer.desktop, imageBytes, minBytes: imageBytes === null ? null : minimumDiskBytes(imageBytes, offer.desktop),
  };
}

const differs = (file: string, what: 'size' | 'version', id: string) => `The download server offers ${file} with another ${what} than Armbian's list of images names for ${id}. Nothing was downloaded. Try again later, or choose another image.`;

/** Builds that are replaced often: there the index that was read may be older than the files for a while. */
const rolling = (o: Offered) => o.nightly === true || /trunk/.test(o.version ?? '');

/**
 * The file of the list that was shown. First from Armbian's redirector, which knows a mirror near the person. When
 * that has another file (it lags behind the index after a release), or none, from the address in the index. When
 * neither has it and the build is one that is replaced often, the index is read once more (`reread`): the file must
 * then be the one the new index names.
 */
export async function findOfferedArmbian(board: BoardId, id: string, offer: ArmbianOffer | undefined, fetchFn: FetchFn, signal?: AbortSignal,
  nightly = offer?.nightly ?? false): Promise<{ image: ArmbianImage; reread: boolean }> {
  if (offer?.prerelease) return { image: await findPrerelease(board, offer, fetchFn, signal), reread: false };
  if (!offer) return { image: await findArmbian(board, id, fetchFn, signal, nightly), reread: false };
  const failed: Error[] = [];
  const attempt = async (get: () => Promise<ArmbianImage>): Promise<ArmbianImage | null> => {
    try { return await get(); } catch (e) {
      if (signal?.aborted) throw e;
      failed.push(e as Error);
      return null;
    }
  };
  const sent = await attempt(() => findArmbian(board, id, fetchFn, signal, nightly));
  const what = sent && offerDifference(sent, offer);
  if (sent && !what) return { image: sent, reread: false };
  if (sent && what) failed.push(new Error(differs(sent.file, what, id)));
  const own = offer.direct ? await attempt(() => findDirect(board, offer, fetchFn, signal)) : null;
  if (own) return { image: own, reread: false };
  if (rolling(offer)) {
    const list = await listArmbian(board, fetchFn, signal).catch((e: unknown) => { if (signal?.aborted) throw e; return []; });
    const fresh = list.find((o) => o.id === id && o.nightly === offer.nightly);
    if (fresh && (fresh.version !== offer.version || fresh.size !== offer.size)) {
      if (sent && !offerDifference(sent, fresh)) return { image: sent, reread: true };
      const now = fresh.direct ? await attempt(() => findDirect(board, fresh, fetchFn, signal)) : null;
      if (now) return { image: now, reread: true };
    }
  }
  // The last address asked says most: the redirector's trouble is expected after a release.
  const last = failed.at(-1)!;
  if (failed.length > 1) console.log(`armbian: ${id}: ${failed.map((e) => e.message).join(' / ')}`);
  throw last;
}

/** The signature of a downloaded image. Only one of a pre-release may have none: there GitHub's SHA-256 was compared (fetchImage). */
export async function checkSigned(path: string, a: Pick<ArmbianImage, 'asc' | 'prerelease'>, onBytes?: (done: number) => void, signal?: AbortSignal, pinned?: { fingerprint: string; packet: string }): Promise<string | null> {
  if (a.asc === null) return a.prerelease ? null : 'The image\'s OpenPGP signature does not check out: there is none.';
  return checkArmbianSignature(path, a.asc, onBytes, signal, pinned);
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
