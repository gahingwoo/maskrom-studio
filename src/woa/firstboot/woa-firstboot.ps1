# woa-firstboot.ps1 - Maskrom Studio's first-boot steps, finished at every
# start and sign-in until each one is done.
#
# Written by Maskrom Studio (src/woa/firstboot.ts explains the design). It
# lives in %WINDIR%\Setup\Scripts next to SetupComplete.cmd, whose
# ":step_<name>" sections hold what each machine step runs.
#
# Every step is checked by its end state (the sshd service and its firewall
# rule, chrome.exe, the Rockchip Tools' tasks, ...), never by one "done" flag:
# a step whose end state is there is recorded as done and not run again, a
# missing one is run, and a step that fails is tried again at the next start
# or sign-in, at most 3 times (the firmware downloads 30, also when a
# network is connected), then left alone and reported. Each step's
# state is in HKLM\SOFTWARE\Maskrom Studio\FirstBoot\<step> (the per-user
# steps: HKCU\Software\Maskrom Studio\FirstBoot\<step>) with the values
# State (done, failed, gave-up, skipped, waiting), Attempts, Time, Detail.
# The log is %WINDIR%\Logs\woa-firstboot.log.
#
#   -Phase Machine  the machine steps, as SYSTEM (SetupComplete.cmd, and the
#                   scheduled task "Maskrom Studio first boot" at every start
#                   and sign-in until everything is finished)
#   -Phase User     the per-user steps (a Charsiu Desktop whose setup is for
#                   one account, the self-test) for
#                   the first user who signs in, from the HKLM Run value
#                   "Maskrom Studio first boot"; needs no administrator
#   -Phase Kick     the answer file's FirstLogonCommands, or an administrator
#                   repairing a board: make sure the task and the Run value
#                   exist, start the task, and start the per-user steps when
#                   this is a desktop session. Returns at once.
#   -Phase Window   the small window that says which step runs and, at the end,
#                   what was installed; started by -Phase User, -From is the
#                   process id of that one
#   -Phase Status   print every step's state
#
# When everything is finished the task and the Run value remove themselves.
# Nothing here waits on a window or holds up the desktop: the machine steps
# run in the background with a time limit each. Windows is restarted at most
# once, ever: when the wifi-firmware step has just placed the Wi-Fi firmware
# or the Bluetooth patchram, which the drivers read only when they start
# (Invoke-FirmwareRestart explains when).
#
# PowerShell 5.1, ASCII only (no BOM needed).

param(
    [ValidateSet('Machine', 'User', 'Kick', 'Window', 'Status')]
    [string]$Phase = 'Status',
    [string]$From = 'manual'
)

$ErrorActionPreference = 'Continue'

# Windows PowerShell is an x86 program on Windows 10 on Arm (System32's
# powershell.exe is machine 0x14C there; there is no ARM64 .NET Framework
# before Windows 11), so this script runs under WOW64 on Windows 10 and
# natively on Windows 11. Under WOW64, $env:ProgramFiles is Program Files
# (x86), System32 is SysWOW64 and HKLM\SOFTWARE is WOW6432Node (TaishanPi 3M,
# 2026-11-29). Everything below uses the native ones on purpose: $PF, $Sys,
# and the 64-bit registry view.
$Wow = [bool]($env:PROCESSOR_ARCHITEW6432) -and -not [Environment]::Is64BitProcess
$PF = if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles }
$Sys = if ($Wow) { Join-Path $env:WINDIR 'Sysnative' } else { Join-Path $env:WINDIR 'System32' }

$FbVersion = 11
$Scripts = Join-Path $env:WINDIR 'Setup\Scripts'
$SetupCmd = Join-Path $Scripts 'SetupComplete.cmd'
$Self = Join-Path $Scripts 'woa-firstboot.ps1'
$DataDir = Join-Path $env:ProgramData 'Maskrom Studio'
$MachineKey = 'HKLM\SOFTWARE\Maskrom Studio\FirstBoot'
$UserKey = 'HKCU\Software\Maskrom Studio\FirstBoot'
$TaskName = 'Maskrom Studio first boot'
$RunKey = 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'
$RunValue = 'Maskrom Studio first boot'
$OwnerFile = Join-Path $DataDir 'firstboot-user.txt'
# A volatile key (gone at the next start of Windows): the firmware was placed in this start of
# Windows and the drivers have not read it yet. The value FirmwareRestart under $MachineKey
# records the one restart this script ever asks for.
$PendingKey = 'HKLM\SOFTWARE\Maskrom Studio\FirmwareRestartPending'
# What the install wrote so that Windows setup does not look for updates (oobe-updates.ts): one value
# "<key under HKLM\SOFTWARE>|<value name>" with the same data for each, until it is taken back out.
$OobeSetKey = "$MachineKey\oobe-updates\Set"
$MaxAttempts = 3
# The firmware downloads: a network that resolves names but does not reach the servers (a sign-in page,
# a filter) used up three attempts within the first starts, and the Wi-Fi, Bluetooth or GPU firmware
# was then never fetched. They go on at later starts, sign-ins and network changes.
$MaxNetworkAttempts = 30
$MainLog = Join-Path $env:WINDIR 'Logs\woa-firstboot.log'
$UserLog = Join-Path $DataDir 'woa-firstboot-user.log'
$SshRule = 'OpenSSH Server (sshd)'
$TimeTask = 'WoA time sync'
# A native cmd (its sc, netsh, schtasks and reg are native too); PowerShell is whatever this Windows has.
$Native = @{ cmd = (Join-Path $Sys 'cmd.exe'); ps = (Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe') }

# ---------------------------------------------------------------------------
# The registry, always the 64-bit (native) view. Paths are "HKLM\..." or "HKCU\...".
# ---------------------------------------------------------------------------

function Open-Reg([string]$Path, [bool]$Write = $false, [bool]$Create = $false) {
    $hive, $sub = $Path -split '\\', 2
    $h = if ($hive -eq 'HKLM') { [Microsoft.Win32.RegistryHive]::LocalMachine } else { [Microsoft.Win32.RegistryHive]::CurrentUser }
    try {
        $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($h, [Microsoft.Win32.RegistryView]::Registry64)
        if ($Create) { return $base.CreateSubKey($sub) }
        return $base.OpenSubKey($sub, $Write)
    } catch { return $null }
}

function Get-RegValue([string]$Path, [string]$Name) {
    $k = Open-Reg $Path
    if (-not $k) { return $null }
    try { return $k.GetValue($Name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } finally { $k.Close() }
}

function Test-RegKey([string]$Path) {
    $k = Open-Reg $Path
    if ($k) { $k.Close(); return $true }
    return $false
}

function Set-RegValue([string]$Path, [string]$Name, $Value, [Microsoft.Win32.RegistryValueKind]$Kind = 'String') {
    $k = Open-Reg $Path $true $true
    if (-not $k) { throw "cannot open $Path" }
    try { $k.SetValue($Name, $Value, $Kind) } finally { $k.Close() }
}

function Remove-RegValue([string]$Path, [string]$Name) {
    $k = Open-Reg $Path $true
    if (-not $k) { return }
    try { $k.DeleteValue($Name, $false) } finally { $k.Close() }
}

# A key Windows does not save: it is gone at the next start. HKLM only.
function New-VolatileKey([string]$Path) {
    $sub = ($Path -split '\\', 2)[1]
    try {
        # The parent first, as an ordinary key: one made by the call below would be volatile too,
        # and Windows refuses ordinary keys under a volatile one.
        $p = Open-Reg ($Path -replace '\\[^\\]+$', '') $true $true
        if ($p) { $p.Close() } else { return $false }
        $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
        $base.CreateSubKey($sub, [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [Microsoft.Win32.RegistryOptions]::Volatile).Close()
        return $true
    } catch { return $false }
}

function Remove-RegKey([string]$Path) {
    $sub = ($Path -split '\\', 2)[1]
    try { [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64).DeleteSubKey($sub, $false) } catch { }
}

function Log([string]$m) {
    $line = "$(Get-Date -Format s) [$Phase/$From] $m"
    # Not into the pipeline: the functions here return values.
    try { [Console]::Out.WriteLine($line) } catch { }
    foreach ($p in @($MainLog, $UserLog)) {
        try { Add-Content -LiteralPath $p -Value $line -Encoding ascii -ErrorAction Stop; return } catch { }
    }
}

function Test-Elevated {
    $p = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Test-System { return ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value -eq 'S-1-5-18') }

# ---------------------------------------------------------------------------
# Step state
# ---------------------------------------------------------------------------

function Get-StepState([string]$Root, [string]$Name) {
    $k = "$Root\$Name"
    $a = Get-RegValue $k 'Attempts'
    return [pscustomobject]@{ State = [string](Get-RegValue $k 'State'); Attempts = $(if ($null -eq $a) { 0 } else { [int]$a }); Time = [string](Get-RegValue $k 'Time'); Detail = [string](Get-RegValue $k 'Detail') }
}

function Set-StepState([string]$Root, [string]$Name, [string]$State, [int]$Attempts, [string]$Detail) {
    $k = "$Root\$Name"
    try {
        Set-RegValue $k 'State' $State
        Set-RegValue $k 'Attempts' $Attempts 'DWord'
        Set-RegValue $k 'Time' (Get-Date -Format s)
        Set-RegValue $k 'Detail' $Detail
    } catch { Log "  state of $Name not saved: $($_.Exception.Message)" }
    Log "  $Name -> $State (attempt $Attempts) $Detail"
}

function Test-Final([string]$State) { return ($State -in 'done', 'gave-up', 'skipped') }

# ---------------------------------------------------------------------------
# Running things with a time limit
# ---------------------------------------------------------------------------

$script:ActOk = $false

# Runs a program hidden, waits at most $TimeoutSec; returns the exit code, or -1 on a timeout.
function Invoke-Bounded([string]$File, [string]$Arguments, [int]$TimeoutSec) {
    try {
        $p = Start-Process -FilePath $File -ArgumentList $Arguments -WindowStyle Hidden -PassThru -ErrorAction Stop
    } catch {
        Log "  could not start $File : $($_.Exception.Message)"
        return -2
    }
    $null = $p.Handle
    if (-not $p.WaitForExit($TimeoutSec * 1000)) {
        Log "  $File did not finish within $TimeoutSec s: stopped"
        & (Join-Path $Sys 'taskkill.exe') /f /t /pid $p.Id 2>&1 | Out-Null
        return -1
    }
    return $p.ExitCode
}

# One ":step_<name>" section of SetupComplete.cmd; it logs to woa-firstboot.log.
function Invoke-CmdStep([string]$Name, [int]$TimeoutSec) {
    $rc = Invoke-Bounded $Native.cmd "/c `"`"$SetupCmd`" step $Name`"" $TimeoutSec
    $script:ActOk = ($rc -eq 0)
    return "SetupComplete.cmd step $Name exit $rc"
}

function Get-MachineSections {
    if (-not (Test-Path -LiteralPath $SetupCmd)) { return @() }
    return @(Select-String -LiteralPath $SetupCmd -Pattern '^:step_([a-z0-9-]+)\s*$' | ForEach-Object { $_.Matches[0].Groups[1].Value })
}

# The board's Broadcom module, as install-firmware.ps1 -Chip names it, from the driver package's record
# of the install: its wifi_chip line (driver-package.ts driverStamp), else its board line. $null when
# neither names one. Up to version 4 every board but the CM5-IO got the TaishanPi 3M's files: the
# TaishanPi 1M's module (BCM43430) found none of its own, and the step still counted as done.
$BoardChips = @{ tspi3m = '43456'; cm5io = '43752'; tspi1m = '43430' }
function Get-WifiChip {
    $v = Join-Path $DataDir 'rk3576-drivers-VERSION.txt'
    $c = Select-String -LiteralPath $v -Pattern '^wifi_chip=(\d+)' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return $c.Matches[0].Groups[1].Value }
    $b = Select-String -LiteralPath $v -Pattern '^board=(\S+)' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($b) { return $BoardChips[$b.Matches[0].Groups[1].Value] }
    return $null
}

# What woa-rk3576's install-firmware.ps1 (copied here from the driver package) puts into
# System32\drivers\brcm for this install: the Wi-Fi driver's three files where a bcmwl* driver
# is installed, the Bluetooth patchram where bcm4345bt is and the script fetches it (woa-rk3576
# 63d1afc and later; without it the chip runs its ROM firmware and Bluetooth LE mice and
# keyboards connect but give no input). One run of the script fetches both.
$FwScript = Join-Path $Scripts 'woa-wifi-firmware.ps1'
function Get-FirmwareFiles {
    $c = Get-WifiChip
    if (-not $c) { return @() }
    $repo = Join-Path $Sys 'DriverStore\FileRepository'
    $f = @()
    if (Get-ChildItem -LiteralPath $repo -Directory -Filter 'bcmwl*' -ErrorAction SilentlyContinue) {
        $f += @("brcmfmac$c-sdio.bin", "brcmfmac$c-sdio.txt", "brcmfmac$c-sdio.clm_blob")
    }
    $hcd = @{ '43456' = 'BCM4345C5.hcd'; '43752' = 'BCM4362A2.hcd'; '43430' = 'BCM43430A1.hcd' }[$c]
    if (-not $hcd) { return $f }
    if ((Get-ChildItem -LiteralPath $repo -Directory -Filter 'bcm4345bt*' -ErrorAction SilentlyContinue) -and
        (Select-String -LiteralPath $FwScript -Pattern $hcd -SimpleMatch -Quiet -ErrorAction SilentlyContinue)) {
        $f += $hcd
    }
    return $f
}

# Every file in place with a SHA-256 the script pins: a file that is there but damaged is
# fetched again, files that are right make the step done without running anything.
function Test-FirmwareFiles {
    $want = @(Get-FirmwareFiles)
    if ($want.Count -eq 0) { return $false }
    $pinned = @(Select-String -LiteralPath $FwScript -Pattern "'([0-9A-Fa-f]{64})'" -AllMatches -ErrorAction SilentlyContinue |
        ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value.ToUpperInvariant() })
    foreach ($n in $want) {
        $p = Join-Path $Sys "drivers\brcm\$n"
        if (-not (Test-Path -LiteralPath $p)) { return $false }
        $h = Get-FileHash -Algorithm SHA256 -LiteralPath $p -ErrorAction SilentlyContinue
        if (-not $h -or $pinned -notcontains $h.Hash) { return $false }
    }
    return $true
}

# $null when a firmware script has somewhere to look: one of its servers' names resolves, or another
# drive (a USB stick) has one of the files in its root or in $Sub. Else why not.
function Test-FirmwareSource([string[]]$Servers, [string]$Sub, [string[]]$Files) {
    foreach ($h in $Servers) { try { [void][Net.Dns]::GetHostAddresses($h); return $null } catch { } }
    foreach ($d in @([IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.Name -ne "$env:SystemDrive\" })) {
        foreach ($f in $Files) {
            if ((Test-Path -LiteralPath (Join-Path $d.Name $f)) -or (Test-Path -LiteralPath (Join-Path (Join-Path $d.Name $Sub) $f))) { return $null }
        }
    }
    return 'no network yet'
}

# The driver package's other firmware scripts (driver-package.ts FirmwareScript), copied by the install
# with their list: scripts.tsv, one line per script, "<file>`t<driver folder>`t<what it installs>".
# Each downloads from a pinned commit, checks the SHA-256 and exits 0 when its files are in place; a
# script that did is marked with <file>.done beside it.
$FwDir = Join-Path $Scripts 'woa-firmware'
function Get-DriverFirmware {
    $list = Join-Path $FwDir 'scripts.tsv'
    if (-not (Test-Path -LiteralPath $list)) { return @() }
    return @(Get-Content -LiteralPath $list -ErrorAction SilentlyContinue | Where-Object { $_ -match "^[^`t]+`t[^`t]+`t" } | ForEach-Object {
        $f = $_ -split "`t"
        [pscustomobject]@{ File = $f[0]; Dir = $f[1]; What = $f[2]; Path = (Join-Path $FwDir $f[0]); Done = (Join-Path $FwDir "$($f[0]).done") }
    })
}

# The machine steps of this install: SetupComplete.cmd's sections, and the steps that decide for themselves.
function Get-MachineStepNames {
    $sec = Get-MachineSections
    return @($MachineSteps.Keys | Where-Object { ($sec -contains $_ -or $MachineSteps[$_].Always) -and ($_ -ne 'charsiu-desktop' -or (Test-CharsiuMachine)) })
}

# Charsiu Desktop's setup is for the whole computer, and needs an administrator: a machine step. Up to
# 0.4.0 it was for one account: a step of the first user. charsiu-desktop.ts read it in the setup and
# wrote this line.
function Test-CharsiuMachine { return [bool](Select-String -LiteralPath (Join-Path $Scripts 'woa-charsiu.ps1') -Pattern '# For the whole computer' -SimpleMatch -Quiet -ErrorAction SilentlyContinue) }

function Test-UserSignedIn { return [bool](Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" -ErrorAction SilentlyContinue) }

# Somebody is at the desktop and Windows setup is over: its desktop has been up for a minute with no setup
# page (CloudExperienceHost, a WWAHost process) behind it, or for ten minutes, whatever else runs.
# defaultuser0 is the account the setup pages run in.
function Test-SetupLeftBehind {
    if (Test-SetupRunning) { return $false }
    foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" -ErrorAction SilentlyContinue)) {
        $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner -ErrorAction SilentlyContinue
        if (-not $o -or -not $o.User -or $o.User -like 'defaultuser*') { continue }
        $age = ((Get-Date) - $p.CreationDate).TotalSeconds
        if ($age -ge 600) { return $true }
        if ($age -ge 60 -and -not (Get-Process -Name WWAHost -ErrorAction SilentlyContinue)) { return $true }
    }
    return $false
}

function Get-OobeSetValues {
    $k = Open-Reg $OobeSetKey
    if (-not $k) { return @() }
    try { return @($k.GetValueNames() | Where-Object { $_ -match '^[^|]+\|[^|]+$' }) } finally { $k.Close() }
}

# Takes the values out again: one that has other data by now is somebody else's and stays. The policy keys
# go too when nothing is left in them.
function Remove-OobeSetValues {
    $n = 0
    foreach ($id in @(Get-OobeSetValues)) {
        $key, $name = $id -split '\|', 2
        $path = "HKLM\SOFTWARE\$key"
        $now = Get-RegValue $path $name
        if ($null -ne $now -and "$now" -eq "$(Get-RegValue $OobeSetKey $id)") { Remove-RegValue $path $name; $n++ }
        if ($null -eq (Get-RegValue $path $name) -or "$now" -ne "$(Get-RegValue $OobeSetKey $id)") { Remove-RegValue $OobeSetKey $id }
        if ($key -match '\\TestHooks$|^Policies\\') {
            $k = Open-Reg $path
            if ($k) {
                try { $empty = ($k.ValueCount -eq 0 -and $k.SubKeyCount -eq 0) } finally { $k.Close() }
                if ($empty) { Remove-RegKey $path }
            }
        }
    }
    return $n
}

function Test-UninstallEntry([string]$Pattern) {
    foreach ($r in @('HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall', 'HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')) {
        $k = Open-Reg $r
        if (-not $k) { continue }
        try { $names = $k.GetSubKeyNames() } finally { $k.Close() }
        foreach ($n in $names) {
            $d = Get-RegValue "$r\$n" 'DisplayName'
            if ($d -and $d -match $Pattern) { return $true }
        }
    }
    return $false
}

# ---------------------------------------------------------------------------
# The steps. Check: is the end state there. Needs: is there anything to run
# (else the step is skipped). Ready: $null to go now, or why not yet (not
# counted as an attempt). Act: run it; Check decides, or $script:ActOk for a
# step with no end state to look at (Check $null).
# ---------------------------------------------------------------------------

# The install's own partitions (WinPE and the Windows image), when a power cut stopped the install while it
# took them away: Windows was finished by then. staging.ini is the install's woa-stage.ini, there only until
# they are gone. A partition goes only when everything agrees: the disk Windows is on has the GUID in the file,
# the partition starts where the file says, and it has the label and the content the app gave it.
$StagingIni = Join-Path $DataDir 'staging.ini'
function Remove-StagingPartitions {
    $ini = @{}
    foreach ($l in Get-Content -LiteralPath $StagingIni) { if ($l -match '^([a-z0-9_]+)=(.*)$') { $ini[$matches[1]] = $matches[2].Trim() } }
    $c = Get-Partition -DriveLetter $env:SystemDrive[0] -ErrorAction Stop
    $disk = Get-Disk -Number $c.DiskNumber -ErrorAction Stop
    if ("$($disk.Guid)".Trim('{}') -ne "$($ini.disk_guid)".Trim('{}')) { throw "Windows is on disk $($disk.Guid), the install was on $($ini.disk_guid)" }
    $said = @()
    foreach ($x in @(@('boot_offset', 'WINPE', 'sources\boot.wim'), @('data_offset', 'WOASTAGE', 'woa-stage.ini'))) {
        $p = Get-Partition -DiskNumber $c.DiskNumber | Where-Object { "$($_.Offset)" -eq $ini[$x[0]] }
        if (-not $p) { continue }
        $v = $p | Get-Volume -ErrorAction SilentlyContinue
        $f = "$($v.Path)$($x[2])"
        $ours = $v -and $v.FileSystemLabel -eq $x[1] -and [IO.File]::Exists($f)
        if ($ours -and $x[1] -eq 'WOASTAGE') { $ours = [IO.File]::ReadAllText($f).Contains($ini.disk_guid) }
        if (-not $ours) { $said += "partition $($p.PartitionNumber) is not $($x[1]) any more: left alone"; continue }
        Remove-Partition -DiskNumber $c.DiskNumber -PartitionNumber $p.PartitionNumber -Confirm:$false -ErrorAction Stop
        $said += "$($x[1]) taken away"
    }
    # As the install would have grown C: over them (windows_extend_mb: all, none, or MiB).
    $most = (Get-PartitionSupportedSize -DiskNumber $c.DiskNumber -PartitionNumber $c.PartitionNumber).SizeMax
    $to = $c.Size
    if ("$($ini.windows_extend_mb)" -in '', 'all') { $to = $most }
    elseif ($ini.windows_extend_mb -match '^\d+$') {
        $was = if ($ini.windows_create_mb -match '^[1-9]\d*$') { [uint64]$ini.windows_create_mb * 1MB } else { [uint64]$ini.boot_offset - $c.Offset }
        $to = [Math]::Min($most, $was + [uint64]$ini.windows_extend_mb * 1MB)
    }
    if ($to -gt $c.Size + 1MB) {
        Resize-Partition -DiskNumber $c.DiskNumber -PartitionNumber $c.PartitionNumber -Size $to -ErrorAction Stop
        $said += "C: grown to $([Math]::Round($to / 1GB, 1)) GB"
    }
    if ("$($ini.data_fs)" -notin '', 'none') { $said += 'the data partition is for Disk Management to make' }
    Remove-Item -LiteralPath $StagingIni -Force -ErrorAction Stop
    return ($said -join '; ')
}

$PackageZip = Join-Path $DataDir 'driver-package.zip'
$CharsiuSetup = Join-Path $DataDir 'charsiu-desktop-setup.exe'
$CharsiuAct = {
    $rc = Invoke-Bounded $Native.ps "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $Scripts 'woa-charsiu.ps1')`"" 900
    $script:ActOk = ($rc -eq 0)
    "woa-charsiu.ps1 exit $rc"
}

$MachineSteps = [ordered]@{
    # Windows setup did not look for updates (oobe-updates.ts); on the desktop Windows Update has its own
    # settings again. First, so that nothing else holds it up; Invoke-Machine comes back to it.
    'oobe-updates' = @{
        Timeout = 60
        Always = $true
        Max = 30
        Needs = { @(Get-OobeSetValues).Count -gt 0 }
        Ready = { if (Test-SetupLeftBehind) { $null } else { 'Windows setup, or nobody at the desktop yet' } }
        Check = { (Test-RegKey $OobeSetKey) -and @(Get-OobeSetValues).Count -eq 0 }
        Act = {
            $n = Remove-OobeSetValues
            $script:ActOk = $true
            "Windows Update on its own settings again: $n values taken out"
        }
    }
    # A Windows host build for the eMMC is made in a virtual disk the size of the eMMC the board
    # usually has; on a bigger eMMC (64 or 128 GB) the space after Windows is free, and Windows
    # grows over it here. Done when less than 1 GB is left to grow into.
    'grow-windows' = @{
        Timeout = 600
        Check = {
            $max = (Get-PartitionSupportedSize -DriveLetter C -ErrorAction SilentlyContinue).SizeMax
            $p = Get-Partition -DriveLetter C -ErrorAction SilentlyContinue
            $max -and $p -and (($max - $p.Size) -lt 1GB)
        }
    }
    # What a power cut at the end of the install left (Remove-StagingPartitions).
    'staging-partitions' = @{
        Timeout = 300
        Always = $true
        Needs = { Test-Path -LiteralPath $StagingIni }
        Check = { -not (Test-Path -LiteralPath $StagingIni) }
        Act = {
            try { $r = Remove-StagingPartitions; $script:ActOk = $true; $r } catch { $script:ActOk = $false; "$_" }
        }
    }
    'ssh' = @{
        Timeout = 300
        Needs = { (Test-Path (Join-Path $PF 'OpenSSH\install-sshd.ps1')) -or (Get-Service sshd -ErrorAction SilentlyContinue) }
        Check = {
            $s = Get-Service sshd -ErrorAction SilentlyContinue
            $s -and $s.StartType -eq 'Automatic' -and $s.Status -eq 'Running' -and
                (Get-NetFirewallRule -DisplayName $SshRule -ErrorAction SilentlyContinue) -and
                -not (Test-Path (Join-Path $PF 'OpenSSH\administrators_authorized_keys'))
        }
    }
    'timesync' = @{
        Timeout = 120
        Check = { [bool](Get-ScheduledTask -TaskName $TimeTask -ErrorAction SilentlyContinue) }
    }
    # Broadcom's Wi-Fi firmware and Bluetooth patchram are not redistributable: woa-rk3576's
    # install-firmware.ps1 downloads them and checks their SHA-256 (Get-FirmwareFiles). Where a
    # bcmwl* Wi-Fi driver or bcm4345bt is installed, one run for both; needs the network, and
    # the clock (TLS).
    'wifi-firmware' = @{
        Timeout = 300
        Always = $true
        Max = $MaxNetworkAttempts
        Needs = { (Test-Path -LiteralPath $FwScript) -and (@(Get-FirmwareFiles).Count -gt 0) }
        # The script looks on a stick first, then asks GitHub, then jsDelivr.
        Ready = { Test-FirmwareSource @('raw.githubusercontent.com', 'cdn.jsdelivr.net') 'brcm' @(Get-FirmwareFiles) }
        Check = { Test-FirmwareFiles }
        Act = {
            $rc = Invoke-Bounded $Native.ps "-NoProfile -ExecutionPolicy Bypass -File `"$FwScript`" -Chip $(Get-WifiChip)" 300
            $script:ActOk = ($rc -eq 0)
            # Act runs only when Check found a file missing or wrong: these files are new. The Wi-Fi
            # driver has already failed to start without them (code 10, 0xC00000A3, TaishanPi 3M
            # Windows 11 2026-11-30) and Bluetooth started on the chip's ROM firmware.
            $new = Test-FirmwareFiles
            if ($new -and -not (New-VolatileKey $PendingKey)) { Log "  $PendingKey not created: no restart for the firmware" }
            "install-firmware.ps1 -Chip $(Get-WifiChip) exit $rc ($(@(Get-FirmwareFiles) -join ' ')$(if ($new) { '; the drivers load them after one restart of Windows' }))"
        }
    }
    # The package's other firmware (Get-DriverFirmware): the TaishanPi 4M's Mali-G610 mali_csffw.bin and
    # RTL8852B Wi-Fi files from linux-firmware, and whatever later scripts the package names. Each
    # script runs until it has succeeded once; the drivers read the files when they start, so new
    # files take the one restart, as the Broadcom ones do.
    'driver-firmware' = @{
        Timeout = 900
        Always = $true
        Max = $MaxNetworkAttempts
        Needs = { @(Get-DriverFirmware | Where-Object { Test-Path -LiteralPath $_.Path }).Count -gt 0 }
        Ready = { Test-FirmwareSource @('gitlab.com', 'git.kernel.org', 'raw.githubusercontent.com') 'rtw89' @('rtw8852b_fw-2.bin') }
        Check = { @(Get-DriverFirmware | Where-Object { (Test-Path -LiteralPath $_.Path) -and -not (Test-Path -LiteralPath $_.Done) }).Count -eq 0 }
        Act = {
            $res = @()
            $new = $false
            foreach ($f in @(Get-DriverFirmware | Where-Object { (Test-Path -LiteralPath $_.Path) -and -not (Test-Path -LiteralPath $_.Done) })) {
                $rc = Invoke-Bounded $Native.ps "-NoProfile -ExecutionPolicy Bypass -File `"$($f.Path)`"" 280
                Log "  $($f.Dir): $($f.File) ($($f.What)) exit $rc"
                if ($rc -eq 0) {
                    try { Set-Content -LiteralPath $f.Done -Value (Get-Date -Format s) -Encoding ascii -ErrorAction Stop; $new = $true } catch { Log "  $($f.Done) not written: $($_.Exception.Message)" }
                }
                $res += "$($f.File) exit $rc"
            }
            $script:ActOk = ($res.Count -gt 0) -and -not ($res -match 'exit -?[1-9]')
            if ($new -and -not (New-VolatileKey $PendingKey)) { Log "  $PendingKey not created: no restart for the firmware" }
            "firmware scripts: $($res -join '; ')$(if ($new) { '; the drivers load the files after one restart of Windows' })"
        }
    }
    # The whole driver package, for "Reinstall" in Rockchip Tools without a network. Rockchip Tools takes it
    # only when nobody but administrators and the system own it, so it is unpacked here and not by a person.
    'driver-package' = @{
        Timeout = 300
        Always = $true
        Needs = { Test-Path -LiteralPath $PackageZip }
        Check = { -not (Test-Path -LiteralPath $PackageZip) }
        Act = {
            $to = Join-Path $env:ProgramData 'Rockchip Tools\drivers'
            $new = Join-Path $env:WINDIR 'Temp\woa-driver-package'
            try {
                foreach ($d in $new, $to) { if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force } }
                Add-Type -AssemblyName System.IO.Compression.FileSystem
                [IO.Compression.ZipFile]::ExtractToDirectory($PackageZip, $new)
                $top = @(Get-ChildItem -LiteralPath $new -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'install.cmd') })
                New-Item -ItemType Directory -Force -Path (Split-Path -Parent $to) | Out-Null
                Move-Item -LiteralPath $top[0].FullName -Destination $to
                # Moved files keep the rights of the folder they came from.
                [void](Invoke-Bounded (Join-Path $Sys 'icacls.exe') "`"$to`" /reset /T /C /Q" 120)
                Remove-Item -LiteralPath $PackageZip, $new -Recurse -Force
                $script:ActOk = $true
                "the driver package is in $to"
            } catch { $script:ActOk = $false; "$_" }
        }
    }
    'setup-pending' = @{
        Timeout = 60
        # The section says so in the log; the ESP has no drive letter to look at.
        Check = { [bool](Select-String -LiteralPath $MainLog -Pattern 'os-setup-pending removed' -SimpleMatch -Quiet -ErrorAction SilentlyContinue) }
    }
    'chrome' = @{
        Timeout = 1200
        Needs = { Test-Path (Join-Path $DataDir 'chrome.msi') }
        Check = { (Test-Path (Join-Path $PF 'Google\Chrome\Application\chrome.exe')) -or (Test-Path (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe')) }
    }
    'rk3576-tools' = @{
        Timeout = 600
        # Program Files\RK3576 and the task folder \RK3576\: woa-rockchip 0.8.1 and earlier
        Needs = { (Test-Path (Join-Path $PF 'Rockchip Tools\setup\firstboot.cmd')) -or (Test-Path (Join-Path $PF 'RK3576\setup\firstboot.cmd')) }
        Check = {
            (Test-RegKey 'HKLM\SOFTWARE\RK3576') -and ($null -eq (Get-RegValue 'HKLM\SOFTWARE\RK3576' 'FirstBootPending')) -and
                [bool](Get-ScheduledTask -TaskPath '\Rockchip Tools\', '\RK3576\' -ErrorAction SilentlyContinue)
        }
    }
    # As SYSTEM, so nobody is asked; never while Windows setup runs, which it could only hold up. Its
    # setup downloads WebView2 where Windows does not have it (Windows 10).
    'charsiu-desktop' = @{
        Timeout = 900
        Always = $true
        Needs = { Test-Path $CharsiuSetup }
        Ready = {
            if ($From -eq 'SetupComplete' -or (Test-SetupRunning)) { 'once Windows setup has finished' }
            elseif (Get-RegValue 'HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}' 'pv') { $null }
            else { Test-FirmwareSource @('go.microsoft.com') '' @() }
        }
        Check = { Test-UninstallEntry 'Charsiu' }
        Act = $CharsiuAct
    }
    'browser-gpu' = @{
        Timeout = 300
        # The section deletes the script once it ran without an error.
        Check = { -not (Test-Path (Join-Path $Scripts 'rk3576-browser-gpu.ps1')) }
    }
    'desktop-tools' = @{
        Timeout = 120
        # The program Rockchip Tools has all of it, so the script makes no folder beside it (desktop-tools.ts).
        Needs = { (Test-Path (Join-Path $Scripts 'woa-desktop-tools.ps1')) -and -not (Test-Path (Join-Path $PF 'Rockchip Tools\app.json')) }
        Check = { [bool](Get-ChildItem -LiteralPath (Join-Path $env:PUBLIC 'Desktop') -Directory -Filter 'Rockchip *' -ErrorAction SilentlyContinue) }
    }
    'autologon' = @{
        Timeout = 120
        Needs = { Test-Path (Join-Path $Scripts 'woa-autologon.ps1') }
        # After the first sign-in: the answer file's LogonCount is used up then.
        Ready = { if (Test-UserSignedIn) { $null } else { 'nobody has signed in yet' } }
        Check = {
            $w = 'HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
            -not (Test-Path (Join-Path $Scripts 'woa-autologon.ps1')) -and (Get-RegValue $w 'AutoAdminLogon') -eq '1' -and ($null -eq (Get-RegValue $w 'AutoLogonCount'))
        }
    }
    'unattend' = @{
        Timeout = 60
        Check = {
            -not ((Test-Path (Join-Path $env:WINDIR 'Panther\unattend.xml')) -or (Test-Path (Join-Path $env:WINDIR 'Panther\Unattend\unattend.xml')) -or
                (Test-Path (Join-Path $env:WINDIR 'Panther\unattend-original.xml')) -or (Test-Path (Join-Path $Sys 'Sysprep\unattend.xml')))
        }
    }
}

$UserSteps = [ordered]@{
    'charsiu-desktop' = @{
        Timeout = 900
        Needs = { (Test-Path (Join-Path $Scripts 'woa-charsiu.ps1')) -and (Test-Path $CharsiuSetup) -and -not (Test-CharsiuMachine) }
        Check = { Test-UninstallEntry 'Charsiu' }
        Act = $CharsiuAct
    }
    'selftest' = @{
        Timeout = 30
        Needs = { Test-Path (Join-Path $Scripts 'woa-selftest.ps1') }
        Check = $null
        # It waits for Plug and Play, then shows its result: started, not waited for.
        Act = {
            try {
                Start-Process -FilePath $Native.ps -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $Scripts 'woa-selftest.ps1')`"" -WindowStyle Hidden -ErrorAction Stop | Out-Null
                $script:ActOk = $true
                'started'
            } catch { $script:ActOk = $false; "could not start: $($_.Exception.Message)" }
        }
    }
}

# One pass over a set of steps; returns $true when every step is finished.
function Invoke-Steps($Steps, [string]$Root, [string[]]$Only) {
    $allFinal = $true
    foreach ($name in @($Steps.Keys)) {
        if ($Only -and $Only -notcontains $name) { continue }
        $st = $Steps[$name]
        $s = Get-StepState $Root $name
        $hasCheck = $null -ne $st.Check
        if ($hasCheck -and (& $st.Check)) {
            if ($s.State -ne 'done') { Set-StepState $Root $name 'done' $s.Attempts 'end state is there' }
            continue
        }
        # Done (by its own record when there is no end state to look at), given up, or nothing to run:
        # never run again, even when its end state went away since (someone uninstalled it).
        if (Test-Final $s.State) { continue }
        if ($st.Needs -and -not (& $st.Needs)) { Set-StepState $Root $name 'skipped' $s.Attempts 'nothing to run'; continue }
        $max = if ($st.Max) { $st.Max } else { $MaxAttempts }
        if ($s.Attempts -ge $max) { Set-StepState $Root $name 'gave-up' $s.Attempts "after $max attempts: $($s.Detail)"; continue }
        if ($st.Ready) {
            $why = & $st.Ready
            if ($why) { if ($s.State -ne 'waiting') { Set-StepState $Root $name 'waiting' $s.Attempts $why }; $allFinal = $false; continue }
        }
        $n = $s.Attempts + 1
        Log "  $name : attempt $n"
        $script:ActOk = $false
        # For the window (-Phase Window).
        try { Set-RegValue $Root 'Running' $name } catch { }
        if ($st.Act) { $detail = [string](& $st.Act | Select-Object -Last 1) } else { $detail = Invoke-CmdStep $name $st.Timeout }
        if ($hasCheck) { $ok = [bool](& $st.Check) } else { $ok = $script:ActOk }
        try { Remove-RegValue $Root 'Running' } catch { }
        if ($ok) { Set-StepState $Root $name 'done' $n $detail; continue }
        if ($n -ge $max) { Set-StepState $Root $name 'gave-up' $n $detail } else { Set-StepState $Root $name 'failed' $n $detail; $allFinal = $false }
    }
    return $allFinal
}

# ---------------------------------------------------------------------------
# The task, the Run value, the first user
# ---------------------------------------------------------------------------

function Register-FirstBootTask {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) { return $true }
    $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Maskrom Studio: finishes the first-boot steps, then deletes itself (woa-firstboot.ps1).</Description></RegistrationInfo>
  <Triggers>
    <BootTrigger><Enabled>true</Enabled><Delay>PT1M</Delay></BootTrigger>
    <LogonTrigger><Enabled>true</Enabled><Delay>PT30S</Delay></LogonTrigger>
    <EventTrigger><Enabled>true</Enabled><Subscription>&lt;QueryList&gt;&lt;Query Id="0" Path="Microsoft-Windows-NetworkProfile/Operational"&gt;&lt;Select Path="Microsoft-Windows-NetworkProfile/Operational"&gt;*[System[(EventID=10000)]]&lt;/Select&gt;&lt;/Query&gt;&lt;/QueryList&gt;</Subscription><Delay>PT15S</Delay></EventTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>S-1-5-18</UserId><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <ExecutionTimeLimit>PT2H</ExecutionTimeLimit>
    <Priority>7</Priority>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe</Command>
      <Arguments>-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "$Self" -Phase Machine -From task</Arguments>
    </Exec>
  </Actions>
</Task>
"@
    $f = Join-Path $env:TEMP "woa-firstboot-task-$PID.xml"
    try {
        Set-Content -LiteralPath $f -Value $xml -Encoding Unicode
        $out = & (Join-Path $Sys 'schtasks.exe') /create /f /tn $TaskName /xml $f 2>&1
        $ok = ($LASTEXITCODE -eq 0)
        Log "task `"$TaskName`": $(if ($ok) { 'registered' } else { "not registered: $out" })"
        return $ok
    } finally { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
}

function Set-RunValue {
    # The same value the install script writes (firstboot.ts firstBootRunLine).
    $cmd = 'cmd.exe /c if exist %WINDIR%\Sysnative\cmd.exe (%WINDIR%\Sysnative\cmd.exe /c %WINDIR%\Setup\Scripts\SetupComplete.cmd phase User Run) else (%WINDIR%\Setup\Scripts\SetupComplete.cmd phase User Run)'
    if (Get-RegValue $RunKey $RunValue) { return }
    try { Set-RegValue $RunKey $RunValue $cmd; Log "Run value `"$RunValue`" added" } catch { Log "Run value not added: $($_.Exception.Message)" }
}

function Get-Owner {
    if (-not (Test-Path -LiteralPath $OwnerFile)) { return $null }
    $t = (Get-Content -LiteralPath $OwnerFile -TotalCount 1 -ErrorAction SilentlyContinue) -split '\s+'
    return [pscustomobject]@{ Sid = $t[0]; State = $t[1] }
}

function Test-UserStepsFinished {
    $any = $false
    foreach ($n in @($UserSteps.Keys)) { if (& $UserSteps[$n].Needs) { $any = $true } }
    $o = Get-Owner
    return ((-not $any -and -not $o) -or ($o -and $o.State -eq 'done'))
}

function Remove-Leftovers {
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        & (Join-Path $Sys 'schtasks.exe') /delete /f /tn $TaskName 2>&1 | Out-Null
        Log "task `"$TaskName`" deleted"
    }
    if ($null -ne (Get-RegValue $RunKey $RunValue)) {
        Remove-RegValue $RunKey $RunValue
        Log "Run value `"$RunValue`" deleted"
    }
}

# ---------------------------------------------------------------------------
# The one restart for the firmware
# ---------------------------------------------------------------------------

# Another Windows on this board: this one stays the next that starts until it is set up (boot-next.ts).
function Invoke-BootNext([string]$How) {
    $f = Join-Path $Scripts 'woa-bootnext.ps1'
    if (Test-Path -LiteralPath $f) { [void](Invoke-Bounded $Native.ps "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$f`" -Phase $How" 60) }
}

# Windows setup is still running (SetupComplete.cmd, OOBE).
function Test-SetupRunning {
    foreach ($v in @('SystemSetupInProgress', 'OOBEInProgress')) { if ((Get-RegValue 'HKLM\SYSTEM\Setup' $v) -eq 1) { return $true } }
    return $false
}

# The Wi-Fi driver (bcmwl*) and Bluetooth (bcm4345bt) read their files from System32\drivers\brcm
# when they start, and on a new install they have started before the wifi-firmware step could
# download them: Wi-Fi stays code 10 until Windows restarts. A full restart, not a pnputil
# device restart: bcmwlsdio has hung under the PnP lock, and Bluetooth is running and would
# have to be stopped. Not while Windows setup runs (SetupComplete.cmd, where Microsoft says a
# restart leaves the device in a bad state, and OOBE); with automatic sign-in, the first moment after
# setup is the first sign-in, so the restart comes then, with a minute's notice, after automatic
# sign-in on every start is set up. Never twice: FirmwareRestart is written before shutdown.exe
# runs, and $PendingKey goes away with the restart. The user steps wait for it (Invoke-User).
function Invoke-FirmwareRestart {
    if (-not (Test-RegKey $PendingKey)) { return }
    if ($null -ne (Get-RegValue $PendingKey 'Requested')) { return }
    if ($From -eq 'SetupComplete') { Log 'restart for the Wi-Fi and Bluetooth firmware: once Windows setup has finished'; return }
    for ($i = 0; $i -lt 60 -and (Test-SetupRunning); $i++) { Start-Sleep -Seconds 5 }
    if (Test-SetupRunning) {
        # Never during setup; and the user steps do not wait for a restart that is not coming.
        Log 'Windows setup still running after 5 minutes: no restart for the firmware; the drivers load it at the next restart'
        Remove-RegKey $PendingKey
        return
    }
    $before = Get-RegValue $MachineKey 'FirmwareRestart'
    if ($before) {
        Log "firmware placed, but Windows was restarted for it once already ($before): not again; the drivers load it at the next restart"
        Remove-RegKey $PendingKey
        return
    }
    # The first sign-in (FirstLogonCommands start this task) gets to its desktop first, at most 5
    # minutes; then automatic sign-in on every start, set up once someone has signed in, is
    # finished, or the restart ends at the sign-in screen.
    for ($i = 0; $i -lt 60 -and -not (Test-UserSignedIn); $i++) { Start-Sleep -Seconds 5 }
    if ((Get-MachineStepNames) -contains 'autologon' -and -not (Test-Final (Get-StepState $MachineKey 'autologon').State)) {
        [void](Invoke-Steps $MachineSteps $MachineKey @('autologon'))
    }
    # A Charsiu Desktop install already under way (the firmware came late) finishes first.
    for ($i = 0; $i -lt 180 -and (Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*woa-charsiu.ps1*' }); $i++) { Start-Sleep -Seconds 5 }
    Set-RegValue $MachineKey 'FirmwareRestart' (Get-Date -Format s)
    $delay = 60
    Invoke-BootNext 'Once'
    $msg = 'Maskrom Studio: Windows restarts once so the Wi-Fi and Bluetooth drivers load the firmware just downloaded.'
    $out = & (Join-Path $Sys 'shutdown.exe') /r /t $delay /d p:4:1 /c $msg 2>&1
    if ($LASTEXITCODE -eq 0) {
        # Opened, never created: a key made here would not be volatile.
        $k = Open-Reg $PendingKey $true
        if ($k) { try { $k.SetValue('Requested', (Get-Date -Format s)) } finally { $k.Close() } }
        Log "Windows restarts in $delay s for the Wi-Fi and Bluetooth firmware"
    } else {
        Log "shutdown.exe /r failed ($LASTEXITCODE): $out; the drivers load the firmware at the next restart"
        Remove-RegKey $PendingKey
    }
}

# ---------------------------------------------------------------------------
# The window: one small one at the bottom right, over nothing and asking nothing
# ---------------------------------------------------------------------------

# English, and Chinese as \u escapes: this file is ASCII.
$Words = @{
    title = @('Maskrom Studio', 'Maskrom Studio')
    head = @('Finishing the setup (about 2 minutes)', '\u6b63\u5728\u5b8c\u6210\u6700\u540e\u7684\u8bbe\u7f6e\uff08\u7ea6 2 \u5206\u949f\uff09')
    slow = @('Finishing the setup (this takes a little longer)', '\u6b63\u5728\u5b8c\u6210\u6700\u540e\u7684\u8bbe\u7f6e\uff08\u8fd8\u9700\u8981\u4e00\u4f1a\u513f\uff09')
    now = @('Now: {0}', '\u6b63\u5728\u8fdb\u884c\uff1a{0}')
    left = @('Then: {0}', '\u63a5\u4e0b\u6765\uff1a{0}')
    use = @('You can use Windows meanwhile.', '\u8fd9\u671f\u95f4\u53ef\u4ee5\u7167\u5e38\u4f7f\u7528 Windows\u3002')
    done = @('The setup is finished.', '\u8bbe\u7f6e\u5df2\u5b8c\u6210\u3002')
    installed = @('Installed: {0}.', '\u5df2\u5b89\u88c5\uff1a{0}\u3002')
    waiting = @('Goes on as soon as there is a network: {0}.', '\u8fde\u4e0a\u7f51\u7edc\u540e\u4f1a\u7ee7\u7eed\uff1a{0}\u3002')
    failed = @('Did not work: {0}. Log: {1}', '\u6ca1\u6709\u6210\u529f\uff1a{0}\u3002\u65e5\u5fd7\uff1a{1}')
    again = @('It is tried again at the next start.', '\u4e0b\u6b21\u542f\u52a8\u65f6\u4f1a\u518d\u8bd5\u3002')
    more = @('Still running in the background: {0}.', '\u4ecd\u5728\u540e\u53f0\u8fdb\u884c\uff1a{0}\u3002')
    others = @('This board has more than one Windows. From the next start on its default system starts by itself again{0}. To start another one, choose it by its name in the list the firmware shows then{1}.', '\u8fd9\u5757\u677f\u5b50\u4e0a\u6709\u4e0d\u6b62\u4e00\u4e2a Windows\u3002\u4ece\u4e0b\u6b21\u5f00\u673a\u8d77\uff0c\u4ecd\u81ea\u52a8\u542f\u52a8\u539f\u6765\u7684\u9ed8\u8ba4\u7cfb\u7edf{0}\u3002\u8981\u542f\u52a8\u53e6\u4e00\u4e2a\uff0c\u8bf7\u5728\u5f00\u673a\u65f6\u56fa\u4ef6\u663e\u793a\u7684\u5217\u8868\u91cc\u6309\u540d\u79f0\u9009\u62e9{1}\u3002')
    byitself = @(': {0}', '\uff1a{0}')
    thisone = @(' (this one is {0})', '\uff08\u73b0\u5728\u8fd9\u4e2a\u662f {0}\uff09')
    close = @('Close', '\u5173\u95ed')
    sep = @(', ', '\u3001')
    system = @('Windows settings', 'Windows \u8bbe\u7f6e')
}
# What a step is called, and where to find what it installed.
$StepWords = @{
    'charsiu-desktop' = @('Charsiu Desktop', 'Charsiu Desktop')
    'selftest' = @('self-test (it has its own window)', '\u81ea\u68c0\uff08\u7ed3\u679c\u53e6\u5916\u663e\u793a\uff09')
    'chrome' = @('Google Chrome', 'Google Chrome')
    'rk3576-tools' = @('Rockchip Tools', 'Rockchip \u5de5\u5177')
    'wifi-firmware' = @('Wi-Fi and Bluetooth firmware', 'Wi-Fi \u548c\u84dd\u7259\u56fa\u4ef6')
    'driver-firmware' = @('driver firmware', '\u9a71\u52a8\u56fa\u4ef6')
    'ssh' = @('SSH', 'SSH')
}
$StepPlaces = @{
    'charsiu-desktop' = @('Charsiu Desktop (Start menu)', 'Charsiu Desktop\uff08\u5f00\u59cb\u83dc\u5355\uff09')
    'chrome' = @('Google Chrome (Start menu)', 'Google Chrome\uff08\u5f00\u59cb\u83dc\u5355\uff09')
    'rk3576-tools' = @('Rockchip Tools (Start menu)', 'Rockchip \u5de5\u5177\uff08\u5f00\u59cb\u83dc\u5355\uff09')
}
$Lang = if ((Get-Culture).Name -like 'zh*') { 1 } else { 0 }
function Say([string]$Key) { return [regex]::Unescape($Words[$Key][$Lang]) }
function Get-StepWord([string]$Name) { if ($StepWords[$Name]) { [regex]::Unescape($StepWords[$Name][$Lang]) } else { Say 'system' } }
function Get-StepPlace([string]$Name) { if ($StepPlaces[$Name]) { [regex]::Unescape($StepPlaces[$Name][$Lang]) } }

# What the window says now, from the steps' states. $UserRuns: the per-user steps are not through yet.
# A machine step that waits is not waited for; one nobody has started is, for 3 minutes, and so is
# Charsiu Desktop, which waited for Windows setup to finish.
function Get-StepView([bool]$UserRuns, [int]$Seconds) {
    $steps = @()
    foreach ($n in @($UserSteps.Keys)) { if (& $UserSteps[$n].Needs) { $steps += @{ Name = $n; State = (Get-StepState $UserKey $n).State; User = $true } } }
    foreach ($n in @(Get-MachineStepNames)) { $steps += @{ Name = $n; State = (Get-StepState $MachineKey $n).State; User = $false } }
    $running = @(@((Get-RegValue $UserKey 'Running'), (Get-RegValue $MachineKey 'Running')) | Where-Object { $_ })
    $open = @($steps | Where-Object { $running -notcontains $_.Name -and $(if ($_.User) { $UserRuns -and -not (Test-Final $_.State) } else { (-not $_.State -or ($_.State -eq 'waiting' -and $_.Name -eq 'charsiu-desktop')) -and $Seconds -lt 180 }) })
    $names = { param($l) (@($l | ForEach-Object { Get-StepWord $_ } | Select-Object -Unique)) -join (Say 'sep') }
    $net = @($steps | Where-Object { $_.State -eq 'waiting' -and $_.Name -match '-firmware$|^charsiu' } | ForEach-Object { $_.Name })
    $bad = @($steps | Where-Object { $_.State -in 'failed', 'gave-up' -and $running -notcontains $_.Name } | ForEach-Object { $_.Name })
    $over = -not $UserRuns -and $running.Count -eq 0 -and $open.Count -eq 0
    $lines = @()
    if (-not $over -and $Seconds -lt 1800) {
        if ($running.Count) { $lines += (Say 'now') -f (& $names $running) }
        if ($open.Count) { $lines += (Say 'left') -f (& $names @($open | ForEach-Object { $_.Name })) }
        $lines += (Say 'use')
        return [pscustomobject]@{ Over = $false; Head = (Say $(if ($Seconds -lt 240) { 'head' } else { 'slow' })); Lines = $lines; Failed = $bad }
    }
    $in = @($steps | Where-Object { $_.State -eq 'done' } | ForEach-Object { Get-StepPlace $_.Name } | Where-Object { $_ })
    if ($in.Count) { $lines += (Say 'installed') -f ($in -join (Say 'sep')) }
    $k = 'HKLM\SOFTWARE\Maskrom Studio\BootNext'
    if (Get-RegValue $k 'Others') {
        $own = [string](Get-RegValue $k 'Own'); $def = [string](Get-RegValue $k 'Default')
        $lines += (Say 'others') -f $(if ($def) { (Say 'byitself') -f $def } else { '' }), $(if ($own) { (Say 'thisone') -f $own } else { '' })
    }
    if ($running.Count) { $lines += (Say 'more') -f (& $names $running) }
    if ($net.Count) { $lines += (Say 'waiting') -f (& $names $net) }
    if ($bad.Count) {
        # A user's steps log where that user may write (Log).
        $logs = @($steps | Where-Object { $bad -contains $_.Name } | ForEach-Object { if ($_.User) { $UserLog } else { $MainLog } } | Select-Object -Unique)
        $lines += (Say 'failed') -f (& $names $bad), ($logs -join (Say 'sep'))
        if (@($steps | Where-Object { $_.State -eq 'failed' }).Count) { $lines += (Say 'again') }
    }
    return [pscustomobject]@{ Over = $true; Head = (Say 'done'); Lines = $lines; Failed = $bad }
}

function Start-StepWindow {
    $left = @($UserSteps.Keys | Where-Object { (& $UserSteps[$_].Needs) -and -not (Test-Final (Get-StepState $UserKey $_).State) })
    if (-not $left -and -not ((Test-CharsiuMachine) -and -not (Test-Final (Get-StepState $MachineKey 'charsiu-desktop').State))) { return }
    try {
        Start-Process -FilePath $Native.ps -ArgumentList "-NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -Phase Window -From $PID" -WindowStyle Hidden -ErrorAction Stop
    } catch { Log "window not shown: $($_.Exception.Message)" }
}

# Never in the way of the steps: its own process, and an error here only ends the window.
function Show-StepWindow {
    try {
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing
        $kind = 'System.Windows.Forms.Form'
        try {
            # A form that does not take the keyboard from what the person is typing in.
            Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition 'public class WoaQuietForm : System.Windows.Forms.Form { protected override bool ShowWithoutActivation { get { return true; } } }'
            $kind = 'WoaQuietForm'
        } catch { }
        # Drawn at the size of the screen's scaling, not stretched as a picture above 100%: before the first window.
        try { (Add-Type -Name Dpi -Namespace Woa -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();')::SetProcessDPIAware() | Out-Null } catch { }
        [System.Windows.Forms.Application]::EnableVisualStyles()
        $f = New-Object $kind
        $g = $f.CreateGraphics(); $z = $g.DpiX / 96; $g.Dispose()
        $w = [int](400 * $z); $pad = [int](14 * $z)
        $f.Text = (Say 'title')
        $f.FormBorderStyle = 'FixedSingle'; $f.MaximizeBox = $false; $f.StartPosition = 'Manual'
        $f.BackColor = [System.Drawing.SystemColors]::Window
        $f.Font = [System.Drawing.SystemFonts]::MessageBoxFont
        $head = New-Object System.Windows.Forms.Label
        $head.Font = New-Object System.Drawing.Font($f.Font, [System.Drawing.FontStyle]::Bold)
        $body = New-Object System.Windows.Forms.Label
        $bar = New-Object System.Windows.Forms.ProgressBar
        $bar.Style = 'Marquee'
        $ok = New-Object System.Windows.Forms.Button
        $ok.Text = (Say 'close'); $ok.AutoSize = $true; $ok.Visible = $false
        $ok.Add_Click({ $f.Close() })
        foreach ($l in @($head, $body)) { $l.AutoSize = $true; $l.MaximumSize = New-Object System.Drawing.Size(($w - 2 * $pad), 0); $l.Left = $pad }
        $f.Controls.AddRange(@($head, $body, $bar, $ok))
        $t0 = Get-Date
        $script:OverAt = $null
        $show = {
            $runs = [bool]($From -match '^\d+$' -and (Get-Process -Id ([int]$From) -ErrorAction SilentlyContinue))
            $v = Get-StepView $runs ([int]((Get-Date) - $t0).TotalSeconds)
            $head.Text = $v.Head
            $body.Text = $v.Lines -join "`r`n"
            $head.Top = $pad
            $body.Top = $head.Bottom + [int](8 * $z)
            $y = $body.Bottom + [int](12 * $z)
            $bar.Visible = -not $v.Over; $ok.Visible = $v.Over
            if ($v.Over) { $ok.Left = $w - $pad - $ok.Width; $ok.Top = $y; $y = $ok.Bottom }
            else { $bar.SetBounds($pad, $y, ($w - 2 * $pad), [int](6 * $z)); $y = $bar.Bottom }
            $f.ClientSize = New-Object System.Drawing.Size($w, ($y + $pad))
            $a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
            $f.Location = New-Object System.Drawing.Point(($a.Right - $f.Width - $pad), ($a.Bottom - $f.Height - $pad))
            if ($v.Over) {
                # The last word: it stays for two minutes, or until it is closed when something did not work.
                if (-not $script:OverAt) { $script:OverAt = Get-Date; Log "window: $($v.Lines.Count) lines at the end, not working: $(if ($v.Failed.Count) { $v.Failed -join ', ' } else { 'nothing' })" }
                if ($v.Failed.Count -or ((Get-Date) - $script:OverAt).TotalSeconds -lt 120) { return }
                $f.Close()
            }
        }
        & $show
        $timer = New-Object System.Windows.Forms.Timer
        $timer.Interval = 2000
        $timer.Add_Tick({ try { & $show } catch { $timer.Stop(); $f.Close() } })
        # Started hidden: Windows hides the first window of such a process, whatever it asks for.
        $f.Add_Shown({ $f.Hide(); $f.Show(); $timer.Start() })
        [System.Windows.Forms.Application]::Run($f)
    } catch { Log "window: $($_.Exception.Message)" }
    return 0
}

# ---------------------------------------------------------------------------
# Phases
# ---------------------------------------------------------------------------

# Somebody has signed in and the desktop is not up yet, or only just: the task starts 30 s after the
# sign-in, and a step that waits for the desktop would otherwise wait until the next one. Never while the
# setup pages run (their account is defaultuser0), and at most 12 minutes.
function Wait-Desktop {
    if ($From -eq 'SetupComplete') { return $false }
    if (-not (@('oobe-updates', 'charsiu-desktop') | Where-Object { (Get-StepState $MachineKey $_).State -eq 'waiting' })) { return $false }
    for ($i = 0; $i -lt 72; $i++) {
        $u = [string](Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue).UserName
        if (-not $u -or $u -like '*\defaultuser*') { return $false }
        if (Test-SetupLeftBehind) { return $true }
        Start-Sleep -Seconds 10
    }
    return $false
}

function Invoke-Machine {
    if (-not (Test-Elevated)) { Log 'the machine steps need SYSTEM or an administrator'; return 1 }
    $mutex = New-Object Threading.Mutex($false, 'Global\MaskromStudioFirstBootMachine')
    try { $got = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true }
    if (-not $got) { Log 'already running'; return 0 }
    try {
        Log "woa-firstboot $FbVersion, machine steps (WOW64: $Wow)"
        # Left by a power cut in the middle of a step.
        Remove-RegValue $MachineKey 'Running'
        Invoke-BootNext 'Arm'
        $done = Invoke-Steps $MachineSteps $MachineKey (Get-MachineStepNames)
        if (-not $done -and (Wait-Desktop)) {
            # Only what waited for the desktop: a step that failed has its next try at the next start.
            [void](Invoke-Steps $MachineSteps $MachineKey @(Get-MachineStepNames | Where-Object { $_ -in 'oobe-updates', 'autologon', 'charsiu-desktop' -and (Get-StepState $MachineKey $_).State -eq 'waiting' }))
            $done = @(Get-MachineStepNames | Where-Object { -not (Test-Final (Get-StepState $MachineKey $_).State) }).Count -eq 0
        }
        Invoke-FirmwareRestart
        # Until the restart the task stays: it finishes up at the next start.
        if (Test-RegKey $PendingKey) { $done = $false }
        $users = Test-UserStepsFinished
        if ($done -and $users) {
            Log 'every step is finished'
            Remove-Leftovers
            # Charsiu Desktop's setup, once nobody needs it.
            Remove-Item -LiteralPath $CharsiuSetup -Force -ErrorAction SilentlyContinue
        } else {
            if (-not $users) { Set-RunValue }
            [void](Register-FirstBootTask)
            Log "not finished yet (machine steps: $(if ($done) { 'finished' } else { 'some to go' }); user steps: $(if ($users) { 'finished' } else { 'some to go' })): again at the next start or sign-in"
        }
    } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
    return 0
}

function Invoke-User {
    if (Test-System) { return 0 }
    try {
        $created = $false
        $mutex = New-Object Threading.Mutex($false, 'Local\MaskromStudioFirstBootUser', [ref]$created)
        try { $got = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true }
        if (-not $got) { return 0 }
    } catch { return 0 }
    try {
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $o = Get-Owner
        if ($o -and $o.Sid -ne $sid) { return 0 }
        if ($o -and $o.State -eq 'done') { return 0 }
        # The self-test would find Wi-Fi without its firmware, and an install would be cut off.
        if (Test-RegKey $PendingKey) { Log 'waiting for the restart for the Wi-Fi and Bluetooth firmware: these steps run after it'; return 0 }
        if (-not $o) {
            try { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null; Set-Content -LiteralPath $OwnerFile -Value "$sid pending" -Encoding ascii -ErrorAction Stop } catch { Log "first-user file not written: $($_.Exception.Message)" }
        }
        Log "woa-firstboot $FbVersion, steps for $env:USERNAME"
        try { Remove-RegValue $UserKey 'Running' } catch { }
        Start-StepWindow
        $done = Invoke-Steps $UserSteps $UserKey @()
        if ($done) {
            try { Set-Content -LiteralPath $OwnerFile -Value "$sid done" -Encoding ascii -ErrorAction Stop } catch { }
            Log 'the steps for this user are finished'
        }
        # A desktop without the machine steps' task means nothing has started them.
        if (-not (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)) {
            $m = @(Get-MachineStepNames | Where-Object { -not (Test-Final (Get-StepState $MachineKey $_).State) })
            if ($m.Count -gt 0) { Log "machine steps not started yet ($($m -join ', ')): run as administrator: powershell -ExecutionPolicy Bypass -File $Self -Phase Kick" }
        }
    } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
    return 0
}

function Invoke-Kick {
    Log "woa-firstboot $FbVersion, kick"
    if (-not (Test-Elevated)) { Log 'not an administrator: the user steps only'; return (Invoke-User) }
    if (-not (Test-UserStepsFinished)) { Set-RunValue }
    $machineLeft = @(Get-MachineStepNames | Where-Object { -not (Test-Final (Get-StepState $MachineKey $_).State) })
    if ($machineLeft.Count -gt 0 -or -not (Test-UserStepsFinished)) {
        if (Register-FirstBootTask) {
            & (Join-Path $Sys 'schtasks.exe') /run /tn $TaskName 2>&1 | Out-Null
            Log "task `"$TaskName`" started"
        }
    }
    # The user steps belong to a desktop session, not to SSH or a service.
    if ((Get-Process -Id $PID).SessionId -ne 0 -and (Test-UserSignedIn)) {
        Start-Process -FilePath $Native.ps -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Self`" -Phase User -From $From" -WindowStyle Hidden
    }
    return 0
}

# Output, not a return value.
function Show-Status {
    "woa-firstboot $FbVersion (WOW64: $Wow)"
    foreach ($set in @(@{ Name = 'machine'; Steps = $MachineSteps; Root = $MachineKey }, @{ Name = 'user'; Steps = $UserSteps; Root = $UserKey })) {
        foreach ($n in @($set.Steps.Keys)) {
            $s = Get-StepState $set.Root $n
            '{0,-8} {1,-14} {2,-8} {3} {4} {5}' -f $set.Name, $n, $(if ($s.State) { $s.State } else { '-' }), $s.Attempts, $s.Time, $s.Detail
        }
    }
    "restart for the firmware: $(if (Test-RegKey $PendingKey) { 'pending' } else { 'none pending' }), done once: $(Get-RegValue $MachineKey 'FirmwareRestart')"
    "task: $([bool](Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue))  run value: $($null -ne (Get-RegValue $RunKey $RunValue))  first user: $((Get-Owner) | ForEach-Object { "$($_.Sid) $($_.State)" })"
}

if ($MyInvocation.InvocationName -ne '.') {
    switch ($Phase) {
        'Machine' { $rc = Invoke-Machine }
        'User' { $rc = Invoke-User }
        'Kick' { $rc = Invoke-Kick }
        'Window' { $rc = Show-StepWindow }
        default { Show-Status; $rc = 0 }
    }
    exit ([int]($rc | Select-Object -Last 1))
}
