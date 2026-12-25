/**
 * Time left for a long operation measured in bytes (a download, a MaskROM
 * write, a drive write), as gahingwoo/RKDevelopTool-GUI's progress.py does
 * it: the speed comes from the last few seconds only, so a write that slows
 * down (a busy eMMC, a flaky cable) shows it instead of averaging it away,
 * and nothing is shown until there is enough to go on.
 */

/** Speed is measured over this much recent time. */
export const ETA_WINDOW_MS = 10_000;
/** No estimate before this much time has passed. */
export const ETA_MIN_ELAPSED_MS = 3_000;
/** Updates closer together than this replace the last sample. */
const SAMPLE_GAP_MS = 200;

export class EtaTracker {
  readonly total: number;
  private readonly start: number;
  private samples: Array<[number, number]>;
  done = 0;

  /** from: bytes already done when the tracker starts (a resumed download), not counted as speed. */
  constructor(total: number, private readonly clock: () => number = () => Date.now(), from = 0) {
    this.total = Math.max(0, Math.floor(total));
    this.start = clock();
    this.done = Math.min(Math.max(0, Math.floor(from)), this.total);
    this.samples = [[this.start, this.done]];
  }

  update(done: number): void {
    const now = this.clock();
    this.done = Math.min(Math.max(Math.floor(done), this.done), this.total);
    const last = this.samples[this.samples.length - 1];
    if (this.samples.length > 1 && now - last[0] < SAMPLE_GAP_MS) this.samples[this.samples.length - 1] = [now, this.done];
    else this.samples.push([now, this.done]);
    // Keep one sample at or before the window's start as the baseline.
    while (this.samples.length > 2 && this.samples[1][0] <= now - ETA_WINDOW_MS) this.samples.shift();
  }

  /** Bytes per second over the recent window, or null. */
  speed(): number | null {
    const [t0, b0] = this.samples[0];
    const [t1, b1] = this.samples[this.samples.length - 1];
    if (t1 - t0 <= 0 || b1 <= b0) return null;
    return ((b1 - b0) * 1000) / (t1 - t0);
  }

  /** Seconds left at the recent speed, or null while there is not enough to go on. */
  eta(): number | null {
    if (this.clock() - this.start < ETA_MIN_ELAPSED_MS || this.done <= 0 || this.done >= this.total) return null;
    const s = this.speed();
    return s ? (this.total - this.done) / s : null;
  }
}

/** The message key and values for "about N min left", or null for no estimate. */
export function etaMessage(seconds: number | null): { key: 'eta.min' | 'eta.lessMin'; n: number } | null {
  if (seconds === null || !Number.isFinite(seconds)) return null;
  if (seconds < 60) return { key: 'eta.lessMin', n: 1 };
  return { key: 'eta.min', n: Math.round(seconds / 60) };
}

/**
 * One tracker per progress bar: a new one when the total changes or the
 * count goes back (the next file, a retry).
 */
export class EtaBoard {
  private trackers = new Map<string, EtaTracker>();
  constructor(private readonly clock: () => number = () => Date.now()) {}

  update(id: string, done: number, total: number): number | null {
    if (!(total > 0)) { this.trackers.delete(id); return null; }
    let tr = this.trackers.get(id);
    if (!tr || tr.total !== Math.floor(total) || done < tr.done) {
      tr = new EtaTracker(total, this.clock, done);
      this.trackers.set(id, tr);
    }
    tr.update(done);
    return tr.eta();
  }

  clear(): void { this.trackers.clear(); }
}

/**
 * What is shown of it: the minutes go down as they come, and up only when it stays so for a while. An estimate that goes
 * back and forth between two numbers tells nobody anything.
 */
export class SteadyMinutes {
  private shown = new Map<string, { n: number; higher: number | null }>();
  constructor(private readonly clock: () => number = () => Date.now()) {}
  show(id: string, m: ReturnType<typeof etaMessage>): ReturnType<typeof etaMessage> {
    const was = this.shown.get(id);
    if (!m) return was ? this.words(was.n) : null;
    const n = m.key === 'eta.lessMin' ? 0 : m.n;
    if (!was || n <= was.n) { this.shown.set(id, { n, higher: null }); return m; }
    if (was.higher === null) was.higher = this.clock();
    if (this.clock() - was.higher >= HOLD_MS) { this.shown.set(id, { n, higher: null }); return m; }
    return this.words(was.n);
  }
  private words(n: number): ReturnType<typeof etaMessage> { return n === 0 ? { key: 'eta.lessMin', n: 1 } : { key: 'eta.min', n }; }
  clear(): void { this.shown.clear(); }
}
const HOLD_MS = 8_000;
