# woa-firstboot.ps1 - Maskrom Studio's first-boot steps, finished at every
# start and sign-in until each one is done.
#
# Written by Maskrom Studio (src/woa/firstboot.ts explains the design). It
# lives in %WINDIR%\Setup\Scripts next to SetupComplete.cmd, whose
# ":step_<name>" sections hold what each machine step runs.
#
# Every step is checked by its end state (the sshd service and its firewall
# rule, chrome.exe, the RK3576 tools' tasks, ...), never by one "done" flag:
# a step whose end state is there is recorded as done and not run again, a
# missing one is run, and a step that fails is tried again at the next start
# or sign-in, at most 3 times, then left alone and reported. Each step's
# state is in HKLM\SOFTWARE\Maskrom Studio\FirstBoot\<step> (the per-user
# steps: HKCU\Software\Maskrom Studio\FirstBoot\<step>) with the values
# State (done, failed, gave-up, skipped, waiting), Attempts, Time, Detail.
# The log is %WINDIR%\Logs\woa-firstboot.log.
#
#   -Phase Machine  the machine steps, as SYSTEM (SetupComplete.cmd, and the
#                   scheduled task "Maskrom Studio first boot" at every start
#                   and sign-in until everything is finished)
#   -Phase User     the per-user steps (Charsiu Desktop, the self-test) for
#                   the first user who signs in, from the HKLM Run value
#                   "Maskrom Studio first boot"; needs no administrator
#   -Phase Kick     the answer file's FirstLogonCommands, or an administrator
#                   repairing a board: make sure the task and the Run value
#                   exist, start the task, and start the per-user steps when
#                   this is a desktop session. Returns at once.
#   -Phase Status   print every step's state
#
# When everything is finished the task and the Run value remove themselves.
# Nothing here restarts Windows, waits on a window or holds up the desktop:
# the machine steps run in the background with a time limit each.
#
# PowerShell 5.1, ASCII only (no BOM needed).

param(
    [ValidateSet('Machine', 'User', 'Kick', 'Status')]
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

$FbVersion = 1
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
$MaxAttempts = 3
$MainLog = Join-Path $env:WINDIR 'Logs\woa-firstboot.log'
$UserLog = Join-Path $DataDir 'woa-firstboot-user.log'
$SshRule = 'OpenSSH Server (sshd)'
$TimeTask = 'WoA RK3576 time sync'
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

# The board's Wi-Fi chip, from the driver package's record of the install.
function Get-WifiChip {
    $v = Join-Path $DataDir 'rk3576-drivers-VERSION.txt'
    $b = Select-String -LiteralPath $v -Pattern '^board=(\S+)' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($b -and $b.Matches[0].Groups[1].Value -eq 'cm5io') { return '43752' }
    return '43456'
}

# What woa-rk3576's install-firmware.ps1 (copied here from the driver package) puts into
# System32\drivers\brcm for this install: the Wi-Fi driver's three files where a bcmwl* driver
# is installed, the Bluetooth patchram where bcm4345bt is and the script fetches it (woa-rk3576
# 63d1afc and later; without it the chip runs its ROM firmware and Bluetooth LE mice and
# keyboards connect but give no input). One run of the script fetches both.
$FwScript = Join-Path $Scripts 'woa-wifi-firmware.ps1'
function Get-FirmwareFiles {
    $c = Get-WifiChip
    $repo = Join-Path $Sys 'DriverStore\FileRepository'
    $f = @()
    if (Get-ChildItem -LiteralPath $repo -Directory -Filter 'bcmwl*' -ErrorAction SilentlyContinue) {
        $f += @("brcmfmac$c-sdio.bin", "brcmfmac$c-sdio.txt", "brcmfmac$c-sdio.clm_blob")
    }
    $hcd = if ($c -eq '43752') { 'BCM4362A2.hcd' } else { 'BCM4345C5.hcd' }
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

# The machine steps of this install: SetupComplete.cmd's sections, and the steps that decide for themselves.
function Get-MachineStepNames {
    $sec = Get-MachineSections
    return @($MachineSteps.Keys | Where-Object { $sec -contains $_ -or $MachineSteps[$_].Always })
}

function Test-UserSignedIn { return [bool](Get-CimInstance Win32_Process -Filter "Name='explorer.exe'" -ErrorAction SilentlyContinue) }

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

$MachineSteps = [ordered]@{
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
        Needs = { (Test-Path -LiteralPath $FwScript) -and (@(Get-FirmwareFiles).Count -gt 0) }
        Ready = { try { [void][Net.Dns]::GetHostAddresses('raw.githubusercontent.com'); $null } catch { 'no network yet' } }
        Check = { Test-FirmwareFiles }
        Act = {
            $rc = Invoke-Bounded $Native.ps "-NoProfile -ExecutionPolicy Bypass -File `"$FwScript`" -Chip $(Get-WifiChip)" 300
            $script:ActOk = ($rc -eq 0)
            "install-firmware.ps1 -Chip $(Get-WifiChip) exit $rc ($(@(Get-FirmwareFiles) -join ' '); the drivers load them after the next restart of Windows)"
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
        Needs = { Test-Path (Join-Path $PF 'RK3576\setup\firstboot.cmd') }
        Check = {
            (Test-RegKey 'HKLM\SOFTWARE\RK3576') -and ($null -eq (Get-RegValue 'HKLM\SOFTWARE\RK3576' 'FirstBootPending')) -and
                [bool](Get-ScheduledTask -TaskPath '\RK3576\' -ErrorAction SilentlyContinue)
        }
    }
    'browser-gpu' = @{
        Timeout = 300
        # The section deletes the script once it ran without an error.
        Check = { -not (Test-Path (Join-Path $Scripts 'rk3576-browser-gpu.ps1')) }
    }
    'desktop-tools' = @{
        Timeout = 120
        Needs = { Test-Path (Join-Path $Scripts 'woa-desktop-tools.ps1') }
        Check = { [bool](Get-ChildItem -LiteralPath (Join-Path $env:PUBLIC 'Desktop') -Directory -Filter 'RK3576*' -ErrorAction SilentlyContinue) }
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
        Needs = { (Test-Path (Join-Path $Scripts 'woa-charsiu.ps1')) -and (Test-Path (Join-Path $DataDir 'charsiu-desktop-setup.exe')) }
        Check = { Test-UninstallEntry 'Charsiu' }
        Act = {
            $rc = Invoke-Bounded $Native.ps "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $Scripts 'woa-charsiu.ps1')`"" 900
            $script:ActOk = ($rc -eq 0)
            "woa-charsiu.ps1 exit $rc"
        }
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
        if ($s.Attempts -ge $MaxAttempts) { Set-StepState $Root $name 'gave-up' $s.Attempts "after $MaxAttempts attempts: $($s.Detail)"; continue }
        if ($st.Ready) {
            $why = & $st.Ready
            if ($why) { if ($s.State -ne 'waiting') { Set-StepState $Root $name 'waiting' $s.Attempts $why }; $allFinal = $false; continue }
        }
        $n = $s.Attempts + 1
        Log "  $name : attempt $n"
        $script:ActOk = $false
        if ($st.Act) { $detail = [string](& $st.Act | Select-Object -Last 1) } else { $detail = Invoke-CmdStep $name $st.Timeout }
        if ($hasCheck) { $ok = [bool](& $st.Check) } else { $ok = $script:ActOk }
        if ($ok) { Set-StepState $Root $name 'done' $n $detail; continue }
        if ($n -ge $MaxAttempts) { Set-StepState $Root $name 'gave-up' $n $detail } else { Set-StepState $Root $name 'failed' $n $detail; $allFinal = $false }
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
# Phases
# ---------------------------------------------------------------------------

function Invoke-Machine {
    if (-not (Test-Elevated)) { Log 'the machine steps need SYSTEM or an administrator'; return 1 }
    $mutex = New-Object Threading.Mutex($false, 'Global\MaskromStudioFirstBootMachine')
    try { $got = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true }
    if (-not $got) { Log 'already running'; return 0 }
    try {
        Log "woa-firstboot $FbVersion, machine steps (WOW64: $Wow)"
        $done = Invoke-Steps $MachineSteps $MachineKey (Get-MachineStepNames)
        $users = Test-UserStepsFinished
        if ($done -and $users) {
            Log 'every step is finished'
            Remove-Leftovers
            # The user steps' installer copy, once nobody needs it.
            Remove-Item -LiteralPath (Join-Path $DataDir 'charsiu-desktop-setup.exe') -Force -ErrorAction SilentlyContinue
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
        if (-not $o) {
            try { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null; Set-Content -LiteralPath $OwnerFile -Value "$sid pending" -Encoding ascii -ErrorAction Stop } catch { Log "first-user file not written: $($_.Exception.Message)" }
        }
        Log "woa-firstboot $FbVersion, steps for $env:USERNAME"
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
    "task: $([bool](Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue))  run value: $($null -ne (Get-RegValue $RunKey $RunValue))  first user: $((Get-Owner) | ForEach-Object { "$($_.Sid) $($_.State)" })"
}

if ($MyInvocation.InvocationName -ne '.') {
    switch ($Phase) {
        'Machine' { $rc = Invoke-Machine }
        'User' { $rc = Invoke-User }
        'Kick' { $rc = Invoke-Kick }
        default { Show-Status; $rc = 0 }
    }
    exit ([int]($rc | Select-Object -Last 1))
}
