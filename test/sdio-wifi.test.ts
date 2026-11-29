import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SDIO_WIFI_SETTING, sdioWifiEdits } from '../src/woa/sdio-wifi';
import { settingOptions, type SettingOption } from '../src/woa/uefi-settings';

const features = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'edk2-features.json'), 'utf8'));
// The first board section of the recorded FEATURES.json that has a settings list.
const sections: unknown[] = Object.values(features.boards ?? features).map((b: any) => b?.settings).filter(Boolean);
const options = settingOptions(sections[0]) as SettingOption[];

describe('SDIO Wi-Fi in the UEFI settings', () => {
  it('the recorded settings list has the option, Disabled by default', () => {
    expect(Array.isArray(options)).toBe(true);
    const o = options.find((x) => x.id === SDIO_WIFI_SETTING)!;
    expect(o.type).toBe('oneof');
    expect(o.default).toBe(0);
  });
  it('is turned on for the TaishanPi 3M and the CM5-IO only', () => {
    expect(sdioWifiEdits('tspi3m', options)).toEqual({ AcpiSdioWifi: 1 });
    expect(sdioWifiEdits('cm5io', options)).toEqual({ AcpiSdioWifi: 1 });
    expect(sdioWifiEdits('rock4d', options)).toBeNull();
    expect(sdioWifiEdits(null, options)).toBeNull();
  });
  it('writes nothing for a release without the option', () => {
    expect(sdioWifiEdits('tspi3m', options.filter((x) => x.id !== SDIO_WIFI_SETTING))).toBeNull();
    expect(sdioWifiEdits('tspi3m', null)).toBeNull();
  });
});
