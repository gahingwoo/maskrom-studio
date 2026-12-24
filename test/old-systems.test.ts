// What a replaced system leaves in the firmware (src/woa/old-systems.ts), on
// the real store of a TaishanPi 3M with believable boot entries.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { SLOT_LBA } from '../src/woa/armbian-hybrid';
import { readBootOrder } from '../src/woa/boot-options';
import { woaBoard } from '../src/woa/boards';
import { buildGpt, FIRMWARE_LAST_LBA, parsePrimaryGpt } from '../src/woa/gpt';
import { FIRMWARE_PLACES } from '../src/usbdisk/contract';
import { rangesOf, splitRegions } from '../src/usbdisk/split';
import { dropOldSystems } from '../src/woa/old-systems';
import { bytesSource } from '../src/woa/pieces';
import type { Region } from '../src/woa/stage-layout';
import { findVariable, parseVarStore, setVariables } from '../src/woa/uefi-vars';
import { dp, TSPI_ENTRIES, withBootEntries } from './boot-fixture';
import { edk2Image } from './edk2-fixture';

const OLD = '2c8d8e8a-4b7e-4a2e-9d1c-5a6b7c8d9e0f'; // dp.hd
const NEW = '11111111-2222-4333-8444-555555555555';
const FORMSET = '8b4f2e3d-ac5e-4f9b-c2d6-3e7e9f1b4d8c';
const BOOT_VARS = '6b57d6bf-5d25-4798-863a-86b9d464a5ba';
const SECTORS = 0x400000;
const board = woaBoard('tspi3m')!;
const part = '22222222-2222-4333-8444-555555555555';
const FIRMWARE = parsePrimaryGpt(buildGpt({ diskSectors: SECTORS, diskGuid: NEW, keep: null,
  parts: [{ type: 'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7', guid: part, firstLba: 64, lastLba: FIRMWARE_LAST_LBA, name: 'edk2' }] }).primary).partitions[0];
// As every plan on the eMMC: the firmware's partition is kept, and it lies over the slot.
const table = (guid: string, firstLba = 0x20000) => buildGpt({ diskSectors: SECTORS, diskGuid: NEW, keep: firstLba < 0x20000 ? null : FIRMWARE,
  parts: [{ type: 'ebd0a0a2-b9e5-4433-87c0-68b6b72699c7', guid, firstLba, lastLba: firstLba + 0xffff, name: 'x' }] });

const area = (() => {
  const a = withBootEntries(new Uint8Array(gunzipSync(readFileSync(join(__dirname, 'fixtures', 'nvdata-tspi3m.bin.gz')))), TSPI_ENTRIES);
  const s = parseVarStore(a);
  const drop = ['DefaultBootOs', 'DefaultBootTarget'].flatMap((name) => s.live.filter((r) => r.name === name).map((r) => ({ name, guid: r.guid, attributes: r.attributes, data: null })));
  return setVariables(a, [...drop,
    { name: 'BootOrder', guid: '8be4df61-93ca-11d2-aa0d-00e098032b8c', attributes: 7, data: Uint8Array.of(0x0a, 0, 2, 0, 0x0b, 0, 9, 0) },
    { name: 'DefaultBootOs', guid: FORMSET, attributes: 3, data: Uint8Array.of(5) },
    { name: 'DefaultBootTarget', guid: BOOT_VARS, attributes: 3, data: Uint8Array.from([...dp.hd(1, 1, 1), ...dp.file('\\EFI\\Microsoft\\Boot\\bootmgfw.efi'), ...dp.end()]) },
  ], () => true).bytes;
})();

function setup(o: { now?: string; first?: number; more?: Region[] } = {}) {
  const image = edk2Image({ nvdata: area });
  const g = table(o.now ?? NEW, o.first);
  const regions: Region[] = [...(o.more ?? []), { lba: 0, source: bytesSource(g.primary), label: 'primary' }, { lba: g.backupStart, source: bytesSource(g.backup), label: 'backup' }];
  const probe = { capacity: SECTORS * 512, head: table(OLD).primary, read: async (lba: number, n: number) => image.slice(lba * 512, (lba + n) * 512) };
  return { regions, probe, image };
}
const o = { board, setsDefault: false, settings: true };
const settingsOf = (rs: Region[]) => { const r = rs.find((x) => x.label === 'The UEFI settings'); return r ? parseVarStore(r.source.read(0, r.source.size)) : null; };

describe('what a replaced system leaves behind', () => {
  it('Windows over Armbian: its entries, the remembered one, Armbian as the default and its U-Boot go', async () => {
    const t = setup();
    const log: string[] = [];
    const r = await dropOldSystems(t.regions, t.probe, o, (l) => log.push(l));
    expect(r.map((x) => x.lba).slice(-2)).toEqual(t.regions.map((x) => x.lba));
    const slot = r.find((x) => x.lba === SLOT_LBA)!;
    expect(slot.source.read(0, slot.source.size).every((x) => x === 0)).toBe(true);
    const s = settingsOf(r)!;
    expect(readBootOrder(s).order).toEqual([2]);
    expect(s.live.some((v) => ['Boot0009', 'Boot000A', 'Boot000B', 'DefaultBootTarget'].includes(v.name))).toBe(false);
    expect([...findVariable(s, 'DefaultBootOs', FORMSET).cur!.data]).toEqual([0]);
    expect(log.join()).toMatch(/DefaultBootOs/);
  });
  it('a job that installs Armbian, or sets the default itself, keeps that', async () => {
    const uboot: Region = { lba: SLOT_LBA, source: bytesSource(new Uint8Array(4096).fill(7)), label: 'Armbian U-Boot' };
    const t = setup({ more: [uboot] });
    const r = await dropOldSystems(t.regions, t.probe, o, () => {});
    expect(r.filter((x) => x.lba === SLOT_LBA)).toEqual([uboot]);
    expect([...findVariable(settingsOf(r)!, 'DefaultBootOs', FORMSET).cur!.data]).toEqual([5]);
    const u = setup();
    expect([...findVariable(settingsOf(await dropOldSystems(u.regions, u.probe, { ...o, setsDefault: true }, () => {}))!, 'DefaultBootOs', FORMSET).cur!.data]).toEqual([5]);
  });
  it('in the settings that are written with the firmware, not beside them', async () => {
    const t = setup();
    const fw: Region = { lba: 64, source: bytesSource(t.image.slice(64 * 512)), label: 'firmware' };
    const r = await dropOldSystems([fw, ...t.regions], { ...t.probe, read: async () => null }, o, () => {});
    expect(settingsOf(r)).toBeNull();
    const after = r.find((x) => x.label === 'firmware')!;
    expect(after.source.size).toBe(fw.source.size);
    expect(Buffer.from(after.source.read(0, fw.source.size)).equals(Buffer.from(fw.source.read(0, fw.source.size)))).toBe(false);
  });
  it('partitions that stay keep their entries, and a partition over the slot is not touched', async () => {
    const t = setup({ now: OLD, first: 0xf000 });
    const r = await dropOldSystems(t.regions, t.probe, o, () => {});
    expect(r.some((x) => x.lba === SLOT_LBA)).toBe(false);
    expect(readBootOrder(settingsOf(r)!).order).toEqual([10, 2, 11, 9]);
  });
  it('an Armbian that stays keeps its U-Boot and its place as the default', async () => {
    const t = setup({ now: OLD });
    const r = await dropOldSystems(t.regions, t.probe, o, () => {});
    expect(r.some((x) => x.lba === SLOT_LBA)).toBe(false);
    expect(settingsOf(r) ?? 'nothing to change').toBe('nothing to change');
  });
  it('from the board\'s menu the U-Boot goes too: its slot is not one of the places the firmware keeps', async () => {
    const t = setup();
    const r = await dropOldSystems(t.regions, t.probe, { ...o, settings: false }, () => {});
    expect(r.some((x) => x.lba === SLOT_LBA)).toBe(true);
    for (const id of ['tspi3m', 'cm5io'] as const) expect(splitRegions(r, rangesOf(FIRMWARE_PLACES[id])).inside).toEqual([]);
  });
  it('leaves the settings of a session from the board\'s menu, other firmware and an unreadable board alone', async () => {
    const t = setup();
    expect(settingsOf(await dropOldSystems(t.regions, t.probe, { ...o, settings: false }, () => {}))).toBeNull();
    expect(settingsOf(await dropOldSystems(t.regions, { ...t.probe, read: async () => null }, o, () => {}))).toBeNull();
    expect(await dropOldSystems(t.regions, t.probe, { ...o, board: woaBoard('tspi4m')! }, () => {})).toBe(t.regions);
  });
});
