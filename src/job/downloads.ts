// What a job gets from the network before it writes, with the sizes the
// release lists give. The cache may have some of it already.

import type { Facts } from './facts';
import type { Choices } from './types';

export type DownloadId = 'firmware' | 'card-firmware' | 'winpe' | 'armbian' | 'drivers' | 'openssh' | 'chrome' | 'tools' | 'charsiu' | 'ehci';
/** `bytes`: null when no list says. */
export interface Download { id: DownloadId; bytes: number | null }

export function downloads(c: Choices, f: Facts): Download[] {
  const { task, board, releases: r } = f;
  if (!board || !task) return [];
  const firmware: Download = { id: 'firmware', bytes: (board.otherUefi ? f.other?.size : f.firmware?.size) ?? null };
  const winpe: Download = { id: 'winpe', bytes: r?.winpe?.size ?? null };
  switch (task) {
    case 'windows': return [
      ...(f.fresh ? [firmware] : []), winpe,
      ...(f.packageThere || r?.driversNeeded !== false ? [{ id: 'drivers' as const, bytes: f.driverRelease?.size ?? r?.winpe?.drivers?.size ?? null }] : []),
      ...(c.ssh ? [{ id: 'openssh' as const, bytes: null }] : []),
      ...(f.trim.chrome ? [{ id: 'chrome' as const, bytes: null }] : []),
      ...(f.tools ? [{ id: 'tools' as const, bytes: r?.winpe?.tools?.size ?? null }] : []),
      ...(f.charsiu ? [{ id: 'charsiu' as const, bytes: r?.charsiu?.size ?? null }] : []),
      ...(f.ehci ? [{ id: 'ehci' as const, bytes: null }] : []),
      ...(f.hybrid && !f.localImage ? [{ id: 'armbian' as const, bytes: f.hybridImage?.size ?? null }] : []),
    ];
    case 'add-armbian': case 'armbian': return [...(f.fresh ? [firmware] : []), ...(f.localImage ? [] : [{ id: 'armbian' as const, bytes: f.armbian?.size ?? null }])];
    case 'uefi': case 'uefi-keep': case 'usb-drive': return f.fileAsked ? [] : [firmware];
    case 'upgrade': return c.upgradeFrom === 'release' ? [firmware] : [];
    case 'uefi-sd': return [{ id: 'card-firmware', bytes: f.cardFirmware?.size ?? null }];
    case 'stick': return [winpe];
    default: return [];
  }
}
