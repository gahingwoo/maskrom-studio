// Which woa-rk3576 release's RK3576 driver package a Windows install uses.
// Firmware and WinPE follow the release tier (channel.ts); the driver
// package can come from any woa-rk3576 release that has one, so a Windows
// 10 image can get a package built for Windows 10 while the WinPE stays on
// Stable.
//
// Whether a release's package is for Windows 10 is read from the release
// itself: tools/rk3576-drivers/drivers.tsv at the release's tag (the ci
// release: its commit), the table its package is built from. Its os column
// gives build ranges (win10, win11, N-, N-M, :<dir>). A package is for a
// Windows 10 build on a board when a row for that board is limited to a
// range covering the build (dwc_eqos10 "win10:dwc_eqos", rk3xnvme
// "19041-21999"): the drivers made for Windows 10. Without one (0.5.0 has no
// os column at all) it was only built and run on Windows 11.

import { CI_TAG, type Channel } from './channel';
import { compareVersions } from './update';

export type Win10Support = 'yes' | 'no' | 'unknown';

/** A woa-rk3576 release with a driver package, as the page lists it. */
export interface DriverRelease {
  tag: string;
  /** "0.5.0", or "CI build 6830eaf". */
  label: string;
  kind: Channel;
  /** The commit a CI release was built from. */
  commit: string | null;
  /** YYYY-MM-DD: a CI release's build date, else when it was published. */
  date: string | null;
  file: string;
  size: number;
  /** The table's rows limited to some builds (driverRanges), or null when the table could not be read. */
  ranges: DriverRange[] | null;
  /** The table's optional rows (optionalRows), or null when the table could not be read or this is not known. */
  optional?: DriverOptional[] | null;
  /** The boards its package has drivers for (tableBoards), or null when the table could not be read or this is not known. */
  boards?: string[] | null;
}

/**
 * The boards "all" names in drivers.tsv: the RK3576 boards (woa-rockchip assemble.py ALL_BOARDS). The
 * TaishanPi 1M (RK3566) takes a driver only where its row names it.
 */
export const TABLE_ALL_BOARDS: readonly string[] = ['tspi3m', 'cm5io', 'rock4d'];

/** A board column of drivers.tsv names this board, itself or through "all". */
export function namesBoard(boards: readonly string[], board: string): boolean {
  return boards.includes(board) || (boards.includes('all') && TABLE_ALL_BOARDS.includes(board));
}

/** The boards a table installs drivers on by default: those of its eMMC driver (dwcsdhc), which every board needs. */
export function tableBoards(rows: DriverRow[] | null): string[] | null {
  const r = rows?.find((x) => x.dir === 'dwcsdhc');
  return r ? r.boards : null;
}

/**
 * The releases whose package can be installed on this board: those whose table names it,
 * and those whose table could not be read (the install checks the package itself). No board: all of them. `from`: the board whose rows this one takes
 * when the package does not name it (boards.ts driversFrom); for a chip ("rk3588") its start drivers are listed as "rk3588-base".
 */
export function releasesForBoard(list: DriverRelease[], board: string | null | undefined, from?: string): DriverRelease[] {
  if (!board) return list;
  return list.filter((r) => !r.boards || namesBoard(r.boards, board) || (!!from && (namesBoard(r.boards, from) || r.boards.includes(`${from}-base`))));
}

/** A row of drivers.tsv installed only when asked for: on these boards, for these builds. */
export interface DriverOptional { dir: string; what: string; boards: string[]; builds: [number, number] }

/** The rows with an optional column, what the setup page offers in Advanced mode. */
export function optionalRows(rows: DriverRow[] | null): DriverOptional[] | null {
  if (!rows) return null;
  return rows.filter((r) => r.optional?.length).map((r) => ({ dir: r.dir, what: r.what ?? r.dir, boards: r.optional!, builds: r.builds }));
}

/**
 * The optional drivers a release offers for this board and Windows build
 * ("all" naming it included): installed on that board only when asked for.
 */
export function optionalFor(r: Pick<DriverRelease, 'optional'> | null, board: string | null | undefined, build?: number | null): DriverOptional[] {
  if (!r?.optional || !board) return [];
  const b = build ?? 22631;
  return r.optional.filter((x) => namesBoard(x.boards, board) && x.builds[0] <= b && b <= x.builds[1]);
}

/** A row of drivers.tsv that is for some builds only: the boards it is installed on by default ("all" for every board) and the builds. */
export interface DriverRange { boards: string[]; builds: [number, number] }

/** The highest build the table's "all" and "N-" mean. */
export const BUILD_MAX = 99999;
const WIN11_FIRST = 22000;

/** (first, last, stands in for) of an os token of drivers.tsv, or null when it is not one (woa-rk3576 assemble.py os_range). */
export function osRange(tok: string): { builds: [number, number]; of: string | null } | null {
  const i = tok.indexOf(':');
  const base = i < 0 ? tok : tok.slice(0, i);
  const of = i < 0 ? null : tok.slice(i + 1) || null;
  if (base === 'all') return { builds: [0, BUILD_MAX], of };
  if (base === 'win10') return { builds: [0, WIN11_FIRST - 1], of };
  if (base === 'win11') return { builds: [WIN11_FIRST, BUILD_MAX], of };
  const m = /^(\d+)-(\d*)$/.exec(base);
  if (!m) return null;
  const lo = Number(m[1]), hi = m[2] ? Number(m[2]) : BUILD_MAX;
  return lo <= hi ? { builds: [lo, hi], of } : null;
}

export interface DriverRow {
  dir: string; boards: string[]; os: string | null; builds: [number, number]; of: string | null;
  /** The boards it is installed on only when asked for (the optional column). */
  optional?: string[];
  /** The what column. */
  what?: string;
}

/** The rows of a drivers.tsv, or null when the text is not one. */
export function parseDriverTable(text: string): DriverRow[] | null {
  const rows: DriverRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const s = raw.trim();
    if (!s || s.startsWith('#')) continue;
    const parts = s.split(/\s+/);
    if (parts.length < 5) return null;
    const [dir, dflt, opt, , first, ...rest] = parts;
    const boards = dflt === '-' ? [] : dflt.split(',');
    const optional = opt === '-' ? [] : opt.split(',');
    const r = rest.length ? osRange(first) : null;
    const what = (r ? rest : [first, ...rest]).join(' ');
    rows.push(r ? { dir, boards, os: first, ...r, optional, what } : { dir, boards, os: null, builds: [0, BUILD_MAX], of: null, optional, what });
  }
  return rows.some((r) => r.dir === 'dwcsdhc') ? rows : null;
}

/** The rows limited to some builds, what win10Support reads; null when the table could not be read. */
export function driverRanges(rows: DriverRow[] | null): DriverRange[] | null {
  if (!rows) return null;
  return rows.filter((r) => r.builds[0] !== 0 || r.builds[1] !== BUILD_MAX).map((r) => ({ boards: r.boards, builds: r.builds }));
}

/** The Windows 10 build the lists are for when no image is chosen yet (woa-rk3576 assemble.py WIN10_BUILD). */
export const WIN10_REFERENCE = 19045;

/**
 * Whether the release's package has drivers made for this Windows 10 build
 * on this board (see the top of this file). No board: on any board.
 */
export function win10Support(r: Pick<DriverRelease, 'ranges'>, build: number, board?: string | null): Win10Support {
  if (!r.ranges) return 'unknown';
  return r.ranges.some((x) => (!board || namesBoard(x.boards, board)) && x.builds[0] <= build && build <= x.builds[1] && x.builds[1] < WIN11_FIRST)
    ? 'yes' : 'no';
}

/** Newest first: the CI build, then by version. */
export function sortDriverReleases(list: DriverRelease[]): DriverRelease[] {
  return [...list].sort((a, b) => (a.tag === CI_TAG ? -1 : b.tag === CI_TAG ? 1 : compareVersions(b.tag.replace(/^v/, ''), a.tag.replace(/^v/, ''))));
}

export interface DriverChoice {
  /** The release whose package is installed; null: the WinPE image's own drivers (a WinPE release without a package). */
  tag: string | null;
  /**
   * channel: what the tier gives (the WinPE release's package);
   * win10: the tier's package is not for Windows 10, a newer one that is was chosen;
   * win10-none: no listed release has a Windows 10 package, the tier's is kept;
   * win10-unknown: whether the tier's is for Windows 10 could not be read, it is kept.
   */
  why: 'channel' | 'win10' | 'win10-none' | 'win10-unknown';
}

/**
 * The package to preselect: the WinPE release's (what the tier gives), except
 * for a Windows 10 image (build below 22000) when that one is not for Windows
 * 10. Then the newest stable release whose package is, else the newest
 * pre-release, else the CI build.
 */
export function defaultDriverRelease(list: DriverRelease[], winpeTag: string | null, build: number | null | undefined, board?: string | null): DriverChoice {
  const base = list.find((r) => r.tag === winpeTag) ?? null;
  const tag = base?.tag ?? null;
  if (!build || build >= WIN11_FIRST) return { tag, why: 'channel' };
  const ok = (r: DriverRelease) => win10Support(r, build, board);
  if (base && ok(base) === 'yes') return { tag, why: 'channel' };
  const sorted = sortDriverReleases(list);
  const order = [...sorted.filter((r) => r.kind === 'stable'), ...sorted.filter((r) => r.kind === 'prerelease'), ...sorted.filter((r) => r.kind === 'ci')];
  const safe = order.find((r) => ok(r) === 'yes');
  if (safe) return { tag: safe.tag, why: 'win10' };
  return { tag, why: !base || ok(base) === 'unknown' ? 'win10-unknown' : 'win10-none' };
}

/** What to say about the chosen package for this image: nothing, a warning (not for Windows 10) or a note (not known). */
export function win10Notice(chosen: DriverRelease | null, build: number | null | undefined, board?: string | null): 'warn' | 'unknown' | null {
  if (!build || build >= WIN11_FIRST) return null;
  if (!chosen) return 'unknown';
  const s = win10Support(chosen, build, board);
  return s === 'yes' ? null : s === 'no' ? 'warn' : 'unknown';
}
