// CI only: writes what the app writes to a board's eMMC for a staged install (stage-layout.ts) onto a disk of a
// Windows runner, with the real WinPE image, driver package and Rockchip Tools, so that woa-stage.cmd can run there
// (scripts/stage-windows-ci.ps1). The Windows image is WinPE's own boot.wim: an ARM64 image DISM can apply and service.
//
//   node stage.cjs <board> <packages dir> <release> <winpe.img> <boot.wim> <rockchip-tools.zip> <disk number> <bytes> [target]
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { woaBoard, type BoardId, type WindowsTarget, type WoaBoard } from '../src/woa/boards';
import { driverStamp, DRIVERS_STAMP, selectPackage } from '../src/woa/driver-package';
import { FIRMWARE_FIRST_LBA, FIRMWARE_LAST_LBA, buildGpt, randomGuid, SECTOR, TYPE_BASIC_DATA } from '../src/woa/gpt';
import { finishExtras } from '../src/woa/install-extras';
import { bytesSource, concatSource, type ByteSource } from '../src/woa/pieces';
import { planStage } from '../src/woa/stage-layout';
import { CHROME_MSI, chromeAssociations, RECOMMENDED_TRIM } from '../src/woa/trim';
import { unzip } from '../src/woa/zip';

const [id, packages, release, winpePath, wimPath, toolsPath, disk, bytesText, to] = process.argv.slice(2);
const target = (to ?? 'emmc') as WindowsTarget;
// The x64 runner's Windows Server cannot apply an image compressed.
const board: WoaBoard = { ...woaBoard(id)!, ...(process.arch === 'arm64' ? {} : { uncompressedWindows: { minBytes: 16 * 1024 ** 3 } }) }, build = 22631, bytes = Number(bytesText);
const inflate = (d: Uint8Array) => new Uint8Array(inflateRawSync(d));
const rand = (n: number) => new Uint8Array(randomBytes(n));
const file = (path: string): ByteSource => { const fd = openSync(path, 'r'); return { size: fstatSync(fd).size, read: (at: number, n: number) => { const b = new Uint8Array(n); readSync(fd, b, 0, n, at); return b; } } as ByteSource; };

/** A WinPE image, or the FAT volume of one alone (stage-nvme-ci.ps1): then with a table before it. */
function winpeImage(path: string): ByteSource {
  const f = file(path), first = 2048, sectors = f.size / SECTOR;
  if (Buffer.from(f.read(82, 5)).toString('latin1') !== 'FAT32') return f;
  const table = buildGpt({ diskSectors: first + sectors + 2048, diskGuid: randomGuid(rand), keep: null, parts: [{ type: TYPE_BASIC_DATA, guid: randomGuid(rand), firstLba: first, lastLba: first + sectors - 1, name: 'WINPE' }] }).primary;
  const all = (source: ByteSource) => ({ kind: 'range' as const, source, offset: 0, length: source.size });
  return concatSource([all(bytesSource(table)), { kind: 'zero', length: first * SECTOR - table.length }, all(f)]);
}

const name = readdirSync(join(packages, release)).find((f) => f.endsWith('.zip'))!;
const zip = new Uint8Array(readFileSync(join(packages, release, name)));
const sha256 = createHash('sha256').update(zip).digest('hex');
const selection = selectPackage(unzip(zip, inflate), board.id as BoardId, build, { target });
const { files } = finishExtras({ board: board.id, build, target, wifiSetting: true, files: [...selection.files,
  { path: DRIVERS_STAMP, data: new TextEncoder().encode(driverStamp({ release, commit: null, file: name, sha256, selection, board: board.id, build })) }] });
const tools = unzip(new Uint8Array(readFileSync(toolsPath)), inflate);
const root = tools.find((e) => /(^|\/)offline-install\.cmd$/.test(e.path))!.path.replace(/offline-install\.cmd$/, '');
const extras = [...files, ...tools.filter((e) => e.path.startsWith(root) && !e.path.endsWith('/')).map((e) => ({ path: `rk3576-tools/${e.path.slice(root.length)}`, data: e.data })),
  { path: 'chrome/defaults.xml', data: new TextEncoder().encode(chromeAssociations()) }, { path: CHROME_MSI.path, data: new TextEncoder().encode('stands for the installer') }];

// The eMMC before: the firmware's partition alone.
const head = buildGpt({ diskSectors: bytes / SECTOR, diskGuid: randomGuid(rand), keep: null, parts: [{ type: TYPE_BASIC_DATA, guid: randomGuid(rand), firstLba: FIRMWARE_FIRST_LBA, lastLba: FIRMWARE_LAST_LBA, name: 'uboot' }] }).primary;
const image = file(wimPath);
const plan = planStage({ board, target, diskBytes: bytes, head, winpe: winpeImage(winpePath), rand, appVersion: 'ci', extras,
  image: { source: image, name: 'install.wim', sha256: null, index: 1, edition: 'WinPE', build },
  setup: { skipSetup: { user: 'ci', password: 'not-a-secret', computerName: '', locale: 'en-US', keyboard: '', timeZone: 'UTC', autoLogonAlways: true }, ssh: false, sshKey: '', trim: { ...RECOMMENDED_TRIM }, rkTools: true } as never });
const fd = openSync(`\\\\.\\PhysicalDrive${disk}`, 'r+');
for (const r of plan.regions) {
  for (let at = 0; at < r.source.size; at += 1 << 20) {
    const b = r.source.read(at, Math.min(1 << 20, r.source.size - at));
    writeSync(fd, b, 0, b.length, r.lba * SECTOR + at);
  }
  console.log(`${r.label}: ${r.source.size} bytes at sector ${r.lba}`);
}
closeSync(fd);
console.log(plan.ini);
