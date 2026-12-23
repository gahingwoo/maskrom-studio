// What an install leaves out: the devices the board's firmware shows Windows (board-ids.ts) compared with
// the drivers and firmware files that really go onto the staging volume. Run on the finished file list
// just before anything is written, so it says the same whatever chose the drivers: the release, the
// Windows build, an older package picked in Advanced mode, a download the user turned off.
// test/install-matrix.test.ts runs it over every board, Windows build and released package.

import { BOARD_DEVICES, type BoardDevice } from './board-ids';
import type { BoardId, WindowsTarget } from './boards';
import { BT_DRIVER, FIRMWARE_DIR_STAGE, FIRMWARE_SCRIPT, FIRMWARE_SCRIPT_STAGE, RK3588_NVME_DRIVER } from './driver-package';
import { BROADCOM_FILES, FIRMWARE_FILES_STAGE, SCRIPT_FILES, WIFI_CHIP } from './driver-firmware';
import { readInf, takes, type Inf } from './inf';
import { SDIO_WIFI_BOARDS } from './sdio-wifi';

/**
 * no-driver: no INF on the staging volume takes the device on this Windows build;
 * freezes: the same, and Windows' own driver takes the device and stops the board;
 * firmware-later: the driver is there, a firmware file it needs is downloaded at the first start (needs a network);
 * firmware-none: the driver is there, but nothing in the package fetches its firmware file;
 * setting: the firmware's "SDIO Wi-Fi" option, which this job does not turn on.
 */
export type LeftOutWhy = 'no-driver' | 'freezes' | 'firmware-later' | 'firmware-none' | 'setting';

export interface LeftOut {
  /** What does not work: a message key (audit.what.*). */
  what: string;
  why: LeftOutWhy;
  /** The hardware ID, or the file names. */
  detail: string;
}

export interface InstallAudit {
  /** INFs that go into Windows. */
  drivers: number;
  /** Firmware files put in place by the install. */
  firmware: number;
  leftOut: LeftOut[];
}

/**
 * Devices no build of the package drives, which its table therefore leaves out: the USB 2.0 hosts below
 * 24H2, whose inbox usbehci stops these boards. The TaishanPi 1M takes worproject's driver there
 * (third-party-drivers.ts); the TaishanPi 4M has none. And the TaishanPi 4M's NVMe drives, which are in the
 * table of the packages that have rk3xnvme11: twice in the list does no harm.
 */
const NOT_IN_TABLE: BoardDevice[] = [
  { boards: ['tspi1m', 'tspi4m'], id: 'ACPI\\RKCP0D20', builds: [19041, 26099], drivers: ['rkcp0d20-ehci'] },
  { boards: ['tspi4m'], id: 'PCI\\CC_010802', builds: [22000, 99999], drivers: [RK3588_NVME_DRIVER] },
];

/** The devices of a board on a Windows build that need a driver Windows does not have. */
export function boardDevices(board: BoardId, build: number): BoardDevice[] {
  return [...BOARD_DEVICES, ...NOT_IN_TABLE].filter((d) => d.boards.includes(board) && d.builds[0] <= build && build <= d.builds[1]);
}

/** What a driver folder drives, as a message key. */
const WHAT: Record<string, string> = {
  dwcsdhc: 'emmc', dwcmshc: 'sd', 'wp-dwcmshc': 'sd', rk3xnvme: 'nvme', rk3xnvme11: 'nvme', rk3xgpio: 'gpio', rk3xi2c: 'i2c', pl330dma: 'dma',
  dwc_eqos: 'ethernet', rk3xspi: 'spi', vdpu383: 'video', rk3xsaradc: 'adc', rk3xuart: 'uart', rk806pwrkey: 'pwrkey', rkled: 'led',
  rkeeprom: 'eeprom', gt9271: 'touch', ft5x06: 'touch', gp7101: 'backlight', bcm4345bt: 'bluetooth', rtkbtusb: 'bluetooth',
  bcmwlwdi: 'wifi', bcmwlwifi: 'wifi', rtw8852bewifi: 'wifi', rk3xi2sbus: 'audio', csaudiork3x: 'audio', es8323: 'audio',
  rk809codec: 'audio', 'wp-rk3xi2sbus': 'audio', 'wp-csaudiork3x': 'audio', 'wp-es8323': 'audio', 'rk3576-null': 'names',
  maliwddm: 'gpu', malivop: 'names', rknpu: 'npu', 'rknpu-kmdf': 'npu', rknpumcdm: 'npu', 'rkcp0d20-ehci': 'usb2', rkohci: 'usb11',
  rkusbcpd: 'usbc', rk3xhdmirx: 'hdmiin',
};
export const AUDIT_WHAT: string[] = [...new Set(Object.values(WHAT)), 'other'];
export const whatOf = (dir: string): string => `audit.what.${WHAT[dir] ?? 'other'}`;

export interface AuditInput {
  board: BoardId;
  build: number;
  target: WindowsTarget;
  /** Everything that goes onto the staging volume, by its path there. */
  files: ReadonlyArray<{ path: string; data: Uint8Array }>;
  /** This job turns the firmware's SDIO Wi-Fi option on (sdio-wifi.ts). */
  wifiSetting: boolean;
}

const DRIVER_FILES = /^(rk3576-drivers|third-party|extra-drivers)\//;

export function auditInstall(o: AuditInput): InstallAudit {
  const infs: Inf[] = o.files.filter((f) => DRIVER_FILES.test(f.path) && /\.inf$/i.test(f.path)).map((f) => readInf(f.data));
  const left: LeftOut[] = [];
  const add = (what: string, why: LeftOutWhy, detail: string) => {
    const same = left.find((x) => x.what === what && x.why === why);
    if (!same) left.push({ what, why, detail });
    else if (!same.detail.split(', ').includes(detail)) same.detail += `, ${detail}`;
  };
  const text = (f?: { data: Uint8Array }) => (f ? new TextDecoder().decode(f.data).toLowerCase() : '');
  const present = new Set<string>();
  for (const d of boardDevices(o.board, o.build)) {
    if (infs.some((i) => takes(i, d.id, o.build))) d.drivers.forEach((x) => present.add(x));
    else add(whatOf(d.drivers[0]), d.drivers.includes(RK3588_NVME_DRIVER) ? 'freezes' : 'no-driver', d.id);
  }
  // The firmware files: placed by the install, or named by the script the first start runs, or neither.
  const placed = new Set(o.files.filter((f) => f.path.startsWith(`${FIRMWARE_FILES_STAGE}/`)).map((f) => f.path.slice(FIRMWARE_FILES_STAGE.length + 1)));
  const broadcom = text(o.files.find((f) => f.path === FIRMWARE_SCRIPT_STAGE)
    ?? o.files.find((f) => /^rk3576-drivers\/bcmwl[^/]*\//.test(f.path) && f.path.endsWith(`/${FIRMWARE_SCRIPT}`)));
  const chip = WIFI_CHIP[o.board];
  const wanted = [
    ...(chip ? BROADCOM_FILES[chip].filter((f) => [...present].some((d) => d.startsWith(f.dir))).map((f) => ({ f, script: broadcom, dir: f.dir === BT_DRIVER ? BT_DRIVER : 'bcmwlwifi' })) : []),
    // Only the RK3588's GPU reads a firmware file.
    ...Object.entries(SCRIPT_FILES).filter(([dir]) => present.has(dir) && (dir !== 'maliwddm' || o.board === 'tspi4m'))
      .flatMap(([dir, files]) => files.map((f) => ({ f, dir, script: text(o.files.find((x) => x.path.startsWith(`${FIRMWARE_DIR_STAGE}/${dir}-`) && x.path.endsWith('.ps1'))) }))),
  ];
  for (const w of wanted) {
    if (placed.has(w.f.dest)) continue;
    add(whatOf(w.dir), w.script.includes(w.f.sha256) ? 'firmware-later' : 'firmware-none', w.f.dest.split('/').pop()!);
  }
  if (SDIO_WIFI_BOARDS.includes(o.board) && !o.wifiSetting && !left.some((x) => x.what === whatOf('bcmwlwifi') && x.why === 'no-driver')) {
    add(whatOf('bcmwlwifi'), 'setting', 'SDIO Wi-Fi');
  }
  return { drivers: infs.length, firmware: placed.size, leftOut: left };
}
