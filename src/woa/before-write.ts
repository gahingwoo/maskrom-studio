// What every eMMC write over MaskROM needs before its plan is made, and what
// is said when a job fails after that. The write flow (maskrom-regions.ts)
// reads the partition table once and goes on without it; here it is read
// again, and without it, or without the copy kept on the computer, nothing
// is written: a table that could not be read must never look like an empty
// eMMC.

import type { WatchedRunner } from '../maskrom/checked-runner';
import type { LoaderModeJob } from '../maskrom/loader-mode';
import { STORAGES } from '../maskrom/boards';
import { emmcStorageProblem } from './armbian-once';
import type { WoaBoard } from './boards';
import { spiStorageProblem } from './spi-image';
import type { Probe, RegionResult } from './maskrom-regions';
import { PRIMARY_SECTORS, SECTOR } from './gpt';
import { tableOn } from './install-or-update';
import { readPreWriteBackup, type PreWriteBackup } from './pre-write-backup';

/** What a board in Loader mode is asked for before the job (maskrom/loader-mode.ts). `kind`: the job's (woa-worker.ts); `windows`: over the Rockusb driver. */
export function loaderModeJob(board: WoaBoard, kind: string, closed: boolean, windows = false): LoaderModeJob {
  return {
    board: board.name, soc: board.soc, storage: board.spi ? STORAGES.spinor : STORAGES.emmc, closed,
    storageProblem: (bytes) => spiStorageProblem(board, bytes) ?? emmcStorageProblem(board, bytes),
    // rkdeveloptool writes a partition table (gpt) in MaskROM mode only; the same on every system.
    needsMaskrom: kind === 'factory' ? 'an update.img brings its own partition table and boot loader' : windows ? 'on Windows every job is written with the app\'s own loader' : null,
    // Windows may install the driver for the board in its other mode first.
    ...(windows ? { returnTimeout: 60000, settleMs: 2000 } : {}),
  };
}

/** What the eMMC holds by its partition table; `none`: no table of any kind. */
export type Lost = ReturnType<typeof tableOn>;

export type Kept = { probe: Probe & { head: Uint8Array }; backup: PreWriteBackup; lost: Lost } | { stop: string };

export async function keepEmmc(boardId: string, p: Probe, log: (line: string) => void): Promise<Kept> {
  const whole = (h: Uint8Array | null | undefined): h is Uint8Array => !!h && h.length === PRIMARY_SECTORS * SECTOR;
  const unread = (lba: number) => ({ stop: `Reading the eMMC failed at sector ${lba}, so what is on it is not known. Nothing was written.` });
  let head = p.head;
  if (!whole(head)) {
    log('The partition table is read again.');
    head = p.read ? await p.read(0, PRIMARY_SECTORS) : null;
  }
  if (!whole(head)) return unread(0);
  // A read that fails while the copy is made: the copy would lack the settings without anybody noticing.
  let bad: number | null = null;
  const read: Probe['read'] = p.read && (async (lba, n) => {
    const d = await p.read!(lba, n);
    if (!d || d.length !== n * SECTOR) bad ??= lba;
    return d;
  });
  const backup = await readPreWriteBackup(boardId, { ...p, head, ...(read ? { read } : {}) }, log);
  if (bad !== null) return unread(bad);
  if (!backup) return unread(0);
  return { probe: { ...p, head }, backup, lost: tableOn(head) };
}

/** `partly`: the storage a failed job may have left without a complete system. */
export type JobOutcome = RegionResult & { partly?: string };

/**
 * The result as the page gets it. `strict`: a sample past the first 32 MiB that is wrong or cannot be read
 * is a failure; 0xCC filler is "not known" either way (the RK3576 loader's reads there).
 */
export function outcome(r: RegionResult, storage: string, run: Pick<WatchedRunner, 'wrote' | 'fault'>, strict = false): JobOutcome {
  const started = run.wrote();
  const fault = run.fault();
  let out: RegionResult = r;
  if (!r.ok && fault !== null) {
    out = { ok: false, written: r.written, reason: `${fault}${started ? '' : ' Nothing was written.'}`,
      ...(r.detail === fault || r.reason === fault ? {} : { detail: r.detail ?? r.reason }) };
  } else if (r.ok && strict && r.checks && r.checks.unsure > 0) {
    out = { ok: false, written: r.written, reason: `${r.checks.unsure} of ${r.checks.samples} samples do not read back as written. The full log names the sectors.` };
  } else if (!r.ok && !started && /^Writing .* failed \(rkdeveloptool exit -?\d+\)\.$/.test(r.reason)) {
    out = { ...r, reason: `${r.reason} Nothing was written.` };
  }
  return !out.ok && started ? { ...out, partly: storage } : out;
}
