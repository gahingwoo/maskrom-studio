// "Open the board's storage as a USB drive": when it is offered, what goes over MaskROM (with the pretend board of
// fake-rockusb.ts), which drive is the board's and how it is ejected on each system, and the page from the choice to
// the end, by hand and with an assistant.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeRockusb } from './fake-rockusb';
import { card } from './fake-usb-disk';
import { edk2Image, store } from './edk2-fixture';
import { syntheticLoader } from './synthetic-loader';
import { openPage, releases, type Opened, type Options } from './page-harness';
import { driveForWriting, driveNow, ejectDrive, windowsEject, type DriveDeps } from '../src/main/usb-drive';
import { MESSAGES } from '../src/renderer/messages';
import { createRockusbRunner } from '../src/rockusb/runner';
import { HelperTransport } from '../src/rockusb/transport';
import { personRequestBlock, PLACE } from '../src/usbdisk/contract';
import { driveOffered, sessionDisk } from '../src/usbdisk/drive';
import { knownUsbIds } from '../src/usbdisk/identity';
import { woaBoard } from '../src/woa/boards';
import { parseFeatures, type ReleaseFeatures } from '../src/woa/firmware-features';
import { crc32 } from '../src/woa/gpt';
import { writeRegions } from '../src/woa/maskrom-regions';
import { bytesSource } from '../src/woa/pieces';
import { planDrive, type DriveSummary } from '../src/woa/usb-drive-job';

const S = 512;
const TOKEN = Uint8Array.from({ length: 16 }, (_x, i) => 0x10 + i);
const HEX = '101112131415161718191A1B1C1D1E1F';
const features = (usbDiskWrite?: unknown): ReleaseFeatures => ({ from: 'release', boards: parseFeatures(JSON.stringify({ schema: 1, boards: Object.fromEntries(['TaishanPi3M', 'CM5IO', 'ROCK4D'].map((b) => [b, { features: { windows: { built: true }, ...(usbDiskWrite ? { usbDiskWrite } : {}) } }])) })) });

describe('when it is offered', () => {
  it('only with a released firmware that takes a request for a person, on a board that starts from its eMMC', () => {
    const v2 = features({ built: true, request: 2 });
    expect([driveOffered('tspi3m', v2), driveOffered('cm5io', v2), driveOffered('rock4d', v2)]).toEqual([true, true, false]);
    for (const f of [features(), features({ built: false, request: 2 }), features({ built: true, request: 1 }), features({ built: true })]) expect(driveOffered('tspi3m', f)).toBe(false);
    expect([driveOffered('tspi3m', null), driveOffered('tspi3m', null, true), driveOffered('rock4d', null, true)]).toEqual([false, true, false]);
  });
});

/** The card of a firmware image whose FIT is at sector 16384, for this request version. */
function stamped(img: Uint8Array, takes: number): Uint8Array {
  const c = card('tspi3m', 16384 * S, img.subarray(16384 * S));
  const v = new DataView(c.buffer);
  v.setUint32(16, takes, true);
  v.setUint32(508, crc32(c.subarray(0, 508)), true);
  img.set(c, 60 * S);
  return img;
}
const HEAD = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'tspi3m-emmc-head.bin')));
/** Runs the job on a pretend TaishanPi 3M whose eMMC starts with `board`. */
async function run(o: { board: Uint8Array; image?: Uint8Array | null; changes?: boolean; ok?: boolean }) {
  const mask = new FakeRockusb({ pid: 0x350e });
  const emmc = mask.stores.get(1)!;
  const before = o.board.slice();
  before.set(HEAD.subarray(0, 34 * S), 0);
  emmc.write(0, before);
  const runner = createRockusbRunner(new HelperTransport(mask.exchange), { log: () => {}, sleep: async () => {}, pid: 0x350e });
  let asked: DriveSummary | null = null;
  const saved: Uint8Array[] = [];
  const r = await writeRegions(runner, {
    loader: syntheticLoader(), readHead: true, spotCheck: false, resetAfter: true, afterLoaderMs: 0, checkHeadBytes: 32 << 20,
    plan: (probe) => planDrive({ board: woaBoard('tspi3m')!, probe, changes: o.changes ?? false, token: TOKEN, image: o.image ? bytesSource(o.image) : null, log: () => {},
      saveBackup: async (d) => { saved.push(d); return { path: '/backup' }; } }),
    confirm: async (s) => { asked = s as DriveSummary; return o.ok ?? true; },
  }, { stage: () => {}, progress: () => {}, log: () => {}, sleep: async () => {}, cancelled: () => false });
  return { r, asked: asked as DriveSummary | null, saved, before, after: emmc.read(0, 32 << 20), resets: mask.resets };
}

describe('over MaskROM', () => {
  it('writes nothing but the request, read only unless changes are allowed', async () => {
    const board = stamped(edk2Image({ version: '0.7.0' }), 2);
    for (const changes of [false, true]) {
      const t = await run({ board, changes, image: stamped(edk2Image({ version: '0.8.0' }), 2) });
      expect(t.r).toMatchObject({ ok: true, written: 4096 });
      expect(t.asked).toMatchObject({ kind: 'usb-drive', changes, firmware: null });
      expect(t.resets).toBe(1);
      const want = t.before.slice();
      want.set(personRequestBlock({ token: TOKEN, storage: 'emmc', write: changes }, board.subarray(60 * S, 64 * S)), PLACE);
      expect(Buffer.compare(t.after, want)).toBe(0);
      expect(t.after[PLACE + 16]).toBe(changes ? 9 : 8);
    }
  });
  it('a firmware that is too old: the new one first, with partitions and settings kept, and its own card', async () => {
    for (const old of [edk2Image({ version: '0.6.3', nvdata: store() }), stamped(edk2Image({ version: '0.6.9', nvdata: store() }), 1)]) {
      const image = stamped(edk2Image({ version: '0.7.0' }), 2);
      const t = await run({ board: old, image });
      expect(t.r.ok).toBe(true);
      expect(t.asked!.firmware).toMatchObject({ next: '0.7.0', backup: '/backup' });
      expect(Buffer.compare(t.after.subarray(0, 34 * S), HEAD.subarray(0, 34 * S)), 'the partition table').toBe(0);
      expect(Buffer.compare(t.after.subarray(43648 * S, 44032 * S), store()), 'the settings').toBe(0);
      expect(Buffer.compare(t.after.subarray(60 * S, 64 * S), image.subarray(60 * S, 64 * S)), 'the new card').toBe(0);
      expect(Buffer.from(t.after.subarray(PLACE, PLACE + 8)).toString()).toBe('USBDAUTO');
    }
  });
  it('stops before writing without a firmware that has it, with another system, and when the person says no', async () => {
    const old = edk2Image({ version: '0.6.3' });
    const stops: Array<[Parameters<typeof run>[0], RegExp]> = [
      [{ board: old, image: null }, /could not be downloaded/],
      [{ board: old, image: edk2Image({ version: '0.6.4' }) }, /^Neither the firmware/],
      [{ board: new Uint8Array(32 << 20), image: stamped(edk2Image(), 2) }, /Nothing was written/],
      [{ board: stamped(edk2Image(), 2), ok: false }, /^Stopped before writing/],
    ];
    for (const [o, why] of stops) {
      const t = await run(o);
      expect(t.r.ok).toBe(false);
      expect((t.r as { reason: string }).reason).toMatch(why);
      expect(Buffer.compare(t.after, t.before)).toBe(0);
    }
  });
});

const disk = (device: string, more = {}) => ({ device, description: 'Rockchip USB Disk eMMC', size: 62e9, isUSB: true, isReadOnly: true, mountpoints: [] as Array<{ path: string; label?: string }>, ...more });
describe('which drive it is', () => {
  it('by the token in its serial number; without one only when there is no doubt', () => {
    const a = disk('/dev/sda'), b = disk('/dev/sdb'), stick = disk('/dev/sdc', { description: 'SanDisk Ultra' });
    const other = `${'A'.repeat(24)}${'0'.repeat(32)}`;
    const mine = `${'A'.repeat(24)}${HEX}`;
    const ids = knownUsbIds();
    const usb = (serial: string, more = {}) => ({ id: '1d6b:0104', maker: 'Rockchip', product: 'USB Disk eMMC', serial, ...more });
    expect(sessionDisk([stick, a, b], { '/dev/sda': usb(other), '/dev/sdb': usb(mine) }, TOKEN, ids)).toBe(b);
    expect(sessionDisk([a], { '/dev/sda': usb(other) }, TOKEN, ids)).toBeNull();
    expect(sessionDisk([a, stick], {}, TOKEN, ids)).toBe(a);
    expect(sessionDisk([a, b], {}, TOKEN, ids)).toBe('several');
    expect(sessionDisk([stick], {}, TOKEN, ids)).toBeNull();
    // Sticks are often called so, and a Linux gadget has the same USB ID.
    expect(sessionDisk([disk('/dev/sdd', { description: 'General USB DISK 3.0' })], {}, TOKEN, ids)).toBeNull();
    expect(sessionDisk([a], { '/dev/sda': usb('0123456789', { maker: 'Linux 6.1 with dwc3-gadget', product: 'Mass Storage Gadget' }) }, TOKEN, ids)).toBeNull();
  });
});

function deps(platform: string, d: ReturnType<typeof disk>, answer: (cmd: string, args: string[]) => { ok: boolean; out: string } | void) {
  const ran: string[][] = [];
  let there = true;
  const x: DriveDeps = { platform, drives: async () => (there ? [d] : []) as never, identities: async () => ({}), sleep: async () => {},
    run: async (cmd, args) => { ran.push([cmd, ...args]); const r = answer(cmd, args) ?? { ok: true, out: '' }; if (r.ok && /eject|powershell/i.test([cmd, ...args].join(' '))) there = false; return r; } };
  return { x, ran };
}
describe('on this computer', () => {
  it('says where it is, and gives it for writing only when changes were allowed', async () => {
    const d = disk('/dev/sdb', { mountpoints: [{ path: '/media/me/ESP', label: 'ESP' }] });
    expect(await driveNow(TOKEN, deps('linux', d, () => {}).x)).toEqual({ state: 'open', device: '/dev/sdb', bytes: 62e9, writable: false, places: [{ path: '/media/me/ESP', label: 'ESP' }] });
    expect(await driveForWriting(TOKEN, deps('linux', d, () => {}).x)).toBe('read-only');
    expect(await driveForWriting(TOKEN, deps('linux', { ...d, isReadOnly: false }, () => {}).x)).toMatchObject({ device: '/dev/sdb', writable: true });
    expect(await driveForWriting(TOKEN, { ...deps('linux', d, () => {}).x, drives: async () => [] })).toBe('none');
  });
  it('ejects on Linux: every part unmounted, then the drive', async () => {
    const t = deps('linux', disk('/dev/sdb'), (cmd, args) => (cmd === 'lsblk' ? { ok: true, out: '/dev/sdb\n/dev/sdb1 /media/me/ESP\n/dev/sdb2\n/dev/sdb3 /media/me/My files' }
      : args.includes('get-property') ? { ok: true, out: 'o "/org/freedesktop/UDisks2/drives/Rockchip_USB_Disk"' } : undefined));
    expect(await ejectDrive(TOKEN, t.x)).toEqual({ ok: true });
    expect(t.ran.filter((r) => r[0] === 'udisksctl').map((r) => r.at(-1))).toEqual(['/dev/sdb1', '/dev/sdb3']);
    expect(t.ran.at(-1)).toEqual(expect.arrayContaining(['/org/freedesktop/UDisks2/drives/Rockchip_USB_Disk', 'Eject']));
  });
  it('says that a program still uses it, and ejects nothing then', async () => {
    const t = deps('linux', disk('/dev/sdb'), (cmd) => (cmd === 'lsblk' ? { ok: true, out: '/dev/sdb1 /media/me/ESP' } : { ok: false, out: 'Error unmounting: target is busy' }));
    expect(await ejectDrive(TOKEN, t.x)).toMatchObject({ ok: false, why: 'busy' });
    expect(t.ran.flat()).not.toContain('Eject');
    const w = deps('win32', disk('\\\\.\\PhysicalDrive2', { mountpoints: [{ path: 'E:\\' }] }), () => ({ ok: false, out: 'in use: E:' }));
    expect(await ejectDrive(TOKEN, w.x)).toMatchObject({ ok: false, why: 'busy' });
  });
  it('ejects on a Mac and on Windows, there all its letters at once', async () => {
    const m = deps('darwin', disk('/dev/disk4'), () => {});
    expect(await ejectDrive(TOKEN, m.x)).toEqual({ ok: true });
    expect(m.ran).toEqual([['/usr/sbin/diskutil', 'eject', '/dev/disk4']]);
    const w = deps('win32', disk('\\\\.\\PhysicalDrive2', { mountpoints: [{ path: 'E:\\' }, { path: 'F:\\' }] }), () => {});
    expect(await ejectDrive(TOKEN, w.x)).toEqual({ ok: true });
    const script = Buffer.from(w.ran[0].at(-1)!, 'base64').toString('utf16le');
    expect(script).toBe(windowsEject(['E:', 'F:']));
    expect(script).toContain("foreach ($v in 'E:', 'F:')");
    expect(script).toContain("CreateFile('\\\\.\\' + $v");
    expect(() => windowsEject(["E:'; calc"])).toThrow();
    // No letter: nothing to lock, so the person ejects it by hand.
    expect(await ejectDrive(TOKEN, deps('win32', disk('\\\\.\\PhysicalDrive2'), () => {}).x)).toMatchObject({ ok: false, why: 'failed' });
  });
  it('a drive that stays after the eject is said, not called done', async () => {
    const t = deps('darwin', disk('/dev/disk4'), () => {});
    expect(await ejectDrive(TOKEN, { ...t.x, drives: async () => [disk('/dev/disk4')] as never })).toMatchObject({ ok: false, why: 'failed' });
  });
});

const open: Opened[] = [];
afterEach(() => { while (open.length) open.pop()!.close(); });
/** A page whose release has the mode, with a worker that answers as woa-worker.ts does, and the drive as `drive` says. */
async function page(o: Options & { offered?: boolean; firmware?: object | null } = {}) {
  const drive = { now: { state: 'none' } as object, ejects: [{ ok: true }] as object[] };
  const jobs: Array<Record<string, unknown>> = [];
  const p = await openPage({ ...o, api: {
    releases: async () => { const r = releases(); if (o.offered !== false) r.firmware!.features = features({ built: true, request: 2 }); return r; },
    prepareFirmware: async () => ({ token: 'fw', url: 'http://x/fw', size: 32 << 20, name: 'fw.img' }) as never,
    getLoader: async () => ({ url: 'http://x/loader', loaderMode: true }), servedProblem: async () => null,
    usbDrive: async () => ({ ...drive.now, vm: false }) as never, ejectUsbDrive: async () => drive.ejects.shift() as never, showUsbDrive: async () => true, ...o.api } });
  open.push(p);
  (p.win as unknown as Record<string, unknown>).Worker = class {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    postMessage(m: { type: string; job?: Record<string, unknown>; ok?: boolean }) {
      const say = (data: unknown) => setTimeout(() => this.onmessage?.({ data }), 5);
      if (m.type === 'woa-start') { jobs.push(m.job!); say({ type: 'planned', summary: { kind: 'usb-drive', capacity: 62008590336, changes: m.job!.changes, firmware: o.firmware ?? null } }); }
      if (m.type === 'woa-confirm') say({ type: 'result', result: m.ok ? { ok: true, capacity: 62008590336, written: 4096, summary: {}, checks: null } : { ok: false, written: 0, reason: 'Stopped before writing. Nothing was written.' } });
    }
    terminate() {}
  };
  return { p, drive, jobs };
}
/** Simple mode from the board to the window. */
async function toWindow(p: Opened, changes = false) {
  await p.click('#s-board-input-tspi3m'); await p.next();
  await p.click('#s-task-usb-drive');
  expect(p.$<HTMLInputElement>('#ud-read')!.checked, 'read only first').toBe(true);
  if (changes) await p.click('#ud-changes');
  await p.next(); await p.until(() => p.$('#maskrom-live'), 'Get ready'); await p.next(); await p.until(() => p.$('#s-confirm-page'), 'Confirm');
  expect(p.$('#s-understand'), 'nothing is erased, no box').toBeNull();
  await p.next();
  await p.until(() => p.$('#confirm-window'), 'the window');
}
const go = async (p: Opened) => { await p.click('#confirm-tick'); await p.hand('#confirm-go'); };

describe('the page', () => {
  it.each(['simple', 'advanced'] as const)('says in one line that a later firmware brings it (%s)', async (mode) => {
    const { p } = await page({ mode, offered: false });
    await p.click(mode === 'simple' ? '#s-board-input-tspi3m' : '#board-tspi3m'); await p.next();
    const radio = mode === 'simple' ? '#s-task-usb-drive' : '#task-usb-drive';
    await p.until(() => p.$(radio), 'the task');
    expect(p.$<HTMLInputElement>(radio)!.disabled).toBe(true);
    expect(p.text()).toContain(MESSAGES['ud.later'].en);
  });
  it('is not there on a board that starts from its SPI flash', async () => {
    const { p } = await page();
    await p.click('#s-board-input-rock4d'); await p.next();
    await p.until(() => p.$('#s-task-windows'), 'the tasks');
    expect(p.$('#s-task-usb-drive')).toBeNull();
  });
  it('from the choice to the eject: read only, the drive, a busy drive, the end', async () => {
    const { p, drive, jobs } = await page();
    await toWindow(p);
    const said = p.$('#confirm-window')!.textContent!;
    expect(said).toContain(MESSAGES['ud.ask'].en);
    expect(said).toContain(MESSAGES['ud.what.read'].en);
    expect(said).toContain('62.0 GB');
    expect(said).not.toMatch(/undefined|null|NaN|\{\w+\}|Start writing/);
    await go(p);
    await p.until(() => p.$('#ud-wait'), 'waiting for the drive');
    expect(jobs).toMatchObject([{ kind: 'usb-drive', boardId: 'tspi3m', changes: false, image: { url: 'http://x/fw' } }]);
    drive.now = { state: 'open', device: '/dev/sdb', bytes: 62e9, writable: false, places: [{ path: '/media/me/Windows', label: 'Windows' }] };
    await p.until(() => p.$('#ud-open'), 'the drive');
    expect(p.text()).toContain(MESSAGES['ud.see.text@linux'].en);
    await p.click('.ud-place');
    expect(p.calls.find(([n]) => n === 'showUsbDrive')![1][1]).toBe('/media/me/Windows');
    drive.ejects.unshift({ ok: false, why: 'busy', detail: 'target is busy' });
    await p.click('#ud-eject');
    await p.until(() => p.$('#ud-eject-failed'), 'busy');
    expect(p.text()).toContain(MESSAGES['ud.eject.busy'].en);
    await p.click('#ud-eject');
    await p.until(() => p.text().includes(MESSAGES['ud.done'].en), 'the end');
  }, 20000);
  it('ejected in the file manager: the page says what it means', async () => {
    const { p, drive } = await page({ lang: 'zh-CN', platform: 'darwin' });
    await toWindow(p); await go(p);
    drive.now = { state: 'open', device: '/dev/disk4', bytes: 62e9, writable: false, places: [] };
    await p.until(() => p.$('#ud-no-places'), 'the drive');
    expect(p.text()).toContain(MESSAGES['ud.see.text@darwin']['zh-CN']);
    drive.now = { state: 'none' };
    await p.until(() => p.$('#ud-gone'), 'gone');
    await p.click('#ud-finish');
    await p.until(() => p.text().includes(MESSAGES['ud.done']['zh-CN']), 'the end');
  }, 20000);
  it('changes are a second choice that warns, and an older firmware is named before it is replaced', async () => {
    const { p, jobs } = await page({ firmware: { installed: '0.6.3', next: '0.7.0', backup: '/b' } });
    await toWindow(p, true);
    const said = p.$('#confirm-window')!.textContent!;
    for (const k of ['ud.warn', 'ud.what.changes']) expect(said).toContain(MESSAGES[k].en);
    expect(said).toContain(MESSAGES['ud.fw.first'].en.replace('{next}', '0.7.0'));
    expect(said).toContain(MESSAGES['cf.tick.fw'].en.split('{')[0]);
    expect(jobs[0].changes).toBe(true);
    await p.click('#confirm-stop');
    await p.until(() => p.$('.pf-v6-c-alert.pf-m-danger'), 'stopped');
    expect(p.$('#ud-wait')).toBeNull();
  }, 20000);
  it('Advanced mode has the same choice', async () => {
    const { p, jobs } = await page({ mode: 'advanced' });
    await p.click('#board-tspi3m'); await p.next();
    await p.click('#task-usb-drive');
    expect(p.$<HTMLInputElement>('#ud-read')!.checked).toBe(true);
    await p.next();
    await p.until(() => p.text().includes(MESSAGES['ud.fw.maybe'].en), 'Review');
    await p.next();
    await p.until(() => p.$('#confirm-window'), 'the window');
    expect(jobs).toHaveLength(1);
  }, 20000);
});

describe('with an assistant', () => {
  const plan = (p: Opened) => p.assistant.say({ method: 'plan', choice: { board: 'tspi3m', task: 'usb-drive' } });
  it('is in the list, and cannot be planned before the firmware has it', async () => {
    const { p } = await page({ offered: false });
    await p.assistant.connect();
    const list = (await p.assistant.say({ method: 'boards' })).result.boards as Array<{ id: string; tasks: Array<{ id: string; not_yet?: string }> }>;
    expect(list.find((b) => b.id === 'tspi3m')!.tasks.find((x) => x.id === 'usb-drive')!.not_yet).toBe(MESSAGES['ud.later'].en);
    expect(list.find((b) => b.id === 'rock4d')!.tasks.map((x) => x.id)).not.toContain('usb-drive');
    expect(await plan(p)).toMatchObject({ ok: false, code: 'TASK_NOT_OFFERED' });
  });
  it('plans it read only; the click stays the person\'s, and then it hears what the person does', async () => {
    const { p, drive } = await page();
    p.plug(0x350e);
    await p.assistant.connect();
    const r = await plan(p);
    expect(r).toMatchObject({ ok: true });
    expect(r.result.digest).toBeTruthy();
    expect(JSON.stringify(r.result.details)).toContain(MESSAGES['ud.what.read'].en);
    expect((await p.assistant.say({ method: 'request', choice: { board: 'tspi3m', task: 'usb-drive' }, digest: r.result.digest })).ok).toBe(true);
    await p.until(() => p.$('#confirm-window #confirm-who'), 'the window');
    expect(p.$('#ud-wait')).toBeNull();
    await go(p);
    drive.now = { state: 'open', device: '/dev/sdb', bytes: 62e9, writable: false, places: [] };
    await p.until(() => p.$('#ud-open'), 'the drive');
    let said: Record<string, unknown> = {};
    for (let i = 0; i < 50 && !said.person_must; i++) { await new Promise((r) => { setTimeout(r, 20); }); said = (await p.assistant.say({ method: 'progress' })).result; }
    expect(said.keep, 'the window may be closed').toBeUndefined();
    expect(said).toMatchObject({ state: 'running', person_must: MESSAGES['ud.person'].en });
  }, 20000);
});
