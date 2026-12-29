// "Update drivers": what Windows does at its next start with the driver
// package that lies on the EFI partition (esp.ts). The same one-time service
// as the other repairs (boot-task.ts), but here it stays until the work is
// done: after a power cut Windows begins anew, three times at most.
//
//   the service   copies the script from the EFI partition, runs it only when
//                 it has the SHA-256 written in the registry
//   the script    copies the package, checks it, unpacks it, checks each file,
//                 runs the package's own "install.cmd /online <board>" as
//                 SYSTEM, leaves the package where Rockchip Tools looks for
//                 it, takes itself away, and restarts Windows once
//
// It works in a folder below Windows, where only administrators write.
// Its log: C:\ProgramData\MaskromStudio\update-drivers.log.

import { TASK_SERVICE } from './boot-task';

/** In the first folder of the EFI partition. */
export const ESP_ZIP = 'MSDRV.ZIP', ESP_SCRIPT = 'MSDRV.PS1';
/** Which package this Windows has: stage-scripts.ts CONFIGURE writes it, and the script below. */
export const VERSION_FILE = 'ProgramData\\Maskrom Studio\\rk3576-drivers-VERSION.txt';
/** What the last update of Rockchip Tools kept. */
export const TOOLS_PACKAGE = 'Program Files\\Rockchip Tools\\packages\\drivers\\VERSION.txt';
/** Free space on the Windows partition: the package unpacked twice (once in Windows' driver store), and room to work. */
export const UPDATE_ROOM = 1 << 30;
export const UPDATE_TRIES = 3;

const ONLY_ADMINS = '/inheritance:r /grant:r *S-1-5-32-544:(OI)(CI)F *S-1-5-18:(OI)(CI)F';

/**
 * The service's command line. No quotation mark in the inner part: boot-task.ts taskCommand. "%v" is no variable, and
 * whoever expands the line could take the text between two of them for one: every real variable stands before the first.
 */
export function updateCommand(scriptSha: string): string {
  if (!/^[0-9a-f]{64}$/.test(scriptSha)) throw new Error('not a SHA-256');
  const work = '%SystemRoot%\\MaskromStudio', logs = '%SystemDrive%\\ProgramData\\MaskromStudio';
  const each = `copy /y %v${ESP_SCRIPT} new.ps1 && certutil -hashfile new.ps1 SHA256 | findstr /i /x ${scriptSha} && move /y new.ps1 run.ps1`
    + ' && ..\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File run.ps1 %v';
  const steps = [
    'del /q run.ps1 2>nul',
    // The first seconds of a start belong to Windows.
    'ping -n 16 127.0.0.1 >nul',
    // In brackets of its own: without them everything behind it is done once for each volume.
    `(for /f %v in ('mountvol ^| findstr Volume{') do (${each}))`,
    // The script takes the service away itself. It never ran: nothing to wait for.
    `if not exist run.ps1 (echo The package is not on the EFI partition. & sc delete ${TASK_SERVICE})`,
  ];
  return `%SystemRoot%\\System32\\cmd.exe /d /c start "" /b cmd.exe /d /q /c "mkdir ${logs} & icacls ${logs} ${ONLY_ADMINS} & mkdir ${work} & icacls ${work} ${ONLY_ADMINS}`
    + ` & cd /d ${work} && (${steps.join(' & ')}) >>..\\..\\ProgramData\\MaskromStudio\\repair.log 2>&1"`;
}

export interface UpdateScript { board: string; /** Of the zip. */ sha256: string; /** Of the release, "0.9.3". */ label: string; /** The graphics driver is off for this one start. */ graphics: boolean }

/** ASCII, as Windows PowerShell 5.1 reads it without a mark. */
export function updateScript(o: UpdateScript): string {
  if (!/^[a-z0-9]{1,20}$/.test(o.board) || !/^[0-9a-f]{64}$/.test(o.sha256)) throw new Error('A name that cannot be used.');
  const label = o.label.replace(/[^\w. +-]/g, '').slice(0, 60);
  return `param([string]$From)
$Board = '${o.board}'
$ZipSha = '${o.sha256}'
$Label = '${label}'
$Graphics = $${o.graphics}
$MaxTries = ${UPDATE_TRIES}
$Service = '${TASK_SERVICE}'
$ZipName = '${ESP_ZIP}'
$ScriptName = '${ESP_SCRIPT}'
${BODY}`.replace(/\r?\n/g, '\r\n');
}

const BODY = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Windows 10 on Arm has only an x86 PowerShell: its System32 is another folder.
$Sys = Join-Path $env:SystemRoot 'System32'
if (Test-Path -LiteralPath (Join-Path $env:SystemRoot 'Sysnative\cmd.exe')) { $Sys = Join-Path $env:SystemRoot 'Sysnative' }
$Cmd = Join-Path $Sys 'cmd.exe'
$Work = Join-Path $env:SystemRoot 'MaskromStudio'
$Package = Join-Path $Work 'package'
$Tools = Join-Path $env:ProgramData 'Rockchip Tools'
$Place = Join-Path $Tools 'drivers'
$LogFile = Join-Path $env:ProgramData 'MaskromStudio\update-drivers.log'
$Admins = '*S-1-5-32-544'
$System = '*S-1-5-18'
$Users = '*S-1-5-32-545'

function Log([string]$m) {
    $l = "$(Get-Date -Format s) $m"
    Write-Host $l
    try { Add-Content -LiteralPath $LogFile -Value $l -Encoding utf8 } catch { }
}
# Through cmd: a tool that writes to its error output does not end the script.
function Run([string]$line) {
    $ErrorActionPreference = 'Continue'
    & $Cmd /d /c "$line 2>&1" | ForEach-Object { Log "  $_" }
}
# In the registry at once: after a crash the number of tries must be known.
function Set-Number([string]$key, [string]$name, [int]$value) {
    $k = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey("SYSTEM\CurrentControlSet\Services\$key", $true)
    if (-not $k) { return }
    try { $k.SetValue($name, $value, 'DWord'); $k.Flush() } finally { $k.Close() }
}
function Get-Number([string]$key, [string]$name) {
    $p = Get-ItemProperty -LiteralPath $key -Name $name -ErrorAction SilentlyContinue
    if ($p) { [int]$p.$name } else { 0 }
}
function Test-Sha([string]$file, [string]$sha) {
    (Test-Path -LiteralPath $file) -and (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ieq $sha
}
function Test-Link([string]$dir) { [bool]((Get-Item -LiteralPath $dir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) }
function Remove-Folder([string]$dir) {
    if (-not (Test-Path -LiteralPath $dir)) { return }
    if (Test-Link $dir) { [IO.Directory]::Delete($dir) } else { Remove-Item -LiteralPath $dir -Recurse -Force }
}
# Takes everything of this update away. The service first: whatever comes after it, it does not run again.
function Complete-Update {
    Set-Number $Service 'Start' 4
    Run "sc.exe delete $Service"
    # "del" does not take the name of a volume, so the partition gets a place below the folder of this work.
    $esp = Join-Path $Work 'esp'
    try {
        New-Item -ItemType Directory -Force -Path $esp | Out-Null
        Run "mountvol $esp\ $From"
        foreach ($n in $ZipName, $ScriptName) { $f = Join-Path $esp $n; if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f -Force } }
        Run "mountvol $esp\ /D"
        # Never with what is in it.
        [IO.Directory]::Delete($esp)
    } catch { Log "The package stays on the EFI partition: $_" }
    try { Remove-Folder $Package; Remove-Item -LiteralPath (Join-Path $Work 'drivers.zip') -Force -ErrorAction SilentlyContinue } catch { Log "$_" }
}
# Each file of the package's own list, and none beside it.
function Test-Package([string]$dir) {
    $list = @{}
    foreach ($l in Get-Content -LiteralPath (Join-Path $dir 'SHA256SUMS.txt')) {
        if ($l -match '^([0-9a-fA-F]{64}) [ *](.+)$') { $list[$Matches[2].Trim().Replace('/', '\')] = $Matches[1] }
    }
    foreach ($n in 'install.cmd', 'install-online.ps1', 'manifest.json', "boards\$Board.txt") {
        if (-not $list.ContainsKey($n)) { throw "The package has no $n." }
    }
    foreach ($n in $list.Keys) { if (-not (Test-Sha (Join-Path $dir $n) $list[$n])) { throw "$n of the package is not as it should be." } }
    foreach ($f in Get-ChildItem -LiteralPath $dir -Recurse -File -Force) {
        $n = $f.FullName.Substring($dir.Length + 1)
        if ($n -ne 'SHA256SUMS.txt' -and -not $list.ContainsKey($n)) { throw "$n is not in the list of the package." }
    }
}
function Expand-Package {
    $zip = Join-Path $Work 'drivers.zip'
    if (-not (Test-Sha $zip $ZipSha)) {
        Run "copy /y $From$ZipName $zip"
        if (-not (Test-Sha $zip $ZipSha)) { throw 'The package on the EFI partition is not complete.' }
    }
    $new = Join-Path $Work 'unpacked'
    Remove-Folder $new
    Remove-Folder $Package
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, $new)
    $top = @(Get-ChildItem -LiteralPath $new -Directory -Force | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'install.cmd') })
    if ($top.Count -ne 1) { throw 'The package has no install.cmd.' }
    Move-Item -LiteralPath $top[0].FullName -Destination $Package
    Remove-Folder $new
    Test-Package $Package
}
# Rockchip Tools takes the package only when nobody but administrators could have changed it.
function Save-Package {
    if (Test-Path -LiteralPath $Tools) {
        if (Test-Link $Tools) { Remove-Folder $Tools }
        else {
            $sid = (Get-Acl -LiteralPath $Tools).GetOwner([Security.Principal.SecurityIdentifier]).Value
            if ($sid -ne $Admins.Substring(1) -and $sid -ne $System.Substring(1)) {
                Run "icacls ""$Tools"" /setowner $Admins"
                Run "icacls ""$Tools"" /inheritance:r /grant:r $($Admins):(OI)(CI)F $($System):(OI)(CI)F $($Users):(OI)(CI)RX"
            }
        }
    }
    if (-not (Test-Path -LiteralPath $Tools)) { New-Item -ItemType Directory -Path $Tools | Out-Null }
    Remove-Folder $Place
    Move-Item -LiteralPath $Package -Destination $Place
    Run "icacls ""$Place"" /setowner $Admins /T /C /Q"
    Run "icacls ""$Place"" /inheritance:r /grant:r $($Admins):(OI)(CI)F $($System):(OI)(CI)F $($Users):(OI)(CI)RX"
    Run "icacls ""$Place\*"" /reset /T /C /Q"
}
# What is installed, for Maskrom Studio and the self-test: the lines about the package are new, the others stay.
function Save-Version {
    $dir = Join-Path $env:ProgramData 'Maskrom Studio'
    $file = Join-Path $dir 'rk3576-drivers-VERSION.txt'
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    $version = "$(Get-Content -LiteralPath (Join-Path $Package 'VERSION.txt') -TotalCount 1)".Trim()
    $old = @(Get-Content -LiteralPath $file -ErrorAction SilentlyContinue | Where-Object { $_ -and $_ -notmatch '^(Windows driver package|release|commit|package|file|sha256|board|updated)\b' })
    @('Windows driver package (woa-rockchip), updated by Maskrom Studio', "release=woa-rockchip $Label", "package=$version", "sha256=$ZipSha", "board=$Board", "updated=$(Get-Date -Format s)") + $old |
        Set-Content -LiteralPath $file -Encoding ascii
}

$tries = 0
try {
    $setup = 'HKLM:\SYSTEM\Setup'
    if ((Get-Number $setup 'SystemSetupInProgress') -eq 1 -or (Get-Number $setup 'OOBEInProgress') -eq 1) {
        Log 'Windows is still being set up. The drivers are updated at the next start.'
        exit 0
    }
    $tries = 1 + (Get-Number "HKLM:\SYSTEM\CurrentControlSet\Services\$Service" 'Tries')
    if ($tries -gt $MaxTries) {
        Log "Given up after $MaxTries tries. The drivers were not updated.$(if ($Graphics) { ' The graphics driver stays off.' })"
        Complete-Update
        exit 1
    }
    Set-Number $Service 'Tries' $tries
    Log "Drivers $Label for $($Board): try $tries of $MaxTries."
    # The package marks devices through the Task Scheduler.
    for ($i = 0; $i -lt 90 -and (Get-Service Schedule).Status -ne 'Running'; $i++) { Start-Sleep 2 }
    Expand-Package
    Log 'The package is complete. install.cmd begins.'
    $script:said = @()
    & {
        $ErrorActionPreference = 'Continue'
        & $Cmd /d /c "$Package\install.cmd /online $Board 2>&1" | ForEach-Object { $script:said += "$_"; Log "  $_" }
    }
    $code = $LASTEXITCODE
    if ($code -ne 0) { throw "install.cmd ended with $code." }
    Save-Version
    try { Save-Package } catch { Log "The package was not kept for Rockchip Tools: $_" }
    if ($Graphics) { Set-Number 'maliwddm' 'Start' 3; Log 'The graphics driver is on again from the next start.' }
    # "3 device(s) marked for reinstall (0 of them not present), 1 service(s) pointed at the new image."
    $sum = $said | Where-Object { $_ -match '^(\d+) device\(s\) marked for reinstall.* (\d+) service\(s\) pointed' } | Select-Object -Last 1
    $restart = $Graphics -or -not $sum -or $sum -notmatch '^0 device.* 0 service\(s\)'
    Complete-Update
    if ($restart) {
        Log 'Done. Windows restarts once.'
        $wait = if (Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" -ErrorAction SilentlyContinue) { 60 } else { 5 }
        $text = 'The new drivers are in. Windows restarts once.'
        if ((Get-UICulture).Name -like 'zh*') { $text = [regex]::Unescape('\u65b0\u9a71\u52a8\u5df2\u5b89\u88c5\uff0cWindows \u5c06\u91cd\u542f\u4e00\u6b21\u3002') }
        $ErrorActionPreference = 'Continue'
        & (Join-Path $Sys 'shutdown.exe') /r /t $wait /c $text
    } else { Log 'Done. Everything was up to date, no restart.' }
} catch {
    Log "Stopped: $_"
    if ($tries -ge $MaxTries) {
        Log "That was the last try. The drivers were not updated.$(if ($Graphics) { ' The graphics driver stays off.' })"
        Complete-Update
    } else { Log 'It is tried again at the next start.' }
    exit 1
}
`;

/** "release=woa-rockchip 0.9.3", "package=0.9.3", "board=tspi3m" */
export function readVersion(text: string): { release: string | null; version: string; board: string | null } | null {
  const one = (k: string) => new RegExp(`^${k}=(.*)$`, 'm').exec(text)?.[1].trim() || null;
  const version = one('package') ?? /^\s*(\d+\.\d+[\w.+-]*)\s*$/.exec(text)?.[1] ?? null;
  return version && version.length < 100 ? { release: one('release')?.replace(/^woa-rockchip /, '') ?? null, version, board: one('board') } : null;
}
