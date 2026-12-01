// The firmware around a Windows install on the eMMC (fresh-firmware.ts): the
// check of the firmware a board keeps (idblock header at sector 64, the
// board's FIT), and the firmware a fresh install writes first, with the
// board's saved settings kept or not and the install's settings set on top.
// Made-up images (test/edk2-fixture.ts) and, when it is on this computer, a
// released one.
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { checkBoardFirmware, isSplHeader, planFreshFirmware } from '../src/woa/fresh-firmware';
import { woaBoard } from '../src/woa/boards';
import { IMAGE_BYTES, isEmptySlot, SECTOR } from '../src/woa/edk2-image';
import { bytesSource } from '../src/woa/pieces';
import { findVariable, parseVarStore } from '../src/woa/uefi-vars';
import { settingOptions, type SettingOption } from '../src/woa/uefi-settings';
import type { BootChoice } from '../src/woa/boot-choice';
import { edk2Image, spiImage, store } from './edk2-fixture';

const tspi = woaBoard('tspi3m')!;
const cm5 = woaBoard('cm5io')!;
const rock = woaBoard('rock4d')!;
const reader = (disk: Uint8Array) => async (lba: number, n: number) => disk.slice(lba * SECTOR, (lba + n) * SECTOR);
const FIX = 'Write the firmware first.';
const NV = 43648 * SECTOR;
const RK = '8b4f2e3d-ac5e-4f9b-c2d6-3e7e9f1b4d8c';
const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'edk2-boot-options.json'), 'utf8'));
const features = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'edk2-features.json'), 'utf8'));
const realStore = new Uint8Array(gunzipSync(readFileSync(join(__dirname, 'fixtures', 'nvdata-tspi3m.bin.gz'))));
const withBoot = settingOptions({ schema: 1, options: [...features.boards.TaishanPi3M.settings.options, ...fixture.options] }) as SettingOption[];
const older = settingOptions(features.boards.TaishanPi3M.settings) as SettingOption[];
const boot = (options = withBoot): BootChoice => ({ options, edits: { DefaultBootOs: 5, OsPickerTimeout: 4 }, firmwareVersion: 'rk3576-TaishanPi3M-0.6.0' });

describe('the firmware a board keeps', () => {
  it('is there: the idblock header at sector 64 and this board\'s FIT', async () => {
    expect(await checkBoardFirmware(tspi, reader(edk2Image({ boot: true })), FIX)).toEqual({ ok: true, version: '0.4.2', dt: 'rk3576-lckfb-tspi-3m' });
    expect(await checkBoardFirmware(cm5, reader(edk2Image({ boot: true, dt: 'rk3576-armsom-cm5-io' })), FIX)).toMatchObject({ ok: true });
  });

  it('is missing after sectors 64 to 32767 were zeroed (the board comes back in MaskROM)', async () => {
    const disk = edk2Image({ boot: true });
    disk.fill(0, 64 * SECTOR, 32768 * SECTOR);
    const r = await checkBoardFirmware(tspi, reader(disk), FIX);
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/eMMC has no boot loader at sector 64 \(no RKNS header\).*MaskROM at every power-on\. Write the firmware first\.$/) });
    // An erased eMMC, and one that never had a loader there.
    expect(await checkBoardFirmware(tspi, reader(new Uint8Array(IMAGE_BYTES)), FIX)).toMatchObject({ ok: false, reason: expect.stringMatching(/no boot loader/) });
    expect(await checkBoardFirmware(tspi, reader(edk2Image()), FIX)).toMatchObject({ ok: false, reason: expect.stringMatching(/no boot loader/) });
  });

  it('is missing with the loader but no FIT, is another board\'s, or cannot be read', async () => {
    const noFit = edk2Image({ boot: true });
    noFit.fill(0, 16384 * SECTOR, 16400 * SECTOR);
    expect(await checkBoardFirmware(tspi, reader(noFit), FIX)).toMatchObject({ ok: false, reason: expect.stringMatching(/^The eMMC does not hold edk2-rk3576 firmware: There is no FIT/) });
    expect(await checkBoardFirmware(tspi, reader(edk2Image({ boot: true, dt: 'rk3576-armsom-cm5-io' })), FIX))
      .toMatchObject({ ok: false, reason: expect.stringMatching(/is for rk3576-armsom-cm5-io, not the JLCLab \(LCKFB\) TaishanPi 3M/) });
    expect(await checkBoardFirmware(tspi, undefined, FIX)).toMatchObject({ ok: false, reason: expect.stringMatching(/cannot be read/) });
    expect(await checkBoardFirmware(tspi, async () => null, FIX)).toMatchObject({ ok: false, reason: expect.stringMatching(/could not be read/) });
  });

  it('on the ROCK 4D\'s SPI NOR flash: the loader at sector 64, the FIT at sector 768', async () => {
    expect(await checkBoardFirmware(rock, reader(spiImage()), FIX)).toMatchObject({ ok: true, dt: 'rk3576-rock-4d' });
    const wiped = spiImage();
    wiped.fill(0xff, 64 * SECTOR, 768 * SECTOR);
    expect(await checkBoardFirmware(rock, reader(wiped), FIX)).toMatchObject({ ok: false, reason: expect.stringMatching(/SPI NOR flash has no boot loader/) });
    expect(await checkBoardFirmware(rock, reader(spiImage({ dt: 'rk3576-lckfb-tspi-3m', stamp: 'TaishanPi3M' })), FIX)).toMatchObject({ ok: false });
  });

  const real = '/home/parallels/Desktop/tspi3m-backup/release-0.3.0-tspi3m.1/TaishanPi3M-emmc-edk2-0.3.0-tspi3m.1.img';
  it.skipIf(!existsSync(real))('is found in a released image, which a fresh install takes as it is', async () => {
    const img = new Uint8Array(readFileSync(real));
    expect(isSplHeader(img.subarray(64 * SECTOR))).toBe(true);
    expect(await checkBoardFirmware(tspi, reader(img), FIX)).toMatchObject({ ok: true, dt: 'rk3576-lckfb-tspi-3m' });
    const f = await planFreshFirmware({ board: tspi, image: bytesSource(img), read: reader(new Uint8Array(IMAGE_BYTES)), keepSettings: true, log: () => {} });
    if ('stop' in f) throw new Error(f.stop);
    expect(f.firmware.partition).toMatchObject({ firstLba: 64, lastLba: 131071 });
  });
});

describe('the firmware a fresh install writes first', () => {
  const plan = (board: Uint8Array | null, image: Uint8Array, keepSettings = true, b?: BootChoice) => {
    const lines: string[] = [];
    return planFreshFirmware({ board: tspi, image: bytesSource(image), read: board ? reader(board) : undefined, keepSettings, ...(b ? { boot: b } : {}), log: (l) => lines.push(l) })
      .then((r) => ({ r, lines }));
  };

  it('is the image from sector 64 with its partition entry, on an eMMC with no firmware (default settings)', async () => {
    const image = edk2Image({ boot: true, version: '0.5.0' });
    const { r, lines } = await plan(new Uint8Array(IMAGE_BYTES), image);
    if ('stop' in r) throw new Error(r.stop);
    const g = r.firmware.region;
    expect([g.lba, g.source.size]).toEqual([64, IMAGE_BYTES - 64 * SECTOR]);
    expect(g.source.read(0, 4)).toEqual(new Uint8Array([0x52, 0x4b, 0x4e, 0x53]));
    expect(g.source.read((16384 - 64) * SECTOR, 1 << 20)).toEqual(image.subarray(16384 * SECTOR, 16384 * SECTOR + (1 << 20)));
    expect(r.firmware.partition).toMatchObject({ firstLba: 64, lastLba: 131071, name: 'firmware', index: 1 });
    expect(r.summary).toMatchObject({ next: '0.5.0', installed: null, settings: 'default', why: expect.stringMatching(/no edk2-rk3576 firmware/), applied: [], skipped: null });
    expect(isEmptySlot(g.source.read(NV - 64 * SECTOR, 0x30000))).toBe(true);
    expect(lines.join('\n')).toMatch(/Firmware on the eMMC now: none/);
  });

  it('keeps the board\'s saved settings when they are a valid store at the same sectors', async () => {
    const { r } = await plan(edk2Image({ boot: true, version: '0.4.1', nvdata: store() }), edk2Image({ boot: true, version: '0.5.0' }));
    if ('stop' in r) throw new Error(r.stop);
    expect(r.summary).toMatchObject({ installed: '0.4.1', settings: 'kept', why: null });
    expect(r.firmware.region.source.read(NV - 64 * SECTOR, 0x30000)).toEqual(store());
  });

  it('starts from the defaults when asked, when the board has none saved, or when they are elsewhere', async () => {
    const asked = await plan(edk2Image({ boot: true, nvdata: store() }), edk2Image({ boot: true }), false);
    if ('stop' in asked.r) throw new Error(asked.r.stop);
    expect(asked.r.summary).toMatchObject({ settings: 'default', why: null });
    expect(isEmptySlot(asked.r.firmware.region.source.read(NV - 64 * SECTOR, 0x30000))).toBe(true);
    const empty = await plan(edk2Image({ boot: true }), edk2Image({ boot: true }));
    expect(empty.r).toMatchObject({ summary: { settings: 'default', why: expect.stringMatching(/no saved settings/) } });
    const moved = await plan(edk2Image({ boot: true, nvdata: store(), nvOffset: 0xd5f000 }), edk2Image({ boot: true }));
    expect(moved.r).toMatchObject({ summary: { settings: 'default', why: expect.stringMatching(/at sector \d+ on the board but at 43648/) } });
  });

  it('sets the install\'s default system on top of the settings it writes, kept or default', async () => {
    const image = edk2Image({ boot: true, version: '0.6.0' });
    const fresh = await plan(new Uint8Array(IMAGE_BYTES), image, true, boot());
    if ('stop' in fresh.r) throw new Error(fresh.r.stop);
    expect(fresh.r.summary.applied.sort()).toEqual(['DefaultBootOs', 'OsPickerTimeout']);
    const s = parseVarStore(fresh.r.firmware.region.source.read(NV - 64 * SECTOR, 0x30000));
    expect(findVariable(s, 'DefaultBootOs', RK).cur?.data).toEqual(new Uint8Array([5]));

    // On the board's own store: the default system is set in it, and the rest of it stays.
    const kept = await plan(edk2Image({ boot: true, version: '0.6.0', nvdata: realStore }), image, true, boot());
    if ('stop' in kept.r) throw new Error(kept.r.stop);
    expect(kept.r.summary).toMatchObject({ settings: 'kept', skipped: null });
    const k = parseVarStore(kept.r.firmware.region.source.read(NV - 64 * SECTOR, 0x30000));
    expect(findVariable(k, 'OsPickerTimeout', RK).cur?.data).toEqual(new Uint8Array([4]));
    const before = parseVarStore(realStore).live.map((v) => `${v.guid}:${v.name}`);
    const after = new Set(k.live.map((v) => `${v.guid}:${v.name}`));
    expect(before.filter((x) => !after.has(x))).toEqual([]);

    // A list without them: the install goes on, and says so.
    const none = await plan(new Uint8Array(IMAGE_BYTES), image, true, boot(older));
    expect(none.r).toMatchObject({ summary: { applied: [], skipped: expect.any(String) } });
    expect(none.lines.join('\n')).toMatch(/default system was not set/);
  });

  it('refuses an image that is not this board\'s eMMC firmware, before anything is written', async () => {
    expect((await plan(null, edk2Image({ boot: true, dt: 'rk3576-armsom-cm5-io' }))).r).toMatchObject({ stop: expect.stringMatching(/for rk3576-armsom-cm5-io, not this board\. Nothing was written\.$/) });
    expect((await plan(null, edk2Image())).r).toMatchObject({ stop: expect.stringMatching(/no boot loader at sector 64/) });
    expect((await plan(null, new Uint8Array(1 << 20))).r).toMatchObject({ stop: expect.stringMatching(/1048576 bytes/) });
    expect(await planFreshFirmware({ board: rock, image: bytesSource(spiImage()), read: undefined, keepSettings: true, log: () => {} }))
      .toMatchObject({ stop: expect.stringMatching(/SPI NOR flash/) });
  });
});
