// SDIO Wi-Fi in the UEFI settings of a Windows install.
//
// edk2-rk3576 describes the SDIO Wi-Fi module in ACPI only while its setup
// option "SDIO Wi-Fi (experimental)" (AcpiSdioWifi, under RK3576 Platform
// Configuration > ACPI / Device Tree) is on, and it is off by default:
// without it Windows has no Wi-Fi device to load bcmwlsdio or bcmwlwdi on.
// The boards with a Broadcom SDIO module get it on in the job that writes
// the board, through the same settings writer as the default system
// (boot-choice.ts, settings-board.ts). A release whose settings list has no
// such option gets nothing written.

import type { SettingOption } from './uefi-settings';

export const SDIO_WIFI_SETTING = 'AcpiSdioWifi';
/** The boards whose Wi-Fi is an SDIO module the Windows drivers know (TaishanPi 3M BCM43456, CM5-IO BCM43752). */
export const SDIO_WIFI_BOARDS: readonly string[] = ['tspi3m', 'cm5io'];

/** The settings edit that turns SDIO Wi-Fi on for this board, or null (another board, or a release without the option). */
export function sdioWifiEdits(boardId: string | null | undefined, options: SettingOption[] | null | undefined): Record<string, number> | null {
  if (!boardId || !SDIO_WIFI_BOARDS.includes(boardId)) return null;
  const o = options?.find((x) => x.id === SDIO_WIFI_SETTING);
  if (!o) return null;
  if (o.type === 'oneof' && !o.values.some((v) => v.value === 1)) return null;
  if (o.type !== 'oneof' && o.type !== 'checkbox') return null;
  return { [SDIO_WIFI_SETTING]: 1 };
}
