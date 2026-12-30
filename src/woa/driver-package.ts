// The RK3576 Windows driver package (woa-rk3576 tools/rk3576-drivers): every
// Windows driver for the boards in one zip, rk3576-drivers-arm64*.zip on the
// woa-rk3576 release, with a manifest that says which driver goes onto which
// board. The app downloads it with the WinPE image (checked against the
// release's SHA-256 like every other asset), takes the chosen board's
// default list out of it, checks each file against the package's own
// SHA256SUMS.txt, and stages the drivers as rk3576-drivers/<dir>/... for
// DISM. Optional entries (not default on that board) are installed only when
// asked for by name (Advanced mode, SelectOptions.optional).
//
// A release without the package (0.1.1 and older) installs the drivers the
// WinPE image carries instead (woa-drivers and woa-audio), as before.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { woaBoard, type BoardId } from './boards';
import { WIFI_CHIP } from './driver-firmware';
import { readInf } from './inf';

/**
 * The package's asset name on a woa-rockchip release: rk3576-* up to 0.8.0,
 * rockchip-* after it (one package for the RK3576, RK3566 and RK3588). A
 * release may carry the same zip under both names.
 */
export const DRIVERS_ASSET = /^(rockchip|rk3576)-drivers-arm64.*\.zip$/;
/** Where the board's drivers go on the staging volume (and in the PC build's folder). */
export const DRIVERS_STAGE_DIR = 'rk3576-drivers';
/** The drivers every Windows on these boards boots with: a package without them is refused. */
export const REQUIRED_DRIVERS = ['dwcsdhc', 'dwcmshc'] as const;

/** The required drivers of a board: on the RK3588 (TaishanPi 4M, Orange Pi 5 Pro) the SD card is worproject's RK3588 dwcmshc build. */
export function requiredDrivers(board: BoardId): readonly string[] {
  return woaBoard(board)?.soc === 'RK3588' ? ['dwcsdhc', 'wp-dwcmshc'] : REQUIRED_DRIVERS;
}

export interface PackageDriver {
  dir: string;
  what: string;
  from: string;
  default: string[];
  optional: string[];
  /** Chips ("rk3588") whose boards need it to start at all: installed on the boards that take those rows (WoaBoard.driversFrom). */
  base?: string[];
  /**
   * Which Windows it is for, as woa-rk3576 drivers.tsv's os column says it:
   * "all", "win10" (below 22000), "win11", "N-" or "N-M" (builds), each
   * optionally ":<dir>" (the build of <dir> for those builds).
   */
  os: string;
  /** The builds it is for, lowest and highest; filled in from os when the package leaves it out. */
  builds: [number, number];
  infs: string[];
}

export interface DriverManifest {
  format: number;
  version: string;
  boards: string[];
  sources: Record<string, string>;
  drivers: PackageDriver[];
}

const SAFE_DIR = /^[A-Za-z0-9._-]+$/;

export function parseManifest(text: string): DriverManifest {
  let m: unknown;
  try { m = JSON.parse(text); } catch { throw new Error('The driver package\'s manifest.json is not JSON.'); }
  const o = m as Partial<DriverManifest>;
  if (!o || o.format !== 1) throw new Error('The driver package has a manifest format this version does not read. Update Maskrom Studio.');
  if (typeof o.version !== 'string' || !Array.isArray(o.drivers)) throw new Error('The driver package\'s manifest.json has no version or no driver list.');
  const strs = (x: unknown) => Array.isArray(x) && x.every((y) => typeof y === 'string');
  const seen = new Set<string>();
  for (const d of o.drivers) {
    if (!d || typeof d.dir !== 'string' || !SAFE_DIR.test(d.dir) || d.dir === '.' || d.dir === '..' || !strs(d.default) || !strs(d.optional)) {
      throw new Error('The driver package\'s manifest.json has an entry this version cannot read.');
    }
    if (seen.has(d.dir)) throw new Error(`The driver package names ${d.dir} twice.`);
    seen.add(d.dir);
    if (typeof d.what !== 'string') d.what = d.dir;
    if (!strs(d.infs)) d.infs = [];
    if (!strs(d.base)) d.base = [];
    // Packages before the os column are for every Windows (they were built and tested on Windows 11).
    if (d.os === undefined) d.os = 'all';
    const builds = buildRange(d as { os?: unknown; builds?: unknown });
    if (!builds) throw new Error(`The driver package says ${d.dir} is for "${String(d.os)}", which this version does not know. Update Maskrom Studio.`);
    d.builds = builds;
  }
  return { format: 1, version: o.version, boards: strs(o.boards) ? o.boards! : [], sources: o.sources && typeof o.sources === 'object' ? o.sources : {}, drivers: o.drivers };
}

/**
 * The drivers the package installs on this board by default, in the
 * manifest's order, for the Windows build (as the package's install.cmd
 * picks: Windows 10 below 22000). No build: the Windows 11 list.
 */
export function boardDrivers(m: DriverManifest, board: BoardId, build?: number): PackageDriver[] {
  const b = build ?? WIN11_REFERENCE;
  const { row, dirs } = packageRow(m, board);
  return m.drivers.filter((d) => (d.default.includes(row) || !!d.base?.includes(row)) && (!dirs || dirs.includes(d.dir)) && d.builds[0] <= b && b <= d.builds[1]);
}

/**
 * The board whose rows of the package this board takes: its own, or, when the package does not name it
 * but names the board of WoaBoard.driversFrom, that one's rows for the folders listed there.
 */
export function packageRow(m: Pick<DriverManifest, 'boards'>, board: BoardId): { row: string; dirs: string[] | null } {
  const from = woaBoard(board)?.driversFrom;
  return from && !m.boards.includes(board) && m.boards.includes(from.board) ? { row: from.board, dirs: from.dirs ?? null } : { row: board, dirs: null };
}

/** No build known: pick as for Windows 11 23H2, the newest build installed. */
const WIN11_REFERENCE = 22631;
const BUILD_MAX = 99999;
const NAMED: Record<string, [number, number]> = { all: [0, BUILD_MAX], win10: [0, 21999], win11: [22000, BUILD_MAX] };

/**
 * The builds an entry is for: the package's own "builds" pair when it has
 * one (woa-rk3576 packages since the os column took ranges), else read from
 * the os text ("all", "win10", "win11", "N-", "N-M", each with an optional
 * ":<dir>"). Null when neither can be read.
 */
export function buildRange(d: { os?: unknown; builds?: unknown }): [number, number] | null {
  const b = d.builds;
  if (Array.isArray(b) && b.length === 2 && b.every((x) => Number.isInteger(x) && x >= 0) && b[0] <= b[1]) return [b[0], b[1]];
  if (typeof d.os !== 'string') return null;
  const base = d.os.split(':')[0];
  if (NAMED[base]) return NAMED[base];
  const x = /^(\d+)-(\d*)$/.exec(base);
  if (!x) return null;
  const lo = Number(x[1]);
  const hi = x[2] ? Number(x[2]) : BUILD_MAX;
  return lo <= hi ? [lo, hi] : null;
}

/**
 * The optional entries of the package for this board and Windows build:
 * not installed by default because they have not run on that board.
 */
export function optionalDrivers(m: DriverManifest, board: BoardId, build?: number): PackageDriver[] {
  const b = build ?? WIN11_REFERENCE;
  return m.drivers.filter((d) => d.optional.includes(board) && !d.default.includes(board) && d.builds[0] <= b && b <= d.builds[1]);
}

/** The driver Windows 10 starts from on an NVMe drive (woa-rk3576 rk3xnvme): required for that target. */
export const WIN10_NVME_DRIVER = 'rk3xnvme';
/** The same driver for Windows 11 on the RK3588, where Microsoft's freezes: required for an NVMe target there. */
export const RK3588_NVME_DRIVER = 'rk3xnvme11';

/**
 * woa-rk3576's firmware fetcher, install-firmware.ps1 at the package root
 * (and, for Windows 10, in the bcmwlwdi folder too). Broadcom's files are not
 * redistributable, so the script downloads them on the board, checks their
 * SHA-256 and keeps files already in place. From woa-rk3576 63d1afc it also
 * fetches the Bluetooth patchram (BCM4345C5.hcd on the TaishanPi 3M,
 * BCM4362A2.hcd on the CM5-IO): without it bcm4345bt runs the chip's ROM
 * firmware, and Bluetooth LE mice and keyboards connect but give no input.
 * Windows 11 has no bcmwl* driver, so the root copy is the only one there.
 */
export const FIRMWARE_SCRIPT = 'install-firmware.ps1';
/** Where selectPackage stages the root copy (CONFIGURE copies it for the first boot's wifi-firmware step). */
export const FIRMWARE_SCRIPT_STAGE = `${DRIVERS_STAGE_DIR}/${FIRMWARE_SCRIPT}`;
/**
 * "Fix Wi-Fi" (desktop-tools.ts): the package's woa-wifi-fix.ps1, on every board (it says so when a chip has
 * no driver). It runs install-firmware.ps1, so a package that has it gives a board with Wi-Fi the script as well.
 */
export const WIFI_FIX_SCRIPT = 'woa-wifi-fix.ps1';
export const WIFI_FIX_STAGE = `${DRIVERS_STAGE_DIR}/${WIFI_FIX_SCRIPT}`;
/** The Bluetooth driver whose patchram the script fetches. */
export const BT_DRIVER = 'bcm4345bt';
/** The Wi-Fi drivers' folders whose files install-firmware.ps1 has. */
const WIFI_DRIVER = /^(bcmwl|rtw8852be)/i;
/** The patchram files; a script naming none of them is one from before 63d1afc (Wi-Fi only). */
export const PATCHRAM_FILES = ['BCM4345C5.hcd', 'BCM4362A2.hcd', 'BCM43430A1.hcd'] as const;

/** Does this install need the firmware script: a Broadcom Wi-Fi driver, or Bluetooth with a script that fetches the patchram. */
export function needsFirmwareScript(dirs: string[], script: string | null): boolean {
  if (dirs.some((d) => /^bcmwl/i.test(d))) return true;
  return dirs.includes(BT_DRIVER) && script !== null && PATCHRAM_FILES.some((f) => script.includes(f));
}

/**
 * Firmware the package cannot carry, fetched by a script of the package at the first start (woa-firstboot.ps1
 * step driver-firmware), beside the Broadcom script above. Found the way the package's own install.cmd /online
 * finds them, so a new script needs no change here:
 * - install-online.ps1's $BoardFirmware table: per board, a driver folder, the script (relative to the package
 *   root) and what it installs (TaishanPi 4M: maliwddm's install-gpu-firmware.ps1, mali_csffw.bin;
 *   rtw8852bewifi's drivers\rtw8852bewifi\install-firmware.ps1, the RTL8852B files);
 * - and the install-firmware.ps1 of any installed driver folder that takes no -Chip (the Broadcom copies take one
 *   and run in the wifi-firmware step).
 * Each script downloads from a pinned commit, checks the SHA-256 and exits 0 when its files are in place.
 */
export interface FirmwareScript {
  /** The driver folder it is for. */
  dir: string;
  /** Relative to the package root, with forward slashes. */
  script: string;
  what: string;
  /** Its staged name in FIRMWARE_DIR_STAGE. */
  stage: string;
}

/** Where the scripts are staged, with FIRMWARE_LIST beside them (CONFIGURE copies the folder for the first start). */
export const FIRMWARE_DIR_STAGE = `${DRIVERS_STAGE_DIR}/firmware`;
/** One line per script: staged name, driver folder, what it installs, tab separated. */
export const FIRMWARE_LIST = 'scripts.tsv';

/** install-online.ps1's $BoardFirmware entries for a board: { Dir; Script; What } (Script with backslashes as written). */
export function boardFirmwareTable(installOnline: string, board: string): Array<{ dir: string; script: string; what: string }> {
  const start = installOnline.search(/^\$BoardFirmware\s*=\s*@\{/m);
  if (start < 0) return [];
  // The table ends at the first line that is only "}".
  const rest = installOnline.slice(start);
  const end = rest.search(/^\}\s*$/m);
  const table = end < 0 ? rest : rest.slice(0, end);
  const m = new RegExp(`'${board.replace(/[^a-z0-9]/gi, '')}'\\s*=\\s*@\\(([\\s\\S]*?)\\n\\s*\\)`).exec(table);
  if (!m) return [];
  const out: Array<{ dir: string; script: string; what: string }> = [];
  for (const e of m[1].matchAll(/@\{([^}]*)\}/g)) {
    const f = (k: string) => new RegExp(`\\b${k}\\s*=\\s*'([^']*)'`).exec(e[1])?.[1];
    const dir = f('Dir'), script = f('Script'), what = f('What');
    if (dir && script && what) out.push({ dir, script, what });
  }
  return out;
}

const firmwareTables = (text: string, board: BoardId, row: string) => {
  const own = boardFirmwareTable(text, row);
  return own.length || row === 'tspi4m' || woaBoard(board)?.soc !== 'RK3588' ? own : boardFirmwareTable(text, 'tspi4m');
};

/** A per-driver install-firmware.ps1 that takes -Chip is a Broadcom copy (the wifi-firmware step runs those). */
const takesChip = (text: string) => /\$Chip\b/.test(text);

export interface SelectOptions {
  /** Optional entries to install as well, by folder name (optionalDrivers); each must be one for this board and build. */
  optional?: readonly string[];
  /** Where Windows goes: on an NVMe drive, Windows 10 needs WIN10_NVME_DRIVER. */
  target?: string;
}

export interface PackageSelection {
  version: string;
  drivers: PackageDriver[];
  /** The optional entries among drivers (asked for, not default on this board). */
  optional: string[];
  /** The firmware scripts staged for the first start (FirmwareScript). */
  firmware: FirmwareScript[];
  /** Hardware the package has a driver for that is not installed: an optional one that was not chosen, or one for another board or Windows. */
  leftOut?: Array<{ id: string; what: string; optional: boolean }>;
  files: Array<{ path: string; data: Uint8Array }>;
}

/**
 * The board's drivers out of the unzipped package, as staging files under
 * rk3576-drivers/. Throws (and nothing is written) when the package lacks the
 * manifest, the board, a required driver or a listed driver's files, or when a
 * file does not match the package's SHA256SUMS.txt.
 */
export function selectPackage(entries: Array<{ path: string; data: Uint8Array }>, board: BoardId, build?: number, opts: SelectOptions = {}): PackageSelection {
  const man = entries.find((e) => /(^|\/)rk3576-drivers\/manifest\.json$/.test(e.path));
  if (!man) throw new Error('The driver package has no rk3576-drivers/manifest.json.');
  const root = man.path.slice(0, man.path.length - 'manifest.json'.length);
  const m = parseManifest(new TextDecoder().decode(man.data));
  const { row } = packageRow(m, board);
  if (m.boards.length && !m.boards.includes(row)) throw new Error(`The driver package ${m.version} has no drivers for this board (${board}). Update Maskrom Studio.`);
  const picked = boardDrivers(m, board, build);
  for (const r of requiredDrivers(board)) {
    if (!picked.some((d) => d.dir === r)) throw new Error(`The driver package ${m.version} has no ${r} for this board${build ? ` and Windows build ${build}` : ''}. Nothing was written.`);
  }
  if ((opts.target === 'nvme' || opts.target === 'board-nvme') && build !== undefined && build < 22000 && !picked.some((d) => d.dir === WIN10_NVME_DRIVER)) {
    throw new Error(`The driver package ${m.version} has no ${WIN10_NVME_DRIVER} for this board and Windows build ${build}: Windows 10 cannot start from an NVMe drive without it. Use woa-rockchip 0.6.0 or later. Nothing was written.`);
  }
  if (woaBoard(board)?.soc === 'RK3588' && (opts.target === 'nvme' || opts.target === 'board-nvme') && !picked.some((d) => d.dir === RK3588_NVME_DRIVER)) {
    throw new Error(`The driver package ${m.version} has no ${RK3588_NVME_DRIVER} for this board: Windows cannot start from an NVMe drive without it. Nothing was written.`);
  }
  const offered = optionalDrivers(m, board, build);
  const optional: string[] = [];
  for (const dir of opts.optional ?? []) {
    const d = offered.find((x) => x.dir === dir);
    if (!d) throw new Error(`The driver package ${m.version} has no optional driver ${dir} for this board${build ? ` and Windows build ${build}` : ''}. Choose the optional drivers again. Nothing was written.`);
    if (!optional.includes(dir)) { optional.push(dir); picked.push(d); }
  }
  const sumsEntry = entries.find((e) => e.path === `${root}SHA256SUMS.txt`);
  const sums = new Map<string, string>();
  if (sumsEntry) {
    for (const line of new TextDecoder().decode(sumsEntry.data).split(/\r?\n/)) {
      const x = /^([0-9a-f]{64})\s+\*?(\S.*)$/i.exec(line.trim());
      if (x) sums.set(x[2], x[1].toLowerCase());
    }
  }
  const files: PackageSelection['files'] = [];
  for (const d of picked) {
    const prefix = `${root}drivers/${d.dir}/`;
    const mine = entries.filter((e) => e.path.startsWith(prefix) && e.data.length > 0);
    if (!mine.some((e) => /\.inf$/i.test(e.path))) throw new Error(`The driver package ${m.version} has no .inf for ${d.dir}. Nothing was written.`);
    // An INF whose catalog or files are not in the package cannot be installed: DISM would stop in WinPE, after the disk was erased.
    const have = new Set(mine.map((e) => e.path.slice(prefix.length).toLowerCase()));
    for (const e of mine.filter((x) => /\.inf$/i.test(x.path))) {
      const at = e.path.slice(prefix.length).split('/').slice(0, -1).map((x) => `${x}/`).join('');
      const inf = readInf(e.data);
      const lost = [...inf.catalogs, ...inf.files].filter((f) => !have.has(`${at}${f}`.toLowerCase()));
      if (lost.length) throw new Error(`The driver package ${m.version} lacks ${lost.join(', ')}, which ${e.path.slice(root.length)} names. Nothing was written.`);
    }
    for (const e of mine) {
      const rest = e.path.slice(prefix.length);
      if (rest.split('/').some((p) => p === '' || p === '..' || /[\\:*?"<>|]/.test(p))) throw new Error(`The driver package has a file name that cannot be staged: ${e.path}`);
      const inner = e.path.slice(root.length);
      if (sumsEntry) {
        const want = sums.get(inner);
        if (!want) throw new Error(`The driver package's SHA256SUMS.txt does not list ${inner}. Nothing was written.`);
        if (bytesToHex(sha256(e.data)) !== want) throw new Error(`${inner} in the driver package does not match its SHA-256. Nothing was written.`);
      }
      files.push({ path: `${DRIVERS_STAGE_DIR}/${d.dir}/${rest}`, data: e.data });
    }
  }
  // The scripts from the package root: Fix Wi-Fi, and the firmware script, once, whichever driver needs it.
  const rootScript = (name: string) => entries.find((e) => e.path === `${root}${name}` && e.data.length > 0);
  const stageScript = (name: string, data: Uint8Array) => {
    if (sumsEntry) {
      const want = sums.get(name);
      if (!want) throw new Error(`The driver package's SHA256SUMS.txt does not list ${name}. Nothing was written.`);
      if (bytesToHex(sha256(data)) !== want) throw new Error(`${name} in the driver package does not match its SHA-256. Nothing was written.`);
    }
    files.push({ path: `${DRIVERS_STAGE_DIR}/${name}`, data });
  };
  const fix = rootScript(WIFI_FIX_SCRIPT);
  if (fix) stageScript(WIFI_FIX_SCRIPT, fix.data);
  const fw = rootScript(FIRMWARE_SCRIPT);
  if (fw && ((fix && picked.some((d) => WIFI_DRIVER.test(d.dir))) || needsFirmwareScript(picked.map((d) => d.dir), new TextDecoder().decode(fw.data)))) stageScript(FIRMWARE_SCRIPT, fw.data);
  // The other firmware scripts, found as install.cmd /online finds them (FirmwareScript).
  const dirs = picked.map((d) => d.dir);
  const online = entries.find((e) => e.path === `${root}install-online.ps1`);
  const wanted: Array<{ dir: string; script: string; what: string }> = online
    // A chip's other boards need the GPU's file as the TaishanPi 4M does, whose table has it.
    ? firmwareTables(new TextDecoder().decode(online.data), board, row).filter((x) => dirs.includes(x.dir)).map((x) => ({ ...x, script: x.script.replace(/\\/g, '/') }))
    : [];
  for (const d of dirs) {
    const script = `drivers/${d}/${FIRMWARE_SCRIPT}`;
    const e = entries.find((x) => x.path === `${root}${script}` && x.data.length > 0);
    if (e && !takesChip(new TextDecoder().decode(e.data)) && !wanted.some((w) => w.script === script)) wanted.push({ dir: d, script, what: `${d} firmware` });
  }
  const firmware: FirmwareScript[] = [];
  for (const w of wanted) {
    if (w.script.split('/').some((p) => p === '' || p === '..' || /[\\:*?"<>|]/.test(p)) || !/\.ps1$/i.test(w.script) || /[\t\r\n]/.test(w.what)) {
      throw new Error(`The driver package names a firmware script that cannot be staged: ${w.script}. Nothing was written.`);
    }
    const e = entries.find((x) => x.path === `${root}${w.script}` && x.data.length > 0);
    if (!e) throw new Error(`The driver package ${m.version} has no ${w.script}, which ${w.dir} needs for its firmware (${w.what}). Nothing was written.`);
    if (sumsEntry) {
      const want = sums.get(w.script);
      if (!want) throw new Error(`The driver package's SHA256SUMS.txt does not list ${w.script}. Nothing was written.`);
      if (bytesToHex(sha256(e.data)) !== want) throw new Error(`${w.script} in the driver package does not match its SHA-256. Nothing was written.`);
    }
    const stage = `${w.dir}-${w.script.split('/').pop()}`;
    firmware.push({ ...w, stage });
    files.push({ path: `${FIRMWARE_DIR_STAGE}/${stage}`, data: e.data });
  }
  if (firmware.length) {
    files.push({ path: `${FIRMWARE_DIR_STAGE}/${FIRMWARE_LIST}`, data: new TextEncoder().encode(firmware.map((f) => `${f.stage}\t${f.dir}\t${f.what}\r\n`).join('')) });
  }
  // What the package has and this install does not take, by the hardware ID it is for: not a fault of the board
  // when Windows finds the device without a driver (selftest.ts).
  const idsOf = (dir: string) => entries.filter((e) => e.path.startsWith(`${root}drivers/${dir}/`) && /\.inf$/i.test(e.path)).flatMap((e) => [...readInf(e.data).models.values()].flatMap((x) => [...x]));
  const taken = new Set(picked.flatMap((d) => idsOf(d.dir)));
  const leftOut = m.drivers.filter((d) => !picked.includes(d)).flatMap((d) => idsOf(d.dir).filter((id) => !taken.has(id))
    .map((id) => ({ id, what: d.what.replace(/\s*[(,].*$/s, '').replace(/[^\x20-\x7e]/g, '?'), optional: offered.includes(d) })))
    // One line per ID: the optional driver of this board before another board's.
    .sort((a, b) => Number(b.optional) - Number(a.optional)).filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i);
  return { version: m.version, drivers: picked, optional, firmware, leftOut, files };
}

/**
 * The whole package, for its own "install.cmd /online <board>" on the board (src/repair/update-task.ts): it has drivers
 * for this board and Windows, and every file is in its SHA256SUMS.txt and as listed there. Its version.
 */
export function checkWholePackage(entries: Array<{ path: string; data: Uint8Array }>, board: BoardId, build?: number): string {
  const { version } = selectPackage(entries, board, build);
  const root = entries.find((e) => /(^|\/)manifest\.json$/.test(e.path))!.path.slice(0, -'manifest.json'.length);
  const listed = new Map<string, string>();
  for (const l of new TextDecoder().decode(entries.find((e) => e.path === `${root}SHA256SUMS.txt`)?.data).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/i.exec(l);
    if (m) listed.set(m[2].trim(), m[1].toLowerCase());
  }
  const there = new Set<string>();
  for (const e of entries) {
    const name = e.path.slice(root.length);
    if (!e.path.startsWith(root) || name.split('/').some((p) => p === '' || p === '..' || /[\\:*?"<>|]/.test(p))) throw new Error(`The driver package has a file in a place that is not its own: ${e.path}`);
    if (name === 'SHA256SUMS.txt') continue;
    if (listed.get(name) !== bytesToHex(sha256(e.data))) throw new Error(`${name} in the driver package does not match its SHA-256. Nothing was written.`);
    there.add(name);
  }
  for (const name of ['install.cmd', 'install-online.ps1', 'VERSION.txt', `boards/${board}.txt`, ...listed.keys()]) {
    if (!there.has(name)) throw new Error(`The driver package ${version} has no ${name}. Nothing was written.`);
  }
  return version;
}

/**
 * What the setup page lists for a board: the drivers every board of its SoC gets (baseKind, a
 * message key) and what it gets beyond them (extraKinds, message keys, drivers.kind.*), as the
 * woa-rockchip package of 2026-12-13 (main 1836212, drivers.tsv) gives them over Windows 10, 11 and 24H2.
 * The package's manifest decides what is installed; this only words it, and the tests hold the two together.
 */
export const BOARD_BASE_KIND: Record<BoardId, string> = {
  tspi3m: 'drivers.kind.all',
  cm5io: 'drivers.kind.all',
  rock4d: 'drivers.kind.all',
  // The RK3566 has no video decoder, NPU, SPI or 40-pin UART driver in the package.
  tspi1m: 'drivers.kind.all.rk3566',
  // The RK3588 (woa-rockchip ci-36c66c6, 2026-12-19): worproject's SD card and audio builds, rknpu below 24H2
  // and rknpumcdm from 24H2; no video decoder, SPI or 40-pin UART driver, and Ethernet from Windows 11 only.
  tspi4m: 'drivers.kind.all.rk3588',
  // The TaishanPi 4M's rows for the devices its firmware publishes (boards.ts driversFrom).
  opi5pro: 'drivers.kind.all.opi5pro',
};
export const BOARD_EXTRA_KINDS: Record<BoardId, string[]> = {
  tspi3m: ['drivers.kind.touch', 'drivers.kind.bluetooth', 'drivers.kind.wifi'],
  cm5io: ['drivers.kind.pwrkey', 'drivers.kind.bluetooth', 'drivers.kind.wifi', 'drivers.kind.nvme10'],
  rock4d: ['drivers.kind.pwrkey', 'drivers.kind.eeprom', 'drivers.kind.nvme10'],
  tspi1m: ['drivers.kind.touch', 'drivers.kind.backlight', 'drivers.kind.bluetooth', 'drivers.kind.wifi', 'drivers.kind.pwrkey',
    'drivers.kind.speaker', 'drivers.kind.usb2'],
  tspi4m: ['drivers.kind.touch', 'drivers.kind.wifi', 'drivers.kind.usb11', 'drivers.kind.hdmiin'],
  opi5pro: ['drivers.kind.usb11', 'drivers.kind.usb2'],
};
/** The same for a board of the group "More boards", which take one list: the chip's. */
export const baseKind = (board: BoardId): string => BOARD_BASE_KIND[board] ?? 'drivers.kind.all.more';
export const extraKinds = (board: BoardId): string[] => BOARD_EXTRA_KINDS[board] ?? ['drivers.kind.nvme', 'drivers.kind.usb11', 'drivers.kind.usb2'];

/** Where the install records which package it used (stage-scripts.ts types it into the log and keeps it on the board). */
export const DRIVERS_STAMP = `${DRIVERS_STAGE_DIR}/VERSION.txt`;
/** The package as it was downloaded, to stay on the board for Rockchip Tools (features.ts repair-update-drivers). */
export const DRIVERS_WHOLE = `${DRIVERS_STAGE_DIR}/package.zip`;

/** The stamp's text: which release and package, the board, the build and the drivers staged. */
export function driverStamp(o: { release: string; commit: string | null; file: string; sha256: string; selection: PackageSelection; board: BoardId; build?: number }): string {
  return [
    'Windows driver package (woa-rockchip), installed by Maskrom Studio',
    `release=woa-rockchip ${o.release}`,
    ...(o.commit ? [`commit=${o.commit}`] : []),
    `package=${o.selection.version}`,
    `file=${o.file}`,
    `sha256=${o.sha256}`,
    `board=${o.board}`,
    // What woa-firstboot.ps1 gives install-firmware.ps1 -Chip.
    ...(WIFI_CHIP[o.board] ? [`wifi_chip=${WIFI_CHIP[o.board]}`] : []),
    `windows_build=${o.build ?? 'not known'}`,
    `drivers=${o.selection.drivers.map((d) => d.dir).join(' ')}`,
    ...(o.selection.optional.length ? [`optional=${o.selection.optional.join(' ')} (asked for in Advanced mode)`] : []),
    ...(o.selection.leftOut ?? []).map((x) => `left_out=${x.id}|${x.what}|${x.optional ? 'optional' : 'not for this board or Windows'}`),
    ...(o.selection.firmware?.length ? [`firmware_scripts=${o.selection.firmware.map((f) => `${f.script} (${f.dir}: ${f.what})`).join('; ')} (run at the first start, with a network)`] : []),
    '',
  ].join('\r\n');
}
