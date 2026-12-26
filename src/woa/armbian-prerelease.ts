// Armbian's images that are so far only in a pre-release of armbian/community
// on GitHub. Armbian's index (armbian-restore.ts) has promoted releases and
// signed nightly builds only, so a new board has nothing there at first: on
// 2026-12-26 the TaishanPi 4M. These files have no .sha and no .asc anywhere.
// What they are checked with is the SHA-256 GitHub's API gives for each file
// ("digest") and its size, and the address must be the release's own. An .asc
// beside one in the release has to be right too (main/restore.ts).
//
// The list is in the hourly catalog (release-source.ts), made by the same
// functions; GitHub itself is asked only without it. A release there has
// about 950 files, and GitHub answers a long list with HTTP 502 now and then:
// so few releases at a time, and each page is asked for again.

import { ARMBIAN_RESTORE, isDesktop, parseArmbianFileName, type ArmbianOffer } from './armbian-restore';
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
const newestFirst = (list: GithubRelease[]) => list.filter((r) => r?.prerelease === true && !r.draft && Array.isArray(r.assets) && !Number.isNaN(Date.parse(published(r))))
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
  for (const r of newestFirst(list)) {
    const offers = offersIn(r, slug);
    if (offers.length) return offers;
  }
  return [];
}

/** Only what prereleaseOffers needs for our boards: a few of the thousands of files. */
export function shortList(list: GithubRelease[]): GithubRelease[] {
  const keep = new Map<string, Set<string>>();
  for (const { slug } of Object.values(ARMBIAN_RESTORE)) {
    for (const o of prereleaseOffers(list, slug)) {
      const tag = list.find((r) => r.assets?.some((a) => a.browser_download_url === o.prerelease!.url))!.tag_name;
      const names = keep.get(tag) ?? keep.set(tag, new Set()).get(tag)!;
      names.add(o.prerelease!.file).add(`${o.prerelease!.file}.asc`);
    }
  }
  return newestFirst(list).filter((r) => keep.has(r.tag_name)).map((r) => ({
    tag_name: r.tag_name, draft: false, prerelease: true, published_at: r.published_at,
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

/** The board's images: the index's first, then a pre-release's, without those the index has in the same version. */
export function withPrereleases(index: ArmbianOffer[], pre: ArmbianOffer[]): ArmbianOffer[] {
  return [...index, ...pre.filter((p) => !index.some((o) => `${o.id}${SUFFIX}` === p.id && o.version === p.version))];
}
