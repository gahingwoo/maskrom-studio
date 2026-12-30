// The two releases the app installs from: edk2-rk3576 (the UEFI firmware,
// the images edk2-webflash bundles) and woa-rk3576 (the WinPE image with the
// drivers and deploy scripts). Each file is checked against the release's
// SHA256SUMS.txt, and against the SHA-256 digest GitHub publishes for the
// asset when there is one; the two must agree.

import type { BoardId } from './boards';
import { WOA_BOARDS } from './boards';
import { ciCommit, CI_TAG, pickRelease, releaseLabel, type Channel } from '../shared/channel';
import { driverRanges, optionalRows, parseDriverTable, sortDriverReleases, tableBoards, type DriverRelease } from '../shared/driver-releases';
import { DRIVERS_ASSET } from './driver-package';
import { builtinFeatures, checkedFeatures, checkedImages, FEATURES_ASSET, type BoardFeatures, type ReleaseFeatures } from './firmware-features';

export const FIRMWARE_REPO = 'gahingwoo/edk2-rk3576';
export const WINPE_REPO = 'gahingwoo/woa-rockchip';
export const TOOLS_REPO = 'gahingwoo/rockchip-tools';

export interface ReleaseAsset {
  file: string;
  url: string;
  size: number;
  sha256: string;
  sample: false;
}

export interface GithubAsset { name: string; size: number; browser_download_url: string; digest?: string | null }
export interface GithubRelease { tag_name: string; name?: string; body?: string | null; draft?: boolean; prerelease?: boolean; html_url?: string; target_commitish?: string; published_at?: string | null; created_at?: string; assets: GithubAsset[] }

export function parseSums(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(\S.*)$/i.exec(line.trim());
    if (m) out.set(m[2].trim().replace(/^\.\//, ''), m[1].toLowerCase());
  }
  return out;
}

/** A release file with the SHA-256 SHA256SUMS.txt and GitHub's digest agree on, or why it cannot be used. */
export function releaseAsset(rel: GithubRelease, sums: Map<string, string>, name: string): ReleaseAsset | string {
  const a = rel.assets.find((x) => x.name === name);
  if (!a) return `${rel.tag_name} has no ${name}`;
  const sum = sums.get(name);
  const digest = a.digest?.startsWith('sha256:') ? a.digest.slice(7).toLowerCase() : null;
  if (!sum && !digest) return `${rel.tag_name} gives no SHA-256 for ${name}`;
  if (sum && digest && sum !== digest) return `${rel.tag_name}: SHA256SUMS.txt and GitHub disagree about ${name}`;
  return { file: name, url: a.browser_download_url, size: a.size, sha256: (sum ?? digest)!, sample: false };
}

export interface FirmwareRelease {
  tag: string;
  url: string | null;
  images: Partial<Record<BoardId, ReleaseAsset>>;
  /** The SD card variant (<Board>-sdcard-edk2-<tag>.img), for the boards whose release has one. */
  sdcard: Partial<Record<BoardId, ReleaseAsset>>;
  /** What each board's image supports: the release's FEATURES.json (loadFirmwareFeatures), else the built-in table. */
  features: ReleaseFeatures;
  problems: string[];
}

export function firmwareRelease(rel: GithubRelease, sums: Map<string, string>): FirmwareRelease {
  const images: FirmwareRelease['images'] = {};
  const problems: string[] = [];
  // Only the boards edk2-rk3576 builds for (not the TaishanPi 1M).
  for (const b of WOA_BOARDS) {
    if (!b.firmwareAsset) continue;
    const name = rel.assets.map((a) => a.name).find((n) => n.startsWith(b.firmwareAsset!) && n.endsWith('.img'));
    if (!name) { problems.push(`${rel.tag_name} has no ${b.firmwareAsset}*.img`); continue; }
    const a = releaseAsset(rel, sums, name);
    if (typeof a === 'string') problems.push(a); else images[b.id] = a;
  }
  const sdcard: FirmwareRelease['sdcard'] = {};
  for (const b of WOA_BOARDS) {
    if (!b.firmwareAsset) continue;
    const prefix = b.firmwareAsset.replace('-emmc-edk2-', '-sdcard-edk2-');
    if (prefix === b.firmwareAsset) continue;
    const name = rel.assets.map((x) => x.name).find((n) => n.startsWith(prefix) && n.endsWith('.img'));
    if (!name) continue;
    const a = releaseAsset(rel, sums, name);
    if (typeof a === 'string') problems.push(a); else sdcard[b.id] = a;
  }
  return { tag: rel.tag_name, url: rel.html_url ?? null, images, sdcard, features: builtinFeatures(rel.tag_name), problems };
}

/** What otherUefiRelease says when no release has the asset. For a board that takes the image from a file (WoaBoard.otherUefi.fromFile) that is no fault. */
export const noReleaseYet = (o: { project: string; asset: string }): string => `${o.project} has no release with ${o.asset}`;

/** A board's UEFI firmware from another project (WoaBoard.otherUefi): the newest release that has the asset. */
export interface OtherUefiRelease { project: string; tag: string; url: string | null; asset: ReleaseAsset;
  /** What its FEATURES.json says of the board; 'failed': there is one that could not be read. */
  features?: BoardFeatures | 'failed' }

/**
 * Whether a release asset's name is the board's (WoaBoard.otherUefi.asset): the same name, or with a
 * `*` in it, the same text around anything there but a slash (edk2-rk3588 puts its version there).
 */
export function assetMatches(pattern: string, name: string, exclude: readonly string[] = []): boolean {
  if (exclude.some((x) => name.includes(x))) return false;
  if (!pattern.includes('*')) return name === pattern;
  const re = new RegExp(`^${pattern.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);
  return re.test(name);
}

/**
 * The newest release of the list (GitHub's order, newest first) with the board's asset, not a draft; its
 * SHA-256 from SHA256SUMS.txt when the release has one (`sumsOf`), else GitHub's digest. A sentence when
 * there is none or it cannot be checked. `about`: read what its FEATURES.json says of this board too.
 */
export async function otherUefiRelease(list: GithubRelease[], o: { project: string; asset: string; assetExclude?: string[]; listedAs?: string },
  sumsOf: (rel: GithubRelease) => Promise<Map<string, string>>, about?: { board: BoardId; fetch: Fetch }): Promise<OtherUefiRelease | string> {
  const rel = list.find((r) => r && !r.draft && Array.isArray(r.assets) && r.assets.some((a) => assetMatches(o.asset, a.name, o.assetExclude)));
  if (!rel) return noReleaseYet(o);
  const name = rel.assets.find((a) => assetMatches(o.asset, a.name, o.assetExclude))!.name;
  const sums = await sumsOf(rel);
  const a = releaseAsset(rel, sums, name);
  if (typeof a === 'string') return `${o.project}: ${a}`;
  const found: OtherUefiRelease = { project: o.project, tag: rel.tag_name, url: rel.html_url ?? null, asset: a };
  if (o.listedAs) {
    const bad = await notListed(rel, sums, a, o.listedAs, about?.fetch);
    return bad ? `${o.project} ${rel.tag_name}: ${bad}` : found;
  }
  if (!about || !rel.assets.some((x) => x.name === FEATURES_ASSET)) return found;
  try {
    const list = releaseAsset(rel, sums, FEATURES_ASSET);
    if (typeof list === 'string') throw new Error(list);
    const r = await about.fetch(list.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const features = checkedFeatures(new Uint8Array(await r.arrayBuffer()), list.sha256)[about.board];
    return { ...found, ...(features ? { features } : {}) };
  } catch (e) {
    console.log(`${o.project} ${rel.tag_name}: ${FEATURES_ASSET}: ${(e as Error).message}`);
    return { ...found, features: 'failed' };
  }
}

/** Why the release's own lists do not both say that this file is the board's (WoaBoard.otherUefi.listedAs), or null. */
async function notListed(rel: GithubRelease, sums: Map<string, string>, a: ReleaseAsset, board: string, fetchFn?: Fetch): Promise<string | null> {
  if (!sums.has(a.file)) return `SHA256SUMS.txt does not have ${a.file}`;
  const list = releaseAsset(rel, sums, FEATURES_ASSET);
  if (typeof list === 'string') return list;
  if (!fetchFn) return `${FEATURES_ASSET} was not read`;
  try {
    const r = await fetchFn(list.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const image = checkedImages(new Uint8Array(await r.arrayBuffer()), list.sha256, board).find((x) => x.file === a.file);
    return image?.sha256 === a.sha256 ? null : `${FEATURES_ASSET} does not name ${a.file} as the image of ${board}${image ? ' with this SHA-256' : ''}`;
  } catch (e) { return `${FEATURES_ASSET}: ${(e as Error).message}`; }
}

/**
 * Read the release's FEATURES.json into fw.features, checked like the images
 * (SHA256SUMS.txt and GitHub's digest). Optional: a release without one keeps
 * the built-in table; one that cannot be read or checked keeps it too and
 * adds a problem.
 */
export async function loadFirmwareFeatures(fw: FirmwareRelease, rel: GithubRelease, sums: Map<string, string>, fetchFn: Fetch): Promise<FirmwareRelease> {
  if (!rel.assets.some((a) => a.name === FEATURES_ASSET)) return fw;
  const failed = { ...fw.features, ...(fw.features.from === null ? { failed: true as const } : {}) };
  const a = releaseAsset(rel, sums, FEATURES_ASSET);
  if (typeof a === 'string') return { ...fw, features: failed, problems: [...fw.problems, a] };
  try {
    const r = await fetchFn(a.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const boards = checkedFeatures(new Uint8Array(await r.arrayBuffer()), a.sha256);
    return { ...fw, features: { from: 'release', boards } };
  } catch (e) {
    return { ...fw, features: failed, problems: [...fw.problems, `${rel.tag_name}: ${FEATURES_ASSET}: ${(e as Error).message}`] };
  }
}

export interface WinpeRelease {
  tag: string;
  url: string | null;
  image: ReleaseAsset | null;
  /** The RK3588 installer's image (winpe-image.ts), when the release has it. */
  rk3588?: ReleaseAsset | null;
  /** The RK3576 tools bundle (rk-monitor, NPU tools; woa-rk3576 tools/rk3576-tools), when the release has it. */
  tools?: ReleaseAsset | null;
  /** The RK3576 Windows driver package (driver-package.ts; woa-rk3576 tools/rk3576-drivers), when the release has it. */
  drivers?: ReleaseAsset | null;
  problems: string[];
}

/** The RK3576 tools bundle's asset name. */
export const TOOLS_ASSET = /^(rockchip|rk3576)-tools-arm64.*\.zip$/;
/** The Rockchip Tools program's asset name (its docs/offline-install.md): for every board, unlike the bundle above. */
export const TOOLS_PROGRAM_ASSET = /^rockchip-tools-\d+\.\d+\.\d+-windows-arm64\.zip$/;
/** Whether this file is the program, which has something for every board; the older bundle is only for the RK3576. */
export const toolsForEveryBoard = (file: string): boolean => TOOLS_PROGRAM_ASSET.test(file);

/** The program of a rockchip-tools release, or what is missing. */
export function toolsRelease(rel: GithubRelease, sums: Map<string, string>): ReleaseAsset | string {
  const name = rel.assets.map((a) => a.name).find(toolsForEveryBoard);
  return name ? releaseAsset(rel, sums, name) : `${rel.tag_name} has no rockchip-tools-*-windows-arm64.zip`;
}

/** The WinPE image's asset name, old and new, as DRIVERS_ASSET. */
export const WINPE_ASSET = /^woa-(rockchip|rk3576)-winpe-.*\.img\.xz$/;

/** The RK3588 installer's (its tools/woa-deploy/rk3588/make-image.sh). */
export const RK3588_WINPE_ASSET = /^(woa-)?(rockchip-)?rk3588-(installer|winpe)(-.*)?\.img\.xz$/;

export function winpeRelease(rel: GithubRelease, sums: Map<string, string>): WinpeRelease {
  const name = rel.assets.map((a) => a.name).find((n) => WINPE_ASSET.test(n));
  if (!name) return { tag: rel.tag_name, url: rel.html_url ?? null, image: null, problems: [`${rel.tag_name} has no woa-rockchip-winpe-*.img.xz`] };
  const a = releaseAsset(rel, sums, name);
  const toolsName = rel.assets.map((x) => x.name).find((n) => TOOLS_ASSET.test(n));
  const t = toolsName ? releaseAsset(rel, sums, toolsName) : null;
  const tools = t && typeof t !== 'string' ? t : null;
  const driversName = rel.assets.map((x) => x.name).find((n) => DRIVERS_ASSET.test(n));
  const dr = driversName ? releaseAsset(rel, sums, driversName) : null;
  const drivers = dr && typeof dr !== 'string' ? dr : null;
  const peName = rel.assets.map((x) => x.name).find((n) => RK3588_WINPE_ASSET.test(n));
  const pe = peName ? releaseAsset(rel, sums, peName) : null;
  const rk3588 = pe && typeof pe !== 'string' ? pe : null;
  const later = [t, dr, pe].filter((x): x is string => typeof x === 'string');
  return typeof a === 'string'
    ? { tag: rel.tag_name, url: rel.html_url ?? null, image: null, rk3588, tools, drivers, problems: [a, ...later] }
    : { tag: rel.tag_name, url: rel.html_url ?? null, image: a, rk3588, tools, drivers, problems: later };
}

export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/** The latest release of `repo` and its SHA256SUMS.txt. */
/** The release of `repo` that `channel` means (channel.ts), with its SHA256SUMS. */
export async function tierRelease(repo: string, channel: Channel, fetchFn: Fetch): Promise<{ rel: GithubRelease; sums: Map<string, string> }> {
  const r = await fetchFn(`https://api.github.com/repos/${repo}/releases?per_page=50`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for the ${repo} releases`);
  const rel = pickRelease(await r.json() as GithubRelease[], channel);
  if (!rel) throw new Error(channel === 'ci' ? `${repo} has no CI build release (tag ci)` : `${repo} has no ${channel} release`);
  const sumsAsset = rel.assets.find((a) => a.name === 'SHA256SUMS.txt' || a.name === 'SHA256SUMS');
  let sums = new Map<string, string>();
  if (sumsAsset) {
    const s = await fetchFn(sumsAsset.browser_download_url);
    if (!s.ok) throw new Error(`Downloading ${sumsAsset.name} of ${repo} ${rel.tag_name} failed: HTTP ${s.status}`);
    sums = parseSums(await s.text());
  }
  return { rel, sums };
}

/** Where a woa-rk3576 release's drivers.tsv is read from (driver-releases.ts). */
export const DRIVER_TABLE_PATH = 'tools/rk3576-drivers/drivers.tsv';
/** At most this many releases are listed for the driver choice (the CI build and the newest versions). */
const MAX_DRIVER_RELEASES = 8;

/** The git ref a release's files are read at: its tag, or for the rolling ci release the commit it was built from. */
export function releaseRef(rel: GithubRelease): string {
  if (rel.tag_name !== CI_TAG) return rel.tag_name;
  return ciCommit(rel) ?? (/^[0-9a-f]{40}$/i.test(rel.target_commitish ?? '') ? rel.target_commitish! : CI_TAG);
}

/** The releases of `repo` that carry a driver package, newest first, without their tables' build ranges yet. */
export function driverReleaseList(list: GithubRelease[]): Array<{ rel: GithubRelease; info: DriverRelease }> {
  const out: Array<{ rel: GithubRelease; info: DriverRelease }> = [];
  for (const rel of list) {
    if (!rel || typeof rel.tag_name !== 'string' || rel.draft) continue;
    const a = rel.assets.find((x) => DRIVERS_ASSET.test(x.name));
    if (!a) continue;
    const ci = rel.tag_name === CI_TAG;
    const kind = ci ? 'ci' : rel.prerelease === true || rel.tag_name.includes('-') ? 'prerelease' : 'stable';
    const dated = ci ? /\b(\d{4}-\d{2}-\d{2})\b/.exec(rel.name ?? '')?.[1] : undefined;
    const date = dated ?? (rel.published_at ?? rel.created_at ?? '').slice(0, 10);
    out.push({ rel, info: { tag: rel.tag_name, label: releaseLabel(rel), kind, commit: ci ? ciCommit(rel) : null, date: date || null, file: a.name, size: a.size, ranges: null } });
  }
  const sorted = sortDriverReleases(out.map((x) => x.info)).slice(0, MAX_DRIVER_RELEASES);
  return sorted.map((info) => out.find((x) => x.info === info)!);
}

/**
 * The releases of `repo` with a driver package, each with the build ranges
 * of its drivers.tsv (read from raw.githubusercontent.com at releaseRef;
 * null when it cannot be read), which tell whether it is for Windows 10.
 * `tables` caches the tables by ref.
 */
export async function loadDriverReleases(repo: string, fetchFn: Fetch, tables = new Map<string, string>()):
  Promise<Array<{ rel: GithubRelease; info: DriverRelease }>> {
  const r = await fetchFn(`https://api.github.com/repos/${repo}/releases?per_page=50`, { headers: { Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for the ${repo} releases`);
  const list = driverReleaseList(await r.json() as GithubRelease[]);
  await Promise.all(list.map(async (x) => {
    const ref = releaseRef(x.rel);
    let text = tables.get(ref) ?? null;
    if (text === null) {
      try {
        const t = await fetchFn(`https://raw.githubusercontent.com/${repo}/${ref}/${DRIVER_TABLE_PATH}`);
        if (t.ok) text = await t.text();
      } catch { /* not known */ }
      // The moving ci tag is never cached; a commit or a version tag is.
      if (text !== null && ref !== CI_TAG) tables.set(ref, text);
    }
    const rows = text === null ? null : parseDriverTable(text);
    x.info.ranges = driverRanges(rows);
    x.info.optional = optionalRows(rows);
    x.info.boards = tableBoards(rows);
  }));
  return list;
}

/** A release's SHA256SUMS.txt (empty when it has none). */
export async function releaseSums(rel: GithubRelease, repo: string, fetchFn: Fetch): Promise<Map<string, string>> {
  const sumsAsset = rel.assets.find((a) => a.name === 'SHA256SUMS.txt' || a.name === 'SHA256SUMS');
  if (!sumsAsset) return new Map();
  const s = await fetchFn(sumsAsset.browser_download_url);
  if (!s.ok) throw new Error(`Downloading ${sumsAsset.name} of ${repo} ${rel.tag_name} failed: HTTP ${s.status}`);
  return parseSums(await s.text());
}
