// The updates Windows looks for during its first setup (OOBE): off by
// default (user decision 2026-12-24), only for that setup. Windows Update
// itself stays on and does its work on the desktop.
//
// OOBE has two places, read from Microsoft's own ARM64 images (19041, 19045,
// 22621.525, 22631.2861, 26100.4349, 26200.6899: CloudExperienceHost's
// navigation.json, msoobeplugins.dll with Microsoft's public symbols):
//
// 1. "Checking for updates", right after the network page: the node OobeZdp
//    ("zero day patch"). Microsoft documents no way to turn it off, and says
//    the policy below does not. The page starts CZDPTask, which searches
//    Windows Update for at most TestZDPScanTimeoutSeconds, a value under
//    ...\CurrentVersion\OOBE\TestHooks, or 240 seconds without it. When the time
//    is up the search is cancelled and the page goes on as if nothing was
//    found: no download, no restart. One second is the smallest value that
//    counts (0 is "not set"). The value is not documented, and nothing after
//    OOBE reads it.
//    SkipZDP (...\CurrentVersion\Setup\OOBE) is the switch of the older
//    msoobe plug-in (CZDPPlugin::ShouldRunPlugin). The page does not look at
//    it; msoobe does, which goes through its steps when the answer file
//    leaves the pages out.
// 2. The end of OOBE, on Windows 11 the quality update: the node OobeNDUP.
//    The documented policy "Allow Updates in OOBE" (OOBE.admx,
//    System/AllowOOBEUpdates) turns it off: 24H2 and later, 22H2 and 23H2
//    with KB5040527. An older image does not know the policy; Microsoft
//    documents for the same page that paused quality updates are not
//    installed in OOBE, so they are paused by policy too, with a start date.
//    Windows ends such a pause by itself 35 days after that date, whatever
//    becomes of the first-boot script.
//
// ProtectYourPC, often named for this, only sets the privacy pages' answers
// (Microsoft's reference). Staying off the network is the one documented way
// around 1, and would take the Microsoft account, SSH and the clock with it.
//
// The lines below run on the offline SOFTWARE hive. A value the image already
// has stays as it is; each one written is noted under
// HKLM\SOFTWARE\Maskrom Studio\FirstBoot\oobe-updates\Set, and
// woa-firstboot.ps1's oobe-updates step takes exactly those back out once
// somebody is at the desktop, whenever that is.

export const OOBE_UPDATES_FILE = 'woa-oobe-updates.cmd';
/** Under HKLM\SOFTWARE; the script's $OobeSetKey. */
export const OOBE_SET_KEY = 'Maskrom Studio\\FirstBoot\\oobe-updates\\Set';

export interface OobeValue { key: string; name: string; type: 'REG_DWORD' | 'REG_SZ'; data: string }

/** The pause starts a week before the install: a board without a clock is behind, and a start in the future does not count. */
const PAUSE_BEFORE_DAYS = 7;

/** What is written, keys under HKLM\SOFTWARE. `now`: when the install is made. */
export function oobeUpdateValues(now: Date): OobeValue[] {
  const start = new Date(now.getTime() - PAUSE_BEFORE_DAYS * 86_400_000).toISOString().slice(0, 10);
  const wu = 'Policies\\Microsoft\\Windows\\WindowsUpdate';
  return [
    { key: 'Microsoft\\Windows\\CurrentVersion\\OOBE\\TestHooks', name: 'TestZDPScanTimeoutSeconds', type: 'REG_DWORD', data: '1' },
    { key: 'Microsoft\\Windows\\CurrentVersion\\Setup\\OOBE', name: 'SkipZDP', type: 'REG_DWORD', data: '1' },
    { key: 'Policies\\Microsoft\\Windows\\OOBE', name: 'AllowOOBEUpdates', type: 'REG_DWORD', data: '0' },
    { key: wu, name: 'DeferQualityUpdates', type: 'REG_DWORD', data: '1' },
    { key: wu, name: 'DeferQualityUpdatesPeriodInDays', type: 'REG_DWORD', data: '0' },
    { key: wu, name: 'PauseQualityUpdatesStartTime', type: 'REG_SZ', data: start },
  ];
}

/** cmd lines for the offline SOFTWARE hive loaded at HKLM\WOAOFF; the caller logs their output and looks at OOBEBAD. */
export function oobeUpdatesCmd(now: Date = new Date()): string {
  const values = oobeUpdateValues(now);
  const put = (v: OobeValue) => `call :put "${v.key}" ${v.name} ${v.type} ${v.data}`;
  const pause = values.filter((v) => v.key.endsWith('\\WindowsUpdate'));
  return [
    '@echo off',
    'rem Written by Maskrom Studio (oobe-updates.ts): Windows setup does not look for updates.',
    'rem woa-firstboot.ps1 takes these values back out on the desktop.',
    ...values.filter((v) => !pause.includes(v)).map(put),
    'rem An image with its own deferral policy keeps it.',
    `reg query "HKLM\\WOAOFF\\${pause[0].key}" /v ${pause[0].name} >nul 2>&1 && exit /b 0`,
    ...pause.map(put),
    'exit /b 0',
    '',
    ':put',
    'reg query "HKLM\\WOAOFF\\%~1" /v %2 >nul 2>&1 && exit /b 0',
    `reg add "HKLM\\WOAOFF\\${OOBE_SET_KEY}" /v "%~1|%2" /t %3 /d %4 /f || set OOBEBAD=1`,
    'reg add "HKLM\\WOAOFF\\%~1" /v %2 /t %3 /d %4 /f || set OOBEBAD=1',
    'exit /b 0',
    '',
  ].join('\n');
}
