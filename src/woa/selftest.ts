// The self-test on Windows' first desktop: woa-selftest.ps1, copied to
// \Windows\Setup\Scripts and started once, for the first user who signs
// in, by woa-firstboot.ps1's per-user step (firstboot/woa-firstboot.ps1).
//
// It checks, after giving Plug and Play a minute and a half to settle:
//   - Device Manager: no device with a problem. One without a driver (code 28) is no
//     fault, and only stands in the report, when that is on purpose: KNOWN_NO_DRIVER,
//     a driver of the package that was not chosen or is not for this board or Windows
//     (left_out= of the install's driver record, driver-package.ts), or something
//     plugged into USB or PCIe that is not a part of the board;
//   - storage, as below.
// Only in the report, for none of it says that something is broken (a device that fails
// is found above): the display driver's WDDM version, the GPU clock, a sound output (HDMI
// has one only with a monitor that is on), the network;
//   - what the install left out (install-left-out.txt, stage-scripts.ts), and
//     the firmware files the installed drivers read (driver-firmware.ts),
//     with why one is missing (woa-firstboot.ps1's step);
//   - an install that was cut off: its partitions are still there, or something
//     chosen for it is missing (install-chosen.txt);
//   - 64 MiB written with write-through to the user's TEMP folder
//     (on the system disk), read back, compared by SHA-256, deleted.
// What the user sees:
//   - first run, nothing to act on: nothing. The report is saved to
//     %LOCALAPPDATA%\Maskrom Studio\Rockchip-selftest.txt, not the desktop;
//   - a real problem: a short message in words, what it is, what it means and what to do
//     first, then the offer of a prefilled GitHub issue. Hardware IDs and codes are in the
//     report only, which is then also saved as Rockchip-selftest.txt on the desktop. It
//     comes last, once woa-firstboot.ps1 is through;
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

/** What a person calls a device: the first pattern (PowerShell -match on the instance ID, then on the device class) that fits. */
const DEVICE_NAMES: Array<[match: string, en: string, zh: string]> = [
  ['^SD\\VID_02D0|^PCI\\VEN_10EC&DEV_B852|^USB\\VID_A69C|^class:Net$', 'Wi-Fi or network', 'Wi-Fi 或网络'],
  ['^USB\\VID_0BDA&PID_B85B|^ACPI\\RKCP(43(43|45|62))|^class:Bluetooth$', 'Bluetooth', '蓝牙'],
  ['^ACPI\\RKCP0580', 'Video encoder', '视频编码器'],
  ['^ACPI\\RKCP038[13]|^ACPI\\RKCP0981', 'Video decoder', '视频解码器'],
  ['^ACPI\\RKCP74(02|03|10)|^ACPI\\RKCP6402|^class:Display$', 'Graphics (GPU)', '显卡（GPU）'],
  ['^ACPI\\RK(NN|CP3588)|^class:ComputeAccelerator$', 'NPU', 'NPU'],
  ['^ACPI\\RKCP(6543|7302|9271)', 'Touch screen', '触摸屏'],
  ['^ACPI\\(ESSX83|RKCP8388|RKCP809B|RKCP300[1-6])|^class:(MEDIA|AudioEndpoint)$', 'Sound', '声音'],
  ['^ACPI\\RKCP0D4|^PCI\\CC_0108|^class:(DiskDrive|SCSIAdapter|SDHost)$', 'Storage', '存储'],
  ['^class:(USB|USBDevice)$', 'USB', 'USB'],
  ['^class:Camera$', 'Camera', '摄像头'],
];

export const SELFTEST_FILE = 'woa-selftest.ps1';
/** What to do about an install that was cut off, a sentence's end included. */
export const NO_START_URL = { en: 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/no-start.md#9-the-install-was-cut-off', 'zh-CN': 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/zh-CN/no-start.md#9-安装被中断' };
export const TROUBLE_URL = { en: 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/troubleshooting.md', 'zh-CN': 'https://github.com/gahingwoo/maskrom-studio/blob/main/docs/zh-CN/troubleshooting.md' };
export const ISSUES_URL = 'https://github.com/gahingwoo/maskrom-studio/issues/new';

const psString = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** DEVICE_NAMES as a PowerShell array. */
function namesTable(): string {
  return `@(\n${DEVICE_NAMES.map(([m, en, zh]) => `  @{ M = ${psString(m.replace(/\\/g, '\\\\'))}; En = ${psString(en)}; Zh = ${psString(zh)} }`).join('\n')}\n)`;
}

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
$data = Join-Path $env:ProgramData 'Maskrom Studio'
$stamp = Join-Path $data 'rk3576-drivers-VERSION.txt'
function Open-FirstBoot($name) {
  try { return [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64).OpenSubKey("SOFTWARE\\Maskrom Studio\\$name") } catch { return $null }
}
function StepState($name) {
  $k = Open-FirstBoot "FirstBoot\\$name"
  if ($k) { try { return [string]$k.GetValue('State') } finally { $k.Close() } }
  return ''
}
# woa-firstboot.ps1 is at work: a step runs, a restart is due, or a step has yet to begin (these three wait for the desktop).
function StepsRun {
  $k = Open-FirstBoot 'FirmwareRestartPending'
  if ($k) { $k.Close(); return $true }
  $k = Open-FirstBoot 'FirstBoot'
  if (-not $k) { return $false }
  try { if ($k.GetValue('Running')) { return $true } } finally { $k.Close() }
  return [bool](@('oobe-updates', 'autologon', 'charsiu-desktop') | Where-Object { (StepState $_) -eq 'waiting' })
}
# On the first desktop the result comes last: after those steps, at most 45 minutes, with two looks that find nothing.
function WaitForSteps {
  $quiet = 0
  for ($i = 0; $i -lt 180 -and $quiet -lt 2; $i++) { Start-Sleep -Seconds 15; if (StepsRun) { $quiet = 0 } else { $quiet++ } }
}
if ($Console) { } elseif ($Now) { Write-Host (T "$Soc self-test: running, about a minute..." "$Soc 自检：正在运行，大约一分钟...") } else { Start-Sleep -Seconds 60; WaitForSteps }

# A finding: what a person reads, and the line of the report with IDs and codes.
$problems = New-Object System.Collections.Generic.List[string]
$say = New-Object System.Collections.Generic.List[string]
function Finding($words, $detail) { if (-not $say.Contains($words)) { $say.Add($words) }; $problems.Add($(if ($detail) { $detail } else { $words })) }
$known = New-Object System.Collections.Generic.List[string]
$notes = New-Object System.Collections.Generic.List[string]

# 1. Device Manager. Instance IDs are cut after the hardware ID: the rest can hold serial numbers.
# Hardware with no Windows driver on purpose (selftest.ts KNOWN_NO_DRIVER), when no driver is installed (code 28).
$noDriver = ${knownTable()}
$names = ${namesTable()}
# What the install did not take from the driver package: an optional driver, or one for another board or Windows.
$leftOut = @(Select-String -LiteralPath $stamp -Pattern '^left_out=([^|]+)\\|([^|]*)\\|(.*)$' -ErrorAction SilentlyContinue | ForEach-Object { @{ Id = $_.Matches[0].Groups[1].Value; What = $_.Matches[0].Groups[2].Value; Optional = $_.Matches[0].Groups[3].Value -eq 'optional' } })
function NameOf($id, $class, $friendly) {
  foreach ($x in @($id, "class:$class")) { foreach ($n in $names) { if ($x -match $n.M) { return (T $n.En $n.Zh) } } }
  if ($friendly) { return $friendly }
  return (T 'A device' '一个设备')
}
$wifiBad = $false
try {
  # Code 22 is a device disabled on purpose; anything else that is not 0 is a warning in Device Manager.
  $bad = Get-PnpDevice -PresentOnly -ErrorAction Stop | Where-Object { ($_.ConfigManagerErrorCode -ne 0 -and $_.ConfigManagerErrorCode -ne 22) -or $_.Status -eq 'Error' -or $_.Status -eq 'Degraded' }
  foreach ($d in $bad) {
    $id = ($d.InstanceId -split '\\\\')[0..1] -join '\\'
    $code = [int]$d.ConfigManagerErrorCode
    $name = NameOf $id $d.Class $d.FriendlyName
    if ($code -eq 28) {
      $k = $noDriver | Where-Object { $id -like $_.Id -and $Build -ge $_.MinBuild -and ($_.Boards.Count -eq 0 -or $_.Boards -contains $Board) } | Select-Object -First 1
      if ($k) { $known.Add("$((T $k.En $k.Zh)): $($d.FriendlyName) [$id]"); continue }
      $k = $leftOut | Where-Object { $id -eq $_.Id } | Select-Object -First 1
      if ($k) {
        $why = if ($k.Optional) { T ' (optional): not installed' '（可选）：未安装' } else { T ': the driver package has no driver for it on this board or Windows' '：驱动包没有适用于这块板子或这个 Windows 的驱动' }
        $known.Add("$(if ($name -eq $d.FriendlyName -or $name -eq (T 'A device' '一个设备')) { $k.What } else { $name })$why [$id]")
        continue
      }
      # Plugged in by the person, or a part of it: not the board's. The board's own radios have a name above.
      if ($id -match '^(USB|PCI|USBSTOR|HID)\\\\' -and -not ($names | Where-Object { $id -match $_.M })) { $known.Add("$(T 'Something plugged in, without a Windows driver:' '接上的设备，没有 Windows 驱动：') $($d.FriendlyName) [$id]"); continue }
    }
    $detail = T "Device: $($d.FriendlyName) [$id], code $($d.ConfigManagerErrorCode)" "设备：$($d.FriendlyName) [$id]，错误代码 $($d.ConfigManagerErrorCode)"
    if ($id -match '^(SD\\\\VID_02D0|PCI\\\\VEN_10EC&DEV_B852)') { $wifiBad = $true; $name = 'Wi-Fi' }
    $means = switch ($code) {
      28 { T 'Windows has no driver for it, so it does not work.' 'Windows 没有它的驱动，所以不能用。' }
      14 { T 'it works after a restart of Windows.' '重启 Windows 后就能用。' }
      52 { T 'Windows refuses its driver because of the signature. A clock that is wrong does this too: check date and time.' 'Windows 因为签名拒绝了它的驱动。时间不对也会这样：请检查日期和时间。' }
      default { T 'its driver is installed, but it does not start.' '驱动已安装，但没有启动。' }
    }
    Finding (T "\${name}: $means" "\${name}：$means") $detail
  }
} catch { $notes.Add((T "Device Manager could not be read: $_" "无法读取设备管理器：$_")) }

# 2. The GPU's driver model and clock, for the report. A GPU that fails is found above; one that is not there was
# hidden for this start in the firmware's list ("no graphics driver, once").
$gpu = Get-PnpDevice -PresentOnly -Class Display -ErrorAction SilentlyContinue | Where-Object { $_.FriendlyName -match 'Mali' } | Select-Object -First 1
if (-not $gpu) { $notes.Add((T 'GPU: no Mali display adapter in this start of Windows.' 'GPU：这次启动没有 Mali 显示适配器。')) }
else {
  $dx = Join-Path $env:TEMP 'woa-dxdiag.txt'
  $p = Start-Process -FilePath dxdiag.exe -ArgumentList "/t \`"$dx\`"" -PassThru -WindowStyle Hidden
  if (-not $p.WaitForExit(180000)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
  $model = (Select-String -Path $dx -Pattern 'Driver Model:\\s*(.+)$' -ErrorAction SilentlyContinue | Where-Object { $_.Line -match 'WDDM' } | Select-Object -First 1)
  $notes.Add($(if ($model) { "GPU: $($model.Matches[0].Groups[1].Value.Trim())" } else { T 'GPU: dxdiag reports no driver model.' 'GPU：dxdiag 没有报告驱动模型。' }))
  Remove-Item $dx -ErrorAction SilentlyContinue
  $key = "HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\$($gpu.InstanceId)\\Device Parameters\\maliwddm"
  $hz = (Get-ItemProperty -Path $key -Name GpuClkHz -ErrorAction SilentlyContinue).GpuClkHz
  if ($hz) { $notes.Add((T "GPU clock: $([math]::Round($hz / 1e6)) MHz." "GPU 频率：$([math]::Round($hz / 1e6)) MHz。")) }
}

# 3. Sound: an output, for the report. HDMI has one only while a monitor with sound is on; a driver that fails is found above.
$out = Get-PnpDevice -PresentOnly -Class AudioEndpoint -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'OK' }
$notes.Add($(if ($out) { T "Sound outputs: $(@($out).Count)." "声音输出：$(@($out).Count) 个。" } else { T 'Sound: no output now (HDMI has one only with a monitor with sound).' '声音：目前没有输出（HDMI 需要接上带声音的显示器）。' }))

# 4. Network, for the report: a board may have none (no Wi-Fi card fitted), or none connected yet.
$nics = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue)
$up = $nics | Where-Object { $_.Status -eq 'Up' }
if ($nics.Count -eq 0) { $notes.Add((T 'Network: no network adapter.' '网络：没有网卡。')) }
elseif (-not $up) { $notes.Add((T 'Network: not connected (plug in a cable or join a Wi-Fi network).' '网络：未连接（插上网线或连接 Wi-Fi）。')) }
else {
  try { Resolve-DnsName github.com -ErrorAction Stop | Out-Null }
  catch { $notes.Add((T 'Network: connected, but names do not resolve (no internet?).' '网络：已连接，但无法解析域名（没有互联网？）。')) }
}

# 5. Storage: write, read back, compare, in a folder this user can write (TEMP, on the system disk), never the drive's root.
$f = Join-Path $env:TEMP ('woa-selftest-' + [guid]::NewGuid().ToString('N') + '.bin')
try {
  $bytes = New-Object byte[] (64MB)
  (New-Object System.Random).NextBytes($bytes)
  $s = New-Object System.IO.FileStream($f, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None, [int]1MB, [System.IO.FileOptions]::WriteThrough)
  try { $s.Write($bytes, 0, $bytes.Length); $s.Flush($true) } finally { $s.Close() }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $want = [BitConverter]::ToString($sha.ComputeHash($bytes))
  $got = [BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($f)))
  if ($want -ne $got) { Finding (T 'Storage: data written to the system disk did not read back the same. Save what matters to you elsewhere, and check the drive, its plug and the power supply.' '存储：写入系统盘的数据读回来不一致。请先把重要的文件备份到别处，再检查硬盘、接口和电源。') (T 'Storage: 64 MiB written to the system disk did not read back the same.' '存储：写入系统盘的 64 MiB 读回来不一致。') }
} catch { Finding (T 'Storage: a test file could not be written to the system disk. Is it full?' '存储：无法在系统盘写入测试文件。磁盘是不是满了？') (T "Storage: the write test failed: $($_.Exception.Message)" "存储：写入测试失败：$($_.Exception.Message)") }
finally { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }

# 6. What the install left out, and the drivers' firmware files. Windows PowerShell is x86 on Windows 10
# on Arm: Sysnative and the 64-bit registry view are the real ones.
foreach ($l in @(Get-Content -LiteralPath (Join-Path $data 'install-left-out.txt') -ErrorAction SilentlyContinue | Where-Object { $_.Trim() })) {
  Finding (T "The install left out: $l" "安装时缺少：$l")
}
# What an install that was cut off leaves, and what was chosen for it (install-chosen.txt, stage-scripts.ts 4b)
# and is neither there nor waiting to be installed.
$log = 'C:\\Windows\\Logs\\woa-stage.log'
try {
  $c = Get-Partition -DriveLetter $env:WINDIR[0] -ErrorAction Stop
  $left = @(Get-Partition -DiskNumber $c.DiskNumber | Get-Volume -ErrorAction SilentlyContinue | Where-Object { $_.FileSystemLabel -in 'WINPE', 'WOASTAGE' } | ForEach-Object { $_.FileSystemLabel })
  if ($left.Count) { Finding (T "The install was cut off: its partitions ($($left -join ', ')) are still there and take up space. What to do: ${NO_START_URL.en} The log: $log" "安装被中断：它的分区（$($left -join '、')）还在，占用空间。处理办法：${NO_START_URL['zh-CN']} 日志：$log") }
} catch { }
$id = $BoardArg
if (-not $id) {
  $m = Select-String -LiteralPath $stamp -Pattern '^board=(\\S+)' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($m) { $id = $m.Matches[0].Groups[1].Value }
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
  Finding (T "$($x[0]) was chosen for this install, but it is not here." "安装时选了 $($x[0])，但没有装上。")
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
  $files = ($gone | ForEach-Object { Split-Path $_.File -Leaf }) -join ', '
  Finding (T "Files are missing that Wi-Fi, Bluetooth or the GPU need to work. Connect a network cable with internet access; Windows downloads them and restarts once.$fixWifi" "缺少 Wi-Fi、蓝牙或 GPU 工作所需的文件。请插上能上网的网线，Windows 会自动下载并重启一次。$fixWifi") (T "Firmware files missing: $files" "缺少固件文件：$files")
} elseif ($need.Count) { $notes.Add((T "Firmware files: $($need.Count) in place." "固件文件：$($need.Count) 个，均已就位。")) }
elseif (-not $id) { $notes.Add((T 'Firmware files: not checked, the board is not known (-Board).' '固件文件：未检查，不知道是哪块开发板（-Board）。')) }

# The files are what a Wi-Fi without them lacks: said once.
if ($wifiBad -and $gone.Count) { $say.RemoveAll([Predicate[string]] { param($x) $x -like 'Wi-Fi*' }) | Out-Null }
$wifiHint = if ($wifiBad -and -not $gone.Count) { $fixWifi.Trim() } else { '' }

# The report.
$os = Get-CimInstance Win32_OperatingSystem
$bios = Get-CimInstance Win32_BIOS
$lines = @("Board: $Board", "Firmware: $($bios.SMBIOSBIOSVersion)", "Windows: $($os.Caption) $($os.Version) build $($os.BuildNumber)", "Maskrom Studio: $AppVersion", '')
$lines += if ($problems.Count) { @('Problems:') + ($problems | ForEach-Object { "- $_" }) + @('', 'What was said about them:') + ($say | ForEach-Object { "- $_" }) } else { @('All checks passed.') }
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
$list = ($say | ForEach-Object { "- $_" }) -join $nl
$tools = Test-Path -LiteralPath "$pf\\Rockchip Tools\\RockchipTools.exe"
$first = if ($tools) { T 'What to do first: open Rockchip Tools from the Start menu. The page Updates installs drivers, the page Help says what to do for each part.' '先这样做：从开始菜单打开 Rockchip Tools。“更新”页可以安装驱动，“帮助”页说明每个部分该怎么处理。' }
  else { T 'What to do first: ${TROUBLE_URL.en}' '先这样做：${TROUBLE_URL['zh-CN']}' }
$text = (T 'Windows is installed. This part of the board needs a look:' 'Windows 已经装好。板子上的这一部分需要看一下：') + $nl + $nl + $list + $nl + $nl + $first
if ($wifiHint) { $text += $nl + $wifiHint }
if ($Now -and $notes.Count) { $text += $nl + $nl + (($notes | ForEach-Object { "- $_" }) -join $nl) }
$text += $nl + $nl + $where + $nl + $nl +
  (T 'If that does not help: open a prefilled report on GitHub now? Nothing is sent until you submit it there.' '如果还是不行：现在要在 GitHub 上打开预先填好的问题报告吗？在那里提交之前不会发送任何内容。')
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
