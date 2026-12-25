import { describe, expect, it } from 'vitest';
import { ETA_MIN_ELAPSED_MS, ETA_WINDOW_MS, EtaBoard, EtaTracker, etaMessage } from '../src/shared/eta';
import { MESSAGES } from '../src/renderer/messages';

const clockAt = () => {
  const c = { now: 1_000_000, tick: (ms: number) => { c.now += ms; } };
  return c;
};

describe('time left', () => {
  it('says nothing until enough time has passed', () => {
    const c = clockAt();
    const tr = new EtaTracker(100e6, () => c.now);
    expect(tr.eta()).toBeNull();
    c.tick(1000); tr.update(10e6);
    expect(tr.eta()).toBeNull();
    c.tick(ETA_MIN_ELAPSED_MS); tr.update(50e6);
    // 50 MB in 4 s = 12.5 MB/s, 50 MB left = 4 s.
    expect(tr.eta()).toBeCloseTo(4, 5);
  });

  it('follows the recent speed, not the average', () => {
    const c = clockAt();
    const tr = new EtaTracker(1000e6, () => c.now);
    // 20 s at 20 MB/s, then 20 s at 5 MB/s.
    for (let i = 1; i <= 20; i++) { c.tick(1000); tr.update(i * 20e6); }
    for (let i = 1; i <= 20; i++) { c.tick(1000); tr.update(400e6 + i * 5e6); }
    expect(tr.speed()).toBeCloseTo(5e6, -3);
    expect(tr.eta()).toBeCloseTo((1000e6 - 500e6) / 5e6, 3);
    expect(ETA_WINDOW_MS).toBe(10_000);
  });

  it('has no estimate when nothing moves or the end is reached', () => {
    const c = clockAt();
    const tr = new EtaTracker(100, () => c.now);
    c.tick(5000); tr.update(0);
    expect(tr.eta()).toBeNull();
    c.tick(5000); tr.update(100);
    expect(tr.eta()).toBeNull();
  });

  it('never counts backwards or past the total', () => {
    const c = clockAt();
    const tr = new EtaTracker(100, () => c.now);
    c.tick(1000); tr.update(60);
    c.tick(1000); tr.update(40);
    expect(tr.done).toBe(60);
    tr.update(500);
    expect(tr.done).toBe(100);
  });

  it('does not count bytes done before it started as speed', () => {
    const c = clockAt();
    const tr = new EtaTracker(100e6, () => c.now, 90e6);
    c.tick(4000); tr.update(94e6);
    // 4 MB in 4 s, 6 MB left.
    expect(tr.eta()).toBeCloseTo(6, 5);
  });

  it('starts over for a new total or when the count goes back', () => {
    const c = clockAt();
    const b = new EtaBoard(() => c.now);
    for (let i = 1; i <= 5; i++) { c.tick(1000); b.update('write', i * 10, 100); }
    expect(b.update('write', 50, 100)).not.toBeNull();
    c.tick(1000);
    expect(b.update('write', 5, 100)).toBeNull();
    expect(b.update('write', 5, 200)).toBeNull();
    expect(b.update('write', 0, 0)).toBeNull();
  });

  it('words it as minutes, both languages', () => {
    expect(etaMessage(null)).toBeNull();
    expect(etaMessage(Infinity)).toBeNull();
    expect(etaMessage(20)).toEqual({ key: 'eta.lessMin', n: 1 });
    expect(etaMessage(60)).toEqual({ key: 'eta.min', n: 1 });
    expect(etaMessage(150)).toEqual({ key: 'eta.min', n: 3 });
    expect(etaMessage(14 * 60 + 10)).toEqual({ key: 'eta.min', n: 14 });
    for (const k of ['eta.min', 'eta.lessMin']) {
      expect(MESSAGES[k]?.en, k).toBeTruthy();
      expect(MESSAGES[k]?.['zh-CN'], k).toBeTruthy();
    }
    expect(MESSAGES['eta.min'].en).toContain('{n}');
  });

  it('no "not measured" write times are left in the texts', () => {
    for (const k of ['s.time.windows', 's.time.windows.drive', 's.time.armbian', 'review.written.maskrom']) {
      const v = MESSAGES[k];
      expect(`${v.en}`, k).not.toMatch(/not (been )?measured/i);
      expect(`${v['zh-CN']}`, k).not.toMatch(/未实测/);
    }
  });
});

describe('the minutes that are shown', () => {
  it('go down at once, and up only when it stays so', async () => {
    const { SteadyMinutes } = await import('../src/shared/eta');
    let now = 0;
    const s = new SteadyMinutes(() => now), min = (n: number) => ({ key: 'eta.min' as const, n }), at = (ms: number, n: number) => { now = ms; return s.show('write', min(n))?.n; };
    expect([at(0, 9), at(1000, 8), at(2000, 9), at(3000, 8), at(4000, 9), at(5000, 7)]).toEqual([9, 8, 8, 8, 8, 7]);
    expect([at(6000, 12), at(10000, 12), at(14000, 12)], 'a slow stretch').toEqual([7, 7, 12]);
    now = 15000;
    expect(s.show('write', { key: 'eta.lessMin', n: 1 })).toEqual({ key: 'eta.lessMin', n: 1 });
    now = 16000;
    expect(s.show('write', min(2)), 'not back to minutes for a moment').toEqual({ key: 'eta.lessMin', n: 1 });
    expect(s.show('write', null), 'no estimate for a moment: the last one').toEqual({ key: 'eta.lessMin', n: 1 });
  });
});
