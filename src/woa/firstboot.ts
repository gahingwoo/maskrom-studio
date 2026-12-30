// The first-boot steps: what used to be one SetupComplete.cmd, made to finish
// on every Windows, at every start and sign-in, step by step.
//
// Why: Windows 10 IoT Enterprise 19045 never runs SetupComplete.cmd on these
// boards. UnattendGC\setupact.log says "Client non-Enterprise OS edition
// detected with OEM license; will not run user-provided scripts", the rule
// Microsoft documents for SetupComplete.cmd with an OEM key (TaishanPi 3M
// and CM5-IO, 2026-11-28/29). Windows 11 runs it. The fallback before this,
// an HKLM RunOnce value written into the offline SOFTWARE hive, did not run
// either: on the TaishanPi it was still in the hive after the first sign-in,
// whose RunOnce pass ran nothing (Shell-Core events 9705/9706 with no 9707
// between). So nothing from SetupComplete.cmd (OpenSSH, Chrome, the Rockchip
// Tools, Charsiu Desktop, the self-test, automatic sign-in) was ever done
// on a Windows 10 install.
//
// What runs it now, any of which is enough:
//   - SetupComplete.cmd, as SYSTEM, where Windows runs it (Windows 11);
//   - the answer file's FirstLogonCommands (unattend.xml, oobeSystem,
//     Microsoft-Windows-Shell-Setup), which Microsoft documents as usable
//     with OEM keys: elevated, at the first sign-in, -Phase Kick;
//   - an HKLM Run value written into the offline hive (the RK3576 tools'
//     Run value, written the same way, did run on that Windows 10): the
//     per-user steps at every sign-in;
//   - the SYSTEM task "Maskrom Studio first boot" (at start and sign-in),
//     which the first two register, until every step is finished.
// woa-firstboot.ps1 (src/woa/firstboot/) holds the logic: each step is
// checked by its end state, run only when that is missing, recorded under
// HKLM\SOFTWARE\Maskrom Studio\FirstBoot, tried at most 3 times, and the
// task and the Run value delete themselves at the end. SetupComplete.cmd
// keeps what each machine step runs, as ":step_<name>" sections the script
// calls; run without arguments it only starts the script.
//
// The one restart: the Wi-Fi driver and Bluetooth read Broadcom's firmware
// when they start, and on a new install they start before the wifi-firmware
// step has downloaded it (Wi-Fi code 10, 0xC00000A3, until a restart:
// TaishanPi 3M, Windows 11, 2026-11-30). When that step has just placed the
// files, the script restarts Windows once, with a minute's notice: never
// from SetupComplete.cmd or during OOBE, so in practice at the first
// sign-in, after automatic sign-in is set up; the per-user steps (the
// self-test) wait for it. A device restart (pnputil) is not used: bcmwlsdio
// has hung under the PnP lock. Never twice: a volatile key marks the
// restart as pending and goes away with it, and a value records that it
// was done.
//
// The same script repairs a board installed before this: copy it with the
// new SetupComplete.cmd to %WINDIR%\Setup\Scripts and run, as an
// administrator, powershell -ExecutionPolicy Bypass -File
// %WINDIR%\Setup\Scripts\woa-firstboot.ps1 -Phase Kick.

import { FIRSTBOOT_PS1 } from './firstboot-script';
import { nativeRunOnce } from './native-run';

export const FIRSTBOOT_FILE = 'woa-firstboot.ps1';
export const FIRSTBOOT_TASK = 'Maskrom Studio first boot';
export const FIRSTBOOT_RUN_VALUE = 'Maskrom Studio first boot';
/** Where the install script puts woa-rk3576's firmware fetcher (install-firmware.ps1: Wi-Fi firmware and Bluetooth patchram; the package root's copy, else the bcmwl* driver's). */
export const WIFI_FIRMWARE_FILE = 'woa-wifi-firmware.ps1';
/** Where the install puts the package's other firmware scripts and their list (driver-package.ts FirmwareScript; the driver-firmware step). */
export const DRIVER_FIRMWARE_DIR = 'woa-firmware';
export const FIRSTBOOT_LOG = '%WINDIR%\\Logs\\woa-firstboot.log';
/** The machine steps in the order the script runs them (its $MachineSteps). */
export const MACHINE_STEPS = ['oobe-updates', 'grow-windows', 'staging-partitions', 'ssh', 'timesync', 'wifi-firmware', 'driver-firmware', 'driver-package', 'setup-pending', 'chrome', 'rk3576-tools', 'charsiu-desktop', 'browser-gpu', 'desktop-tools', 'autologon', 'unattend'] as const;
/** Machine steps the script runs without a SetupComplete.cmd section: they check for themselves whether they apply. */
export const SCRIPT_STEPS = ['oobe-updates', 'staging-partitions', 'wifi-firmware', 'driver-firmware', 'driver-package', 'charsiu-desktop'] as const;
export type MachineStep = Exclude<(typeof MACHINE_STEPS)[number], (typeof SCRIPT_STEPS)[number]>;

export function firstBootScript(): string {
  return FIRSTBOOT_PS1;
}

/**
 * What Windows starts: SetupComplete.cmd's "phase" entry, which starts
 * woa-firstboot.ps1 hidden. (The install script runs in WinPE, which has no
 * PowerShell; the word stays out of it.)
 */
const phaseCmd = (phase: 'Kick' | 'User', from: string) => `%WINDIR%\\Setup\\Scripts\\SetupComplete.cmd phase ${phase} ${from}`;

/** The FirstLogonCommands command line: native even where Windows starts it as x86. */
export function firstLogonCommand(): string {
  return nativeRunOnce(phaseCmd('Kick', 'FirstLogonCommands'));
}

/** The FirstLogonCommands element for the answer file's oobeSystem Microsoft-Windows-Shell-Setup. */
export function firstLogonXml(indent = '      '): string {
  const i = indent;
  return `${i}<FirstLogonCommands>
${i}  <SynchronousCommand wcm:action="add">
${i}    <Order>1</Order>
${i}    <Description>Maskrom Studio first boot</Description>
${i}    <CommandLine>${firstLogonCommand()}</CommandLine>
${i}  </SynchronousCommand>
${i}</FirstLogonCommands>
`;
}

/**
 * The CONFIGURE line (offline SOFTWARE hive at HKLM\WOAOFF) that adds the Run
 * value; written inside a batch file, hence the %%.
 */
export function firstBootRunLine(): string {
  return `reg add HKLM\\WOAOFF\\Microsoft\\Windows\\CurrentVersion\\Run /v "${FIRSTBOOT_RUN_VALUE}" /t REG_SZ /d "${nativeRunOnce(phaseCmd('User', 'Run').replace(/%/g, '%%'), '%%')}" /f >> "%LOG%" 2>&1`;
}
