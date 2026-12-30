// The Windows releases Maskrom Studio installs, by the build number in the
// image's XML (wim.ts), and what each one has that the RK3576 drivers need.
// One table, read by the image check (wim.ts checkEdition), the pages (which
// version, which notes, which targets), the main process (refuses a target
// the version cannot use) and the staging files (woa-stage.ini says the
// family, the driver package's list is picked by it).
//
// Facts behind the table:
// - KMDF: 1.31 is in Windows 10 2004 and the releases built on it (19041 to
//   19045 are one code base with enablement packages); 1.33 is in Windows 11
//   21H2 and later (Microsoft, KMDF version history).
// - WiFiCx: Windows 11 21H2 and later (1.0 on 21H2, 22H2 and 23H2); Windows
//   10 has none, so a WiFiCx Wi-Fi driver cannot run there.
// - Builds above 22631 are refused on RK3576: 24H2 (26100) and later need the
//   ARMv8.1 atomic instructions, which the RK3576's Cortex-A72 and Cortex-A53
//   lack; the builds between are previews. The RK3566 (TaishanPi 1M) has
//   Cortex-A55 cores (ARMv8.2), so 24H2 and 25H2 are taken there too
//   (ARMV81_VERSIONS, through windowsVersion's soc). So does the RK3588
//   (TaishanPi 4M, Cortex-A76 and A55), where Windows 11 23H2 (22631) is
//   the oldest build taken (MIN_BUILD_BY_SOC): its driver package has no
//   Windows 10 builds of the drivers it needs (Ethernet, Wi-Fi), and only
//   22631 and 26H2 (26300) have run on the board. 26H2 is taken there only: no RK3566 has run it.

// - The build in the image's XML is that of the code base, not of the release:
//   an enablement package inside the image makes 23H2 out of 22621, 20H2 to
//   22H2 out of 19041, 25H2 and 26H2 out of 26100 (releaseOfImage). Read from
//   Microsoft's own media: the 23H2 ARM64 ISO says 22621.2428, the Windows 10
//   22H2 one 19041.2006, and the registry of the Windows inside says 22631
//   and 19045, before its first start already.

import { windowsOnNvme, type WindowsTarget, type WoaBoard } from '../woa/boards';

/** The SoC of a board, as boards.ts names it. */
export type Soc = WoaBoard['soc'];

/** The SoCs whose cores have the ARMv8.1 atomics Windows 11 24H2 and later need. */
export const ARMV81_SOCS: readonly Soc[] = ['RK3566', 'RK3588'];

/** The oldest build taken on a SoC, where it is not OLDEST_BUILD. */
export const MIN_BUILD_BY_SOC: Partial<Record<Soc, number>> = { RK3588: 22631 };

/** The oldest build this app installs on this SoC. */
export function minBuild(soc: Soc = 'RK3576'): number {
  return MIN_BUILD_BY_SOC[soc] ?? OLDEST_BUILD;
}

export type WindowsFamily = 'win10' | 'win11';

export interface WindowsVersion {
  build: number;
  family: WindowsFamily;
  /** As Microsoft names it: "22H2", "2004". */
  release: string;
  /** "Windows 10 22H2". */
  name: string;
  /** The KMDF the release has; a driver built for a newer one does not load. */
  kmdf: '1.31' | '1.33';
  /** The WiFiCx it has, or null (Windows 10). */
  wificx: string | null;
  /** tested: run on these boards with the current drivers; less: accepted, run less. */
  tested: 'tested' | 'less';
}

const v = (build: number, family: WindowsFamily, release: string, tested: WindowsVersion['tested']): WindowsVersion => ({
  build, family, release, name: `Windows ${family === 'win10' ? 10 : 11} ${release}`,
  kmdf: family === 'win10' ? '1.31' : '1.33', wificx: family === 'win10' ? null : '1.0', tested,
});

/** Every build this app installs, oldest first. */
export const WINDOWS_VERSIONS: WindowsVersion[] = [
  v(19041, 'win10', '2004', 'tested'),
  v(19042, 'win10', '20H2', 'tested'),
  v(19043, 'win10', '21H1', 'tested'),
  v(19044, 'win10', '21H2', 'tested'),
  v(19045, 'win10', '22H2', 'tested'),
  v(22000, 'win11', '21H2', 'less'),
  v(22621, 'win11', '22H2', 'tested'),
  v(22631, 'win11', '23H2', 'tested'),
];

/**
 * The releases that need ARMv8.1 (24H2, 25H2): installed only on a SoC in
 * ARMV81_SOCS, and run less than 23H2 there (no board has run them yet).
 */
export const ARMV81_VERSIONS: WindowsVersion[] = [
  v(26100, 'win11', '24H2', 'less'),
  v(26200, 'win11', '25H2', 'less'),
];

/** 26H2, what Microsoft's own ARM64 page offers now, on the SoC it has run on. */
const W26H2 = v(26300, 'win11', '26H2', 'tested');
const NEWER_BY_SOC: Partial<Record<Soc, WindowsVersion[]>> = { RK3588: [W26H2] };
const armv81Versions = (soc: Soc): WindowsVersion[] => (ARMV81_SOCS.includes(soc) ? [...ARMV81_VERSIONS, ...(NEWER_BY_SOC[soc] ?? [])] : []);

/** What to use instead of a build that is not taken on this SoC, for the page and the log ("23H2 (22631), 24H2 (26100)"). */
export function acceptedWin11(soc: Soc): string {
  return [...WINDOWS_VERSIONS.filter((x) => x.build === NEWEST_BUILD), ...armv81Versions(soc)].map((x) => `${x.release} (${x.build})`).join(', ');
}

export const OLDEST_BUILD = 19041;
/** The newest build installed on RK3576. */
export const NEWEST_BUILD = 22631;

/**
 * The release a build is, or null when this app does not install it on this
 * SoC (default RK3576). 24H2 and later only on a SoC with ARMv8.1.
 */
export function windowsVersion(build: number | null | undefined, soc: Soc = 'RK3576'): WindowsVersion | null {
  if (typeof build === 'number' && build < minBuild(soc)) return null;
  return WINDOWS_VERSIONS.find((x) => x.build === build)
    ?? armv81Versions(soc).find((x) => x.build === build) ?? null;
}

/** The code bases that carry several releases, told apart by their enablement packages. */
const ENABLED: Record<number, Record<string, number>> = {
  19041: { '20H2': 19042, '21H1': 19043, '21H2': 19044, '22H2': 19045 },
  22621: { '23H2': 22631 },
  26100: {},
};
export const sharesBase = (build: number | null): boolean => build !== null && Object.hasOwn(ENABLED, build);

/**
 * The build an image is once installed. `packages`: the names in its
 * \Windows\servicing\Packages (wim-files.ts), or null when they could not
 * be read. The package named "...Enablement-Package" is what counts; the
 * "...Enablement-Payload-Package" beside it is in every image of the base,
 * and the number behind the build (22621.2428) is high in an updated 22H2
 * too. `sure` is false when nothing tells the releases apart.
 */
export function releaseOfImage(build: number | null, packages: string[] | null): { build: number | null; sure: boolean } {
  if (build === null || !sharesBase(build)) return { build, sure: true };
  const own = (packages ?? []).filter((n) => n.includes(`~10.0.${build}.`));
  const mums = own.filter((n) => /\.mum$/i.test(n)), cats = own.filter((n) => /\.cat$/i.test(n));
  if (!mums.length) return { build, sure: false };
  const known = (n: string): number | null => {
    const h = /^Microsoft-Windows-(\d\dH\d)Enablement-Package~/i.exec(n);
    const g = /^Microsoft-Windows-Ge-Client-Server-(\d{5})-Version-Enablement-Package~/i.exec(n);
    return h ? ENABLED[build][h[1].toUpperCase()] ?? null : g && build === 26100 ? Number(g[1]) : null;
  };
  const found = mums.map(known).filter((x) => x !== null);
  if (found.length) return { build: Math.max(...found), sure: true };
  // An enablement package of another name, or one whose .mum is gone: it says something, but not what.
  return { build, sure: ![...mums, ...cats].some((n) => /Enablement-Package~/i.test(n)) };
}

/** The oldest and newest release an image of this base can be, for a label. */
export const UNSURE_RELEASES: Record<number, [string, string]> = { 19041: ['2004', '22H2'], 22621: ['22H2', '23H2'], 26100: ['24H2', '26H2'] };

/** The newest build installed on this SoC; null when there is no limit (a SoC with ARMv8.1). */
export function maxBuild(soc: Soc): number | null {
  return ARMV81_SOCS.includes(soc) ? null : NEWEST_BUILD;
}

/** "Windows 10 22H2 (19045)". */
export function versionLabel(x: WindowsVersion): string {
  return `${x.name} (${x.build})`;
}

/** The same for any build this app knows by name, on whatever SoC: "Windows 11 24H2 (26100)", else "Windows build 27000". */
export function releaseLabel(build: number): string {
  const x = [...WINDOWS_VERSIONS, ...ARMV81_VERSIONS, W26H2].find((y) => y.build === build);
  return x ? versionLabel(x) : `Windows build ${build}`;
}

/** Which driver list a build takes: Windows 10 below 22000, as the driver package's install.cmd decides. */
export function familyOfBuild(build: number): WindowsFamily {
  return build < 22000 ? 'win10' : 'win11';
}

/**
 * What Windows 10 can use on these boards. Microsoft's stornvme faults on
 * this SoC under Windows 10; woa-rk3576 0.6.0 has rk3xnvme for NVMe and
 * bcmwlwdi for Wi-Fi.
 */
export const WIN10_DRIVERS = { wifi: true };

/**
 * What to say about this version on a board with these targets (message
 * keys, in order): how Windows 10 starts from NVMe, the drivers it still
 * waits for, and that 23H2 is recommended over 24H2 and 25H2. On the RK3588 it is
 * the other way round: its USB 2.0 driver and Task Manager's NPU graph need 24H2.
 */
export function versionNotes(x: WindowsVersion | null, targets: WindowsTarget[], soc?: Soc): string[] {
  if (!x) return [];
  const out: string[] = [];
  if (x.family === 'win10') {
    if (targets.some(windowsOnNvme)) out.push('ver.note.nvme');
    if (!WIN10_DRIVERS.wifi) out.push('ver.note.wifi');
  }
  if (soc === 'RK3588') return x.build < 26100 ? [...out, 'ver.note.rk3588'] : out;
  // 24H2 and later (only on a SoC with ARMv8.1) have their own note. By the build: the page has a copy from the main process.
  if ([...ARMV81_VERSIONS, W26H2].some((y) => y.build === x.build)) out.push('ver.note.armv81');
  return out;
}

/**
 * The version as woa-stage.ini and host-build.ini carry it, for the scripts
 * on the board and in WinPE: windows_family (win10 or win11), windows_name
 * ("Windows 10 22H2"), windows_kmdf, windows_wificx ("none" on Windows 10).
 * A build this table does not know (never staged: the image check refuses
 * it) still gets its family from the build number.
 */
export function versionIni(build: number): Record<string, string> {
  const x = windowsVersion(build) ?? [...ARMV81_VERSIONS, W26H2].find((y) => y.build === build) ?? null;
  const family = x?.family ?? familyOfBuild(build);
  return {
    windows_family: family,
    windows_name: x?.name ?? `build ${build}`,
    windows_kmdf: x?.kmdf ?? (family === 'win10' ? '1.31' : '1.33'),
    windows_wificx: x ? (x.wificx ?? 'none') : family === 'win10' ? 'none' : '1.0',
  };
}

/** Microsoft's English names of the editions an ARM64 image can have, by the image's EDITIONID; "N" ones are made from them. */
const EDITION_NAMES: Record<string, string> = {
  core: 'Home', coresinglelanguage: 'Home Single Language', corecountryspecific: 'Home China', professional: 'Pro', professionaleducation: 'Pro Education', professionalworkstation: 'Pro for Workstations',
  education: 'Education', enterprise: 'Enterprise', enterpriseg: 'Enterprise G', enterprises: 'Enterprise LTSC', iotenterprise: 'IoT Enterprise', iotenterprises: 'IoT Enterprise LTSC', serverrdsh: 'Enterprise multi-session', cloudedition: 'SE', ppipro: 'Team',
};

/**
 * The edition's name for the install script: the console of WinPE shows nothing but plain letters, and an image in
 * another language calls its editions by its own words ("Windows 11 \u4e13\u4e1a\u7248"). The page shows the image's own name.
 */
export function scriptEdition(e: { name: string; editionId?: string; build: number | null }): string {
  if (/^[\x20-\x7e]+$/.test(e.name)) return e.name;
  const id = (e.editionId ?? '').replace(/[^A-Za-z0-9]/g, ''), low = id.toLowerCase();
  const name = EDITION_NAMES[low] ?? (low.endsWith('n') && EDITION_NAMES[low.slice(0, -1)] ? `${EDITION_NAMES[low.slice(0, -1)]} N` : id);
  return `Windows ${e.build !== null && e.build < 22000 ? '10' : '11'}${name ? ` ${name}` : ''}`;
}
