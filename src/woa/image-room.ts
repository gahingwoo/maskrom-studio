// Whether a Windows image can fit a board's eMMC at all, said when the image
// is chosen instead of after every download, with the board connected
// (stage-layout.ts planStage, which decides on the real size). While the board
// installs, the image, WinPE and the applied Windows are on the eMMC together:
// on the TaishanPi 1M's 16 GB that leaves room for a small image only.

import type { WindowsTarget, WoaBoard } from './boards';

/** stage-layout.ts MIN_WINDOWS_BYTES. */
const MIN_WINDOWS = 16 * 1024 ** 3;
/** Less than any release's WinPE volume, so that nothing is refused here that could still fit. */
const WINPE = 500e6;
const MiB = 1024 ** 2;

/** The largest install image for the largest eMMC the board is sold with; null where the eMMC is not the target. */
export function largestImage(b: WoaBoard, target: WindowsTarget): { bytes: number; emmcGB: number } | null {
  if (target !== 'emmc' || !b.emmc) return null;
  const emmcGB = Math.max(...b.emmc.sizesGB);
  const windows = b.uncompressedWindows ? Math.max(b.uncompressedWindows.minBytes, MIN_WINDOWS) : b.smallWindows?.minBytes ?? MIN_WINDOWS;
  return { bytes: emmcGB * 1e9 - (b.otherUefi ? 16 : 64) * MiB - WINPE - windows, emmcGB };
}
