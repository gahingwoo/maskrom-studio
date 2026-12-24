// The table of who holds what (main/resources.ts): the rules every holder depends on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Resources, THE_BOARD, WINDOW, type Acquired, type Held, type Lease } from '../src/main/resources';
import { clientName } from '../src/ai/protocol';

const port = { kind: 'serial', id: '/dev/ttyUSB0' } as const;
const mine = { ...port, owner: WINDOW, purpose: 'log' };
const theirs = { ...port, owner: 'Claude', purpose: 'reading the log', client: 7 };
const got = (r: Acquired): Lease => { if (!r.ok) throw new Error(`held by ${r.heldBy}`); return r; };
/** Lets what onEnd started settle. */
const settle = async () => { await vi.advanceTimersByTimeAsync(0); };

let r: Resources;
beforeEach(() => { vi.useFakeTimers(); r = new Resources(); });
afterEach(() => { vi.useRealTimers(); });

describe('busy', () => {
  it('says who holds it and for what, and leaves the holder alone', () => {
    const onEnd = vi.fn();
    got(r.acquire({ ...theirs, onEnd }));
    expect(r.acquire(mine)).toEqual({ ok: false, heldBy: 'Claude', purpose: 'reading the log' });
    expect(r.acquire(theirs), 'not twice by the same one either').toMatchObject({ ok: false });
    expect(onEnd).not.toHaveBeenCalled();
    expect(r.list()).toEqual([{ ...port, owner: 'Claude', purpose: 'reading the log', since: Date.now(), expiresAt: null, viewers: [], writing: false }]);
  });
  it('another port, and the board under each of its two kinds, are free', () => {
    got(r.acquire(mine));
    got(r.acquire({ ...mine, id: '/dev/ttyUSB1' }));
    got(r.acquire({ kind: 'rockusb', id: THE_BOARD, owner: WINDOW, purpose: 'x' }));
    got(r.acquire({ kind: 'usbdisk', id: THE_BOARD, owner: WINDOW, purpose: 'x' }));
  });
  it('a late release does not free what somebody else holds by now', () => {
    const a = got(r.acquire(mine));
    a.release();
    got(r.acquire(theirs));
    a.release();
    a.writing(true);
    expect(r.list()).toMatchObject([{ owner: 'Claude', writing: false }]);
  });
  it('whenFree takes over from one that is closing, and gives up on one that works', async () => {
    const a = got(r.acquire(mine));
    const next = r.whenFree(theirs, 5000);
    setTimeout(a.release, 2000);
    await vi.advanceTimersByTimeAsync(2000);
    const b = got(await next);
    const third = r.whenFree(mine, 5000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await third).toMatchObject({ ok: false, heldBy: 'Claude' });
    b.release();
    expect(r.list()).toEqual([]);
    expect(r.listenerCount('change')).toBe(0);
  });
  it('no assistant can pass for the window', () => {
    expect(clientName(WINDOW)).not.toBe(WINDOW);
  });
});

describe('expiry', () => {
  it('closes the device first, then frees it', async () => {
    let closed!: () => void;
    const onEnd = vi.fn(() => new Promise<void>((res) => { closed = res; }));
    got(r.acquire({ ...theirs, expiresAt: Date.now() + 60_000, onEnd }));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(onEnd).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onEnd.mock.calls).toEqual([['expired']]);
    expect(r.acquire(mine).ok, 'still open').toBe(false);
    closed();
    await settle();
    expect(r.acquire(mine).ok).toBe(true);
  });
  it('one that cannot be closed properly does not stay for ever', async () => {
    got(r.acquire({ ...theirs, expiresAt: Date.now() + 1, onEnd: () => { throw new Error('gone'); } }));
    await vi.advanceTimersByTimeAsync(1);
    expect(r.list()).toEqual([]);
  });
  it('a time beyond what a timer can take does not end at once', async () => {
    const expiresAt = Date.now() + 40 * 86400e3;
    got(r.acquire({ ...theirs, expiresAt }));
    await vi.advanceTimersByTimeAsync(39 * 86400e3);
    expect(r.list()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(86400e3);
    expect(r.list()).toEqual([]);
  });
  it('a released one does not end again', async () => {
    const onEnd = vi.fn();
    got(r.acquire({ ...theirs, expiresAt: Date.now() + 10, onEnd })).release();
    got(r.acquire(mine));
    await vi.advanceTimersByTimeAsync(100);
    expect(onEnd).not.toHaveBeenCalled();
    expect(r.list()).toHaveLength(1);
  });
});

describe('a write', () => {
  it.each([['time', 'expired'], ['a lost connection', 'gone']] as const)('is not ended by %s, only afterwards', async (_x, why) => {
    const onEnd = vi.fn();
    const a = got(r.acquire({ ...theirs, onEnd, ...(why === 'expired' ? { expiresAt: Date.now() + 10 } : {}) }));
    a.writing(true);
    if (why === 'gone') r.clientGone(7);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onEnd).not.toHaveBeenCalled();
    expect(r.acquire(mine)).toMatchObject({ ok: false, heldBy: 'Claude' });
    expect(r.list()).toMatchObject([{ writing: true }]);
    a.writing(false);
    await settle();
    expect(onEnd.mock.calls).toEqual([[why]]);
    expect(r.list()).toEqual([]);
  });
});

describe('a client that disconnects or crashes', () => {
  it('lets go of all it holds and reads, and of nothing else', async () => {
    const onEnd = vi.fn();
    got(r.acquire({ ...theirs, onEnd }));
    got(r.acquire({ ...mine, id: 'COM4' }));
    // Another connection under the same name.
    got(r.acquire({ ...theirs, id: 'COM5', client: 8 }));
    r.view({ kind: 'serial', id: 'COM4', viewer: 'Claude', client: 7 });
    r.view({ kind: 'serial', id: 'COM4', viewer: 'command line', client: 9 });
    r.clientGone(7);
    await settle();
    expect(onEnd.mock.calls).toEqual([['gone']]);
    expect(r.list().map((x) => [x.id, x.viewers])).toEqual([['COM4', ['command line']], ['COM5', []]]);
  });
});

it('viewers come and go, and end with the entry', () => {
  const seen: Held[][] = [];
  r.on('change', (l) => seen.push(l));
  expect(r.view({ ...port, viewer: 'Claude' })).toBeNull();
  const a = got(r.acquire(mine));
  const v = r.view({ ...port, viewer: 'Claude' })!;
  expect(seen.at(-1)![0].viewers).toEqual(['Claude']);
  v.leave();
  expect(seen.at(-1)![0].viewers).toEqual([]);
  const w = r.view({ ...port, viewer: 'Claude' })!;
  a.release();
  const n = seen.length;
  w.leave();
  expect(seen).toHaveLength(n);
  expect(seen.at(-1)).toEqual([]);
});
