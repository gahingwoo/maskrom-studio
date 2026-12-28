// What the app knows in the cases: made-up release lists, Armbian images and
// drives, as src/job's World.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { World } from '../../src/job';
import type { ArmbianChoice, EditionInfo, FactoryChoice, Releases, UpgradeImage, WindowsChoice } from '../../src/shared/ipc';
import { featureGate } from '../../src/shared/features';
import { BUILT_IN_GATE } from '../../src/shared/maskrom-host';
import type { Target } from '../../src/shared/targets';
import { windowsVersion, type Soc } from '../../src/shared/windows-version';
import { ARMBIAN_RESTORE, minimumDiskBytes, parseArmbianIndex, type ArmbianOffer } from '../../src/woa/armbian-restore';
import { WOA_BOARDS, woaBoard, type BoardId } from '../../src/woa/boards';
import { FEATURE_KEYS } from '../../src/woa/firmware-features';
import { settingOptions, type SettingOption } from '../../src/woa/uefi-settings';
import { checkEdition } from '../../src/woa/wim';

export type WorldId = 'usual' | 'no-lists' | 'old-firmware' | 'no-armbian-default' | 'no-windows' | 'no-other' | 'no-package' | 'no-board-firmware' | 'win32' | 'win32-build' | 'win-arm' | 'win-closed' | 'here' | 'here-refused' | 'usb-disk' | 'no-usb-disk';

const fixture = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'edk2-boot-options.json'), 'utf8')) as { options: Array<Record<string, unknown>> };
const wifi = { id: 'AcpiSdioWifi', prompt: { 'en-US': 'SDIO Wi-Fi', 'zh-Hans': 'SDIO 无线' }, menu: ['ACPI'], variable: { name: 'AcpiSdioWifi', guid: '8b4f2e3d-ac5e-4f9b-c2d6-3e7e9f1b4d8c', attributes: 7, size: 1 },
  offset: 0, width: 1, type: 'checkbox', resetRequired: true, default: 0, values: [] };
const parsed = settingOptions({ schema: 1, options: [...fixture.options, wifi] });
if (typeof parsed === 'string') throw new Error(parsed);
export const OPTIONS: SettingOption[] = parsed;
/** The list of a release whose firmware cannot have Armbian as the default system. */
const NO_ARMBIAN = OPTIONS.map((o) => (o.id === 'DefaultBootOs' ? { ...o, values: o.values.filter((v) => v.value !== 5) } : o));

const tier = (label: string) => ({ asked: 'stable' as const, used: 'stable' as const, label, commit: null });
const fine = { failed: false, saved: null, fault: null };
const gone = { failed: true, saved: null, fault: null };
const others = WOA_BOARDS.filter((b) => b.otherUefi);

/** What waits for the catalog is open here, so that its pages are recorded too. */
const OPEN = featureGate({ features: { features: [{ feature: 'windows-armbian', boards: ['tspi4m'], on: true }] } }, '0.5.2');

function releases(id: WorldId): Releases {
  const off = { 'old-firmware': 'armbianOnce', 'no-windows': 'windows', 'no-usb-disk': 'usbDiskWrite' }[id as string];
  const missing = id === 'no-lists';
  const image = (b: string) => ({ file: `${b}-edk2-0.6.3.img`, size: 33554432 });
  return {
    firmware: missing ? null : {
      tag: '0.6.3', url: null, tier: tier('0.6.3'),
      boards: id === 'no-board-firmware' ? {} : { tspi3m: image('TaishanPi3M-emmc'), cm5io: image('CM5IO-emmc'), rock4d: { file: 'ROCK4D-spi-edk2-0.6.3.img', size: 16777216 } },
      sdcard: { tspi3m: image('TaishanPi3M-sdcard'), cm5io: image('CM5IO-sdcard') },
      features: { from: 'release', boards: Object.fromEntries(WOA_BOARDS.filter((b) => b.firmwareStorage).map((b) => [b.id, { firmwareVersion: null,
        features: Object.fromEntries(FEATURE_KEYS.map((k) => [k, k === off ? { built: false } : k === 'secureBoot' ? { built: true, default: 'off' } : { built: true }]).concat([['usbDiskWrite', off === 'usbDiskWrite' ? { built: false } : { built: true, request: 2 }]] as never)) }])) },
    },
    winpe: missing ? null : { tag: '0.8.1', url: null, file: 'woa-winpe-0.8.1.img.xz', size: 352252908, tier: tier('0.8.1'), tools: { file: 'tools.zip', size: 2000000, everyBoard: false },
      drivers: id === 'no-package' ? null : { file: 'drivers-0.8.1.zip', size: 80000000 } },
    charsiu: { tag: '0.3.1', file: 'charsiu.exe', size: 90000000 },
    driverReleases: missing || id === 'no-package' ? [] : [
      { tag: '0.8.1', label: '0.8.1', kind: 'stable', commit: null, date: '2026-12-20', file: 'drivers-0.8.1.zip', size: 80000000, ranges: [{ boards: ['all', 'tspi1m'], builds: [0, 21999] }],
        optional: [{ dir: 'rkisp', what: 'Camera', boards: ['all'], builds: [22000, 99999] }], boards: ['all', 'tspi1m', 'tspi4m'] },
      { tag: '0.5.0', label: '0.5.0', kind: 'stable', commit: null, date: '2026-11-20', file: 'drivers-0.5.0.zip', size: 70000000, ranges: [], optional: [], boards: ['all'] }],
    boardUefi: missing || id === 'no-other' ? {} : { tspi1m: { project: 'quartz64_uefi', tag: 'v2.3-tspi1m.4', url: null, file: 'TAISHANPI-1M_EFI.img.gz', size: 1048576 },
      tspi4m: { project: 'edk2-rk3588', tag: 'v1.1-tspi4m.3', url: null, file: 'tspi-4m_UEFI_Release_v1.1.img', size: 9437184, armbianOnce: id !== 'old-firmware' } },
    driversNeeded: true, problems: [],
    gate: id === 'win-closed' ? { rules: [], windows: { open: { ...BUILT_IN_GATE.open, 'windows-emmc': [] }, closed: [{ fn: 'windows-emmc', board: 'tspi3m', reason: { en: 'A fault.', 'zh-CN': '有问题。' } }] } } : OPEN,
    lists: { firmware: missing ? gone : fine, winpe: missing ? gone : fine, uefi: Object.fromEntries(others.map((b) => [b.id, missing ? gone : fine])) },
  };
}

const drive = (device: string, description: string, size: number, kind: Target['kind']): Target => ({ device, description, size, mountpoints: [], kind, internal: null, warning: null, disabled: null });
export const DRIVES = [drive('/dev/sdx', 'NVMe enclosure', 256e9, 'usb'), drive('/dev/sdy', 'SD card', 64e9, 'sd'), drive('/dev/sdz', 'Small card', 8e9, 'sd')];

export function offers(board: BoardId | null): ArmbianOffer[] {
  const slug = board && ARMBIAN_RESTORE[board]?.slug;
  if (!slug) return [];
  const rows: Array<[string, string, string, number, boolean]> = [
    ['trixie', 'vendor', 'minimal', 352968008, true], ['trixie', 'edge', 'minimal', 370574004, false],
    ['resolute', 'vendor', 'gnome', 984104848, true], ['resolute', 'edge', 'gnome', 1002010176, false], ['resolute', 'vendor', 'kde-plasma', 1203277816, false]];
  return parseArmbianIndex({ assets: rows.map(([distro, branch, variant, size, promoted]) => ({
    board_slug: slug, file_extension: 'img.xz', file_application: '', distro, branch, variant, redi_url: `https://dl.armbian.com/${slug}/${distro[0].toUpperCase()}${distro.slice(1)}_${branch}_${variant}`,
    file_size: String(size), file_date: '2026-11-20T19:44:46Z', promoted: String(promoted), armbian_version: '26.11.0', kernel_version: branch === 'edge' ? '7.3.5' : '6.1.172' })) }, slug);
}
export function image(o: ArmbianOffer): ArmbianChoice {
  // The KDE image is made larger than any 32 GB card.
  const imageBytes = o.variant === 'kde-plasma' ? 40e9 : o.desktop ? 6979321856 : 2059403264;
  return { id: o.id, branch: o.branch, file: `Armbian_${o.id}.img.xz`, size: o.size, version: o.version, kernel: o.kernel, distro: o.distro, variant: o.variant, signed: o.date, desktop: o.desktop, imageBytes, minBytes: minimumDiskBytes(imageBytes, o.desktop) };
}

export function world(id: WorldId, board: BoardId | null): World {
  const b = board ? woaBoard(board)! : null;
  const list = offers(board);
  const win = id.startsWith('win');
  return {
    platform: win ? 'win32' : 'linux', rockusb: win && id !== 'win-arm' ? { test: id === 'win32-build' ? 'build' : null } : null, usbDiskTest: id === 'usb-disk',
    releases: releases(id),
    here: id.startsWith('here') && b?.firmwareStorage ? { rk3576: true, boardId: b.id, boardName: b.name, compatible: b.compatible, smbiosProduct: null,
      emmc: b.emmc ? { device: '/dev/mmcblk0', bytes: b.emmc.bytes, model: 'A3A561', mounts: [], id: null } : null,
      emmcRefusal: id === 'here-refused' ? 'The system runs from the eMMC.' : null, mtd: b.spi && id === 'here' ? [{ device: '/dev/mtd0', name: 'spi', bytes: b.spi.bytes }] : [], noMtdHelp: 'No MTD.' } : null,
    settings: (b?.firmwareStorage || b?.id === 'tspi4m') && id !== 'no-lists' ? { options: id === 'no-armbian-default' ? NO_ARMBIAN : OPTIONS, why: null, tag: '0.6.3', firmwareVersion: '0.6.3' }
      : { options: null, why: settingOptions(undefined) as string, tag: null, firmwareVersion: null },
    offers: list, images: Object.fromEntries(list.map((o) => [o.id, image(o)])), drives: DRIVES,
  };
}

/** A Windows file with these builds, checked for the chip as the main process does it. */
export function windowsFile(soc: Soc, builds: number[], imageSize = 5e9): WindowsChoice {
  const editions = builds.flatMap((build, i): EditionInfo[] => ['Home', 'Pro'].map((name, k) => {
    const check = checkEdition({ arch: 12, build, major: 10, sure: true }, soc);
    return { index: i * 2 + k + 1, name: `Windows ${build} ${name}`, build, sure: true, spBuild: 2428, archName: 'ARM64', release: null, version: check.level === 'ok' ? windowsVersion(build, soc) : null, languages: ['en-US'],
      refuse: check.level === 'refuse' ? 'refused' : null, check: { level: check.level, code: check.code, vars: check.vars }, totalBytes: 2e10 };
  }));
  return { token: 'w', fileName: `Windows-${builds.join('-')}.iso`, container: 'iso', imageName: 'install.wim', imageSize, fileSize: imageSize + 1e9, extents: null, boot: { arm64: true, x64: false, x86: false }, refuse: null, editions, soc };
}
export const FIRMWARE_FILE = { file: 'orangepi-5pro_UEFI_Release_v1.1.img', size: 7340032, sha256: 'ab'.repeat(32) };
export const factoryFile = (refuse: string | null = null): FactoryChoice => ({ token: 'f', fileName: 'update.img', size: 3e9, chip: 'RK3576', loaderChip: null, model: 'M1', manufacturer: 'Maker', version: '1.0', released: '2026-01-01', hasMd5: true,
  partitions: [{ name: 'boot', lba: 100, bytes: 1e8, sparse: false }, { name: 'grow', lba: null, bytes: 1e9, sparse: false }], refuse, cardBytes: 7e9 });
export const upgradeImage = (from: 'release' | 'file'): UpgradeImage => ({ served: { token: 'u', url: 'app://local/file/u', size: 33554432, name: 'fw.img' }, origin: from === 'file' ? 'my.img' : 'edk2-rk3576 0.6.3', version: '0.6.3', dt: 'board.dtb', nvdataLba: 32256, nvdataSectors: 512 });

/** What the board says before a write, by the job's kind, as woa-worker.ts sends it. */
export function boardRead(job: Record<string, unknown>): Record<string, unknown> | null {
  const old = [{ name: 'firmware', bytes: 67e6 }, { name: 'Basic data partition', bytes: 40e9 }, { name: 'userdata', bytes: 9e9 }];
  const lost = { table: 'gpt', partitions: old }, capacity = 62008590336, board = woaBoard(String(job.boardId))!;
  const boot = job.boot ? { variables: Object.keys((job.boot as { edits: object }).edits), skipped: null } : undefined;
  const firmware = job.fresh ? { mode: 'fresh', next: '0.6.3', installed: '0.6.0', settings: 'kept', why: null, bytes: 33554432 } : { mode: 'kept', installed: '0.6.0' };
  const armbian = job.armbian as { partitionBytes: number; label: string } | undefined;
  switch (job.kind) {
    case 'stage': return { kind: 'stage', capacity, windowsBytes: 3e10, totalBytes: 5.6e9, removed: old.slice(1), lost, firmware, ...(boot ? { boot } : {}), ...(armbian ? { armbian: { bytes: armbian.partitionBytes, label: armbian.label } } : {}),
      ...((job.setup as { layout?: unknown }).layout ? { chosen: true, layout: { windowsBytes: 4e10, data: { fs: 'exfat', label: 'Files', bytes: 9e9 }, unallocatedBytes: 5e9 } } : {}), ...(board.id === 'tspi1m' ? { acpi: { state: 'by-hand', why: 'no store' }, clock: 'limit' } : {}) };
    case 'armbian-keep': return { kind: 'armbian-keep', capacity, totalBytes: 7e9, removed: old.slice(1), lost, armbian: { bytes: 6e10, firstLba: 131072, label: job.label, uuid: 'u' }, boot, firmware };
    case 'add-armbian': return { kind: 'add-armbian', capacity, windows: { name: 'Basic data partition', bytes: 4e10 }, armbian: { index: 5, firstLba: 78643200, bytes: 2e10, label: job.label }, totalBytes: 7e9 };
    case 'usb-drive': return { kind: 'usb-drive', capacity, changes: job.changes === true, firmware: job.changes ? { installed: '0.6.0', next: '0.6.3', backup: '/data/nv.bin' } : null };
    case 'whole': return { kind: 'whole', label: job.label, capacity, bytes: 7e9, clearsBackupGpt: true, lost: { table: 'damaged', partitions: [] } };
    case 'factory': return { kind: 'factory', capacity, chip: 'RK3576', model: 'M1', version: '1.0', partitions: [{ name: 'boot', lba: 100, bytes: 1e8 }], skipped: [], bytes: 3e9, lost };
    case 'upgrade': return { kind: 'upgrade', manufacturer: 'Maker', capacity, installed: '0.6.0', next: '0.6.3', settings: job.keepSettings ? 'kept' : 'reset', backup: '/data/nv.bin', nvdataLba: 32256, nvdataSectors: 512, lba: 64, bytes: 33521664 };
    case 'firmware': {
      const found = { table: 'gpt', partitions: old, loader: true, data: true, other: null, badSettings: false };
      const fresh = job.orFresh && !board.spi, keeps = job.targetId === 'uefi-keep';
      return { kind: 'firmware', board: board.name, target: String(job.targetId), lba: keeps ? 34 : 0, bytes: 16777216, capacity: board.spi ? 16777216 : capacity, dropped: keeps || board.spi ? [] : old.slice(1), erases: '', ...(board.spi ? { spi: { next: '0.6.3', installed: null, settings: keeps ? 'kept' : 'reset' } } : { lost }),
        ...(job.settings ? { applied: ['DefaultBootOs'] } : {}), ...(board.otherUefi ? { settings: { kept: false } } : {}), ...(fresh ? { fresh: { found, next: '0.6.3' } } : {}) };
    }
    default: return null;
  }
}
