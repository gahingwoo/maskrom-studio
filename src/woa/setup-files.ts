// How the installed Windows comes out: the first-start choice (Windows'
// own setup, or none at all with a local administrator made from what the
// user typed), and the OpenSSH server for debugging.
//
// Skipping setup uses an answer file at \Windows\Panther\unattend.xml, which
// Windows reads on its first start (the "implicit" location). It has only an
// oobeSystem and a specialize pass: the OOBE pages hidden (HideEULAPage,
// HideLocalAccountScreen, HideOnlineAccountScreens, HideWirelessSetupInOOBE,
// HideOEMRegistrationScreen, ProtectYourPC 3; SkipMachineOOBE and
// SkipUserOOBE are deprecated and not used), one local account in
// Administrators, AutoLogon once (or on every start, if asked), and the
// optional computer name, languages and time zone. Components carry
// processorArchitecture="arm64", without which an ARM64 Windows ignores them.
//
// Signing in automatically on every start ("Sign in automatically"): the
// answer file's AutoLogon keeps LogonCount 1 either way (Microsoft's
// reference says LogonCount must be given with AutoLogon). LogonCount
// becomes Winlogon's AutoLogonCount, which Winlogon counts down at each
// automatic sign-in and, when it runs out, sets AutoAdminLogon to 0 and
// drops the stored password. So the lasting setting is written after the
// first sign-in, when Setup is done with Winlogon: woa-firstboot.ps1's
// autologon step (firstboot.ts) runs woa-autologon.ps1 as SYSTEM once a user
// has signed in. It writes the 64-bit registry view: Windows PowerShell is
// x86 on Windows 10 on Arm, where HKLM:\SOFTWARE would be WOW6432Node.
// The script deletes AutoLogonCount (nothing counts down any more), stores
// the password as the LSA secret DefaultPassword (LsaStorePrivateData, as
// Sysinternals Autologon does) instead of the plain-text Winlogon
// DefaultPassword value, which it deletes, sets AutoAdminLogon 1,
// DefaultUserName and DefaultDomainName ".", and turns off Windows 11's
// "only Windows Hello for Microsoft accounts" (DevicePasswordLessBuildVersion
// 0), which hides password sign-in. An empty password needs no secret:
// DefaultPassword is then an empty value, since Winlogon turns
// AutoAdminLogon off when it finds no password at all. Then the script
// deletes its task and itself.
//
// Passwords are written as Windows' own answer file tools write them:
// PlainText false, the value base64 of UTF-16LE (password + "Password").
// That is an encoding, not encryption, so SetupComplete.cmd deletes the
// answer file once setup is done, and the install script zeroes it on the
// staging volume.
//
// OpenSSH: the Win32-OpenSSH release zip (pinned below), unpacked by the
// install script straight into \Program Files\OpenSSH of the new Windows so
// the files inherit that folder's permissions (moving them from %TEMP% kept
// Temp's ACL and broke sshd's privilege-separated child on this board), then
// registered on the first start by SetupComplete.cmd with the release's
// install-sshd.ps1, with TCP 22 open on every firewall profile (desktop-tools.ts
// has the fix script for boards installed before that). Add-WindowsCapability OpenSSH.Server hung for over 20
// minutes on a fresh install here and is not used. The default shell stays
// sshd's default, cmd.exe.

import { clearSetupPending } from './boot-choice';
import type { LayoutChoice } from './windows-layout';
import { chromeFirstStart, type TrimOptions } from './trim';
import { browserGpuFirstStart } from './browser-gpu';
import { desktopToolsFirstStart, SSH_RULE } from './desktop-tools';
import { bootNextCommand } from './boot-next';
import { FIRSTBOOT_FILE, FIRSTBOOT_LOG, firstLogonXml, type MachineStep } from './firstboot';

export const OPENSSH = {
  version: '9.5.0.0p1-Beta',
  file: 'OpenSSH-ARM64.zip',
  url: 'https://github.com/PowerShell/Win32-OpenSSH/releases/download/v9.5.0.0p1-Beta/OpenSSH-ARM64.zip',
  size: 4090699,
  sha256: 'e6a7e39266485eb98ce5396c61a9931e7826502c71bf5234dfdda5bee3882f23',
  /** The folder the zip holds its files in. */
  root: 'OpenSSH-ARM64/',
};

export interface Account {
  user: string;
  password: string;
  computerName: string;
  /** A language tag such as en-US or zh-CN; empty keeps the image's. */
  locale: string;
  /** Input locale, such as en-US or 0409:00000409; empty follows `locale`. */
  keyboard: string;
  /** A Windows time zone ID such as "China Standard Time"; empty keeps the image's. */
  timeZone: string;
  /** Sign in automatically on every start, not only the first. */
  autoLogonAlways: boolean;
}

export interface SetupOptions {
  /** null: Windows' own setup on the first start (BypassNRO lets it finish offline). */
  skipSetup: Account | null;
  ssh: boolean;
  /** An OpenSSH public key line for administrators_authorized_keys, or empty. */
  sshKey: string;
  /** How the disk is shared after a staged install (windows-layout.ts); absent: Windows takes all of it. */
  layout?: LayoutChoice;
  /** What is trimmed while Windows is installed (trim.ts); absent: nothing. */
  trim?: TrimOptions;
  /** Install the Rockchip Tools bundle (rk-monitor, NPU tools) from the woa-rk3576 release. */
  rkTools?: boolean;
  /** Install Charsiu Desktop (charsiu-desktop.ts) at the first sign-in; no model. */
  charsiuDesktop?: boolean;
  /** Windows' first setup does not look for updates (oobe-updates.ts): on unless false. */
  skipOobeUpdates?: boolean;
  /**
   * Take an older tools bundle's --disable-direct-composition back out of
   * Edge, Chrome and WebView2 (browser-gpu.ts): on unless false.
   */
  browserGpu?: boolean;
  /**
   * Armbian goes onto an SD card in the same job (WoaBoard.hybrid 'nvme-and-sd' or 'windows-and-sd'):
   * WinPE says at the end how to start it. Nothing else changes.
   */
  armbianOnSd?: boolean;
  /**
   * The ESP carries the firmware's os-setup-pending marker until SetupComplete.cmd removes it. Every staged
   * install has it (stage-layout.ts); a build on the PC only when the job makes Armbian the default system.
   */
  osSetupPending?: boolean;
  /** Optional drivers of the package to install as well (driver-package.ts selectPackage); Advanced mode only. */
  optionalDrivers?: string[];
  /**
   * Windows grows over the free space after it at the first start (a host build for the eMMC: its
   * virtual disk is the size of the eMMC the board usually has, and the eMMC may be bigger).
   */
  growWindows?: boolean;
}

/** The setup page's starting point: SSH on, Charsiu Desktop on (decided 2026-11-25). */
export const DEFAULT_SETUP: SetupOptions = { skipSetup: null, ssh: true, sshKey: '', charsiuDesktop: true };

/**
 * Names Windows already uses: the built-in accounts, and the built-in groups (an account cannot have a
 * group's name: Windows would refuse it in the middle of its setup).
 */
const RESERVED_NAMES = new Set([
  'administrator', 'guest', 'defaultaccount', 'wdagutilityaccount', 'system',
  'administrators', 'users', 'guests', 'power users', 'backup operators', 'replicator', 'remote desktop users',
  'network configuration operators', 'performance monitor users', 'performance log users', 'distributed com users',
  'iis_iusrs', 'cryptographic operators', 'event log readers', 'hyper-v administrators', 'access control assistance operators',
  'remote management users', 'device owners', 'system managed accounts group', 'everyone', 'network', 'local service', 'network service',
  'none', 'authenticated users', 'interactive',
]);

/** Why an account cannot be used, or null. Messages are keys for the page's translations. */
export function accountProblem(a: Account): string | null {
  if (!a.user) return 'account.user.empty';
  if (a.user.length > 20 || /["/\\[\]:;|=,+*?<>@%]/.test(a.user) || /^\.+$|^\s|\s$/.test(a.user)) return 'account.user.bad';
  if (RESERVED_NAMES.has(a.user.toLowerCase())) return 'account.user.reserved';
  if (!a.password) return 'account.password.empty';
  if (a.password.length > 127 || /[\r\n]/.test(a.password)) return 'account.password.bad';
  if (a.computerName && (!/^[A-Za-z0-9-]{1,15}$/.test(a.computerName) || /^\d+$/.test(a.computerName))) return 'account.computer.bad';
  if (a.locale && !/^[a-z]{2,3}(-[A-Za-z]{2,4})?(-[A-Z]{2})?$/.test(a.locale)) return 'account.locale.bad';
  if (a.keyboard && !/^([a-z]{2,3}(-[A-Za-z]{2,4})?(-[A-Z]{2})?|[0-9a-fA-F]{4}:[0-9a-fA-F]{8})$/.test(a.keyboard)) return 'account.keyboard.bad';
  if (a.timeZone && !/^[A-Za-z0-9 ().+-]{2,64}$/.test(a.timeZone)) return 'account.timezone.bad';
  return null;
}

export function sshKeyProblem(k: string): string | null {
  if (!k.trim()) return null;
  if (/[\r\n]/.test(k.trim())) return 'ssh.key.oneline';
  if (!/^(ssh-(ed25519|rsa|dss)|ecdsa-sha2-nistp(256|384|521)|sk-(ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com) [A-Za-z0-9+/=]+( .*)?$/.test(k.trim())) return 'ssh.key.bad';
  return null;
}

export const AUTOLOGON_FILE = 'woa-autologon.ps1';
export const AUTOLOGON_TASK = 'Maskrom Studio automatic sign-in';

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** The answer file's password encoding (what Windows SIM writes with "Hide sensitive data"). */
export function encodePassword(password: string, suffix = 'Password'): string {
  const s = password + suffix;
  const b = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) { b[i * 2] = s.charCodeAt(i) & 0xff; b[i * 2 + 1] = s.charCodeAt(i) >> 8; }
  let bin = '';
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin);
}

const COMPONENT = (name: string) => `<component name="${name}" processorArchitecture="arm64" publicKeyToken="31bf3856ad364e35" language="neutral" versionScope="nonSxS" xmlns:wcm="http://schemas.microsoft.com/WMIConfig/2002/State" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`;

/** The specialize pass: the name of the computer, and this Windows as the next one the board starts (boot-next.ts). */
function specializeXml(computerName = ''): string {
  return `  <settings pass="specialize">
    ${COMPONENT('Microsoft-Windows-Deployment')}
      <RunSynchronous>
        <RunSynchronousCommand wcm:action="add">
          <Order>1</Order>
          <Path>${bootNextCommand()}</Path>
        </RunSynchronousCommand>
      </RunSynchronous>
    </component>
${computerName ? `    ${COMPONENT('Microsoft-Windows-Shell-Setup')}
      <ComputerName>${xml(computerName)}</ComputerName>
    </component>
` : ''}  </settings>
`;
}

/**
 * The answer file when Windows' own setup screens stay: only the next start
 * (boot-next.ts) and the FirstLogonCommands that start the first-boot steps (firstboot.ts), for the
 * account the user makes in those screens.
 */
export function firstLogonUnattendXml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by Maskrom Studio. It only starts the first-boot steps; they delete this file. -->
<unattend xmlns="urn:schemas-microsoft-com:unattend">
${specializeXml()}  <settings pass="oobeSystem">
    ${COMPONENT('Microsoft-Windows-Shell-Setup')}
${firstLogonXml()}    </component>
  </settings>
</unattend>
`;
}

/**
 * The account with a language: the one chosen, else the image's own default (the first of its languages,
 * wim.ts). Without one the answer file has no language fields, and Windows still shows its region and
 * keyboard pages although its setup pages were to be skipped.
 */
export function withImageLanguage(a: Account, imageLanguages: string[] | undefined): Account {
  const def = imageLanguages?.[0] ?? '';
  return a.locale || !/^[a-z]{2,3}(-[A-Za-z]{2,4})?(-[A-Z]{2})?$/.test(def) ? a : { ...a, locale: def };
}

/** The answer file for this install: the account and its first sign-in, or only the first-boot steps. */
export function answerFile(o: SetupOptions): string {
  return o.skipSetup ? unattendXml(o.skipSetup) : firstLogonUnattendXml();
}

export function unattendXml(a: Account): string {
  const pw = encodePassword(a.password);
  const kb = a.keyboard || a.locale;
  const intl = a.locale || kb ? `    ${COMPONENT('Microsoft-Windows-International-Core')}
${kb ? `      <InputLocale>${xml(kb)}</InputLocale>\n` : ''}${a.locale ? `      <SystemLocale>${xml(a.locale)}</SystemLocale>
      <UILanguage>${xml(a.locale)}</UILanguage>
      <UserLocale>${xml(a.locale)}</UserLocale>
` : ''}    </component>
` : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by Maskrom Studio. SetupComplete.cmd deletes this file when setup is done. -->
<unattend xmlns="urn:schemas-microsoft-com:unattend">
${specializeXml(a.computerName)}  <settings pass="oobeSystem">
${intl}    ${COMPONENT('Microsoft-Windows-Shell-Setup')}
      <AutoLogon>
        <Enabled>true</Enabled>
        <Username>${xml(a.user)}</Username>
        <LogonCount>1</LogonCount>
        <Password>
          <Value>${pw}</Value>
          <PlainText>false</PlainText>
        </Password>
      </AutoLogon>
${firstLogonXml()}      <OOBE>
        <HideEULAPage>true</HideEULAPage>
        <HideLocalAccountScreen>true</HideLocalAccountScreen>
        <HideOEMRegistrationScreen>true</HideOEMRegistrationScreen>
        <HideOnlineAccountScreens>true</HideOnlineAccountScreens>
        <HideWirelessSetupInOOBE>true</HideWirelessSetupInOOBE>
        <ProtectYourPC>3</ProtectYourPC>
      </OOBE>
${a.timeZone ? `      <TimeZone>${xml(a.timeZone)}</TimeZone>\n` : ''}      <UserAccounts>
        <LocalAccounts>
          <LocalAccount wcm:action="add">
            <Name>${xml(a.user)}</Name>
            <DisplayName>${xml(a.user)}</DisplayName>
            <Group>Administrators</Group>
            <Password>
              <Value>${pw}</Value>
              <PlainText>false</PlainText>
            </Password>
          </LocalAccount>
        </LocalAccounts>
      </UserAccounts>
    </component>
  </settings>
</unattend>
`;
}

const utf16Base64 = (s: string) => {
  let bin = '';
  for (let i = 0; i < s.length; i++) bin += String.fromCharCode(s.charCodeAt(i) & 0xff, s.charCodeAt(i) >> 8);
  return btoa(bin);
};

/**
 * \Windows\Setup\Scripts\woa-autologon.ps1: automatic sign-in on every
 * start, run once as SYSTEM after the first sign-in (see the top of this
 * file). It holds the password, base64 of UTF-16LE (an encoding, like the
 * answer file's), and deletes itself whatever happens.
 */
export function autoLogonScript(a: Account): string {
  return String.raw`# Written by Maskrom Studio (src/woa/setup-files.ts). Run once as SYSTEM by
# woa-firstboot.ps1 after the first sign-in (older installs: by the scheduled
# task "${AUTOLOGON_TASK}"). It turns on automatic sign-in for good, then
# deletes that task, if there is one, and itself.
$ErrorActionPreference = 'Stop'
$Log = Join-Path $env:WINDIR 'Logs\woa-autologon.log'
function Log($m) { Add-Content -Path $Log -Value "$(Get-Date -Format s) $m" }
$User = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${utf16Base64(a.user)}'))
$Password = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${utf16Base64(a.password)}'))
try {
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class WoaLsa {
  [StructLayout(LayoutKind.Sequential)]
  struct LSA_UNICODE_STRING { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)]
  struct LSA_OBJECT_ATTRIBUTES { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
  [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr systemName, ref LSA_OBJECT_ATTRIBUTES attributes, uint access, out IntPtr policy);
  [DllImport("advapi32.dll")] static extern uint LsaStorePrivateData(IntPtr policy, ref LSA_UNICODE_STRING keyName, IntPtr privateData);
  [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr policy);
  [DllImport("advapi32.dll")] static extern int LsaNtStatusToWinError(uint status);
  const uint POLICY_ALL_ACCESS = 0x000F0FFF;
  const uint STATUS_OBJECT_NAME_NOT_FOUND = 0xC0000034;
  static LSA_UNICODE_STRING Str(string s) {
    LSA_UNICODE_STRING u = new LSA_UNICODE_STRING();
    u.Buffer = Marshal.StringToHGlobalUni(s);
    u.Length = (ushort)(s.Length * 2);
    u.MaximumLength = (ushort)(s.Length * 2 + 2);
    return u;
  }
  // value null deletes the secret.
  public static void Store(string name, string value) {
    LSA_OBJECT_ATTRIBUTES oa = new LSA_OBJECT_ATTRIBUTES();
    oa.Length = Marshal.SizeOf(typeof(LSA_OBJECT_ATTRIBUTES));
    IntPtr policy;
    uint st = LsaOpenPolicy(IntPtr.Zero, ref oa, POLICY_ALL_ACCESS, out policy);
    if (st != 0) throw new Win32Exception(LsaNtStatusToWinError(st));
    LSA_UNICODE_STRING key = Str(name);
    LSA_UNICODE_STRING data = new LSA_UNICODE_STRING();
    IntPtr pData = IntPtr.Zero;
    try {
      if (value != null) {
        data = Str(value);
        pData = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(LSA_UNICODE_STRING)));
        Marshal.StructureToPtr(data, pData, false);
      }
      st = LsaStorePrivateData(policy, ref key, pData);
      if (st != 0 && !(value == null && st == STATUS_OBJECT_NAME_NOT_FOUND)) throw new Win32Exception(LsaNtStatusToWinError(st));
    } finally {
      if (pData != IntPtr.Zero) Marshal.FreeHGlobal(pData);
      if (data.Buffer != IntPtr.Zero) {
        for (int i = 0; i < data.MaximumLength; i++) Marshal.WriteByte(data.Buffer, i, 0);
        Marshal.FreeHGlobal(data.Buffer);
      }
      Marshal.FreeHGlobal(key.Buffer);
      LsaClose(policy);
    }
  }
}
'@
  # Windows PowerShell is an x86 program on Windows 10 on Arm, where HKLM:\SOFTWARE is
  # WOW6432Node: Winlogon reads the 64-bit view, so that is the one written (2026-11-29).
  $Hklm = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
  $Winlogon = $Hklm.CreateSubKey('SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon')
  # The answer file's LogonCount: Winlogon would turn automatic sign-in off when it runs out.
  $Winlogon.DeleteValue('AutoLogonCount', $false)
  if ($Password.Length -gt 0) {
    # The password as the LSA secret DefaultPassword, and not in plain text in the registry.
    [WoaLsa]::Store('DefaultPassword', $Password)
    $Winlogon.DeleteValue('DefaultPassword', $false)
  } else {
    # No password: no secret, and an empty DefaultPassword so Winlogon keeps AutoAdminLogon on.
    [WoaLsa]::Store('DefaultPassword', $null)
    $Winlogon.SetValue('DefaultPassword', '', [Microsoft.Win32.RegistryValueKind]::String)
  }
  $Winlogon.SetValue('DefaultUserName', $User, [Microsoft.Win32.RegistryValueKind]::String)
  $Winlogon.SetValue('DefaultDomainName', '.', [Microsoft.Win32.RegistryValueKind]::String)
  $Winlogon.SetValue('AutoAdminLogon', '1', [Microsoft.Win32.RegistryValueKind]::String)
  $Winlogon.Close()
  # Windows 11 hides password sign-in, and with it automatic sign-in, unless this is 0.
  $Device = $Hklm.CreateSubKey('SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device')
  $Device.SetValue('DevicePasswordLessBuildVersion', 0, [Microsoft.Win32.RegistryValueKind]::DWord)
  $Device.Close()
  Log 'automatic sign-in is on for every start'
} catch {
  Log "automatic sign-in could not be set: $($_.Exception.Message)"
} finally {
  # Nothing here may stop the cleanup. No 2>&1 on schtasks: PowerShell 5.1 turns its stderr into errors.
  $ErrorActionPreference = 'Continue'
  $Password = $null
  Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue
  schtasks.exe /delete /tn "${AUTOLOGON_TASK}" /f | Out-Null
  Log "script deleted: $(-not (Test-Path -LiteralPath $PSCommandPath)), task deleted: $($LASTEXITCODE -eq 0)"
}
`;
}

/**
 * \Windows\Setup\Scripts\SetupComplete.cmd. Run without arguments (by Windows
 * 11, once, as SYSTEM, when setup is done) it starts woa-firstboot.ps1
 * (firstboot.ts), which registers itself to finish at later starts. Run as
 * "SetupComplete.cmd step <name>" (by that script) it runs one machine step's
 * section; the script checks the step's end state before and after.
 */
export function setupComplete(o: SetupOptions): string {
  const l: string[] = [
    '@echo off',
    'rem Written by Maskrom Studio. Windows 11 runs this once, as SYSTEM, when setup is done;',
    'rem Windows 10 with an OEM key does not, and the answer file\'s FirstLogonCommands start',
    `rem ${FIRSTBOOT_FILE} instead (firstboot.ts). Each section below is one first-boot step.`,
    'if /i "%~1"=="step" goto :step',
    'if /i "%~1"=="phase" goto :phase',
    'set LOG=%WINDIR%\\Logs\\woa-setupcomplete.log',
    'echo Maskrom Studio first start, %DATE% %TIME% > "%LOG%"',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%WINDIR%\\Setup\\Scripts\\${FIRSTBOOT_FILE}" -Phase Machine -From SetupComplete >> "%LOG%" 2>&1`,
    'echo done >> "%LOG%"',
    'exit /b 0',
    '',
    'rem "phase <Phase> <From>": the answer file\'s FirstLogonCommands and the Run value start the script here.',
    ':phase',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%WINDIR%\\Setup\\Scripts\\${FIRSTBOOT_FILE}" -Phase %~2 -From %~3`,
    'exit /b %errorlevel%',
    '',
    ':step',
    `set LOG=${FIRSTBOOT_LOG}`,
    'echo [%~2] %DATE% %TIME% >> "%LOG%"',
    'goto :step_%~2',
  ];
  const step = (name: MachineStep, body: string[]) => l.push('', `:step_${name}`, ...body, 'exit /b 0');
  if (o.growWindows) {
    step('grow-windows', [
      'rem Windows was built in a virtual disk the size of the eMMC the board usually has; on a',
      'rem bigger eMMC it grows over the free space after it. noerr: nothing to grow into is not an error.',
      'echo select volume C> "%TEMP%\\woa-grow.txt"',
      'echo extend noerr>> "%TEMP%\\woa-grow.txt"',
      'diskpart /s "%TEMP%\\woa-grow.txt" >> "%LOG%" 2>&1',
      'del /q "%TEMP%\\woa-grow.txt" 2>nul',
    ]);
  }
  if (o.ssh) {
    step('ssh', [
      'rem OpenSSH server: the release files are already in Program Files\\OpenSSH.',
      'echo [ssh] registering sshd with install-sshd.ps1 >> "%LOG%"',
      'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%ProgramFiles%\\OpenSSH\\install-sshd.ps1" >> "%LOG%" 2>&1',
      'sc.exe config sshd start= auto >> "%LOG%" 2>&1',
      'rem Every profile: the first network is often Public (an Ethernet link nobody was',
      'rem asked about is), and a Private/Domain rule left port 22 shut on a ROCK 4D (2026-11-26).',
      'rem install-sshd.ps1 makes no rule; this is the only one. Delete first so a rerun does not add a second.',
      `echo [ssh] firewall rule "${SSH_RULE}": TCP 22 inbound, every profile >> "%LOG%"`,
      `netsh advfirewall firewall delete rule name="${SSH_RULE}" >nul 2>&1`,
      `netsh advfirewall firewall add rule name="${SSH_RULE}" dir=in action=allow protocol=TCP localport=22 profile=any >> "%LOG%" 2>&1`,
      'if exist "%ProgramFiles%\\OpenSSH\\administrators_authorized_keys" (',
      '  mkdir "%ProgramData%\\ssh" 2>nul',
      '  move /y "%ProgramFiles%\\OpenSSH\\administrators_authorized_keys" "%ProgramData%\\ssh\\administrators_authorized_keys" >> "%LOG%" 2>&1',
      '  rem Only SYSTEM and Administrators, or sshd ignores the file.',
      '  icacls "%ProgramData%\\ssh\\administrators_authorized_keys" /inheritance:r /grant "*S-1-5-32-544:F" /grant "*S-1-5-18:F" >> "%LOG%" 2>&1',
      ')',
      'echo [ssh] starting sshd >> "%LOG%"',
      'net start sshd >> "%LOG%" 2>&1',
      'sc.exe query sshd >> "%LOG%" 2>&1',
    ]);
  }
  step('timesync', [
    'rem The clock: the RTC is not to be trusted, so sync over the network a minute',
    'rem after every start. Test-signed drivers are refused while the clock is behind.',
    'schtasks.exe /create /f /tn "WoA time sync" /sc onstart /delay 0001:00 /ru SYSTEM /tr "%WINDIR%\\System32\\w32tm.exe /resync /force" >> "%LOG%" 2>&1',
    'rem w32tm /resync fails while the service is stopped (0x80070426, TaishanPi 3M 2026-11-29).',
    'sc.exe start w32time >nul 2>&1',
    'w32tm.exe /resync /force >> "%LOG%" 2>&1',
  ]);
  if (o.osSetupPending) step('setup-pending', clearSetupPending());
  if (o.trim?.chrome) step('chrome', chromeFirstStart());
  if (o.rkTools) {
    step('rk3576-tools', [
      'rem The Rockchip Tools (woa-rockchip tools/rockchip-tools): shortcuts, the counters task, counter registration.',
      'rem Up to woa-rockchip 0.8.1 they are in Program Files\\RK3576.',
      'set "RKT=%ProgramFiles%\\Rockchip Tools\\setup\\firstboot.cmd"',
      'if not exist "%RKT%" set "RKT=%ProgramFiles%\\RK3576\\setup\\firstboot.cmd"',
      'if exist "%RKT%" call "%RKT%" >> "%LOG%" 2>&1',
    ]);
  }
  if (o.browserGpu !== false) step('browser-gpu', browserGpuFirstStart());
  step('desktop-tools', desktopToolsFirstStart());
  if (o.skipSetup?.autoLogonAlways) {
    const ps = `%WINDIR%\\Setup\\Scripts\\${AUTOLOGON_FILE}`;
    step('autologon', [
      'rem Automatic sign-in on every start. woa-firstboot.ps1 runs this only after the first',
      'rem sign-in, when the answer file\'s LogonCount is used up; the script deletes itself.',
      `if exist "${ps}" (`,
      '  rem It holds the password: only SYSTEM and Administrators may read it.',
      `  icacls "${ps}" /inheritance:r /grant "*S-1-5-18:F" /grant "*S-1-5-32-544:F" >> "%LOG%" 2>&1`,
      '  reg add "HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\PasswordLess\\Device" /v DevicePasswordLessBuildVersion /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1',
      `  powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${ps}" >> "%LOG%" 2>&1`,
      ')',
    ]);
  }
  step('unattend', [
    'rem The answer file holds the password (encoded, not encrypted): remove every copy.',
    'rem Its FirstLogonCommands were read when the first sign-in started.',
    'del /f /q "%WINDIR%\\Panther\\unattend.xml" 2>nul',
    'del /f /q "%WINDIR%\\Panther\\Unattend\\unattend.xml" 2>nul',
    'del /f /q "%WINDIR%\\Panther\\unattend-original.xml" 2>nul',
    'del /f /q "%WINDIR%\\System32\\Sysprep\\unattend.xml" 2>nul',
  ]);
  return `${l.join('\n')}\n`;
}
