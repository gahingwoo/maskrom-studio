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
//   - what the install left out (install-left-out.txt, stage-scripts.ts), and
//     the firmware files the installed drivers read (driver-firmware.ts),
//     with why one is missing (woa-firstboot.ps1's step);
//   - an install that was cut off: its partitions are still there, or something
//     chosen for it is missing (install-chosen.txt);
//   - storage: 64 MiB written with write-through to the user's TEMP folder
//     (on the system disk), read back, compared by SHA-256, deleted.
// What the user sees:
//   - first run, nothing to act on: nothing. The report is saved to
//     %LOCALAPPDATA%\Maskrom Studio\Rockchip-selftest.txt, not the desktop;
//   - a real problem: a short message box with the problems only, and a
//     button that opens a prefilled GitHub issue in the browser; the full
//     report is also saved as Rockchip-selftest.txt on the desktop;
//   - -Now (the desktop folder's "Self-test" shortcut): always a message
//     box, with the whole report;
//   - -Console (for SSH): no window and no waiting, the report and a last
//     line PASS or FAIL as text, exit code 0 or 1. It runs on any of the
//     boards, also one not installed by this app: -Board tspi3m and so on.
// Nothing is sent by itself; the issue text has no user name, computer
// name, serial numbers or addresses. No NPU test (decided 2026-11-25).

import { WOA_BOARDS, type BoardId } from './boards';
import { BROADCOM_FILES, SCRIPT_FILES, WIFI_CHIP } from './driver-firmware';
import { DESKTOP_FOLDER, SOC } from './desktop-tools';
import { WIFI_FIX_SCRIPT } from './driver-package';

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
    // Broadcom SDIO Wi-Fi (TaishanPi 3M and 1M, CM5-IO): the drivers bind FN_1 only; FN_2 and FN_3 carry no device
    // of their own. FN_1 without a driver is a problem on every Windows since woa-rockchip 0.6.1.
    boards: null, id: 'SD\\VID_02D0&PID_*&FN_[23]',
    why: { en: 'extra SDIO function of the Wi-Fi chip, used through the Wi-Fi driver (expected)', zh: 'Wi-Fi 芯片的附加 SDIO 功能，由 Wi-Fi 驱动使用（正常）' },
  },
  {
    // The ROCK 4D's AIC8800D80 USB Wi-Fi: no driver in the package.
    boards: ['rock4d'], id: 'USB\\VID_A69C&PID_8D8*',
    why: { en: 'AIC8800 Wi-Fi/Bluetooth, no Windows driver yet (expected)', zh: 'AIC8800 Wi-Fi/蓝牙，暂无 Windows 驱动（正常）' },
  },
];

export const SELFTEST_FILE = 'woa-selftest.ps1';
/** What to do about an install that was cut off, a sentence's end included. */
export const NO_START_URL = { en: 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/no-start.md#9-the-install-was-cut-off', 'zh-CN': 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/zh-CN/no-start.md#9-安装被中断' };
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

/** The firmware files by board, as a PowerShell array: Dir is a filter for the driver's folder in the DriverStore. */
function firmwareTable(): string {
  const rows = WOA_BOARDS.flatMap((b) => {
    const chip = WIFI_CHIP[b.id];
    const files = [...(chip ? BROADCOM_FILES[chip] : []), ...(b.id === 'tspi4m' ? Object.values(SCRIPT_FILES).flat() : [])].filter((f) => !/LICENCE/.test(f.dest));
    return files.map((f) => `  @{ Board = ${psString(b.id)}; Dir = ${psString(`${f.dir}*`)}; File = ${psString(f.dest.replace(/\//g, '\\'))}; Size = ${f.size} }`);
  });
  return `@(\n${rows.join('\n')}\n)`;
}

/** The script. Saved with a UTF-8 BOM so Windows PowerShell 5.1 reads the Chinese text right. */
export function selfTestScript(o: { appVersion: string }): string {
  return `﻿# Written by Maskrom Studio (src/woa/selftest.ts). Runs once on the first desktop;
# -Now (the desktop folder's shortcut) runs it again without the wait, and always shows the report.
param([switch]$Now, [switch]$Console, [string]$Board = '')
$ErrorActionPreference = 'Continue'
$BoardArg = $Board
$Board = (Get-CimInstance Win32_ComputerSystem).Model
$Build = [int](Get-CimInstance Win32_OperatingSystem).BuildNumber
$AppVersion = ${psString(o.appVersion)}
$zh = (Get-Culture).Name -like 'zh*'
function T($en, $cn) { if ($zh) { $cn } else { $en } }
${SOC}
if ($Console) { } elseif ($Now) { Write-Host (T "$Soc self-test: running, about a minute..." "$Soc 自检：正在运行，大约一分钟...") } else { Start-Sleep -Seconds 90 }

$problems = New-Object System.Collections.Generic.List[string]
$known = New-Object System.Collections.Generic.List[string]
$notes = New-Object System.Collections.Generic.List[string]

# 1. Device Manager. Instance IDs are cut after the hardware ID: the rest can hold serial numbers.
# Hardware with no Windows driver on purpose (selftest.ts KNOWN_NO_DRIVER), when no driver is installed (code 28).
$noDriver = ${knownTable()}
try {
  # Code 22 is a device disabled on purpose; anything else that is not 0 is a warning in Device Manager.
  $bad = Get-PnpDevice -PresentOnly -ErrorAction Stop | Where-Object { ($_.ConfigManagerErrorCode -ne 0 -and $_.ConfigManagerErrorCode -ne 22) -or $_.Status -eq 'Error' -or $_.Status -eq 'Degraded' }
  $wifiBad = $false
  foreach ($d in $bad) {
    $id = ($d.InstanceId -split '\\\\')[0..1] -join '\\'
    $k = $null
    if ([int]$d.ConfigManagerErrorCode -eq 28) {
      $k = $noDriver | Where-Object { $id -like $_.Id -and $Build -ge $_.MinBuild -and ($_.Boards.Count -eq 0 -or $_.Boards -contains $Board) } | Select-Object -First 1
    }
    if ($k) { $known.Add("$((T $k.En $k.Zh)): $($d.FriendlyName) [$id]"); continue }
    $problems.Add((T "Device: $($d.FriendlyName) [$id], code $($d.ConfigManagerErrorCode)" "设备：$($d.FriendlyName) [$id]，错误代码 $($d.ConfigManagerErrorCode)"))
    if ($id -match '^(SD\\\\VID_02D0|PCI\\\\VEN_10EC&DEV_B852)') { $wifiBad = $true }
  }
} catch { $problems.Add((T "Device Manager could not be read: $_" "无法读取设备管理器：$_")) }

# 2. GPU: WDDM 2.0 on the Mali-G52, and its clock.
$gpu = Get-PnpDevice -PresentOnly -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'Mali' } | Select-Object -First 1
if (-not $gpu) { $problems.Add((T 'GPU: no Mali display adapter is installed.' 'GPU：没有安装 Mali 显示适配器。')) }
else {
  $dx = Join-Path $env:TEMP 'woa-dxdiag.txt'
  $p = Start-Process -FilePath dxdiag.exe -ArgumentList "/t \`"$dx\`"" -PassThru -WindowStyle Hidden
  if (-not $p.WaitForExit(180000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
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

# 6. What the install left out, and the drivers' firmware files. Windows PowerShell is x86 on Windows 10
# on Arm: Sysnative and the 64-bit registry view are the real ones.
$data = Join-Path $env:ProgramData 'Maskrom Studio'
foreach ($l in @(Get-Content -LiteralPath (Join-Path $data 'install-left-out.txt') -ErrorAction SilentlyContinue | Where-Object { $_.Trim() })) {
  $problems.Add((T "The install left out: $l" "安装时缺少：$l"))
}
# What an install that was cut off leaves, and what was chosen for it (install-chosen.txt, stage-scripts.ts 4b)
# and is neither there nor waiting to be installed.
$log = 'C:\\Windows\\Logs\\woa-stage.log'
try {
  $c = Get-Partition -DriveLetter $env:SystemDrive[0] -ErrorAction Stop
  $left = @(Get-Partition -DiskNumber $c.DiskNumber | Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.FileSystemLabel -in 'WINPE', 'WOASTAGE' } | ForEach-Object { $_.FileSystemLabel })
  if ($left.Count) { $problems.Add((T "The install was cut off: its partitions ($($left -join ', ')) are still there and take up space. What to do: ${NO_START_URL.en} The log: $log" "安装被中断：它的分区（$($left -join '、')）还在，占用空间。处理办法：${NO_START_URL['zh-CN']} 日志：$log")) }
} catch { }
$id = $BoardArg
if (-not $id) {
  $m = Select-String -LiteralPath (Join-Path $data 'rk3576-drivers-VERSION.txt') -Pattern '^board=(\\S+)' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($m) { $id = $m.Matches[0].Groups[1].Value }
}
function StepState($name) {
  try {
    $k = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64).OpenSubKey("SOFTWARE\\Maskrom Studio\\FirstBoot\\$name")
    if ($k) { try { return [string]$k.GetValue('State') } finally { $k.Close() } }
  } catch { }
  return ''
}
$pf = if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles }
$parts = @{
  'rk3576-tools' = @('Rockchip Tools', "$pf\\Rockchip Tools\\RockchipTools.exe")
  'charsiu-desktop' = @('Charsiu Desktop', "$data\\charsiu-desktop-setup.exe")
  'chrome' = @('Google Chrome', "$data\\chrome.msi", "$pf\\Google\\Chrome\\Application\\chrome.exe", "\${env:ProgramFiles(x86)}\\Google\\Chrome\\Application\\chrome.exe")
}
foreach ($l in @(Get-Content -LiteralPath (Join-Path $data 'install-chosen.txt') -ErrorAction SilentlyContinue)) {
  $x = $parts[$l.Trim()]
  if (-not $x -or ($x[1..9] | Where-Object { $_ -and (Test-Path -LiteralPath $_) })) { continue }
  # Installed once is enough: the person may have taken it off again.
  if ((StepState $l.Trim()) -eq 'done' -or (Get-ItemProperty "HKCU:\\Software\\Maskrom Studio\\FirstBoot\\$($l.Trim())" -ErrorAction SilentlyContinue).State -eq 'done') { continue }
  $problems.Add((T "$($x[0]) was chosen for this install, but it is not here." "安装时选了 $($x[0])，但没有装上。"))
}
$sys = Join-Path $env:WINDIR $(if ([Environment]::Is64BitProcess -or -not (Test-Path (Join-Path $env:WINDIR 'Sysnative'))) { 'System32' } else { 'Sysnative' })
$firmware = ${firmwareTable()}
$need = @($firmware | Where-Object { $_.Board -eq $id -and (Get-ChildItem -LiteralPath (Join-Path $sys 'DriverStore\\FileRepository') -Directory -Filter $_.Dir -ErrorAction SilentlyContinue) })
function MissingFirmware { @($need | Where-Object { $f = Get-Item -LiteralPath (Join-Path $sys "drivers\\$($_.File)") -ErrorAction SilentlyContinue; -not $f -or $f.Length -ne $_.Size }) }
$gone = @(MissingFirmware)
# On the first desktop the first-boot steps may still be downloading them.
if (-not $Now -and -not $Console) {
  for ($i = 0; $i -lt 60 -and $gone.Count -and -not (@('wifi-firmware', 'driver-firmware') | Where-Object { (StepState $_) -in 'waiting', 'failed', 'gave-up' }); $i++) { Start-Sleep -Seconds 5; $gone = @(MissingFirmware) }
}
$fixWifi = ''
if (Test-Path (Join-Path $env:WINDIR 'Setup\\Scripts\\${WIFI_FIX_SCRIPT}')) { $fixWifi = T ' For Wi-Fi, "Fix Wi-Fi" in "${DESKTOP_FOLDER.en}" on the desktop does it at once.' ' Wi-Fi 也可以马上用桌面“${DESKTOP_FOLDER['zh-CN']}”里的“修复 Wi-Fi”解决。' }
if ($gone.Count) {
  $names = ($gone | ForEach-Object { Split-Path $_.File -Leaf }) -join ', '
  $problems.Add((T "Firmware files are missing, so Wi-Fi, Bluetooth or the GPU do not work: $names. Connect a network cable with internet access; Windows downloads them and restarts once.$fixWifi" "缺少固件文件，Wi-Fi、蓝牙或 GPU 无法工作：$names。请插上能上网的网线，Windows 会自动下载并重启一次。$fixWifi"))
} elseif ($need.Count) { $notes.Add((T "Firmware files: $($need.Count) in place." "固件文件：$($need.Count) 个，均已就位。")) }
elseif (-not $id) { $notes.Add((T 'Firmware files: not checked, the board is not known (-Board).' '固件文件：未检查，不知道是哪块开发板（-Board）。')) }

if ($wifiBad -and -not $gone.Count -and $fixWifi) { $problems.Add((T 'Wi-Fi: the device does not work.' 'Wi-Fi：设备不工作。') + $fixWifi) }

# The report.
$os = Get-CimInstance Win32_OperatingSystem
$bios = Get-CimInstance Win32_BIOS
$lines = @("Board: $Board", "Firmware: $($bios.SMBIOSBIOSVersion)", "Windows: $($os.Caption) $($os.Version) build $($os.BuildNumber)", "Maskrom Studio: $AppVersion", '')
$lines += if ($problems.Count) { @('Problems:') + ($problems | ForEach-Object { "- $_" }) } else { @('All checks passed.') }
if ($known.Count) { $lines += @('', 'Known, no action needed:') + ($known | ForEach-Object { "- $_" }) }
if ($notes.Count) { $lines += @('', 'Notes:') + ($notes | ForEach-Object { "- $_" }) }
$report = $lines -join "\`r\`n"
$title = T "$Soc self-test" "$Soc 自检"
$nl = "\`r\`n"

if ($Console) {
  $report
  ''
  if ($problems.Count) { "FAIL: $($problems.Count) problem(s)"; exit 1 }
  'PASS'
  exit 0
}

function MessageBoxStyle {
  Add-Type -AssemblyName System.Windows.Forms
  # Current buttons, and not stretched as a picture above 100% scaling: before the first window.
  try { (Add-Type -Name Dpi -Namespace Woa -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();')::SetProcessDPIAware() | Out-Null } catch {}
  [System.Windows.Forms.Application]::EnableVisualStyles()
}

# Writes the report into the first of these folders that takes it, and says where it is: the message names that place.
function SaveReport([string[]]$Folders) {
  foreach ($d in $Folders) {
    if (-not $d) { continue }
    try {
      New-Item -ItemType Directory -Force -Path $d -ErrorAction Stop | Out-Null
      $f = Join-Path $d 'Rockchip-selftest.txt'
      Set-Content -LiteralPath $f -Value $report -Encoding UTF8 -ErrorAction Stop
      return $f
    } catch {}
  }
}
$desktop = [Environment]::GetFolderPath('Desktop')
$own = Join-Path $env:LOCALAPPDATA 'Maskrom Studio'

# Nothing to act on: the report goes to the user's app data folder, and on the first run nothing is shown.
if ($problems.Count -eq 0) {
  $saved = SaveReport @($own)
  # One of an earlier run on the desktop would still name problems that are gone.
  if ($desktop -and (Test-Path -LiteralPath (Join-Path $desktop 'Rockchip-selftest.txt'))) { $saved = SaveReport @($desktop, $own) }
  if ($Now) {
    MessageBoxStyle
    $where = if ($saved) { $nl + $nl + (T "This report is saved here: $saved" "这份报告保存在：$saved") } else { '' }
    [System.Windows.Forms.MessageBox]::Show((T 'All checks passed.' '全部检查通过。') + $nl + $nl + $report + $where, $title, 'OK', 'Information') | Out-Null
  }
  return
}

# Something to look at: the report on the desktop, a short message, and the issue link.
# The message holds what matters, since opening the .txt needs a working Notepad app,
# which some images do not have (trim.ts, notepadFixCmd).
$saved = SaveReport @($desktop, $own)
$where = if ($saved) { T "The full report is saved here: $saved" "完整报告保存在：$saved" } else { T 'The full report could not be saved.' '完整报告无法保存。' }
$list = ($problems | ForEach-Object { "- $_" }) -join $nl
$body = if ($Now) { $report } else { $list }
$text = (T 'The self-test found something that may need a look:' '自检发现以下可能需要检查的地方：') + $nl + $nl + $body + $nl + $nl +
  (T 'The other checks passed.' '其他检查都通过了。') + $nl + $where + $nl + $nl +
  (T 'Open a prefilled report on GitHub? Nothing is sent until you submit it there.' '要在 GitHub 上打开预先填好的问题报告吗？在那里提交之前不会发送任何内容。')
MessageBoxStyle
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
