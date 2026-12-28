// Reading back what was written, and leaving that out. The first 32 MiB hold
// the partition table, the boot loader and the firmware: they are always
// read back, and first. The person may skip the rest, while it runs or by
// the setting "Check what was written"; the job then ends as it always does.
//
// Everything is compared with the SHA-256 made while it was written, so the
// source is not read a second time.
//
// No Electron and no Node here: the writer with administrator rights, the
// main process, the worker and the tests use the same rules.

import type { ByteSource } from '../maskrom/rkcore';
import { sliceSource } from '../woa/pieces';

export const HEAD_BYTES = 32 * 1024 * 1024;

/** Set by the person while the job runs, or before it. */
export interface SkipCheck { on: boolean }

interface Placed { lba: number; source: ByteSource }
export const inHead = (r: { lba: number }): boolean => r.lba * 512 < HEAD_BYTES;

/** The same regions in the same order, but none of them on both sides of the 32 MiB. */
export function cutAtHead<R extends Placed>(regions: R[]): R[] {
  return regions.flatMap((r) => {
    const first = HEAD_BYTES - r.lba * 512;
    if (first <= 0 || r.source.size <= first) return [r];
    return [{ ...r, source: sliceSource(r.source, 0, first) }, { ...r, lba: HEAD_BYTES / 512, source: sliceSource(r.source, first, r.source.size - first) }];
  });
}

/** In which order they are read back: what cannot be skipped goes first. */
export const checkOrder = <R extends { lba: number }>(regions: R[]): R[] => [...regions.filter(inHead), ...regions.filter((r) => !inHead(r))];

/** For the log, the same words everywhere. */
export const checkedLog = (checked: number, total: number, skipped: boolean): string => (skipped
  ? `Check skipped: ${checked} of ${total} bytes were read back and are equal, the first 32 MiB among them. The rest was not read.`
  : `All ${total} bytes read back and equal.`);
