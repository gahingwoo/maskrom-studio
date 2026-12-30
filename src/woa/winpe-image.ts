// The two WinPE images of a woa-rockchip release, and which install takes which.
//
// own:    woa-rockchip-winpe-*.img.xz, one FAT32 partition. Microsoft's NVMe driver is on in it, which the RK3576
//         boards start their drives with and which freezes an RK3588 with a drive in the slot.
// rk3588: the RK3588 installer (its tools/woa-deploy/rk3588), a WinPE of 24H2 with rk3xnvme11 in place of
//         stornvme and with SATA off. A FAT32 partition WINPE, and an empty one of several GB for the file of
//         somebody who installs by hand, which is not taken.
import { parsePrimaryGpt, SECTOR } from './gpt';
import type { WindowsTarget, WoaBoard } from './boards';

export type WinpeKind = 'own' | 'rk3588';

/** What startnet.cmd runs on the WinPE volume: the launcher of a staged install takes its place. */
export const WINPE_SCRIPT = { own: 'woa-debug/collect.cmd', rk3588: 'woa-deploy/deploy-rk3588.cmd' } as const;
/** The board's NVMe driver on the volume: the one sign that WinPE starts with a drive in the slot of an RK3588. */
export const WINPE_NVME = { own: 'woa-drivers/rk3xnvme11', rk3588: 'rk3576-drivers/drivers/rk3xnvme11' } as const;

/**
 * The WinPE an install needs. On an RK3588: the one that starts with an NVMe drive in the board, wherever Windows goes on
 * a board nobody here knows; the TaishanPi 4M's and Orange Pi 5 Pro's eMMC installs take the one they have run with.
 */
export function winpeKind(b: Pick<WoaBoard, 'soc' | 'more'>, target: WindowsTarget): WinpeKind {
  return b.soc === 'RK3588' && (!!b.more || target !== 'emmc') ? 'rk3588' : 'own';
}

/**
 * How much of an image is needed, from its first 34 sectors: up to the end of the WINPE partition when others follow it,
 * else (or when the table cannot be read, which the plan says later) all of it: null.
 */
export function winpeEnd(head: Uint8Array): number | null {
  try {
    const t = parsePrimaryGpt(head), p = t.partitions[0];
    return p?.name === 'WINPE' && t.partitions.length > 1 ? (p.lastLba + 1) * SECTOR : null;
  } catch { return null; }
}
