// The default system and the boot list's timeout of a hybrid install
// (boot-choice.ts), with the two options of a real edk2-rk3576 build
// (test/fixtures/edk2-boot-options.json) on a real TaishanPi 3M store, and
// the marker that keeps Armbian from starting while Windows setup runs.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { bootEdits, bootSupport, clearSetupPending, DEFAULT_BOOT_ARMBIAN, parseTimeout, type BootChoice } from '../src/woa/boot-choice';
import { settingOptions, type SettingOption } from '../src/woa/uefi-settings';
import { findVariable, parseVarStore } from '../src/woa/uefi-vars';
import { boardSettingsRegion } from '../src/woa/settings-board';
import { woaBoard } from '../src/woa/boards';
import { SECTOR } from '../src/woa/edk2-image';
import { setupComplete } from '../src/woa/setup-files';
import { CONFIGURE, INSTALL } from '../src/woa/stage-scripts';
import { edk2Image } from './edk2-fixture';

const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'edk2-boot-options.json'), 'utf8'));
const features = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'edk2-features.json'), 'utf8'));
const store = (name: string): Uint8Array => new Uint8Array(gunzipSync(readFileSync(join(__dirname, 'fixtures', `nvdata-${name}.bin.gz`))));
const RK = '8b4f2e3d-ac5e-4f9b-c2d6-3e7e9f1b4d8c';
const older = settingOptions(features.boards.TaishanPi3M.settings) as SettingOption[];
const withBoot = settingOptions({ schema: 1, options: [...features.boards.TaishanPi3M.settings.options, ...fixture.options] }) as SettingOption[];
const reader = (disk: Uint8Array) => async (lba: number, n: number) => disk.slice(lba * SECTOR, (lba + n) * SECTOR);
const tspi = woaBoard('tspi3m')!;

describe('what the release offers', () => {
  it('reads Default Boot Entry and OS Selection Timeout from the settings list', () => {
    expect(bootSupport(withBoot)).toEqual({ armbian: true, timeout: { min: 0, max: 30, default: 3 } });
    expect(bootSupport(older)).toBeNull();
    expect(bootSupport(null)).toBeNull();
    // A list with the entry but without Armbian (the windows-boot-entry build).
    const noArmbian = withBoot.map((o) => (o.id === 'DefaultBootOs' ? { ...o, values: o.values.filter((v) => v.value !== DEFAULT_BOOT_ARMBIAN) } : o));
    expect(bootSupport(noArmbian.filter((o) => o.id !== 'OsPickerTimeout'))).toEqual({ armbian: false, timeout: null });
  });

  it('takes whole seconds in range, and makes the edits only when the release can express them', () => {
    const s = bootSupport(withBoot);
    expect([parseTimeout('3', s), parseTimeout(' 0 ', s), parseTimeout('30', s)]).toEqual([3, 0, 30]);
    expect([parseTimeout('31', s), parseTimeout('-1', s), parseTimeout('2.5', s), parseTimeout('', s), parseTimeout('3', null)]).toEqual([null, null, null, null, null]);
    expect(bootEdits('armbian', 5, s)).toEqual({ DefaultBootOs: 5, OsPickerTimeout: 5 });
    expect(bootEdits('windows', 0, s)).toEqual({ DefaultBootOs: 0, OsPickerTimeout: 0 });
    expect(bootEdits('windows', null, s)).toEqual({ DefaultBootOs: 0 });
    expect(bootEdits('armbian', 3, { armbian: false, timeout: null })).toBeNull();
    expect(bootEdits('windows', 3, null)).toBeNull();
  });
});

describe('on the board', () => {
  const choice = (edits: Record<string, number>, firmwareVersion: string | null = 'rk3576-TaishanPi3M-0.6.0'): BootChoice => ({ options: withBoot, edits, firmwareVersion });

  it('adds the board\'s area with the values set, at the settings sector', async () => {
    const disk = edk2Image({ nvdata: store('tspi3m'), version: '0.6.0' });
    const lines: string[] = [];
    const r = await boardSettingsRegion(tspi, reader(disk), choice({ DefaultBootOs: 5, OsPickerTimeout: 4 }), (l) => lines.push(l));
    if ('skipped' in r) throw new Error(r.skipped);
    expect(r.region?.lba).toBe(43648);
    expect(r.variables.sort()).toEqual(['DefaultBootOs', 'OsPickerTimeout']);
    const s = parseVarStore(r.region!.source.read(0, r.region!.source.size));
    expect(findVariable(s, 'DefaultBootOs', RK).cur?.data).toEqual(new Uint8Array([5]));
    expect(findVariable(s, 'OsPickerTimeout', RK).cur?.data).toEqual(new Uint8Array([4]));
    expect(findVariable(s, 'OsPickerTimeout', RK).cur?.attributes).toBe(7);
    expect(lines.join('\n')).toMatch(/DefaultBootOs/);
  });

  it('goes on without them when the board\'s firmware is older than the list and does not have them yet', async () => {
    const disk = edk2Image({ nvdata: store('tspi3m'), version: '0.5.0' });
    const r = await boardSettingsRegion(tspi, reader(disk), choice({ DefaultBootOs: 5 }), () => undefined);
    expect(r).toMatchObject({ skipped: expect.stringMatching(/Default Boot Entry/) });
    expect(await boardSettingsRegion(tspi, undefined, choice({ DefaultBootOs: 5 }), () => undefined)).toMatchObject({ skipped: expect.stringMatching(/cannot be read/) });
    expect(await boardSettingsRegion(tspi, reader(new Uint8Array(32 << 20)), choice({ DefaultBootOs: 5 }), () => undefined))
      .toMatchObject({ skipped: expect.stringMatching(/does not hold edk2-rk3576 firmware/) });
  });

  it('writes a new store into an erased slot of the same firmware', async () => {
    const disk = edk2Image({ version: '0.6.0' });
    const r = await boardSettingsRegion(tspi, reader(disk), choice({ DefaultBootOs: 0, OsPickerTimeout: 3 }), () => undefined);
    if ('skipped' in r) throw new Error(r.skipped);
    const s = parseVarStore(r.region!.source.read(0, r.region!.source.size));
    expect(findVariable(s, 'DefaultBootOs', RK).cur?.data).toEqual(new Uint8Array([0]));
  });
});

describe('while Windows setup runs', () => {
  it('puts the marker on the ESP after bcdboot when asked, and SetupComplete.cmd takes it away', () => {
    expect(CONFIGURE).toMatch(/if "%MARK%"=="1" \(\n {2}mkdir %ESP%\\Rockchip 2>nul\n {2}echo [^\n]*> %ESP%\\Rockchip\\os-setup-pending/);
    // Among the boot files, which come last and get their name in one step: an install that stopped does not leave it behind.
    expect(CONFIGURE.indexOf('mkdir %ESP%\\Rockchip')).toBeGreaterThan(CONFIGURE.indexOf('rem --- 5. the boot files, last'));
    expect(CONFIGURE.indexOf('mkdir %ESP%\\Rockchip')).toBeLessThan(CONFIGURE.indexOf('ren S:\\EFI.new EFI'));
    // Before the staging partitions go: from then on boot.wim no longer holds Armbian back.
    expect(INSTALL.indexOf('mkdir %ESP%\\Rockchip')).toBeLessThan(INSTALL.indexOf('delete volume override'));
    expect(INSTALL.indexOf('mkdir %ESP%\\Rockchip')).toBeLessThan(INSTALL.indexOf('boot.wim.installed'));
    const base = { skipSetup: null, ssh: false, sshKey: '' };
    expect(setupComplete(base)).not.toMatch(/os-setup-pending/);
    const sc = setupComplete({ ...base, osSetupPending: true });
    for (const l of clearSetupPending()) expect(sc).toContain(l);
    expect(sc).toMatch(/mountvol %ESPL%: \/s/);
    expect(sc).toMatch(/del \/f \/q %ESPL%:\\EFI\\Rockchip\\os-setup-pending/);
    expect(sc).toMatch(/mountvol %ESPL%: \/d/);
  });
});
