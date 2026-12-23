// "System Table Selection" of the TaishanPi 1M, set by a Windows install (system-table.ts), on the settings of the
// released image: test/fixtures/tspi1m-uefi-v2.3-tspi1m.4.sparse.img.gz is TAISHANPI-1M_EFI.img of quartz64_uefi
// v2.3-tspi1m.4 (SHA-256 7ba5ec42...16fd148) with only what is read here: the partition table, the FIT's head and the
// settings, zeros elsewhere. TSPI1M_IMAGE=<TAISHANPI-1M_EFI.img.gz> takes a whole image instead: CI, the newest release.
import { describe, expect, it } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { woaBoard } from '../src/woa/boards';
import { RK356X_VARS_LBA } from '../src/woa/rk356x-uefi';
import { acpiForWindows, SYSTEM_TABLE, withAcpi } from '../src/woa/system-table';
import { findVariable, parseVarStore, setVariables } from '../src/woa/uefi-vars';
import { MESSAGES } from '../src/renderer/messages';
import { rk356xEmptyStore, rk356xStore } from './rk356x-fixture';

const image = new Uint8Array(gunzipSync(readFileSync(process.env.TSPI1M_IMAGE ?? join(__dirname, 'fixtures', 'tspi1m-uefi-v2.3-tspi1m.4.sparse.img.gz'))));
const AT = RK356X_VARS_LBA * 512;
const shipped = image.slice(AT, AT + 0x20000);
const board = woaBoard('tspi1m')!;
const CONFIG = SYSTEM_TABLE.guid;
const u32 = (n: number) => Uint8Array.of(n & 0xff, (n >> 8) & 0xff, 0, 0);
const set = (b: Uint8Array, name: string, n: number, attributes = 7) => setVariables(b, [{ name, guid: CONFIG, attributes, data: u32(n) }], () => true).bytes;
const mode = (b: Uint8Array) => { const v = findVariable(parseVarStore(b), 'SystemTableMode', CONFIG).cur; return v && { data: [...v.data], attributes: v.attributes }; };
/** What ConfigDxe leaves after the first start: its three variables with their defaults. */
const started = set(set(set(shipped, 'SystemTableMode', 2), 'CpuClock', 2), 'CustomCpuClock', 816);
/** For the checkers made from EDK2 (scripts/varstore, ci.yml), as uefi-vars.test.ts keeps its stores. */
const keep = (name: string, b: Uint8Array) => {
  const dir = process.env.VARSTORE_OUT;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.bin`), b);
  writeFileSync(join(dir, `${name}.txt`), parseVarStore(b).live.map((r) => `${r.name} ${r.guid} 0x${r.attributes.toString(16)} ${Buffer.from(r.data).toString('hex')}\n`).join(''));
};
const reader = (area: Uint8Array | null) => async (lba: number, n: number) => {
  if (!area) return null;
  const b = image.slice(); b.set(area, AT);
  return b.slice(lba * 512, (lba + n) * 512);
};

describe('the settings of the released TaishanPi 1M image', () => {
  it('are a store this app reads, empty, and what the pretend board has', () => {
    const s = parseVarStore(shipped);
    expect([s.auth, s.storeSize, s.records.length, s.ftw.completed]).toEqual([true, 0xdfb8, 0, 0]);
    expect(Buffer.compare(Buffer.from(shipped), Buffer.from(rk356xEmptyStore()))).toBe(0);
  });
  it('get ACPI + Devicetree before the first start, and nothing but the variable changes', () => {
    const b = withAcpi(shipped)!;
    expect(mode(b)).toEqual({ data: [1, 0, 0, 0], attributes: 7 });
    expect(parseVarStore(b).live).toHaveLength(1);
    const at = parseVarStore(shipped).firstAt;
    const size = 60 + 32 + 4;
    for (let i = 0; i < b.length; i++) if ((i < at || i >= at + size) && b[i] !== shipped[i]) throw new Error(`byte 0x${i.toString(16)} changed`);
    keep('tspi1m-shipped-acpi', b);
  });
  it('get it after a start that made the default, and the other settings stay', () => {
    const b = withAcpi(started)!;
    expect(mode(b)).toEqual({ data: [1, 0, 0, 0], attributes: 7 });
    const other = (x: Uint8Array) => parseVarStore(x).live.filter((r) => r.name !== 'SystemTableMode').map((r) => [r.name, [...r.data]]);
    expect(other(b)).toEqual(other(started));
    expect(other(b)).toHaveLength(2);
    keep('tspi1m-started-acpi', b);
  });
  it('are left alone when ACPI is on, with or without Devicetree', () => {
    for (const n of [0, 1]) expect(withAcpi(set(started, 'SystemTableMode', n))).toBeNull();
    expect(withAcpi(withAcpi(shipped)!)).toBeNull();
  });
  it('take it in a full store, which is compacted', () => {
    let b = started;
    // Up to the last record that fits: the store is 0xdfb8 bytes.
    for (let i = 0; ; i++) {
      const s = parseVarStore(b);
      if (s.storeAt + s.storeSize - s.endAt < 90) break;
      b = set(b, 'CpuClock', i % 2);
    }
    const r = withAcpi(b)!;
    expect(mode(r)!.data).toEqual([1, 0, 0, 0]);
    expect(parseVarStore(r).records).toHaveLength(3);
    keep('tspi1m-compacted-acpi', r);
  });
});

describe('a Windows install on the TaishanPi 1M', () => {
  it('writes the settings area only, at its sector', async () => {
    const log: string[] = [];
    const r = (await acpiForWindows(board, reader(started), (l) => log.push(l)))!;
    expect(r.acpi).toEqual({ state: 'set' });
    expect([r.region!.lba, r.region!.source.size]).toEqual([26368, 0x20000]);
    expect(mode(r.region!.source.read(0, 0x20000))!.data).toEqual([1, 0, 0, 0]);
    expect(log.join()).toMatch(/set to ACPI \+ Devicetree/);
    expect(await acpiForWindows(board, reader(set(started, 'SystemTableMode', 1)), () => {})).toEqual({ region: null, acpi: { state: 'there' } });
  });
  it('writes nothing there that it does not understand, and says to do it by hand', async () => {
    const cases: Array<[Uint8Array | null, RegExp]> = [
      [rk356xStore(0x42), /has revision 0/], [new Uint8Array(0x20000).fill(0xff), /empty \(erased\)/], [null, /could not be read/],
      [set(shipped, 'SystemTableMode', 2, 3), /attributes 0x3/],
      [(() => { const b = started.slice(); b[0xf010] ^= 1; return b; })(), /FTW working block/],
    ];
    for (const [area, why] of cases) {
      const r = (await acpiForWindows(board, reader(area), () => {}))!;
      expect(r.region).toBeNull();
      expect(r.acpi).toMatchObject({ state: 'by-hand', why: expect.stringMatching(why) });
    }
  });
  it('is not asked on the other boards, whose firmware starts with ACPI', async () => {
    for (const id of ['tspi3m', 'cm5io', 'rock4d', 'tspi4m']) expect(await acpiForWindows(woaBoard(id)!, reader(started), () => {}), id).toBeNull();
  });
  it('has words for every outcome, and the way through the menu', () => {
    for (const k of ['set', 'there', 'by-hand']) expect(MESSAGES[`confirm.acpi.${k}`], k).toBeDefined();
    for (const w of ['RK356x Platform Configuration', 'System Table Selection', 'ACPI + Devicetree', 'F10']) expect(MESSAGES['next.acpi'].en).toContain(w);
    for (const w of ['RK356x 平台配置', '系统配置表模式', 'ACPI + 设备树']) expect(MESSAGES['next.acpi']['zh-CN']).toContain(w);
  });
});
