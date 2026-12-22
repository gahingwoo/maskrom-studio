// A made-up TaishanPi 4M UEFI image (edk2-rk3588, tspi-4m_UEFI_Release_<v>.img; `device` names another board), for
// tests and the pretend RK3588, laid out as its build.sh makes it: a GPT made for
// a 16 MiB flash with one partition "uboot" (sectors 2048 to 18431), the idblock
// ("RKNS") at sector 64 and at sector 2048 a FIT with "edk2" and its other images
// by data-offset, and "nvdata" by data-position at 0x7C0000 (sector 15872), past
// the end of the file (13670 sectors, as the real one). No Node APIs.
import { buildGpt } from '../src/woa/gpt';
import { fdt } from './edk2-fixture';

const SECTOR = 512;
const LINUX_DATA = '0fc63daf-8483-4772-8e79-3d69d8477de4';
export const RK3588_IMAGE_SECTORS = 13670;

/** The settings' firmware volume header: gEfiSystemNvDataFvGuid at 16, FvLength 0x30000, "_FVH". */
export function rk3588Store(fill = 0xff): Uint8Array {
  const b = new Uint8Array(0x30000).fill(fill);
  b.fill(0, 0, 0x48);
  b.set([0x8d, 0x2b, 0xf1, 0xff, 0x96, 0x76, 0x8b, 0x4c, 0xa9, 0x85, 0x27, 0x47, 0x07, 0x5b, 0x4f, 0x50], 16);
  b.set([0x00, 0x00, 0x03, 0x00], 32);
  b.set(new TextEncoder().encode('_FVH'), 0x28);
  return b;
}

/** The image's partition table: "uboot" at 2048..18431 unless `parts` says otherwise; `diskSectors` 32768 (the flash). */
export function rk3588Gpt(parts: Array<{ name: string; first: number; last: number }> = [{ name: 'uboot', first: 2048, last: 18431 }], diskSectors = 32768) {
  return buildGpt({ diskSectors, diskGuid: '9b1e4a0c-3d5f-4c6e-8a7b-2f1d0e9c8b7a', keep: null,
    parts: parts.map((p, i) => ({ type: LINUX_DATA, guid: `5a0d3c1e-7b2f-4e8a-9c6d-1f2e3d4c5b${(0x60 + i).toString(16)}`, firstLba: p.first, lastLba: p.last, name: p.name })) });
}

/**
 * `seed` fills the firmware's sectors with a pattern, so two builds differ; `sectors` sets the file's
 * length; `nvPosition` moves the "nvdata" image; `parts` changes the GPT entries.
 */
export function rk3588Image(o: { seed?: number; sectors?: number; nvPosition?: number; edk2?: boolean; device?: string; parts?: Array<{ name: string; first: number; last: number }> } = {}): Uint8Array {
  const seed = o.seed ?? 1;
  const sectors = o.sectors ?? RK3588_IMAGE_SECTORS;
  const img = new Uint8Array(sectors * SECTOR);
  for (let i = 34 * SECTOR; i < img.length; i++) img[i] = (i * 7 + seed * 53) & 0xff;
  img.set(rk3588Gpt(o.parts).primary, 0);
  img.set([0x52, 0x4b, 0x4e, 0x53], 64 * SECTOR);
  const header = fdt({
    description: 'FIT Image with ATF/OP-TEE/UEFI',
    images: {
      ...(o.edk2 === false ? {} : { edk2: { 'data-size': 0x500000, 'data-offset': 0 } }),
      'atf-1': { 'data-size': 0x24000, 'data-offset': 0x500000 },
      fdt: { 'data-size': 0x1e95, 'data-offset': 0x5a0000 },
      nvdata: { 'data-size': 0x30000, 'data-position': o.nvPosition ?? 0x6c0000 },
    },
    configurations: { default: 'conf', conf: { description: o.device ?? 'tspi-4m' } },
  });
  img.set(header, 2048 * SECTOR);
  return img;
}
