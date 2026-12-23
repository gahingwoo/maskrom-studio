// The files of a Windows host build (stage-scripts.ts HOST_BUILD): the
// script, its settings, the RK3576 drivers taken out of the WinPE release's
// volume, and the same generated files as the staged install (certificates,
// SetupComplete.cmd, the answer file, OpenSSH, extra drivers). The main
// process writes them into a folder of its own and runs the script elevated.

import { certsCmd, trustedCerts } from './certs';
import { FatVolume } from './fat32';
import { sameDriveScript, type DriveId } from '../shared/drive-id';
import { versionIni } from '../shared/windows-version';
import type { ByteSource } from './pieces';
import type { WinpeKit } from './winpe-local';
import { answerFile, AUTOLOGON_FILE, autoLogonScript, setupComplete, type SetupOptions } from './setup-files';
import { FIRSTBOOT_FILE, firstBootScript } from './firstboot';
import { stageIni, StageError, winpeVolume, type DiskTarget } from './stage-layout';
import { crlf, HOST_BUILD } from './stage-scripts';
import { anyTrim, trimCmd } from './trim';
import { SELFTEST_FILE, selfTestScript } from './selftest';
import { desktopScripts } from './desktop-tools';
import { BROWSER_GPU_FILE, browserGpuScript } from './browser-gpu';
import { OOBE_UPDATES_FILE, oobeUpdatesCmd } from './oobe-updates';
import { CHARSIU_SETUP_PATH, charsiuGenerated } from './charsiu-desktop';

export interface HostBuildInput {
  target: DiskTarget;
  mode: 'disk' | 'vhd';
  /** disk: the PC's disk number (\\.\PhysicalDriveN) and its size in bytes. */
  diskNumber?: number;
  diskBytes?: number;
  /** disk: which drive was confirmed; the script looks again before it cleans it. */
  drive?: DriveId;
  /** vhd: where to make it and how big (the board's eMMC). */
  vhdPath?: string;
  vhdBytes?: number;
  /** The Windows image as the user chose it: an ISO (install.wim inside) or a WIM/ESD file. */
  source: { path: string; kind: 'iso' | 'wim'; inner: string };
  index: number;
  edition: string;
  build: number;
  /** The release's WinPE image, or its kit: only our drivers are taken out of it. */
  winpe: ByteSource | WinpeKit;
  setup: SetupOptions;
  extras: Array<{ path: string; data: Uint8Array }>;
  appVersion: string;
  /** false: applied without /Compact on any target (boards.ts uncompressedWindows). */
  compact?: boolean;
}

export function hostBuildFiles(o: HostBuildInput): Array<{ path: string; data: Uint8Array }> {
  const kit = 'manifest' in o.winpe ? o.winpe : null;
  const fat = 'manifest' in o.winpe ? null : new FatVolume(winpeVolume(o.winpe));
  const list = (dir: string) => (fat ? fat.listFiles(dir) : [...kit!.files.keys()].filter((p) => p.startsWith(`media/${dir}/`)).map((p) => p.slice(6)));
  const drivers = list('woa-drivers');
  if (!drivers.some((p) => /dwcsdhc\.inf$/i.test(p))) throw new StageError('The WinPE image has no woa-drivers\\dwcsdhc. Use woa-rockchip release 0.1.1 or later.');
  // woa-audio: the WinPE image's audio drivers, added when the release has no driver package.
  const out: Array<{ path: string; data: Uint8Array }> = [...drivers, ...list('woa-audio')].map((p) => ({ path: p, data: fat ? fat.readFile(p) : kit!.files.get(`media/${p}`)! }));
  const catalogs = [
    ...out.filter((f) => /\.cat$/i.test(f.path)).map((f) => f.data),
    ...o.extras.filter((e) => /^(extra-drivers|rk3576-drivers|third-party)\/.*\.cat$/i.test(e.path)).map((e) => e.data),
  ];
  const certs = trustedCerts(catalogs);
  if (o.setup.charsiuDesktop && !o.extras.some((e) => e.path === CHARSIU_SETUP_PATH)) throw new StageError('Charsiu Desktop is chosen, but its installer is missing.');
  const ini: Record<string, string | number> = {
    tool: `Maskrom Studio ${o.appVersion}`,
    mode: o.mode,
    target: o.target,
    source: o.source.path,
    source_kind: o.source.kind,
    inner: o.source.inner,
    index: o.index,
    edition: o.edition.replace(/[^\x20-\x7e]/g, '?'),
    build: o.build,
    ...versionIni(o.build),
    ...(o.setup.osSetupPending ? { os_setup_pending: 1 } : {}),
    ...(o.compact === false ? { compact: 0 } : {}),
  };
  if (o.mode === 'disk') {
    if (o.diskNumber === undefined || !o.diskBytes || !o.drive) throw new StageError('No disk was chosen.');
    out.push({ path: 'same-drive.ps1', data: crlf(sameDriveScript(o.diskNumber, o.drive)) });
    ini.disk_number = o.diskNumber;
    ini.disk_bytes = o.diskBytes;
  } else {
    if (!o.vhdPath || !o.vhdBytes) throw new StageError('No virtual disk path.');
    ini.vhd_path = o.vhdPath;
    ini.vhd_mb = Math.floor(o.vhdBytes / (1024 * 1024));
  }
  out.push(
    { path: 'host-build.cmd', data: crlf(HOST_BUILD) },
    { path: 'host-build.ini', data: new TextEncoder().encode(stageIni(ini)) },
    { path: 'SetupComplete.cmd', data: crlf(setupComplete(o.mode === 'vhd' ? { ...o.setup, growWindows: true } : o.setup)) },
    { path: FIRSTBOOT_FILE, data: crlf(firstBootScript()) },
    { path: SELFTEST_FILE, data: crlf(selfTestScript({ appVersion: o.appVersion })) },
    ...desktopScripts().map((f) => ({ path: f.name, data: crlf(f.text) })),
    ...(o.setup.browserGpu !== false ? [{ path: BROWSER_GPU_FILE, data: crlf(browserGpuScript()) }] : []),
    ...(o.setup.charsiuDesktop ? charsiuGenerated(o.extras).map((f) => ({ path: f.name, data: crlf(f.text) })) : []),
    ...(certs.length ? [{ path: 'woa-certs.cmd', data: crlf(certsCmd(certs)) }] : []),
    ...(o.setup.skipOobeUpdates !== false ? [{ path: OOBE_UPDATES_FILE, data: crlf(oobeUpdatesCmd()) }] : []),
    { path: 'unattend.xml', data: crlf(answerFile(o.setup)) },
    ...(o.setup.skipSetup?.autoLogonAlways ? [{ path: AUTOLOGON_FILE, data: crlf(autoLogonScript(o.setup.skipSetup)) }] : []),
    ...(anyTrim(o.setup.trim) ? [{ path: 'woa-trim.cmd', data: crlf(trimCmd(o.setup.trim!)) }] : []),
    ...(o.setup.ssh && o.setup.sshKey.trim() ? [{ path: 'ssh-key/administrators_authorized_keys', data: crlf(`${o.setup.sshKey.trim()}\n`) }] : []),
    ...o.extras.filter((e) => o.setup.ssh || !e.path.startsWith('openssh/')),
  );
  // These become files of this PC: none of them outside the build's folder, whatever a package or a volume calls them.
  for (const f of out) if (f.path.split('/').some((x) => x === '' || x === '..' || x === '.' || /[\\:]/.test(x))) throw new StageError(`${f.path} cannot go into the build's folder.`);
  return out;
}
