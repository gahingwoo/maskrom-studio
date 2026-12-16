// Where to get Windows for ARM64 (Windows 11 23H2, Windows 10 22H2): the list in windows-sources.json,
// typed. The imager never ships, mirrors or downloads Windows; these are
// links the user follows, and the app opens no other URLs of these sites.
import data from './windows-sources.json';
import type { Lang } from './i18n';
import { ARMV81_SOCS, type Soc } from './windows-version';

export interface WindowsSource {
  id: string;
  /** false: the page offers no image that runs on RK3576; shown so it is not mistaken for one. */
  fits: boolean;
  /** true: its images (24H2 and later) run on a SoC with ARMv8.1 (shared/windows-version.ts ARMV81_SOCS), the RK3566. */
  fitsArmv81?: boolean;
  /** A short label such as "recommended", or null. */
  recommended: Record<Lang, string> | null;
  url: string;
  /** When the page was last checked (YYYY-MM-DD). */
  fetched: string;
  title: Record<Lang, string>;
  text: Record<Lang, string>;
}

export const WINDOWS_SOURCES: WindowsSource[] = data.sources;

/** Whether the page offers an image that runs on this SoC (default RK3576). */
export function sourceFits(src: WindowsSource, soc: Soc = 'RK3576'): boolean {
  return src.fits || (!!src.fitsArmv81 && ARMV81_SOCS.includes(soc));
}

/** Whether a link is one of the listed sources (the main process opens these in the browser). */
export function isWindowsSourceUrl(url: string): boolean {
  return WINDOWS_SOURCES.some((s) => s.url === url);
}

