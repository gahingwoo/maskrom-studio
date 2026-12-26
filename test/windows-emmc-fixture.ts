// An eMMC of a TaishanPi 3M with this board's firmware and a small real NTFS volume as its Windows, for the tests of
// "Add Armbian beside Windows": what lies where, in sectors.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildGpt, SECTOR, TYPE_BASIC_DATA, TYPE_ESP, TYPE_RK_FIRMWARE, type NewPartition } from '../src/woa/gpt';
import { edk2Image } from './edk2-fixture';

/** A TaishanPi 3M with 64 GB. */
export const DISK = 121110528;
export const GIB = (1024 ** 3) / SECTOR;
export const WIN_FIRST = 368640;
export const TYPE_MSR = 'e3c9e316-0b5c-4db8-817d-f92df00215ae';
export const g = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const FW: NewPartition = { type: TYPE_RK_FIRMWARE, guid: g(1), firstLba: 64, lastLba: 131071, name: 'firmware' };
export const ESP: NewPartition = { type: TYPE_ESP, guid: g(2), firstLba: 131072, lastLba: 131072 + 204800 - 1, name: 'EFI system partition' };
export const MSR: NewPartition = { type: TYPE_MSR, guid: g(3), firstLba: 335872, lastLba: 335872 + 32768 - 1, name: 'Microsoft reserved partition' };
export const win = (lastLba: number): NewPartition => ({ type: TYPE_BASIC_DATA, guid: g(4), firstLba: WIN_FIRST, lastLba, name: 'Basic data partition' });

/** The first sector of a FAT32 volume, as far as it is looked at. */
export const fatBoot = () => { const b = new Uint8Array(SECTOR); b.set(new TextEncoder().encode('FAT32   '), 82); b[510] = 0x55; b[511] = 0xaa; return b; };

/** `volume`: windows.ntfs.gz of the fixtures. `spl`: the firmware can start Armbian. */
export function windowsEmmc(volume: Uint8Array, o: { spl?: boolean; parts?: NewPartition[] } = {}): Array<{ lba: number; data: Uint8Array }> {
  const t = buildGpt({ diskSectors: DISK, diskGuid: g(99), keep: null, parts: o.parts ?? [FW, ESP, MSR, win(WIN_FIRST + 40 * GIB - 1)] });
  const image = edk2Image({ boot: true });
  if (o.spl !== false) image.set(new TextEncoder().encode('ArmbianOnce/1'), 64 * SECTOR + 4000);
  return [{ lba: 64, data: image.slice(64 * SECTOR) }, { lba: 0, data: t.primary }, { lba: t.backupStart, data: t.backup }, { lba: ESP.firstLba, data: fatBoot() }, { lba: WIN_FIRST, data: volume }];
}
export const ntfsVolume = (file: string | URL) => new Uint8Array(gunzipSync(readFileSync(file)));
