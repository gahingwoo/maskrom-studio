// Where to get Windows for ARM64 (Windows 11 23H2, Windows 10 22H2): the list in windows-sources.json,
// typed. The imager never ships, mirrors or downloads Windows; these are
// links the user follows, and the app opens no other URLs of these sites.
import data from './windows-sources.json';
import type { Lang } from './i18n';
import type { Soc } from './windows-version';

export interface WindowsSource {
  id: string;
  /** false: the page offers no image that runs on RK3576; shown so it is not mistaken for one. */
  fits: boolean;
  /** The SoCs that take what a page with fits: false offers (24H2 and later, shared/windows-version.ts). */
  alsoFor?: string[];
  /** The SoCs that do not take what it offers though the RK3576 does (Windows 10 on the RK3588). */
  notFor?: string[];
  /** A short label such as "recommended", or null. */
  recommended: Record<Lang, string> | null;
  url: string;
  /** When the page was last checked (YYYY-MM-DD). */
  fetched: string;
  title: Record<Lang, string>;
  text: Record<Lang, string>;
  /** What the page is for a board that needs 24H2 or later (WoaBoard.minBuild). */
  newer?: Pick<WindowsSource, 'url' | 'title' | 'text'>;
}

export const WINDOWS_SOURCES: WindowsSource[] = data.sources;

/** Whether the page offers an image that runs on this SoC (default RK3576). */
export function sourceFits(src: WindowsSource, soc: Soc = 'RK3576'): boolean {
  return src.fits ? !src.notFor?.includes(soc) : !!src.alsoFor?.includes(soc);
}

/** The pages for a board, each with what to take there; `all`: also those that have nothing for it. */
export function sourcesFor(b: { soc: Soc; minBuild?: number } | null, all = false): WindowsSource[] {
  const newer = (b?.minBuild ?? 0) >= 26100;
  return WINDOWS_SOURCES.filter((s) => all || sourceFits(s, b?.soc)).map((s) => (newer && s.newer ? { ...s, ...s.newer } : s));
}

/** Whether a link is one of the listed sources (the main process opens these in the browser). */
export function isWindowsSourceUrl(url: string): boolean {
  return WINDOWS_SOURCES.some((s) => s.url === url || s.newer?.url === url);
}

