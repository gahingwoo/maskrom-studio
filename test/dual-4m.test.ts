// Windows and Armbian on the one eMMC of a TaishanPi 4M (RK3588): the table with the firmware's partition made
// longer over its place for Armbian's U-Boot, what stays where it is, the check of the board's SPL, the default
// system in edk2-rk3588's settings, and who sees it before the catalog opens it. The facts are edk2-rk3588's at
// v1.1-tspi4m.3 (ArmbianOnce.h, ArmbianOnceLib.c, DefaultBoot.c), its FEATURES.json
// (fixtures/edk2-rk3588-features.json, the three options used) and the FIT header of Armbian 26.11.0-trunk.181,
// the same in all four images for the board (fixtures/armbian-tspi4m-fit-header.bin).
import { describe, expect, it } from 'vitest';
// @ts-expect-error it comes without types
import lzma from 'lzma-native';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { facts, NOTHING_KNOWN, pickBoard, pickTask, start, type World } from '../src/job';
import { offered } from '../src/job/offered';
import { DUAL_BOOT_OFF, dualBootOpen } from '../src/shared/dual-boot';
import { BUILT_IN_GATE, TEST_BUILD_OPEN, WINDOWS_OPEN, windowsGate } from '../src/shared/maskrom-host';
import { fitLength, readArmbianImage, SLOT_LBA, SLOT_SECTORS, type ArmbianParts } from '../src/woa/armbian-hybrid';
import { checkArmbianOnce } from '../src/woa/armbian-once';
import { woaBoard } from '../src/woa/boards';
import { bootEdits, bootSupport } from '../src/woa/boot-choice';
import { parseFeatures } from '../src/woa/firmware-features';
import { firmwareTargets } from '../src/woa/boards';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { parsePrimaryGpt } from '../src/woa/gpt';
import { DUAL_FIRMWARE_LAST_LBA, dualFirmwareParts, otherUefiFirmwareParts, otherUefiWindowsFirst } from '../src/woa/other-uefi';
import { bytesSource, type ByteSource } from '../src/woa/pieces';
import { otherUefiRelease, type GithubRelease } from '../src/woa/releases';
import { ARMBIAN_DRIVE, armbianReplaced, RK3588_BOOT_VARS, RK3588_FORMSET } from '../src/woa/rk3588-boot';
import { RK3588_VARS_LBA } from '../src/woa/rk3588-uefi';
import { boardSettingsRegion } from '../src/woa/settings-board';
import { planStage, type StageInput } from '../src/woa/stage-layout';
import { settingOptions, type SettingOption } from '../src/woa/uefi-settings';
import { findVariable, freshVarStore, parseVarStore, setVariables } from '../src/woa/uefi-vars';
import { fakeArmbian } from './armbian-fixture';
import { rk3588Gpt, rk3588Image, rk3588Store } from './rk3588-fixture';

const SECTOR = 512;
const GiB = 1024 ** 3;
const board = woaBoard('tspi4m')!;
/** The 64 GB eMMC of the board tried. */
const DISK = 121110528;
const fixture = (n: string) => readFileSync(join(__dirname, 'fixtures', n));
const FEATURES = fixture('edk2-rk3588-features.json');
const options = settingOptions(parseFeatures(FEATURES.toString()).tspi4m!.settings) as SettingOption[];
const winpe = lzma.decompress(fixture('winpe-small.img.xz')).then((b: Buffer) => bytesSource(new Uint8Array(b)));
const rand = (() => { let x = 11; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); })();
const empty = (bytes: number): ByteSource => ({ size: bytes - (bytes % SECTOR), read: (_p, n) => new Uint8Array(n) });
const wim = (bytes = 5 << 20) => ({ source: empty(bytes), name: 'install.wim' as const, sha256: 'cd'.repeat(32), index: 1, edition: 'Windows 11 Pro', build: 26100 });
const head = (last = 18431, sectors = DISK) => rk3588Gpt([{ name: 'uboot', first: 2048, last }], sectors).primary;
const parts = (rootBytes?: number): ArmbianParts => { const p = readArmbianImage(bytesSource(fakeArmbian())); return rootBytes ? { ...p, root: empty(rootBytes) } : p; };
const stage = async (o: Partial<StageInput> = {}) => planStage({ board, diskBytes: DISK * SECTOR, head: head(), winpe: await winpe, image: wim(), rand, appVersion: 'test',
  armbian: { parts: parts(), partitionBytes: 24 * GiB }, ...o });
const tableOf = (p: Awaited<ReturnType<typeof stage>>) => parsePrimaryGpt(p.regions.at(-1)!.source.read(0, 34 * SECTOR)).partitions;

/** The firmware's place for a U-Boot is free: no partition lies over it but the one that starts at 2048 (ArmbianOnceSlotIsFree). */
const slotIsFree = (ps: Array<{ firstLba: number; lastLba: number }>) => !ps.some((p) => p.firstLba !== 2048 && p.firstLba < SLOT_LBA + SLOT_SECTORS && p.lastLba >= SLOT_LBA);

describe('the table with both systems on a TaishanPi 4M', () => {
  it('makes "uboot" longer over the place for Armbian\'s U-Boot, and nothing else of it is another', () => {
    const now = otherUefiFirmwareParts(board, parsePrimaryGpt(head()));
    if (typeof now === 'string') throw new Error(now);
    const longer = dualFirmwareParts(board, now);
    if (typeof longer === 'string') throw new Error(longer);
    expect([longer[0].firstLba, longer[0].lastLba]).toEqual([2048, 131071]);
    // Only the last sector: bytes 40 to 47 of the entry.
    const same = (x: Uint8Array) => { const b = x.slice(); b.fill(0, 40, 48); return b; };
    expect(same(longer[0].raw)).toEqual(same(now[0].raw));
    expect(otherUefiWindowsFirst(longer)).toBe(131072);
    // One that is longer already (woa-rockchip's own deploy: 64 MiB from 2048) stays, and Windows starts behind it.
    const big = otherUefiFirmwareParts(board, parsePrimaryGpt(head(133119)));
    if (typeof big === 'string') throw new Error(big);
    expect(dualFirmwareParts(board, big)).toBe(big);
    expect(otherUefiWindowsFirst(big)).toBe(133120);
    expect(dualFirmwareParts(woaBoard('tspi1m')!, now)).toMatch(/no place for Armbian's U-Boot/);
  });

  it('puts everything behind the firmware but the U-Boot in its place, and Armbian last', async () => {
    const plan = await stage();
    const t = tableOf(plan), by = Object.fromEntries(t.map((p) => [p.name, p]));
    expect(t.map((p) => p.name)).toEqual(['uboot', 'WOA-STAGE-BOOT', 'WOA-STAGE-DATA', 'Armbian']);
    expect([t[0].index, t[0].firstLba, t[0].lastLba]).toEqual([1, 2048, DUAL_FIRMWARE_LAST_LBA]);
    expect(slotIsFree(t)).toBe(true);
    // Before the two tables: the U-Boot in its place, the rest from 131072 on. The idblock, the FIT, the request and the settings are not touched.
    const slot = plan.regions.filter((r) => r.lba < 131072 && r.lba !== 0);
    expect(slot.map((r) => [r.lba, r.lba + r.source.size / SECTOR <= SLOT_LBA + SLOT_SECTORS])).toEqual([[SLOT_LBA, true]]);
    expect(by.Armbian).toMatchObject({ firstLba: 70776832, lastLba: 121108479 });
    expect((by.Armbian.lastLba - by.Armbian.firstLba + 1) * SECTOR).toBe(24 * GiB);
    // What WinPE goes by: partition 1 is the firmware's at this place and of this size, Windows starts here, Armbian is kept.
    for (const l of [`fw_offset=${2048 * SECTOR}`, `fw_size=${(131071 - 2048 + 1) * SECTOR}`, 'windows_offset_kb=65536', `linux_offset=${70776832 * SECTOR}`, 'compact=0', 'board=tspi4m']) expect(plan.ini).toContain(`\r\n${l}\r\n`);
    // Windows grows over the staging partitions and stops at Armbian.
    expect(by['WOA-STAGE-DATA'].lastLba).toBeLessThan(by.Armbian.firstLba);
    expect(plan.ini).toContain('\r\nwindows_extend_mb=all\r\n');
  });

  it('Windows alone keeps the layout it had', async () => {
    const plan = await stage({ armbian: undefined });
    expect(tableOf(plan)[0].raw).toEqual(parsePrimaryGpt(head()).partitions[0].raw);
    expect(plan.ini).toContain('\r\nwindows_offset_kb=16384\r\n');
    expect(plan.regions.some((r) => r.lba === SLOT_LBA)).toBe(false);
  });

  it('the firmware can be updated later with the table kept, and the firmware alone is written', async () => {
    const disk = new Uint8Array(32 << 20);
    disk.set(rk3588Image());
    disk.set((await stage()).regions.at(-1)!.source.read(0, 34 * SECTOR));
    disk.set(rk3588Store(), RK3588_VARS_LBA * SECTOR);
    const next = rk3588Image({ seed: 2 });
    const r = await firmwareRegions(board, firmwareTargets(board).find((t) => t.id === 'uefi-keep')!, bytesSource(next),
      { capacity: DISK * SECTOR, head: disk.slice(0, 34 * SECTOR), read: async (lba, n) => disk.slice(lba * SECTOR, (lba + n) * SECTOR) });
    if ('stop' in r) throw new Error(r.stop);
    expect(r.regions.map((x) => [x.lba, x.lba + x.source.size / SECTOR])).toEqual([[34, next.length / SECTOR]]);
  });

  it('the room on 64 GB: every image for the board, the smallest and the largest share', async () => {
    // Root partitions of 26.11.0-trunk.181, in sectors: trixie minimal, resolute minimal, GNOME, KDE Plasma.
    const roots = { trixie: 4364288, minimal: 4306944, gnome: 11515904, kde: 13752320 };
    // A 5.5 GB install image, as Windows 11 Pro alone has; 20 GiB are needed for Windows without /Compact while it is staged.
    const left = async (root: number, share: number, image = 5.5e9) => (await stage({ image: wim(image), armbian: { parts: parts(root * SECTOR), partitionBytes: share * GiB } })).windowsBytes / GiB;
    expect(await left(roots.gnome, 24)).toBeGreaterThan(28);
    expect(await left(roots.kde, 10)).toBeGreaterThan(42);
    // 25 GiB is the most: Windows keeps 32 GiB in the end.
    expect(await left(roots.trixie, 25)).toBeGreaterThan(27);
    await expect(left(roots.minimal, 26)).rejects.toThrow(/leaves at most 25 GB for Armbian/);
    // A large image with many editions beside the largest share.
    await expect(left(roots.gnome, 25, 14e9)).rejects.toThrow(/at least 21\.5 GB are needed\. Give Armbian a smaller share of the eMMC, or use an image with only/);
    expect(await left(roots.gnome, 12, 14e9)).toBeGreaterThan(20);
  });

  it('32 GB is too small, said before anything is written', async () => {
    const sectors = 61071360;
    await expect(stage({ diskBytes: sectors * SECTOR, head: head(18431, sectors) })).rejects.toThrow(/31\.3 GB .*too small for Windows and Armbian together.*64 GB or more.*Nothing was written/s);
  });
});

describe('Armbian\'s image for the board', () => {
  it('has a mainline U-Boot FIT of 2803 sectors at sector 16384, which fits the place in the firmware', () => {
    const len = fitLength(new Uint8Array(fixture('armbian-tspi4m-fit-header.bin')));
    expect(len).toBe(1434872);
    expect(Math.ceil(Number(len) / SECTOR)).toBe(2803);
    expect(2803).toBeLessThan(SLOT_SECTORS);
  });
});

/** The board's eMMC: the firmware, `store` at its settings, the SPL with the one-shot start or without. */
function emmc(o: { store?: Uint8Array | null; tag?: boolean; at?: number; device?: string } = {}) {
  const disk = new Uint8Array(32 << 20);
  disk.set(rk3588Image(o.device ? { device: o.device } : {}));
  disk.set(head());
  if (o.tag !== false) disk.set(new TextEncoder().encode('ArmbianOnce/1\0'), o.at ?? 64 * SECTOR + 0x2f0a0);
  if (o.store) disk.set(o.store, RK3588_VARS_LBA * SECTOR);
  return { disk, read: async (lba: number, n: number) => disk.slice(lba * SECTOR, (lba + n) * SECTOR) };
}

describe('the firmware on the board', () => {
  it('has the one-shot start between the idblock and the FIT, or the install stops with what to do', async () => {
    expect(await checkArmbianOnce(board, emmc().read, 'slot')).toEqual({ ok: true, offset: 64 * SECTOR + 0x2f0a0 });
    // The FIT carries the firmware, which has the same words in it: they do not count.
    for (const e of [emmc({ tag: false }), emmc({ at: 2048 * SECTOR + 70000 })]) {
      expect(await checkArmbianOnce(board, e.read, 'slot')).toEqual({ ok: false, reason: expect.stringMatching(/^The firmware on this JLCLab \(LCKFB\) TaishanPi 4M is too old to start Armbian next to Windows.*sectors 64 to 2047.*keep the partition table.*Nothing was written\.$/) });
    }
  });
});

describe('the default system in edk2-rk3588\'s settings', () => {
  const support = bootSupport(options);
  const set = (vars: Array<[string, string, number, number]>) => setVariables(freshVarStore(), vars.map(([name, guid, attributes, v]) => ({ name, guid, attributes, data: Uint8Array.of(v) })), () => true).bytes;
  const write = async (e: ReturnType<typeof emmc>, edits: Record<string, number>, b = board) => boardSettingsRegion(b, e.read, { options, edits, firmwareVersion: 'v1.1-tspi4m.3' }, () => {});
  const after = (r: Awaited<ReturnType<typeof write>>) => {
    if ('skipped' in r || !r.region) throw new Error(JSON.stringify(r));
    expect([r.region.lba, r.region.source.size]).toEqual([15872, 0x30000]);
    const s = parseVarStore(r.region.source.read(0, r.region.source.size));
    return (name: string, guid = RK3588_FORMSET) => { const v = findVariable(s, name, guid).cur; return v ? [v.data[0], v.attributes] : null; };
  };

  it('are the release\'s own options', () => {
    expect(support).toEqual({ armbian: true, timeout: { min: 0, max: 30, default: 5 } });
    expect(options.map((o) => [o.id, o.variable.guid, o.variable.size, o.variable.attributes])).toEqual(['BootStyle', 'DefaultBootOs', 'OsPickerTimeout'].map((id) => [id, RK3588_FORMSET, 1, 7]));
  });

  it('are made at sector 15872 on a board that has none of them yet, and on one that never started', async () => {
    for (const store of [freshVarStore(), null, new Uint8Array(0x30000).fill(0xff)]) {
      const v = after(await write(emmc({ store }), bootEdits('armbian', 7, support)!));
      expect([v('DefaultBootOs'), v('OsPickerTimeout'), v('BootStyle'), v(ARMBIAN_DRIVE, RK3588_BOOT_VARS)]).toEqual([[5, 7], [7, 7], null, null]);
    }
  });

  it('take another drive\'s Armbian back to the eMMC\'s, and only then', async () => {
    const v = after(await write(emmc({ store: set([['DefaultBootOs', RK3588_FORMSET, 7, 5], [ARMBIAN_DRIVE, RK3588_BOOT_VARS, 3, 1]]) }), { DefaultBootOs: 5 }));
    expect(v(ARMBIAN_DRIVE, RK3588_BOOT_VARS)).toEqual([2, 3]);
    const w = after(await write(emmc({ store: set([['DefaultBootOs', RK3588_FORMSET, 7, 5], [ARMBIAN_DRIVE, RK3588_BOOT_VARS, 3, 1]]) }), { DefaultBootOs: 0 }));
    expect([w('DefaultBootOs'), w(ARMBIAN_DRIVE, RK3588_BOOT_VARS)]).toEqual([[0, 7], [1, 3]]);
    expect(await write(emmc({ store: set([['DefaultBootOs', RK3588_FORMSET, 7, 5], [ARMBIAN_DRIVE, RK3588_BOOT_VARS, 3, 2]]) }), { DefaultBootOs: 5 })).toEqual({ region: null, variables: [] });
  });

  it('bring the list back where Boot Style is Normal, unless none is asked for', async () => {
    const store = set([['BootStyle', RK3588_FORMSET, 7, 1]]);
    const v = after(await write(emmc({ store }), { DefaultBootOs: 5, OsPickerTimeout: 9 }));
    expect([v('BootStyle'), v('OsPickerTimeout')]).toEqual([[0, 7], [9, 7]]);
    const w = after(await write(emmc({ store }), { DefaultBootOs: 5, OsPickerTimeout: 0 }));
    expect([w('BootStyle'), w('OsPickerTimeout'), w('DefaultBootOs')]).toEqual([[1, 7], null, [5, 7]]);
  });

  it('are left alone in a store that is not whole, and on another board\'s firmware', async () => {
    expect(await write(emmc({ store: rk3588Store() }), { DefaultBootOs: 5 })).toEqual({ skipped: expect.stringMatching(/cannot be changed/) });
    expect(await write(emmc({ store: freshVarStore(), device: 'orangepi-5pro' }), { DefaultBootOs: 5 })).toEqual({ skipped: expect.stringMatching(/another board's firmware/) });
  });

  it('go back to Windows when Windows alone replaces both', async () => {
    const both = tableOf(await stage());
    const e = emmc({ store: set([['DefaultBootOs', RK3588_FORMSET, 7, 5], [ARMBIAN_DRIVE, RK3588_BOOT_VARS, 3, 2]]) });
    const r = await armbianReplaced(board, both.slice(1), e.read, () => {});
    expect(r?.lba).toBe(15872);
    expect(findVariable(parseVarStore(r!.source.read(0, r!.source.size)), 'DefaultBootOs', RK3588_FORMSET).cur!.data[0]).toBe(0);
    // Armbian on a card is the default: it is still there. No Armbian on the eMMC before: nothing to do. Another board: neither.
    expect(await armbianReplaced(board, both.slice(1), emmc({ store: set([['DefaultBootOs', RK3588_FORMSET, 7, 5], [ARMBIAN_DRIVE, RK3588_BOOT_VARS, 3, 1]]) }).read, () => {})).toBeNull();
    expect(await armbianReplaced(board, both.slice(1, 3), e.read, () => {})).toBeNull();
    expect(await armbianReplaced(woaBoard('tspi3m')!, both.slice(1), e.read, () => {})).toBeNull();
  });
});

describe('what the edk2-rk3588 release says of the board', () => {
  const sha = 'b'.repeat(64);
  const rel = (names: string[]): GithubRelease => ({ tag_name: 'v1.1-tspi4m.3', assets: names.map((name) => ({ name, size: 1, browser_download_url: `https://example.invalid/${name}`, digest: name === 'FEATURES.json' ? null : `sha256:${sha}` })) });
  const o = { project: 'edk2-rk3588', asset: board.otherUefi!.asset, assetExclude: board.otherUefi!.assetExclude };
  const image = 'tspi-4m_UEFI_Release_v1.1-tspi4m.3.img';
  const sums = async () => { const { createHash } = await import('node:crypto'); return new Map([['FEATURES.json', createHash('sha256').update(FEATURES).digest('hex')], [image, sha]]); };
  const ask = (names: string[], body: Buffer) => otherUefiRelease([rel(names)], o, sums, { board: 'tspi4m', fetch: async () => new Response(new Uint8Array(body)) });

  it('is read with its settings list, checked like the images', async () => {
    const r = await ask([image, 'FEATURES.json'], FEATURES);
    if (typeof r === 'string' || !r.features || r.features === 'failed') throw new Error(JSON.stringify(r));
    expect(r.features.features.armbianOnce?.built).toBe(true);
    expect(bootSupport(settingOptions(r.features.settings) as SettingOption[])?.armbian).toBe(true);
    expect(await ask([image, 'FEATURES.json'], Buffer.from('{}'))).toMatchObject({ features: 'failed' });
    expect((await ask([image], FEATURES)) as object).not.toHaveProperty('features');
  });
});

describe('who sees it', () => {
  const releases = (o: { armbianOnce?: boolean | null; open?: boolean } = {}) => ({
    firmware: null, winpe: null, problems: [], windowsGate: o.open ? windowsGate({ open: { 'windows-armbian': ['tspi4m'] }, closed: [] }, '0.5.2') : BUILT_IN_GATE,
    boardUefi: { tspi4m: { project: 'edk2-rk3588', tag: 'v1.1-tspi4m.3', url: null, file: 'x.img', size: 1, armbianOnce: o.armbianOnce ?? true } },
    lists: { firmware: { failed: false, saved: null, fault: null }, winpe: { failed: false, saved: null, fault: null }, uefi: {} },
  }) as unknown as World['releases'];
  const world = (o: Partial<World> & { open?: boolean; armbianOnce?: boolean | null } = {}): World => { const { open, armbianOnce, ...w } = o; return { ...NOTHING_KNOWN, releases: releases({ open, armbianOnce }), ...w }; };
  const at = (mode: 'simple' | 'advanced', w: World) => facts({ ...pickTask(pickBoard(start(mode), w, 'tspi4m'), 'windows'), withArmbian: true }, w);

  it('nobody, on any system, until the catalog or a test mode opens it', () => {
    for (const platform of ['linux', 'darwin', 'win32']) for (const mode of ['simple', 'advanced'] as const) {
      const windows = platform === 'win32' ? { rockusb: { test: null } } : {};
      expect(at(mode, world({ platform, ...windows })), `${platform} ${mode}`).toMatchObject({ hybridPossible: false, hybridNoFirmware: null, hybrid: false });
      expect(at(mode, world({ platform, ...windows, open: true })), `${platform} ${mode} open`).toMatchObject({ hybridPossible: true, hybridEmmc: true, fn: 'windows-armbian', off: false });
      expect(at(mode, world({ platform, ...(platform === 'win32' ? { rockusb: { test: 'build' as const } } : {}), test: 'build' })), `${platform} ${mode} test`).toMatchObject({ hybridPossible: true, off: false });
    }
    expect(DUAL_BOOT_OFF).toMatch(/not open/);
    expect(WINDOWS_OPEN['windows-armbian']).toEqual([]);
    expect(TEST_BUILD_OPEN['windows-armbian']).toContain('tspi4m');
  });

  it('the other boards are as they were', () => {
    for (const id of ['tspi3m', 'cm5io', 'rock4d'] as const) expect(dualBootOpen(id, { test: null, gate: BUILT_IN_GATE }), id).toBe(true);
  });

  it('a choice of both does not stay hidden when the 4M is picked while it is closed', () => {
    const both = { ...start('simple'), board: 'tspi3m' as const, withArmbian: true };
    expect(pickBoard(both, world(), 'tspi4m').withArmbian).toBe(false);
    expect(pickBoard(both, world({ open: true }), 'tspi4m').withArmbian).toBe(true);
  });

  it('with a firmware release that cannot do it the reason names that release', () => {
    expect(at('simple', world({ open: true, armbianOnce: false })).hybridNoFirmware).toEqual({ project: 'edk2-rk3588', tag: 'v1.1-tspi4m.3' });
  });

  it('brings no other task with it', () => {
    const w = world({ open: true });
    const tasks = offered(pickBoard(start('advanced'), w, 'tspi4m'), w).map((x) => x.task);
    expect(tasks).not.toContain('add-armbian');
    expect(facts({ ...pickTask(pickBoard(start('advanced'), w, 'tspi4m'), 'armbian') }, w).keepOffered).toBe(false);
  });
});
