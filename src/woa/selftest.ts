// The self-test on Windows' first desktop: woa-selftest.ps1, copied to
// \Windows\Setup\Scripts and started once, for the first user who signs
// in, by woa-firstboot.ps1's per-user step (firstboot/woa-firstboot.ps1).
//
// It checks, after giving Plug and Play a minute and a half to settle:
//   - Device Manager: no device with a problem. A device in KNOWN_NO_DRIVER
//     (hardware the driver package has no driver for on that board, on
//     purpose) that has no driver installed (code 28) is listed under
//     "Known, no action needed" instead; with any other code it is a problem;
//   - the GPU: the Mali-G52 is on its WDDM driver with driver model WDDM 2.0
//     (dxdiag), and the clock maliwddm reports (Device Parameters\maliwddm
//     GpuClkHz, written by builds that set the clock) is at least 594 MHz;
//   - audio: at least one audio output endpoint that works;
//   - network: a physical adapter exists (not being connected yet, or no
//     name resolution, is a note: nothing is wrong with the board);
//   - storage: 64 MiB written with write-through to the user's TEMP folder
//     (on the system disk), read back, compared by SHA-256, deleted.
// What the user sees:
//   - first run, nothing to act on: nothing. The report is saved to
//     %LOCALAPPDATA%\Maskrom Studio\RK3576-selftest.txt, not the desktop;
//   - a real problem: a short message box with the problems only, and a
//     button that opens a prefilled GitHub issue in the browser; the full
//     report is also saved as RK3576-selftest.txt on the desktop;
//   - -Now (the desktop folder's "Self-test" shortcut): always a message
//     box, with the whole report.
// Nothing is sent by itself; the issue text has no user name, computer
// name, serial numbers or addresses. No NPU test (decided 2026-11-25).

import { WOA_BOARDS, type BoardId } from './boards';
import { forSoc } from './desktop-tools';

/**
 * Devices that have no Windows driver on purpose: woa-rk3576's
 * tools/rk3576-drivers/drivers.tsv has no row for them on that board, or only
 * an optional one (never installed by this app). Matched with PowerShell
 * -like against the instance ID cut after the hardware ID, and only when
 * Windows found no driver for the device (code 28, CM_PROB_FAILED_INSTALL):
 * a driver that is there and fails is still a problem.
 */
export interface KnownNoDriver {
  /** The boards it is expected on; null: any board (a part the user plugs in). */
  boards: BoardId[] | null;
  id: string;
  /** Only on Windows builds from this one on (no driver for them in the package). */
  minBuild?: number;
  why: { en: string; zh: string };
}

export const KNOWN_NO_DRIVER: KnownNoDriver[] = [
  {
    // The Quectel EC20 4G module (TaishanPi 3M mini-PCIe slot, or on USB): the package has no driver for it.
    boards: null, id: 'USB\\VID_2C7C&PID_0125*',
    why: { en: 'EC20 4G modem interface, no Windows driver (expected)', zh: 'EC20 4G 模块接口，没有 Windows 驱动（正常）' },
  },
  {
    // Broadcom SDIO Wi-Fi (BCM43456 A9BF/4345, BCM43752 AAE8/AAE7): bcmwlwdi binds FN_1 only; FN_2 and FN_3 carry no device of their own.
    boards: ['tspi3m', 'cm5io'], id: 'SD\\VID_02D0&PID_*&FN_[23]',
    why: { en: 'extra SDIO function of the Wi-Fi chip, used through the Wi-Fi driver (expected)', zh: 'Wi-Fi 芯片的附加 SDIO 功能，由 Wi-Fi 驱动使用（正常）' },
  },
  {
    // bcmwlwdi is for Windows 10 only (drivers.tsv 19041-21999).
    boards: ['tspi3m', 'cm5io'], id: 'SD\\VID_02D0&PID_*&FN_1', minBuild: 22000,
    why: { en: 'SDIO Wi-Fi, no Windows 11 driver yet (expected)', zh: 'SDIO Wi-Fi，暂无 Windows 11 驱动（正常）' },
  },
  {
    // The CM5-IO's BCM4362A2: bcm4345bt binds it, but driver packages up to woa-rk3576 0.6.0 had it
    // as optional only (never installed by this app). From 0.6.1 it is a default driver and this
    // entry no longer matches anything (code 28 only).
    boards: ['cm5io'], id: 'ACPI\\RKCP4362*',
    why: { en: 'Bluetooth (BCM4362A2), not in this driver package (expected; woa-rockchip 0.6.1 and later install it)', zh: '蓝牙（BCM4362A2），这个驱动包没有安装它（正常；woa-rockchip 0.6.1 起会安装）' },
  },
  {
    // The ROCK 4D's AIC8800D80 USB Wi-Fi: no driver in the package.
    boards: ['rock4d'], id: 'USB\\VID_A69C&PID_8D8*',
    why: { en: 'AIC8800 Wi-Fi/Bluetooth, no Windows driver yet (expected)', zh: 'AIC8800 Wi-Fi/蓝牙，暂无 Windows 驱动（正常）' },
  },
];

export const SELFTEST_FILE = 'woa-selftest.ps1';
export const ISSUES_URL = 'https://github.com/gahingwoo/maskrom-studio/issues/new';

const psString = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** KNOWN_NO_DRIVER as a PowerShell array, each board named by its SMBIOS product names (what Win32_ComputerSystem.Model reports). */
function knownTable(): string {
  const rows = KNOWN_NO_DRIVER.map((k) => {
    const names = k.boards === null ? [] : WOA_BOARDS.filter((b) => k.boards!.includes(b.id)).flatMap((b) => b.smbios);
    return `  @{ Boards = @(${names.map(psString).join(', ')}); Id = ${psString(k.id)}; MinBuild = ${k.minBuild ?? 0}; En = ${psString(k.why.en)}; Zh = ${psString(k.why.zh)} }`;
  });
  return `@(\n${rows.join(",\n")}\n)`;
}

/** The script. Saved with a UTF-8 BOM so Windows PowerShell 5.1 reads the Chinese text right. */
export function selfTestScript(o: { appVersion: string; soc?: string }): string {
  return forSoc(selfTestText(o), o.soc ?? 'RK3576');
}

function selfTestText(o: { appVersion: string }): string {
  return `﻿# Written by Maskrom Studio (src/woa/selftest.ts). Runs once on the first desktop;
# -Now (the desktop folder's shortcut) runs it again without the wait, and always shows the report.
param([switch]$Now)
$ErrorActionPreference = 'Continue'
$Board = (Get-CimInstance Win32_ComputerSystem).Model
$Build = [int](Get-CimInstance Win32_OperatingSystem).BuildNumber
$AppVersion = ${psString(o.appVersion)}
$zh = (Get-Culture).Name -like 'zh*'
function T($en, $cn) { if ($zh) { $cn } else { $en } }
if ($Now) { Write-Host (T 'RK3576 self-test: running, about a minute...' 'RK3576 自检：正在运行，大约一分钟...') } else { Start-Sleep -Seconds 90 }

$problems = New-Object System.Collections.Generic.List[string]
$known = New-Object System.Collections.Generic.List[string]
$notes = New-Object System.Collections.Generic.List[string]

# 1. Device Manager. Instance IDs are cut after the hardware ID: the rest can hold serial numbers.
# Hardware with no Windows driver on purpose (selftest.ts KNOWN_NO_DRIVER), when no driver is installed (code 28).
$noDriver = ${knownTable()}
try {
  # Code 22 is a device disabled on purpose; anything else that is not 0 is a warning in Device Manager.
  $bad = Get-PnpDevice -PresentOnly -ErrorAction Stop | Where-Object { ($_.ConfigManagerErrorCode -ne 0 -and $_.ConfigManagerErrorCode -ne 22) -or $_.Status -eq 'Error' -or $_.Status -eq 'Degraded' }
  foreach ($d in $bad) {
    $id = ($d.InstanceId -split '\\\\')[0..1] -join '\\'
    $k = $null
    if ([int]$d.ConfigManagerErrorCode -eq 28) {
      $k = $noDriver | Where-Object { $id -like $_.Id -and $Build -ge $_.MinBuild -and ($_.Boards.Count -eq 0 -or $_.Boards -contains $Board) } | Select-Object -First 1
    }
    if ($k) { $known.Add("$((T $k.En $k.Zh)): $($d.FriendlyName) [$id]"); continue }
    $problems.Add((T "Device: $($d.FriendlyName) [$id], code $($d.ConfigManagerErrorCode)" "设备：$($d.FriendlyName) [$id]，错误代码 $($d.ConfigManagerErrorCode)"))
  }
} catch { $problems.Add((T "Device Manager could not be read: $_" "无法读取设备管理器：$_")) }

# 2. GPU: WDDM 2.0 on the Mali-G52, and its clock.
$gpu = Get-PnpDevice -PresentOnly -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'Mali' } | Select-Object -First 1
if (-not $gpu) { $problems.Add((T 'GPU: no Mali display adapter is installed.' 'GPU：没有安装 Mali 显示适配器。')) }
else {
  $dx = Join-Path $env:TEMP 'woa-dxdiag.txt'
  Start-Process -FilePath dxdiag.exe -ArgumentList "/t \`"$dx\`"" -Wait -WindowStyle Hidden
  $model = (Select-String -Path $dx -Pattern 'Driver Model:\\s*(.+)$' -ErrorAction SilentlyContinue | Where-Object { $_.Line -match 'WDDM' } | Select-Object -First 1)
  if (-not $model) { $problems.Add((T 'GPU: dxdiag reports no WDDM driver model.' 'GPU：dxdiag 没有报告 WDDM 驱动模型。')) }
  elseif ($model.Matches[0].Groups[1].Value.Trim() -ne 'WDDM 2.0') { $problems.Add((T "GPU: driver model is $($model.Matches[0].Groups[1].Value.Trim()), expected WDDM 2.0." "GPU：驱动模型是 $($model.Matches[0].Groups[1].Value.Trim())，应为 WDDM 2.0。")) }
  Remove-Item $dx -ErrorAction SilentlyContinue
  $key = "HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\$($gpu.InstanceId)\\Device Parameters\\maliwddm"
  $hz = (Get-ItemProperty -Path $key -Name GpuClkHz -ErrorAction SilentlyContinue).GpuClkHz
  if ($hz -eq $null) { $notes.Add((T 'GPU clock: not reported by this driver build.' 'GPU 频率：此驱动版本不报告。')) }
  elseif ($hz -lt 594000000) { $problems.Add((T "GPU: clock $([math]::Round($hz / 1e6)) MHz, expected at least 594 MHz." "GPU：频率 $([math]::Round($hz / 1e6)) MHz，应至少 594 MHz。")) }
  else { $notes.Add((T "GPU clock: $([math]::Round($hz / 1e6)) MHz." "GPU 频率：$([math]::Round($hz / 1e6)) MHz。")) }
}

# 3. Audio: a working output endpoint.
$out = Get-PnpDevice -PresentOnly -Class AudioEndpoint -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'OK' }
if (-not $out) { $problems.Add((T 'Audio: no working audio output.' '声音：没有可用的音频输出。')) }

# 4. Network. No adapter at all is a problem; one that is not connected yet is not.
$nics = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue)
$up = $nics | Where-Object { $_.Status -eq 'Up' }
if ($nics.Count -eq 0) { $problems.Add((T 'Network: no network adapter is installed.' '网络：没有安装网卡。')) }
elseif (-not $up) { $notes.Add((T 'Network: not connected (plug in a cable or join a Wi-Fi network).' '网络：未连接（插上网线或连接 Wi-Fi）。')) }
else {
  try { Resolve-DnsName github.com -ErrorAction Stop | Out-Null }
  catch { $notes.Add((T 'Network: connected, but names do not resolve (no internet?).' '网络：已连接，但无法解析域名（没有互联网？）。')) }
}

# 5. Storage: write, read back, compare, in a folder this user can write (TEMP, on the system disk), never the drive's root.
$f = Join-Path $env:TEMP ('woa-selftest-' + [guid]::NewGuid().ToString('N') + '.bin')
try {
  $data = New-Object byte[] (64MB)
  (New-Object System.Random).NextBytes($data)
  $s = New-Object System.IO.FileStream($f, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None, [int]1MB, [System.IO.FileOptions]::WriteThrough)
  try { $s.Write($data, 0, $data.Length); $s.Flush($true) } finally { $s.Close() }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $want = [BitConverter]::ToString($sha.ComputeHash($data))
  $got = [BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($f)))
  if ($want -ne $got) { $problems.Add((T 'Storage: 64 MiB written to the system disk did not read back the same.' '存储：写入系统盘的 64 MiB 读回来不一致。')) }
} catch { $problems.Add((T "Storage: the write test failed: $($_.Exception.Message)" "存储：写入测试失败：$($_.Exception.Message)")) }
finally { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }

# The report.
$os = Get-CimInstance Win32_OperatingSystem
$bios = Get-CimInstance Win32_BIOS
$lines = @("Board: $Board", "Firmware: $($bios.SMBIOSBIOSVersion)", "Windows: $($os.Caption) $($os.Version) build $($os.BuildNumber)", "Maskrom Studio: $AppVersion", '')
$lines += if ($problems.Count) { @('Problems:') + ($problems | ForEach-Object { "- $_" }) } else { @('All checks passed.') }
if ($known.Count) { $lines += @('', 'Known, no action needed:') + ($known | ForEach-Object { "- $_" }) }
if ($notes.Count) { $lines += @('', 'Notes:') + ($notes | ForEach-Object { "- $_" }) }
$report = $lines -join "\`r\`n"
$title = T 'RK3576 self-test' 'RK3576 自检'
$nl = "\`r\`n"

# Nothing to act on: the report goes to the user's app data folder, and on the first run nothing is shown.
if ($problems.Count -eq 0) {
  try {
    $dir = Join-Path $env:LOCALAPPDATA 'Maskrom Studio'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Set-Content -Path (Join-Path $dir 'RK3576-selftest.txt') -Value $report -Encoding UTF8
  } catch {}
  if ($Now) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show((T 'All checks passed.' '全部检查通过。') + $nl + $nl + $report, $title, 'OK', 'Information') | Out-Null
  }
  return
}

# Something to look at: the report on the desktop, a short message, and the issue link.
# The message holds what matters, since opening the .txt needs a working Notepad app,
# which some images do not have (trim.ts, notepadFixCmd).
try { Set-Content -Path (Join-Path ([Environment]::GetFolderPath('Desktop')) 'RK3576-selftest.txt') -Value $report -Encoding UTF8 } catch {}
$list = ($problems | ForEach-Object { "- $_" }) -join $nl
$body = if ($Now) { $report } else { $list }
$text = (T 'The self-test found something that may need a look:' '自检发现以下可能需要检查的地方：') + $nl + $nl + $body + $nl + $nl +
  (T 'The other checks passed. The full report is on the desktop (RK3576-selftest.txt).' '其他检查都通过了。完整报告在桌面上（RK3576-selftest.txt）。') + $nl + $nl +
  (T 'Open a prefilled report on GitHub? Nothing is sent until you submit it there.' '要在 GitHub 上打开预先填好的问题报告吗？在那里提交之前不会发送任何内容。')
Add-Type -AssemblyName System.Windows.Forms
$r = [System.Windows.Forms.MessageBox]::Show($text, $title, 'YesNo', 'Information')
if ($r -eq 'Yes') {
  $issue = $report
  if ($issue.Length -gt 6000) { $issue = $issue.Substring(0, 6000) }
  $t = "Self-test: $($problems.Count) problem(s) on $Board"
  $url = '${ISSUES_URL}?title=' + [uri]::EscapeDataString($t) + '&body=' + [uri]::EscapeDataString($issue)
  Start-Process $url
}
`;
}
