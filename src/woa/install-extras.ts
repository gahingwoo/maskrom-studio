// The last step before the staging volume is written: the firmware files this computer downloaded go to
// their place, the list of INFs the install checks for in the image (infs.txt, stage-scripts.ts CONFIGURE)
// is made, and the finished file list is audited (install-audit.ts).

import type { BoardId, WindowsTarget } from './boards';
import { DRIVERS_STAGE_DIR, FIRMWARE_DIR_STAGE, FIRMWARE_SCRIPT, FIRMWARE_SCRIPT_STAGE, type PackageSelection } from './driver-package';
import { FIRMWARE_FILES_STAGE, firmwareFiles, SCRIPT_FILES, type FirmwareFile } from './driver-firmware';
import { auditInstall, type InstallAudit } from './install-audit';

export interface StagedFile { path: string; data: Uint8Array }

/** The INFs that must be in the image after DISM, one file name a line. */
export const INF_LIST = `${DRIVERS_STAGE_DIR}/infs.txt`;

const text = (f: StagedFile | undefined) => (f ? new TextDecoder().decode(f.data) : null);

/** The firmware files to download for a selection out of the driver package (driver-firmware.ts). */
export function wantedFirmware(board: BoardId, sel: PackageSelection): FirmwareFile[] {
  const broadcom = sel.files.find((f) => f.path === FIRMWARE_SCRIPT_STAGE)
    ?? sel.files.find((f) => /^rk3576-drivers\/bcmwl[^/]*\//.test(f.path) && f.path.endsWith(`/${FIRMWARE_SCRIPT}`));
  const scripts = new Map(sel.firmware.map((s) => [s.dir, text(sel.files.find((f) => f.path === `${FIRMWARE_DIR_STAGE}/${s.stage}`)) ?? '']));
  return firmwareFiles(board, sel.drivers.map((d) => d.dir), text(broadcom), scripts);
}

/**
 * The downloaded firmware files on the staging volume. A script whose files are all there is marked as
 * done (woa-firstboot.ps1 step driver-firmware), so the first start needs no network for it; the Broadcom
 * step looks at the files themselves.
 */
export function stagedFirmware(sel: PackageSelection, got: ReadonlyArray<{ file: FirmwareFile; data: Uint8Array }>): StagedFile[] {
  const out: StagedFile[] = got.map((g) => ({ path: `${FIRMWARE_FILES_STAGE}/${g.file.dest}`, data: g.data }));
  for (const s of sel.firmware) {
    const all = SCRIPT_FILES[s.dir];
    if (all?.length && all.every((f) => got.some((g) => g.file.sha256 === f.sha256 && g.file.dir === s.dir))) {
      out.push({ path: `${FIRMWARE_DIR_STAGE}/${s.stage}.done`, data: new TextEncoder().encode('put in place by the install\r\n') });
    }
  }
  return out;
}

/** Everything for the staging volume, with the INF list, and what it leaves out. */
export function finishExtras(o: { board: BoardId; build: number; target: WindowsTarget; files: StagedFile[]; wifiSetting: boolean }): { files: StagedFile[]; audit: InstallAudit } {
  const infs = [...new Set(o.files.filter((f) => /^(rk3576-drivers|third-party|extra-drivers)\//.test(f.path) && /\.inf$/i.test(f.path)).map((f) => f.path.split('/').pop()!))];
  const packaged = o.files.some((f) => f.path.startsWith(`${DRIVERS_STAGE_DIR}/`));
  const files = packaged ? [...o.files, { path: INF_LIST, data: new TextEncoder().encode(infs.map((i) => `${i}\r\n`).join('')) }] : o.files;
  return { files, audit: auditInstall({ board: o.board, build: o.build, target: o.target, files, wifiSetting: o.wifiSetting }) };
}
