// Armbian onto the whole eMMC (replacing Windows and the UEFI firmware) or
// onto an SD card or USB drive: which images exist, where they come from,
// and the key they are signed with.
//
// Which images Armbian publishes for a board comes from Armbian's own index,
// github.armbian.com/armbian-images.json (the "data" branch of
// armbian/armbian.github.io, rebuilt by Armbian's CI; the same data as the
// board pages on armbian.com). Each entry names a redirect,
// dl.armbian.com/<board>/<Distro>_<branch>_<variant>, which answers with a
// redirect to the current file (GitHub releases of armbian/community, or a
// mirror); <redirect>.sha and <redirect>.asc are the SHA-256 line and the
// detached OpenPGP signature. After a new release the redirects lag behind the
// index for hours (2026-12-27: another version, or HTTP 404), so an entry's own
// addresses of the file (file_url and its .sha and .asc) are the second way to
// it (ArmbianOffer.direct, main/restore.ts). The index only says what to offer: what is
// downloaded must match the .sha and Igor Pecovnik's signature (key
// DF00FAF1C577104B50BF1D0093D6889F9F0E78D5, docs.armbian.com "Verify image"),
// whose public key packet is pinned here.
// (all-images.json, the older index, stopped being updated in 2025-12.)
// Some boards' images are only nightly builds (armbian/ci releases), behind
// dl.armbian.com/nightly/<board>/...: on 2026-11-26 the ROCK 4D's vendor
// images (26.11.0-trunk.140; its edge images are the 26.8.2 release). They
// are signed with the same key, so they are offered too, marked nightly.
// Seen 2026-11-24 for both boards, Armbian 26.11.0-trunk.137: Debian trixie
// minimal (vendor, edge), Ubuntu resolute minimal, GNOME and KDE Plasma
// (vendor, edge); Armbian promotes trixie vendor minimal and resolute vendor GNOME.

import type { BoardId } from './boards';

/** Armbian's kernel branch: vendor (the board maker's kernel), current, edge (newest mainline). */
export type ArmbianBranch = string;

export interface ArmbianBoard {
  /** Armbian's board id (BOARD=), and the path on dl.armbian.com. */
  slug: string;
  /** The board's page on armbian.com. */
  page: string;
}

export const ARMBIAN_RESTORE: Partial<Record<BoardId, ArmbianBoard>> = {
  tspi3m: { slug: 'lckfb-taishanpi-3m', page: 'https://www.armbian.com/boards/lckfb-taishanpi-3m' },
  cm5io: { slug: 'armsom-cm5-io', page: 'https://www.armbian.com/boards/armsom-cm5-io' },
  // Images with mainline U-Boot (v2026.04, FIT at sector 16384) for vendor and edge, checked 2026-11-26.
  rock4d: { slug: 'radxa-rock-4d', page: 'https://www.armbian.com/boards/radxa-rock-4d' },
  // RK3566; on 2026-12-10 Armbian 26.11.0-trunk.137 for vendor (6.1) and current (6.18): Debian trixie minimal,
  // Ubuntu resolute minimal, GNOME and KDE Plasma.
  tspi1m: { slug: 'lckfb-taishanpi', page: 'https://www.armbian.com/boards/lckfb-taishanpi' },
  // RK3588; community board (armbian/build config/boards/lckfb-taishanpi-4m.csc). In the index since
  // 26.11.0-trunk.181 (2026-12-27); before that only a pre-release had images (armbian-prerelease.ts).
  tspi4m: { slug: 'lckfb-taishanpi-4m', page: 'https://www.armbian.com/boards/lckfb-taishanpi-4m' },
  opi5pro: { slug: 'orangepi5pro', page: 'https://www.armbian.com/boards/orangepi5pro' },
};

export const ARMBIAN_INDEX = 'https://github.armbian.com/armbian-images.json';

/** One image Armbian publishes for a board: one line of the index. */
export interface ArmbianOffer {
  /** The redirect's name, "Resolute_vendor_gnome": what is looked up and downloaded. */
  id: string;
  /** Debian or Ubuntu codename: "trixie", "resolute". */
  distro: string;
  branch: ArmbianBranch;
  /** "minimal", "server", or a desktop: "gnome", "kde-plasma", "xfce", "cinnamon"... */
  variant: string;
  desktop: boolean;
  version: string;
  kernel: string;
  /** Size of the .img.xz. */
  size: number;
  /** When the file was built, "2026-11-20". */
  date: string;
  /** Armbian marks the images it recommends for the board. */
  promoted: boolean;
  /** A nightly build (dl.armbian.com/nightly/), not a release. */
  nightly: boolean;
  /** The file itself, where the index gives its address: for when the redirector has another one, or none. */
  direct?: ArmbianDirect;
  /** Not in the index, only in a pre-release on GitHub (armbian-prerelease.ts): the file itself. `asc`: its signature, where there is one. */
  prerelease?: { file: string; url: string; sha256: string; asc: string | null };
}

/** One file at Armbian: the image, its .sha and its .asc. `sha256`: GitHub's own, where it is known; the .sha must say the same. */
export interface ArmbianDirect { file: string; url: string; sha: string; asc: string; sha256?: string }

/** Is this the name of the board's image with this distro, branch, variant and, where it is given, version? */
export function namesImage(name: ArmbianFileName, slug: string, o: { distro: string; branch: string; variant: string; version?: string }): boolean {
  return name.board.toLowerCase() === slug && name.distro === o.distro && name.branch === o.branch
    && (name.variant === o.variant || name.variant === `${o.variant}_desktop`) && (!o.version || name.version === o.version);
}

/** Where Armbian keeps the .sha and .asc of what is in a GitHub release. */
export const armbianSums = (slug: string, file: string) => { const at = `https://cache.armbian.com/artifacts/${slug}/archive/${file}`; return { sha: `${at}.sha`, asc: `${at}.asc` }; };

/** The addresses of an index entry, when each is exactly where Armbian keeps such a file and the name is this image's; else none. */
function directOf(a: Record<string, unknown>, slug: string, o: { distro: string; branch: string; variant: string; version: string }): ArmbianDirect | null {
  const url = str(a.file_url), sha = str(a.file_url_sha), asc = str(a.file_url_asc), file = url.slice(url.lastIndexOf('/') + 1);
  const name = parseArmbianFileName(file);
  if (!name || !o.version || !namesImage(name, slug, o)) return null;
  const archive = `https://dl.armbian.com/${slug}/archive/${file}`, sums = armbianSums(slug, file);
  if (url !== archive && !['community', 'ci'].some((repo) => url === `https://github.com/armbian/${repo}/releases/download/${o.version}/${file}`)) return null;
  if (!((sha === sums.sha && asc === sums.asc) || (sha === `${archive}.sha` && asc === `${archive}.asc`))) return null;
  return { file, url, sha, asc };
}

/** What Simple mode offers from: a pre-release's images only where the index has none for the board. */
export function simplePool(offers: ArmbianOffer[]): ArmbianOffer[] {
  const index = offers.filter((o) => !o.prerelease);
  return index.length ? index : offers;
}

const NAME_PART = /^[a-z0-9][a-z0-9-]*$/;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** The variants without a desktop. Everything else Armbian names in this field is a desktop. */
const NO_DESKTOP = new Set(['minimal', 'server']);
export const isDesktop = (variant: string): boolean => !NO_DESKTOP.has(variant);

/**
 * The plain Armbian images of one board from armbian-images.json: .img.xz
 * files with no preinstalled application (Home Assistant, OMV and the like are
 * left out, and so are images with an encrypted root: they wait for a passphrase
 * nobody here has been told), the newest build of each distro, branch and variant.
 */
export function parseArmbianIndex(json: unknown, slug: string): ArmbianOffer[] {
  const assets = (json as { assets?: unknown })?.assets;
  if (!Array.isArray(assets)) throw new Error('Armbian\'s image index has no list of images.');
  const best = new Map<string, ArmbianOffer>();
  for (const a of assets as Array<Record<string, unknown>>) {
    if (str(a.board_slug) !== slug || str(a.file_extension) !== 'img.xz' || str(a.file_application) !== '') continue;
    const distro = str(a.distro); const branch = str(a.branch); const variant = str(a.variant);
    if (![distro, branch, variant].every((x) => NAME_PART.test(x)) || /-(grub|crypt)$/.test(variant)) continue;
    const redirect = str(a.redi_url);
    const id = redirect.slice(redirect.lastIndexOf('/') + 1);
    const want = `${distro[0].toUpperCase()}${distro.slice(1)}_${branch}_${variant}`;
    const nightly = redirect === `https://dl.armbian.com/nightly/${slug}/${want}`;
    if ((redirect !== `https://dl.armbian.com/${slug}/${want}` && !nightly) || id !== want) continue;
    const size = Number(str(a.file_size));
    if (!Number.isFinite(size) || size <= 0) continue;
    const direct = directOf(a, slug, { distro, branch, variant, version: str(a.armbian_version) });
    const offer: ArmbianOffer = {
      id, distro, branch, variant, desktop: !NO_DESKTOP.has(variant), version: str(a.armbian_version), kernel: str(a.kernel_version),
      size, date: str(a.file_date).slice(0, 10), promoted: str(a.promoted) === 'true', nightly, ...(direct ? { direct } : {}),
    };
    // A release wins over a nightly build of the same image; else the newer one.
    const had = best.get(id);
    if (!had || (had.nightly && !nightly) || (had.nightly === nightly && offer.date > had.date)) best.set(id, offer);
  }
  return [...best.values()].sort(offerOrder);
}

/** Without a desktop first, then the desktops; Armbian's recommended one of each first. */
export function offerOrder(x: ArmbianOffer, y: ArmbianOffer): number {
  return Number(x.desktop) - Number(y.desktop) || x.variant.localeCompare(y.variant)
    || Number(y.promoted) - Number(x.promoted) || BRANCH_ORDER.indexOf(x.branch) - BRANCH_ORDER.indexOf(y.branch) || x.distro.localeCompare(y.distro);
}

const BRANCH_ORDER = ['vendor', 'current', 'edge', 'legacy'];

/** Codenames Armbian builds on, in words; an unknown one stays a codename. */
export const DISTROS: Record<string, string> = {
  bookworm: 'Debian 12 (bookworm)', trixie: 'Debian 13 (trixie)', forky: 'Debian 14 (forky)', sid: 'Debian unstable (sid)',
  jammy: 'Ubuntu 22.04 (jammy)', noble: 'Ubuntu 24.04 (noble)', plucky: 'Ubuntu 25.04 (plucky)', questing: 'Ubuntu 25.10 (questing)',
  resolute: 'Ubuntu 26.04 (resolute)',
};
export const distroWords = (codename: string): string => DISTROS[codename] ?? codename;

/** Desktops by Armbian's variant name: the name to show and the picture in resources/desktops (none: a plain card). */
export const DESKTOPS: Record<string, { name: string; picture?: string }> = {
  gnome: { name: 'GNOME', picture: 'gnome.webp' },
  'kde-plasma': { name: 'KDE Plasma', picture: 'kde-plasma.webp' },
  xfce: { name: 'Xfce' },
  cinnamon: { name: 'Cinnamon' },
  mate: { name: 'MATE' },
  'i3-wm': { name: 'i3' },
};
export const variantWords = (variant: string): string => DESKTOPS[variant]?.name ?? variant;

/** The kernels the app offers, the recommended one first: the newest mainline, the stable mainline, the board maker's. */
export const KERNEL_BRANCHES = ['edge', 'current', 'vendor'] as const;

/** The kernel the app recommends (the user's decision of 2026-12-27): mainline wherever Armbian has images with it, on every board; the maker's only where there is nothing else. */
export function recommendedBranch(all: ArmbianOffer[]): ArmbianBranch {
  const pool = simplePool(all);
  return KERNEL_BRANCHES.find((br) => pool.some((o) => o.branch === br)) ?? pool[0]?.branch ?? 'edge';
}

/**
 * Simple mode's choices: one card per desktop and one without a desktop, all on
 * one kernel branch, the recommended one unless `branch` names another.
 * The desktop Armbian promotes is the recommended one, on another branch than
 * the promoted image's too; each other desktop comes on the same distro when Armbian
 * builds it there.
 */
export function simpleOffers(all: ArmbianOffer[], branch: ArmbianBranch = recommendedBranch(all)): { desktops: ArmbianOffer[]; cli: ArmbianOffer | null; recommended: string | null } {
  const offers = simplePool(all), pool = offers.filter((o) => o.branch === branch);
  const elsewhere = offers.find((o) => o.desktop && o.promoted), alike = elsewhere ? pool.filter((o) => o.variant === elsewhere.variant) : [];
  const promotedDesktop = pool.find((o) => o.desktop && o.promoted) ?? alike.find((o) => o.distro === elsewhere!.distro) ?? alike[0] ?? null;
  const distro = promotedDesktop?.distro;
  const desktops: ArmbianOffer[] = [];
  for (const variant of [...new Set(pool.filter((o) => o.desktop).map((o) => o.variant))]) {
    const same = pool.filter((o) => o.desktop && o.variant === variant);
    desktops.push(same.find((o) => o.promoted) ?? same.find((o) => o.distro === distro) ?? same[0]);
  }
  // Armbian's promoted desktop first, then as the index orders them.
  desktops.sort((x, y) => Number(y.id === promotedDesktop?.id) - Number(x.id === promotedDesktop?.id));
  const minimal = pool.filter((o) => o.variant === 'minimal');
  const promotedMinimal = offers.find((o) => o.variant === 'minimal' && o.promoted);
  const cli = minimal.find((o) => o.promoted) ?? minimal.find((o) => o.distro === promotedMinimal?.distro) ?? minimal[0] ?? pool.find((o) => !o.desktop) ?? null;
  return { desktops, cli, recommended: desktops[0]?.id ?? cli?.id ?? null };
}

const GiB = 1024 ** 3;
/**
 * The smallest disk an image is written to: the image itself, and room to
 * grow into, since Armbian enlarges its root file system on the first boot.
 * A desktop gets 4 GiB more (updates and the first programs), a system
 * without one 1 GiB.
 */
export function minimumDiskBytes(imageBytes: number, desktop: boolean): number {
  return imageBytes + (desktop ? 4 : 1) * GiB;
}

/** The redirect's name in an offer: Distro_branch_variant, no path. */
export const OFFER_ID = /^[A-Z][a-z0-9]*_[a-z0-9-]+_[a-z0-9-]+$/;

export function armbianRedirect(board: ArmbianBoard, id: string, nightly = false): string {
  if (!OFFER_ID.test(id)) throw new Error(`Not an Armbian image name: ${id}`);
  return `https://dl.armbian.com/${nightly ? 'nightly/' : ''}${board.slug}/${id}`;
}

/**
 * The uncompressed size of an .xz file from its last bytes (the stream footer
 * and the index before it: each block's uncompressed size), or null when the
 * tail given does not hold the whole index. One stream; padding allowed.
 */
export function xzUncompressedSize(tail: Uint8Array): number | null {
  let end = tail.length;
  while (end >= 4 && tail[end - 1] === 0 && tail[end - 2] === 0 && tail[end - 3] === 0 && tail[end - 4] === 0) end -= 4;
  if (end < 12 || tail[end - 2] !== 0x59 || tail[end - 1] !== 0x5a) return null;
  const backward = ((tail[end - 8] | (tail[end - 7] << 8) | (tail[end - 6] << 16) | (tail[end - 5] << 24)) >>> 0) + 1;
  const indexStart = end - 12 - backward * 4;
  if (indexStart < 0 || tail[indexStart] !== 0) return null;
  let p = indexStart + 1;
  const vli = (): number => {
    let v = 0; let mul = 1;
    for (let i = 0; i < 9; i++) {
      const c = tail[p++];
      v += (c & 0x7f) * mul; mul *= 128;
      if (c < 0x80) return v;
    }
    throw new Error('bad xz index');
  };
  try {
    const records = vli();
    let total = 0;
    for (let i = 0; i < records; i++) { vli(); total += vli(); }
    return p <= end - 12 ? total : null;
  } catch { return null; }
}

// The redirect may lead to any mirror Armbian picks for the user's region
// (GitHub, mirror.twds.com.tw, Chinese university mirrors...). The host is
// not what makes the file trustworthy: the SHA-256 and the signature are.

export interface ArmbianFileName {
  file: string;
  /** "26.11.0-trunk.137" */
  version: string;
  /** "community" or "" for a stable release name. */
  channel: string;
  board: string;
  /** Debian or Ubuntu codename: "trixie". */
  distro: string;
  branch: string;
  /** Linux version: "6.1.172". */
  kernel: string;
  variant: string;
}

/** Armbian_community_26.11.0-trunk.137_Lckfb-taishanpi-3m_trixie_vendor_6.1.172_minimal.img.xz */
export function parseArmbianFileName(file: string): ArmbianFileName | null {
  const m = /^Armbian(?:_([a-z]+))?_(\d+\.\d+\.\d+(?:-[\w.]+)?)_([A-Za-z0-9-]+)_([a-z]+)_([a-z]+)_(\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?)_([\w-]+?)\.img\.xz$/.exec(file);
  if (!m) return null;
  return { file, channel: m[1] ?? '', version: m[2], board: m[3], distro: m[4], branch: m[5], kernel: m[6], variant: m[7] };
}

/**
 * Can another kernel be chosen in Armbian's setup at the first start? The step came to armbian/build's main branch on
 * 2026-12-14 (#11853, with #11854: one kernel for each image). trunk.171 of 2026-12-16 is the first community release
 * after it; the v26.11 branch of the 26.11.x releases does not have it. False for a version that is not known.
 */
export function hasKernelChoice(version: string | undefined): boolean {
  const m = /^(\d+)\.(\d+)\.\d+(?:-trunk\.(\d+))?$/.exec(version ?? '');
  if (!m) return false;
  const later = Number(m[1]) * 100 + Number(m[2]) - 2611;
  return later > 0 || (later === 0 && Number(m[3] ?? 0) >= 171);
}

/**
 * The name of a file the person has: Armbian's, unpacked or not, or of a build of one's own, which says
 * "Armbian-unofficial_". Null for any other name, which is no error.
 */
export function parseLocalArmbianName(file: string): ArmbianFileName | null {
  const m = /^Armbian(?:[-_]([a-z]+))?_(\d+\.\d+\.\d+(?:-[\w.]+?)?)_([A-Za-z0-9-]+)_([a-z]+)_([a-z]+)_(\d+\.\d+(?:\.\d+)?(?:-[\w.]+?)?)_([\w-]+?)\.img(?:\.xz)?$/i.exec(file);
  return m ? { file, channel: m[1] ?? '', version: m[2], board: m[3], distro: m[4].toLowerCase(), branch: m[5].toLowerCase(), kernel: m[6], variant: m[7] } : null;
}

/** How files name the boards; the TaishanPi 1M is "taishanpi" alone at Armbian. */
const NAMED: Record<BoardId, RegExp> = {
  tspi3m: /(taishanpi|tspi)[-_ ]?3m/i, tspi4m: /(taishanpi|tspi)[-_ ]?4m/i, tspi1m: /tspi[-_ ]?1m|taishanpi(?![-_ ]?[34]m)/i,
  cm5io: /cm5[-_ ]?io/i, rock4d: /rock[-_ ]?4d/i, opi5pro: /(orange[-_ ]?pi|opi)[-_ ]?5[-_ ]?pro/i,
};
/** The board a file name clearly names instead of this one: one of ours by its id, another by Armbian's name for it. Null when it names this one or none. */
export function otherBoardNamed(file: string, board: BoardId): BoardId | string | null {
  if (NAMED[board].test(file)) return null;
  const ours = (Object.keys(NAMED) as BoardId[]).find((id) => NAMED[id].test(file));
  return ours ?? parseLocalArmbianName(file)?.board ?? null;
}

/** "<sha256> <file name>" (sha256sum format, one line). */
export function parseShaLine(text: string): { sha256: string; file: string } | null {
  const m = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/im.exec(text.trim());
  return m ? { sha256: m[1].toLowerCase(), file: m[2] } : null;
}

/** Igor Pecovnik's public key, the primary key packet only (gpg --export-options export-minimal). */
export const ARMBIAN_SIGNING_KEY = {
  fingerprint: 'DF00FAF1C577104B50BF1D0093D6889F9F0E78D5',
  packet: 'mQINBFUG8p4BEADGlseGFmdjjfmoXtHpZxqgYHGweCnGZ05LiGgEVgbv5SrTsJsyO8H8RyBPxgbpKEY+JCV1IlYQPaE3Til1+kqmR4XNKbufjEuqAV4VJW3267tYRuJ308E70q7kpQSsEAWLVY+xV/l5stAupp4/wF5BPdAjW7gLuicPnqoKK0jcfrjuvd45WFhpjL1Sdd0PnILehz0to6R2H9MsW+VYYPFztdjBM/78UD8grMcCm/7Mz8ENRKCnTKrgj4bpWA0kPEHNBfaoQQUk5fCJYNMLvLMIGZcWeGOPo+yFnl4C6qTEgs0g7/0E56ycaQDJ+gBCH9YNa8j3eH/t1vMN0ERXiOQf6WXgRihOD1fcnZFmczQFT3GGhv3y+/cUpsUlmhhJ6tetiuXNuTfrl3M+99qUq5/8iiq292MCmn5s0BEOiyfQ2l2uZmjyDUO+4lL9o3MX0W5Xp1puE2p42b+w458aDKuuFvBzVMiU51Js6DZnahxu2s+NDztDgut7p+P60UBCbltXEB0ZIyWTAkKCwIlapZ9yDiHqXiNluTdBiFWGyU3xlb4fuQzwlwvmS3yz4Ak5GCdDpiLmJoHOKV6q85VaI4T3gixx4JwEfdincOGfepSWFmbEsDuVx5vbDV5Dwb3oAg80zp3W/uNyX7G41uIGDNzZL82p2XtgGzkjhEbKAnNavwARAQAB',
};
