// Armbian's images that are in a release of armbian/community on GitHub, but
// not in Armbian's index (armbian-restore.ts).
//
// Pre-releases: the index has promoted releases and signed nightly builds
// only, so a new board has nothing there at first (the TaishanPi 4M until
// 2026-12-27). What they are checked with is the SHA-256 GitHub's API gives
// for each file ("digest") and its size, and the address must be the release's
// own. An .asc beside one in the release has to be right too (main/restore.ts).
//
// Promoted releases: one is no pre-release any more some hours before the
// index has it (2026-12-26 22:33Z and 2026-12-27 03:31Z). In between its images
// are offered like the index's, with Armbian's .sha and signature.
//
// The list is in the hourly catalog (release-source.ts), made by the same
// functions; GitHub itself is asked only without it. A release there has
// about 950 files, and GitHub answers a long list with HTTP 502 now and then:
// so few releases at a time, and each page is asked for again.

import { ARMBIAN_RESTORE, armbianSums, isDesktop, offerOrder, parseArmbianFileName, type ArmbianOffer } from './armbian-restore';
import { plainName } from './release-trust';
import type { GithubRelease } from './releases';

export const ARMBIAN_COMMUNITY = 'armbian/community';
/** Releases a page, and the most pages: 6 releases were there on 2026-12-26. */
const PER_PAGE = 2;
const MAX_PAGES = 10;
const TRIES = 4;

/** What the id of such an offer ends with: the index may have the same image, and this is no name for the redirector (OFFER_ID). */
const SUFFIX = '_prerelease';
export const isPrereleaseId = (id: string | null | undefined): boolean => !!id?.endsWith(SUFFIX);

const VARIANT = /^[a-z0-9][a-z0-9-]*$/;
const published = (r: GithubRelease) => r.published_at ?? '';
const newestFirst = (list: GithubRelease[], prerelease: boolean) => list.filter((r) => r?.prerelease === prerelease && !r.draft && Array.isArray(r.assets) && !Number.isNaN(Date.parse(published(r))))
  .sort((a, b) => Date.parse(published(b)) - Date.parse(published(a)));

/** The images of one board in one pre-release. One without GitHub's SHA-256 or with an address elsewhere is none. */
function offersIn(r: GithubRelease, slug: string): ArmbianOffer[] {
  const own = r.assets.filter((a) => plainName(r.tag_name) && plainName(a?.name) && a.browser_download_url === `https://github.com/${ARMBIAN_COMMUNITY}/releases/download/${r.tag_name}/${a.name}`);
  const out = new Map<string, ArmbianOffer>();
  for (const a of own) {
    const name = parseArmbianFileName(a.name);
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(a.digest ?? '')?.[1];
    if (!name || !sha256 || name.board.toLowerCase() !== slug || !Number.isSafeInteger(a.size) || a.size <= 0) continue;
    const variant = name.variant.replace(/_desktop$/, ''), desktop = variant !== name.variant;
    // "minimal" and "server" have no desktop, every other plain image says "_desktop"; what is left has an application in it.
    if (!VARIANT.test(variant) || desktop !== isDesktop(variant) || /-(grub|crypt)$/.test(variant)) continue;
    const id = `${name.distro[0].toUpperCase()}${name.distro.slice(1)}_${name.branch}_${variant}${SUFFIX}`;
    if (out.has(id)) continue;
    out.set(id, {
      id, distro: name.distro, branch: name.branch, variant, desktop, version: name.version, kernel: name.kernel,
      size: a.size, date: published(r).slice(0, 10), promoted: false, nightly: false,
      prerelease: { file: a.name, url: a.browser_download_url, sha256, asc: own.find((x) => x.name === `${a.name}.asc`)?.browser_download_url ?? null },
    });
  }
  return [...out.values()].sort((x, y) => Number(x.desktop) - Number(y.desktop) || x.variant.localeCompare(y.variant) || y.branch.localeCompare(x.branch) || x.distro.localeCompare(y.distro));
}

/** The images of the newest pre-release that has any for the board, which need not be the newest one. */
export function prereleaseOffers(list: GithubRelease[], slug: string): ArmbianOffer[] {
  for (const r of newestFirst(list, true)) {
    const offers = offersIn(r, slug);
    if (offers.length) return offers;
  }
  return [];
}

/** The images of the newest promoted release that has any for the board, as the index would list them. */
export function releasedOffers(list: GithubRelease[], slug: string): ArmbianOffer[] {
  for (const r of newestFirst(list, false)) {
    const offers = offersIn(r, slug).map(({ prerelease, ...o }): ArmbianOffer => ({ ...o, id: o.id.slice(0, -SUFFIX.length),
      direct: { file: prerelease!.file, url: prerelease!.url, ...armbianSums(slug, prerelease!.file), sha256: prerelease!.sha256 } }));
    if (offers.length) return offers;
  }
  return [];
}

/** Only what prereleaseOffers and releasedOffers need for our boards: a few of the thousands of files. */
export function shortList(list: GithubRelease[]): GithubRelease[] {
  const keep = new Map<string, Set<string>>();
  for (const { slug } of Object.values(ARMBIAN_RESTORE)) {
    for (const { file, url } of [...prereleaseOffers(list, slug), ...releasedOffers(list, slug)].map((o) => (o.prerelease ?? o.direct)!)) {
      const tag = list.find((r) => r.assets?.some((a) => a.browser_download_url === url))!.tag_name;
      const names = keep.get(tag) ?? keep.set(tag, new Set()).get(tag)!;
      names.add(file).add(`${file}.asc`);
    }
  }
  return [...newestFirst(list, true), ...newestFirst(list, false)].filter((r) => keep.has(r.tag_name)).map((r) => ({
    tag_name: r.tag_name, draft: false, prerelease: r.prerelease === true, published_at: r.published_at,
    // By name: GitHub lists them in no fixed order.
    assets: r.assets.filter((a) => keep.get(r.tag_name)!.has(a.name)).sort((a, b) => (a.name < b.name ? -1 : 1)).map((a) => ({ name: a.name, size: a.size, browser_download_url: a.browser_download_url, digest: a.digest ?? null })),
  }));
}

/**
 * The short list from GitHub's API. `get`: one request; it throws without an answer. A page that keeps failing fails
 * the whole list: without it "the newest" would be a guess.
 */
export async function askPrereleases(get: (url: string) => Promise<{ status: number; text: string }>, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<GithubRelease[]> {
  const all: GithubRelease[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `https://api.github.com/repos/${ARMBIAN_COMMUNITY}/releases?per_page=${PER_PAGE}&page=${page}`;
    let list: GithubRelease[] | null = null;
    for (let n = 1; !list; n++) {
      const r = await get(url);
      if (r.status === 200) {
        try { const x: unknown = JSON.parse(r.text); if (Array.isArray(x)) list = x as GithubRelease[]; } catch { /* cut off: as if it had failed */ }
      }
      if (list) break;
      // Too many requests, or not there: asking again changes nothing.
      if (n === TRIES || (r.status >= 400 && r.status < 500)) throw new Error(`GitHub answered ${r.status} for the ${ARMBIAN_COMMUNITY} releases`);
      await wait(1000 * n);
    }
    all.push(...list);
    if (list.length < PER_PAGE) break;
  }
  return shortList(all);
}

/** Over 0 when `a` is the newer build. The trunk's builds have a number; they and the releases beside them only have their dates in common. */
export function newerBuild(a: Pick<ArmbianOffer, 'version' | 'date'>, b: Pick<ArmbianOffer, 'version' | 'date'>): number {
  const parts = (v: string) => /^(\d+)\.(\d+)\.(\d+)(?:-trunk\.(\d+))?$/.exec(v)?.slice(1);
  const x = parts(a.version), y = parts(b.version);
  if (!x || !y || (x[3] === undefined) !== (y[3] === undefined)) return a.version === b.version ? 0 : a.date.localeCompare(b.date);
  for (let i = 0; i < 4; i++) { const n = Number(x[i] ?? 0) - Number(y[i] ?? 0); if (n) return n; }
  return 0;
}

/**
 * The board's images: the index's first, then a pre-release's that are newer than what the index has. `released`:
 * a promoted release the index does not have yet takes the place of the older ones in it.
 */
export function withPrereleases(index: ArmbianOffer[], pre: ArmbianOffer[], released: ArmbianOffer[] = []): ArmbianOffer[] {
  const gap = released.filter((r) => index.every((o) => newerBuild(r, o) > 0));
  const said = new Map(index.map((o) => [o.id, o]));
  const base = gap.length ? [...index.filter((o) => !gap.some((r) => r.id === o.id)), ...gap.map((r) => ({ ...r, promoted: said.get(r.id)?.promoted ?? false }))].sort(offerOrder) : index;
  return [...base, ...pre.filter((p) => base.every((o) => { const n = newerBuild(p, o); return n > 0 || (n === 0 && `${o.id}${SUFFIX}` !== p.id); }))];
}
