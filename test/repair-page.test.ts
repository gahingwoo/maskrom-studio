// "Repair Windows" from its page to the pretend disk: the way through the
// main process (usb-disk.ts), what is kept first, and what the page offers.
import { readFileSync } from 'node:fs';
import { MessageChannel } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { MESSAGES } from '../src/renderer/messages';
import { serveUsbDisk } from '../src/main/usb-disk';
import { OUR_DRIVERS } from '../src/repair/drivers';
import { decodeKept } from '../src/repair/copy';
import { RepairSession, type Fault, type UsbSide } from '../src/repair/session';
import { fail, ok } from '../src/rockusb/frames';
import { DISK_OP, decodeOpen, isSession } from '../src/usbdisk/frames';
import { parseInfo, PLACE_BYTES } from '../src/usbdisk/contract';
import { openOver } from '../src/usbdisk/port';
import { crc32, buildGpt, randomGuid, SECTOR, TYPE_BASIC_DATA } from '../src/woa/gpt';
import { infoBlock, TOKEN } from './fake-usb-disk';
import { openPage, type Opened } from './page-harness';

const VOLUME = new Uint8Array(gunzipSync(readFileSync(new URL('./fixtures/ntfs/windows.ntfs.gz', import.meta.url))));

function board(o: { flags?: number; code?: string } = {}) {
  const bytes = 2048 * SECTOR + VOLUME.length + (1 << 20);
  const data = new Uint8Array(bytes);
  const guid = (x: number) => randomGuid((n) => new Uint8Array(n).fill(x));
  const g = buildGpt({ diskSectors: bytes / SECTOR, diskGuid: guid(7), keep: null, parts: [{ type: TYPE_BASIC_DATA, guid: guid(9), name: 'Windows', firstLba: 2048, lastLba: 2047 + VOLUME.length / SECTOR } as never] }) as unknown as { primary: Uint8Array };
  data.set(g.primary); data.set(VOLUME, 2048 * SECTOR);
  const info = infoBlock({ board: 'tspi3m', bytes, token: TOKEN, flags: o.flags ?? 3, protect: [] });
  info.set(new TextEncoder().encode(o.code ?? '123456'), 144);
  new DataView(info.buffer).setUint32(508, crc32(info.subarray(0, 508)), true);
  const s = { data, writes: 0, ended: 0, opens: 0 };
  const helper = { close: () => {}, ask: async (r: Uint8Array) => {
    const v = new DataView(r.buffer, r.byteOffset, r.byteLength), at = () => Number(v.getBigUint64(1, true));
    if (r[0] === DISK_OP.open) { const q = decodeOpen(r); if (!q.look) { if (!isSession(parseInfo(info), q)) return fail('no', 0); s.opens++; } return ok(info.slice(0, 512)); }
    if (r[0] === DISK_OP.write) { data.set(r.subarray(9), at()); s.writes++; return ok(); }
    if (r[0] === DISK_OP.read) return ok(data.slice(at(), at() + v.getUint32(9, true)));
    if (r[0] === DISK_OP.end) s.ended = r[1];
    return ok();
  } };
  const { port1, port2 } = new MessageChannel();
  serveUsbDisk({ post: (m: unknown) => port2.postMessage(m), onMessage: (cb: (m: unknown) => void) => { port2.on('message', cb); }, onClose: (cb: () => void) => { port2.on('close', cb); } } as never, {
    drives: async () => [{ device: '/dev/sdz', description: 'Rockchip USB Disk eMMC', size: bytes, isUSB: true, isSystem: false, isRemovable: true, isReadOnly: false, isCard: false, isVirtual: false, mountpoints: [], busType: 'USB', raw: '/dev/sdz', error: null }] as never,
    helper: async () => helper, platform: 'linux', waitMs: 300, sleep: async () => {},
  });
  const usb = openOver(port1 as never, () => {}, () => {});
  const side: UsbSide = { look: (b) => usb.look(b, true), open: usb.open };
  return { s, side, close: () => port1.close(), bytes: PLACE_BYTES };
}
const session = (b: ReturnType<typeof board>, o: { same?: boolean; keep?: string | null } = {}) => {
  const kept: Array<{ name: string; data: Uint8Array }> = [];
  const r = new RepairSession('tspi3m', b.side, { log: () => {}, progress: () => {}, sameCode: async (c) => c === '123456' && o.same !== false, keep: async (f) => { if (o.keep) return o.keep; kept.push(...f); return null; } });
  return { r, kept };
};

describe('one visit to the board', () => {
  it.each([3, 11])('opens a session from the menu and one for a person (flags %i), changes, takes back, ends', async (flags) => {
    const b = board({ flags });
    const { r, kept } = session(b);
    expect(await r.open()).toMatchObject({ ok: true, undo: false, state: { registry: null } });
    const before = b.s.data.slice();
    expect(await r.ask({ do: 'driver', service: 'maliwddm', on: false })).toMatchObject({ ok: true, undo: true });
    expect(kept.map((f) => f.name)).toEqual(['change.undo', 'SYSTEM', 'SYSTEM.LOG1']);
    expect(b.s.writes).toBeGreaterThan(0);
    // The same copy from the computer, as after the app was closed.
    expect((await r.ask({ do: 'undo-file', file: kept[0].data })).ok).toBe(true);
    expect(Buffer.compare(before, b.s.data)).toBe(0);
    // Nothing is left to put back, and a place that Windows wrote to since is refused.
    expect(await r.ask({ do: 'undo' })).toMatchObject({ ok: true, undo: false });
    expect(Buffer.compare(before, b.s.data)).toBe(0);
    const at = decodeKept(kept[0].data)!.pieces[0].at;
    b.s.data[at] ^= 0xff;
    expect(await r.ask({ do: 'undo-file', file: kept[0].data })).toMatchObject({ ok: false, fault: 'started-since' });
    b.s.data[at] ^= 0xff;
    expect(await r.ask({ do: 'undo-file', file: new Uint8Array(9) })).toMatchObject({ fault: 'not-a-copy' });
    const other = new TextEncoder().encode(new TextDecoder().decode(kept[0].data).replace(/"disk":"[^"]+"/, '"disk":"x"'));
    expect(await r.ask({ do: 'undo-file', file: other })).toMatchObject({ fault: 'other-disk' });
    const logs = await r.ask({ do: 'logs', app: 'x' });
    expect(logs.zip!.length).toBeGreaterThan(1000);
    expect((await r.ask({ do: 'end' })).ok).toBe(true);
    expect(b.s.ended).toBe(1);
    b.close();
  });
  it('writes nothing when the number is another one, the disk is read only, or the originals cannot be kept', async () => {
    const a = board();
    expect(await session(a, { same: false }).r.open()).toMatchObject({ ok: false, fault: 'other-board' });
    expect(a.s.opens).toBe(0);
    a.close();
    const ro = board({ flags: 1 });
    expect(await session(ro).r.open()).toMatchObject({ ok: false, fault: 'read-only' });
    ro.close();
    const full = board();
    const { r } = session(full, { keep: 'The disk is full.' });
    await r.open();
    expect(await r.ask({ do: 'driver', service: 'maliwddm', on: false })).toMatchObject({ ok: false, fault: 'not-kept', detail: 'The disk is full.' });
    expect(full.s.writes).toBe(0);
    full.close();
  });
});

it('has words for every driver and every refusal', () => {
  const faults: Fault[] = ['no-table', 'no-windows', 'several', 'bitlocker', 'sleeping', 'check', 'journal', 'registry', 'moved', 'no-room', 'task-waits', 'no-sshd', 'odd-file', 'started-since',
    'read-only', 'other-board', 'usb', 'not-kept', 'not-a-copy', 'other-disk', 'failed-restored', 'failed'];
  const keys = [...OUR_DRIVERS.flatMap((d) => [`repair.driver.${d.id}`, `repair.off.${d.id}`]), ...faults.map((f) => `repair.no.${f}`)];
  expect(keys.filter((k) => !MESSAGES[k])).toEqual([]);
});

describe('the page', () => {
  let p: Opened | null = null;
  afterEach(() => { p?.close(); p = null; });
  it.each(['simple', 'advanced'] as const)('is in the Help menu in %s mode and comes back to the steps', async (mode) => {
    p = await openPage({ mode });
    await p.click('#help-toggle');
    await p.click('#help-repair');
    await p.until(() => p!.$('#repair-connect'), 'the page');
    expect(p.text()).toContain('USB disk mode');
    await p.click('#repair-close');
    await p.until(() => p!.$('.pf-v6-c-wizard'), 'the steps');
    // And where one looks for it: among the things to do with the board.
    await p.click(mode === 'simple' ? '#s-board-input-tspi3m' : '#board-tspi3m');
    await p.next();
    expect(p.$('#task-repair')!.textContent).toBe(MESSAGES['menu.help.repair'].en);
    await p.click('#task-repair');
    await p.until(() => p!.$('#repair-connect'), 'the same page');
  });
  it('a board in flashing mode is told apart at once, and nothing waits for it', async () => {
    p = await openPage({ mode: 'simple' });
    const ended: string[] = [];
    Object.assign(p.win, { Worker: class { onmessage = null; onerror = null; postMessage() {} terminate() { ended.push('ended'); } }, MessageChannel });
    await p.click('#s-board-input-tspi3m'); await p.next(); await p.click('#task-repair');
    await p.click('#repair-connect');
    await p.until(() => p!.$('#repair-busy'), 'the search');
    p.plug(0x350e);
    await p.until(() => p!.$('#repair-note'), 'the note');
    expect(p.$('#repair-note')!.textContent).toContain(MESSAGES['repair.maskrom'].en);
    expect([p.$('#repair-busy'), p.$('#repair-connect') !== null, ended.length > 0]).toEqual([null, true, true]);
  });
  it('asks before a driver goes off, says what changes, and has the key in Advanced mode only', async () => {
    p = await openPage({ mode: 'advanced', api: { repairKeep: async () => ({ path: '~/kept/x' }) } });
    const asked: unknown[] = [];
    const driver = (on: boolean) => ({ id: 'graphics', service: 'maliwddm', on, byFile: false, version: { folder: 'n', version: '2.0.0.0', date: '2026-12-22' }, before: { folder: 'o', version: '1.0.0.0', date: '2026-12-01' }, kept: null });
    const state = (on: boolean) => ({ build: '22631.2428', registry: null, sshd: true, waiting: false, drivers: [driver(on)] });
    class Pretend {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror = null;
      say(data: unknown) { setTimeout(() => this.onmessage?.({ data }), 0); }
      postMessage(m: { type: string; ask?: { do: string; on?: boolean } }) {
        asked.push(m);
        if (m.type === 'repair-start') this.say({ type: 'code', code: '123456' });
        if (m.type === 'repair-code') this.say({ type: 'answer', answer: { ok: true, undo: false, state: state(true) } });
        if (m.type === 'repair-ask') this.say({ type: 'keep', files: [], notes: [] });
        if (m.type === 'repair-kept') this.say({ type: 'answer', answer: { ok: true, undo: true, state: state(false) } });
      }
      terminate() {}
    }
    Object.assign(p.win, { Worker: Pretend, MessageChannel });
    await p.click('#help-toggle'); await p.click('#help-repair'); await p.click('#repair-connect');
    await p.until(() => p!.$('#repair-code'), 'the number');
    await p.click('#repair-code-same');
    await p.until(() => p!.$('#repair-turn-maliwddm'), 'the drivers');
    expect(p.$('#repair-back-maliwddm')!.textContent).toContain('1.0.0.0');
    expect(p.$('#repair-ssh')).not.toBeNull();
    expect((p.$('#repair-key-in') as HTMLButtonElement).disabled).toBe(true);
    await p.click('#repair-turn-maliwddm');
    expect(p.text()).toContain(MESSAGES['repair.off.graphics'].en);
    expect(asked.filter((m) => (m as { type: string }).type === 'repair-ask')).toHaveLength(0);
    await p.click('#repair-ask-go');
    await p.until(() => /~\/kept\/x/.test(p!.text()), 'where the originals are');
    expect(p.$('#repair-turn-maliwddm')!.textContent).toBe(MESSAGES['repair.turn.on'].en);
    expect(p.$('#repair-undo')).not.toBeNull();
  });
});
