// Which system a board starts by default after a Windows + Armbian install,
// and how long the firmware's system list waits at boot.
//
// edk2-rk3576 (docs/choose-system.md there) keeps both as setup options,
// which the release's settings list (FEATURES.json) names:
//
//   DefaultBootOs    "Default Boot Entry": 0 Remembered (the first Windows
//                    found), 1-4 Windows on eMMC/NVMe/SD/USB, 5 Armbian
//                    (U-Boot), 255 Off
//   OsPickerTimeout  "OS Selection Timeout": seconds the list of systems
//                    is shown at boot, 0 to 30, 0 = no list
//
// They are written into the board's settings area in the MaskROM job that
// writes the board (settings-board.ts boardSettingsRegion), through the
// settings writer. A release without them, or a board whose firmware does
// not have them yet, gets nothing written: the install goes on and the
// summary says to set them in the firmware's Setup.
//
// While Windows setup runs the firmware must not start Armbian. It does not
// while a FAT volume holds \sources\boot.wim (the staged WinPE) or
// OS_SETUP_PENDING, which the install script puts on the new ESP and
// SetupComplete.cmd removes. The firmware's list of systems stays away as
// well: with the file on any volume; with boot.wim on any volume in older
// firmware, in newer firmware only when the boot order starts that medium.

import type { SettingOption } from './uefi-settings';

export const DEFAULT_BOOT_OS = 'DefaultBootOs';
export const OS_PICKER_TIMEOUT = 'OsPickerTimeout';
export const DEFAULT_BOOT_WINDOWS = 0;
export const DEFAULT_BOOT_ARMBIAN = 5;
export const PICKER_TIMEOUT_DEFAULT = 3;

/** The marker, relative to the ESP's root (backslashes for cmd.exe). */
export const OS_SETUP_PENDING = 'EFI\\Rockchip\\os-setup-pending';

export type HybridDefault = 'windows' | 'armbian';

/** What a job writes into the board's settings: the release's list, the values, the firmware that list was made for. */
export interface BootChoice { options: SettingOption[]; edits: Record<string, number>; firmwareVersion: string | null }

export interface BootSupport {
  /** "Default Boot Entry" has Armbian (U-Boot). */
  armbian: boolean;
  /** "OS Selection Timeout", with its range; null when the release has none. */
  timeout: { min: number; max: number; default: number } | null;
}

/** What the release's settings list offers; null when it has no "Default Boot Entry" at all. */
export function bootSupport(options: SettingOption[] | null | undefined): BootSupport | null {
  const def = options?.find((o) => o.id === DEFAULT_BOOT_OS && o.type === 'oneof');
  if (!def) return null;
  const t = options!.find((o) => o.id === OS_PICKER_TIMEOUT && o.type === 'numeric');
  return {
    armbian: def.values.some((v) => v.value === DEFAULT_BOOT_ARMBIAN),
    timeout: t ? { min: t.min ?? 0, max: t.max ?? 30, default: typeof t.default === 'number' ? t.default : PICKER_TIMEOUT_DEFAULT } : null,
  };
}

/** The timeout typed on the page: whole seconds in range, or null. */
export function parseTimeout(text: string, s: BootSupport | null): number | null {
  if (!s?.timeout || !/^\s*\d{1,3}\s*$/.test(text)) return null;
  const n = Number(text.trim());
  return n >= s.timeout.min && n <= s.timeout.max ? n : null;
}

/**
 * The settings edits for the choice: option id to value. Null when the
 * release cannot express it (no option, or no Armbian value): then nothing
 * is written.
 */
export function bootEdits(choice: HybridDefault, timeout: number | null, s: BootSupport | null): Record<string, number> | null {
  if (!s || (choice === 'armbian' && !s.armbian)) return null;
  const edits: Record<string, number> = { [DEFAULT_BOOT_OS]: choice === 'armbian' ? DEFAULT_BOOT_ARMBIAN : DEFAULT_BOOT_WINDOWS };
  if (s.timeout && timeout !== null) edits[OS_PICKER_TIMEOUT] = timeout;
  return edits;
}

/** SetupComplete.cmd lines that take the marker off the ESP Windows booted from. */
export function clearSetupPending(): string[] {
  return [
    'rem Windows setup is done: the firmware may start Armbian as the default again',
    `rem (edk2-rk3576 follows the boot order unasked while ${OS_SETUP_PENDING} is on a FAT volume).`,
    'set ESPL=',
    'for %%L in (S T U V Q R) do if not defined ESPL if not exist %%L:\\ set ESPL=%%L',
    'if defined ESPL (',
    '  mountvol %ESPL%: /s >> "%LOG%" 2>&1',
    `  if exist %ESPL%:\\${OS_SETUP_PENDING} del /f /q %ESPL%:\\${OS_SETUP_PENDING} >> "%LOG%" 2>&1`,
    `  if exist %ESPL%:\\${OS_SETUP_PENDING} (echo [boot] ${OS_SETUP_PENDING} is still on the ESP >> "%LOG%") else (echo [boot] ${OS_SETUP_PENDING} removed >> "%LOG%")`,
    '  mountvol %ESPL%: /d >> "%LOG%" 2>&1',
    ') else echo [boot] no free drive letter for the ESP: delete ' + OS_SETUP_PENDING + ' from it by hand >> "%LOG%"',
  ];
}
