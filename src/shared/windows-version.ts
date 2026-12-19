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
//   22631 and 26300 have run on the board.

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

export const OLDEST_BUILD = 19041;
/** The newest build installed on RK3576. */
export const NEWEST_BUILD = 22631;

/**
 * The release a build is, or null when this app does not install it on this
 * SoC (default RK3576). 24H2 and 25H2 only on a SoC with ARMv8.1.
 */
export function windowsVersion(build: number | null | undefined, soc: Soc = 'RK3576'): WindowsVersion | null {
  if (typeof build === 'number' && build < minBuild(soc)) return null;
  return WINDOWS_VERSIONS.find((x) => x.build === build)
    ?? (ARMV81_SOCS.includes(soc) ? ARMV81_VERSIONS.find((x) => x.build === build) ?? null : null);
}

/** The newest build installed on this SoC; null when there is no limit (a SoC with ARMv8.1). */
export function maxBuild(soc: Soc): number | null {
  return ARMV81_SOCS.includes(soc) ? null : NEWEST_BUILD;
}

/** "Windows 10 22H2 (19045)". */
export function versionLabel(x: WindowsVersion): string {
  return `${x.name} (${x.build})`;
}

/** Which driver list a build takes: Windows 10 below 22000, as the driver package's install.cmd decides. */
export function familyOfBuild(build: number): WindowsFamily {
  return build < 22000 ? 'win10' : 'win11';
}

/**
 * What Windows 10 can use on these boards. Microsoft's stornvme faults on
 * this SoC under Windows 10; woa-rk3576 0.6.0 has rk3xnvme for it and
 * bcmwlwdi for Wi-Fi. Wi-Fi ran on the TaishanPi 3M and CM5-IO; NVMe ran as
 * a data drive only, so Windows 10 starting from an NVMe drive is not
 * board-tested: Simple mode never offers it, Advanced mode offers it with a
 * warning (UNTESTED_WIN10_NVME).
 */
export const WIN10_DRIVERS = { nvme: false, wifi: true };

/** The name an untested choice is recorded under (SetupOptions.untested, woa-stage.ini untested=). */
export const UNTESTED_WIN10_NVME = 'win10-nvme';

/** The untested choice this Windows on this target is, or null when it is board-tested. */
export function targetUntested(x: WindowsVersion | null, target: WindowsTarget): typeof UNTESTED_WIN10_NVME | null {
  return x?.family === 'win10' && windowsOnNvme(target) && !WIN10_DRIVERS.nvme ? UNTESTED_WIN10_NVME : null;
}

/**
 * Why this Windows cannot go onto this target, as a message key, or null.
 * Only Windows 10 on an NVMe drive, and only until it is accepted as
 * untested (`accepted` holds UNTESTED_WIN10_NVME: Advanced mode).
 */
export function targetProblem(x: WindowsVersion | null, target: WindowsTarget, accepted: readonly string[] = []): 'ver.nvme.blocked' | null {
  const u = targetUntested(x, target);
  return u && !accepted.includes(u) ? 'ver.nvme.blocked' : null;
}

/**
 * What to say about this version on a board with these targets (message
 * keys, in order): the drivers Windows 10 still waits for, that 21H2
 * has run less on these boards than 22H2 and 23H2, and that 24H2 and 25H2
 * have not run on a board yet.
 */
export function versionNotes(x: WindowsVersion | null, targets: WindowsTarget[]): string[] {
  if (!x) return [];
  const out: string[] = [];
  if (x.family === 'win10') {
    if (targets.some(windowsOnNvme) && !WIN10_DRIVERS.nvme) out.push('ver.note.nvme');
    if (!WIN10_DRIVERS.wifi) out.push('ver.note.wifi');
  }
  // 24H2 and 25H2 (only on a SoC with ARMv8.1) have their own note: they have not run on a board yet.
  if (x.tested === 'less') out.push(ARMV81_VERSIONS.includes(x) ? 'ver.note.armv81' : 'ver.note.less');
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
  const x = windowsVersion(build) ?? ARMV81_VERSIONS.find((y) => y.build === build) ?? null;
  const family = x?.family ?? familyOfBuild(build);
  return {
    windows_family: family,
    windows_name: x?.name ?? `build ${build}`,
    windows_kmdf: x?.kmdf ?? (family === 'win10' ? '1.31' : '1.33'),
    windows_wificx: x ? (x.wificx ?? 'none') : family === 'win10' ? 'none' : '1.0',
  };
}
