// A made-up TaishanPi 1M UEFI image (quartz64_uefi, TAISHANPI-1M_EFI.img), for
// tests and the pretend RK3566: 16 MiB, a GPT with "loader" (sectors 64 to
// 20479) and "uboot" (20480 to 30719), as its Makefile makes it; at sector
// 20480 a FIT whose image "uboot" (the UEFI firmware volume, 2 MiB) is at
// data-position 0x100000, and in it, at 0x1e0000 (sector 26368), the header
// of the UEFI settings' firmware volume. No Node APIs: the pretend board's
// worker and the Electron run use it too.
import { buildGpt } from '../src/woa/gpt';
import { fdt } from './edk2-fixture';

export const RK356X_IMAGE_BYTES = 16 * 1024 * 1024;
const SECTOR = 512;
const LINUX_DATA = '0fc63daf-8483-4772-8e79-3d69d8477de4';

/** The settings' firmware volume header: gEfiSystemNvDataFvGuid at 16, FvLength 0x20000, "_FVH". */
export function rk356xStore(fill = 0xff): Uint8Array {
  const b = new Uint8Array(0x20000).fill(fill);
  b.fill(0, 0, 0x48);
  b.set([0x8d, 0x2b, 0xf1, 0xff, 0x96, 0x76, 0x8b, 0x4c, 0xa9, 0x85, 0x27, 0x47, 0x07, 0x5b, 0x4f, 0x50], 16);
  b.set([0x00, 0x00, 0x02, 0x00], 32);
  b.set(new TextEncoder().encode('_FVH'), 0x28);
  return b;
}

/** The settings as the image carries them: an empty variable store and a valid FTW working block (Rk356x.fdf). */
export function rk356xEmptyStore(): Uint8Array {
  const b = new Uint8Array(0x20000).fill(0xff);
  const put = (at: number, hex: string) => b.set(hex.match(/../g)!.map((x) => parseInt(x, 16)), at);
  put(0, '000000000000000000000000000000008d2bf1ff96768b4ca9852747075b4f5000000200000000005f465648fffe04004800'
    + '19f90000000220000000001000000000000000000000782cf3aa7b949a43a1802e144ec37792b8df00005afe000000000000');
  put(0xf000, '2b29589e687c7d49a0ce6500fd9f1b952caf2c64feffffffe00f000000000000');
  return b;
}

/**
 * `seed` fills the firmware's sectors with a pattern, so two builds differ; `fdPosition` and
 * `fdSize` move or resize the UEFI image in the FIT; `parts` changes the GPT entries.
 */
export function rk356xImage(o: { seed?: number; fdPosition?: number; fdSize?: number; store?: boolean; parts?: Array<{ name: string; first: number; last: number }> } = {}): Uint8Array {
  const seed = o.seed ?? 1;
  const img = new Uint8Array(RK356X_IMAGE_BYTES);
  for (let i = 64 * SECTOR; i < 30720 * SECTOR; i++) img[i] = (i * 13 + seed * 101) & 0xff;
  const parts = o.parts ?? [{ name: 'loader', first: 64, last: 20479 }, { name: 'uboot', first: 20480, last: 30719 }];
  const gpt = buildGpt({ diskSectors: 32768, diskGuid: '010b4985-3e76-48af-a39e-c128b13a5b8f', keep: null,
    parts: parts.map((p, i) => ({ type: LINUX_DATA, guid: `c82ca31e-c72b-493e-8b56-32a10bdaad${(0x6d + i).toString(16)}`, firstLba: p.first, lastLba: p.last, name: p.name })) });
  img.set(gpt.primary, 0);
  img.set(gpt.backup, gpt.backupStart * SECTOR);
  img.set([0x52, 0x4b, 0x4e, 0x53], 64 * SECTOR);
  const fit = 20480 * SECTOR;
  const position = o.fdPosition ?? 0x100000;
  img.set(fdt({
    description: 'FIT Image with ATF/OP-TEE/UEFI',
    images: {
      uboot: { 'data-size': o.fdSize ?? 0x200000, 'data-position': position },
      'atf-1': { 'data-size': 0x1a000, 'data-position': 0x300000 },
    },
    configurations: { default: 'conf', conf: { description: 'rk3568-lckfb-tspi' } },
  }), fit);
  if (o.store !== false) img.set(rk356xStore(), fit + position + 0x1e0000);
  return img;
}
