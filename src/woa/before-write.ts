// What every eMMC write over MaskROM needs before its plan is made, and what
// is said when a job fails after that. The write flow (maskrom-regions.ts)
// reads the partition table once and goes on without it; here it is read
// again, and without it, or without the copy kept on the computer, nothing
// is written: a table that could not be read must never look like an empty
// eMMC.

import type { RockusbRunner } from '../rockusb/runner';
import type { Probe, RegionResult } from './maskrom-regions';
import { PRIMARY_SECTORS, SECTOR } from './gpt';
import { tableOn } from './install-or-update';
import { readPreWriteBackup, type PreWriteBackup } from './pre-write-backup';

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
 * The result as the page gets it. `started`: something may have been written. Over the Rockusb driver a sample
 * past the first 32 MiB that is wrong or cannot be read is a failure; 0xCC filler is still "not known" (the
 * RK3576 loader's reads there).
 */
export function outcome(r: RegionResult, storage: string, started: boolean, rockusb: RockusbRunner | null): JobOutcome {
  let out: RegionResult = r;
  const fault = rockusb?.fault() ?? null;
  if (!r.ok && fault !== null) {
    out = { ...r, reason: `${fault}${started ? '' : ' Nothing was written.'}`, ...(r.reason.includes(fault) || r.detail === fault ? {} : { detail: r.reason }) };
    if (r.detail === fault) delete (out as { detail?: string }).detail;
  } else if (rockusb && r.ok && r.checks && r.checks.unsure > 0) {
    out = { ok: false, written: r.written, reason: `${r.checks.unsure} of ${r.checks.samples} samples do not read back as written. The full log names the sectors.` };
  }
  if (!out.ok && rockusb && !started && /^Writing .* failed \(rkdeveloptool exit \d+\)\.$/.test(out.reason)) out = { ...out, reason: `${out.reason} Nothing was written.` };
  return !out.ok && started ? { ...out, partly: storage } : out;
}
