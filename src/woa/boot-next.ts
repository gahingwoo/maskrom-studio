// A board with a second Windows (on its eMMC, say, when the new one goes onto
// the NVMe drive) starts the new one through every restart of its first setup.
//
// The firmware (edk2-rk3576, edk2-rk3588: DefaultBoot.c) remembers the default
// system in a variable no operating system can change, and puts it first in
// BootOrder at every start; the old Windows moves its own entry up as well when
// it runs. So neither displayorder nor a position in the list keeps the new
// Windows first. BootNext does: it goes before the default, and the firmware
// shows no list then (OsPicker.c). It holds for one start, so it is set again
// in every start of the new Windows until the first setup is done:
//
//   - WinPE sets it at the end of the install (stage-scripts.ts, step 5b) with a small program,
//     woa-next.exe (next-start/): WinPE has no PowerShell, and bcdedit does not do it there;
//   - the answer file's specialize pass runs woa-bootnext.ps1 -Phase Arm, before
//     the first restart Windows does by itself. It sets BootNext, registers the
//     startup task and leaves a process that looks at it every few seconds: Windows
//     writes its boot entry anew while it runs, under another number;
//   - the task does the same at every later start, and woa-firstboot.ps1 asks for
//     it too, also right before the restart it does itself.
//
// Once the setup and the first-boot steps are through, BootNext and the task are
// taken away: the board starts what its user has as the default, and the last
// window (woa-firstboot.ps1) says which one that is and how to choose the other.
//
// Whether there is another Windows does not rest on the firmware's entries: at its first start the new Windows takes
// the other one's entry for its own, and until the next start that one has none. WinPE saw the other Windows and
// leaves a note with the new one (TWO_WINDOWS_FILE).
//
// With one Windows on the board there is no note, no entry and no other boot files, and the script does nothing.

import { NEXT_START_EXE } from './next-start/next-start-exe';

/** The program for WinPE, on the staging volume. */
export const NEXT_START_FILE = 'woa-next.exe';
export const nextStartExe = (): Uint8Array => Uint8Array.from(atob(NEXT_START_EXE), (c) => c.charCodeAt(0));

export const BOOTNEXT_FILE = 'woa-bootnext.ps1';
/** In the new Windows' ProgramData\Maskrom Studio when WinPE saw another Windows, with what woa-next.exe answered. */
export const TWO_WINDOWS_FILE = 'two-windows.txt';
export const BOOTNEXT_TASK = 'Maskrom Studio next start';
export const BOOTNEXT_KEY = 'HKLM\\SOFTWARE\\Maskrom Studio\\BootNext';

/** The answer file's specialize pass: before the first restart of Windows' setup. */
export function bootNextCommand(): string {
  return `powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\\Windows\\Setup\\Scripts\\${BOOTNEXT_FILE} -Phase Arm`;
}

export function bootNextScript(): string {
  return String.raw`# Written by Maskrom Studio (src/woa/boot-next.ts explains it). Keeps this Windows the
# next one the board starts until its first setup is done, on a board with another
# Windows. PowerShell 5.1, ASCII only. Log: %WINDIR%\Logs\woa-bootnext.log.
#   -Phase Arm    set BootNext, register the startup task, go on watching in the background
#   -Phase Watch  look at BootNext every few seconds until the setup is done
#   -Phase Once   set BootNext for one restart
#   -Phase Status print what the firmware has
param([ValidateSet('Arm', 'Watch', 'Once', 'Status')][string]$Phase = 'Status')
$ErrorActionPreference = 'Stop'
$Sys = if ($env:PROCESSOR_ARCHITEW6432) { Join-Path $env:WINDIR 'Sysnative' } else { Join-Path $env:WINDIR 'System32' }
$LogFile = Join-Path $env:WINDIR 'Logs\woa-bootnext.log'
$TaskName = '${BOOTNEXT_TASK}'
$Key = 'SOFTWARE\Maskrom Studio\BootNext'
$FirstBoot = 'SOFTWARE\Maskrom Studio\FirstBoot'
$DataDir = Join-Path $env:ProgramData 'Maskrom Studio'
function Log($m) { try { Add-Content -LiteralPath $LogFile -Value "$(Get-Date -Format s) [$Phase] $m" -Encoding ascii } catch { } }
$Hklm = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
function Get-Value([string]$Path, [string]$Name) {
    $k = $Hklm.OpenSubKey($Path)
    if (-not $k) { return $null }
    try { return $k.GetValue($Name) } finally { $k.Close() }
}
function Set-Value([string]$Name, $Value) { $k = $Hklm.CreateSubKey($Key); try { $k.SetValue($Name, $Value) } finally { $k.Close() } }

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class WoaVars {
  const string Global = "{8BE4DF61-93CA-11D2-AA0D-00E098032B8C}";
  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct TP { public uint Count; public long Luid; public uint Attr; }
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool LookupPrivilegeValueW(string sys, string name, out long luid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool AdjustTokenPrivileges(IntPtr token, bool off, ref TP tp, uint len, IntPtr a, IntPtr b);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern uint GetFirmwareEnvironmentVariableW(string name, string guid, byte[] data, uint size);
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetFirmwareEnvironmentVariableExW(string name, string guid, byte[] data, uint size, uint attr);
  public static void Privilege() {
    IntPtr t; TP tp = new TP(); tp.Count = 1; tp.Attr = 2;
    if (!OpenProcessToken(GetCurrentProcess(), 0x28, out t)) throw new Win32Exception();
    try {
      if (!LookupPrivilegeValueW(null, "SeSystemEnvironmentPrivilege", out tp.Luid)) throw new Win32Exception();
      if (!AdjustTokenPrivileges(t, false, ref tp, 0, IntPtr.Zero, IntPtr.Zero) || Marshal.GetLastWin32Error() != 0) throw new Win32Exception();
    } finally { CloseHandle(t); }
  }
  public static byte[] Get(string name) {
    byte[] b = new byte[4096];
    uint n = GetFirmwareEnvironmentVariableW(name, Global, b, (uint)b.Length);
    if (n == 0) return null;
    Array.Resize(ref b, (int)n);
    return b;
  }
  [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateFileW(string name, uint access, uint share, IntPtr sec, uint how, uint flags, IntPtr t);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool DeviceIoControl(IntPtr h, uint code, IntPtr a, uint b, byte[] data, uint size, out uint n, IntPtr o);
  // The partitions of the GPT disks that are here (IOCTL_DISK_GET_DRIVE_LAYOUT_EX), one in a line:
  // id, type, disk, number, first sector, sectors.
  public static string Partitions() {
    string all = "";
    for (int d = 0; d < 32; d++) {
      IntPtr h = CreateFileW("\\\\.\\PhysicalDrive" + d, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
      if (h == new IntPtr(-1)) continue;
      byte[] b = new byte[48 + 144 * 256], g = new byte[24]; uint n; long sector = 512;
      if (DeviceIoControl(h, 0x70000, IntPtr.Zero, 0, g, 24, out n, IntPtr.Zero) && BitConverter.ToUInt32(g, 20) != 0) sector = BitConverter.ToUInt32(g, 20);
      if (DeviceIoControl(h, 0x70050, IntPtr.Zero, 0, b, (uint)b.Length, out n, IntPtr.Zero) && BitConverter.ToUInt32(b, 0) == 1) {
        for (int i = 0; i < Math.Min(256, (int)BitConverter.ToUInt32(b, 4)); i++) {
          int at = 48 + 144 * i; byte[] type = new byte[16], id = new byte[16];
          Array.Copy(b, at + 32, type, 0, 16); Array.Copy(b, at + 48, id, 0, 16);
          all += new Guid(id) + " " + new Guid(type) + " " + d + " " + BitConverter.ToUInt32(b, at + 24) + " " + BitConverter.ToInt64(b, at + 8) / sector + " " + BitConverter.ToInt64(b, at + 16) / sector + "\n";
        }
      }
      CloseHandle(h);
    }
    return all;
  }
  // Is there a Windows boot manager on this partition? It needs no letter; false when the disk does not answer.
  public static bool HasWindows(int disk, int partition) {
    IntPtr h = CreateFileW("\\\\?\\GLOBALROOT\\Device\\Harddisk" + disk + "\\Partition" + partition + "\\EFI\\Microsoft\\Boot\\bootmgfw.efi", 0x80, 7, IntPtr.Zero, 3, 0, IntPtr.Zero);
    if (h == new IntPtr(-1)) return false;
    CloseHandle(h);
    return true;
  }
  // No variable of this name (ERROR_ENVVAR_NOT_FOUND), as against one that cannot be read.
  public static bool Free(string name) { byte[] b = new byte[4096]; return GetFirmwareEnvironmentVariableW(name, Global, b, 4096) == 0 && Marshal.GetLastWin32Error() == 203; }
  // Non-volatile, for boot and runtime; null deletes it.
  public static void Set(string name, byte[] data) {
    if (!SetFirmwareEnvironmentVariableExW(name, Global, data, data == null ? 0 : (uint)data.Length, 7)) throw new Win32Exception();
  }
}
'@

# Boot#### as an object: which partition (GUID) and file it starts, or $null. Tagged: with Windows' tag for {bootmgr}.
# Foreign: with a tag for anything else, an object this Windows' BCD does not have (0xc0000098 at the start).
function Read-Entry([int]$Number) {
    $b = [WoaVars]::Get(('Boot{0:X4}' -f $Number))
    if (-not $b -or $b.Length -lt 8) { return $null }
    $e = [pscustomobject]@{ Number = $Number; Active = [bool]($b[0] -band 1); Name = ''; Partition = ''; File = ''; Tagged = $false; Foreign = $false; Plain = $null }
    $at = 6
    while ($at + 1 -lt $b.Length -and ($b[$at] -or $b[$at + 1])) { $e.Name += [char][BitConverter]::ToUInt16($b, $at); $at += 2 }
    $at += 2
    $end = $at + [BitConverter]::ToUInt16($b, 4)
    if ($end -gt $b.Length) { return $e }
    while ($at + 4 -le $end) {
        $len = [BitConverter]::ToUInt16($b, $at + 2)
        if ($len -lt 4 -or $at + $len -gt $end -or $b[$at] -eq 0x7f) { break }
        if ($b[$at] -eq 4 -and $b[$at + 1] -eq 1 -and $len -ge 42 -and $b[$at + 41] -eq 2) { $e.Partition = (New-Object Guid (, [byte[]]$b[($at + 24)..($at + 39)])).ToString() }
        if ($b[$at] -eq 4 -and $b[$at + 1] -eq 4) { $e.File += [Text.Encoding]::Unicode.GetString($b, $at + 4, $len - 4).TrimEnd([char]0) }
        $at += $len
    }
    if ($end + 8 -le $b.Length -and [Text.Encoding]::ASCII.GetString($b, $end, 7) -eq 'WINDOWS') {
        $e.Tagged = [Text.Encoding]::Unicode.GetString($b, $end + 20, [Math]::Max(0, [Math]::Min(96, $b.Length - $end - 20))) -eq 'BCDOBJECT={9dea862c-5cdd-4e70-acc1-f32b344d4795}'
        $e.Foreign = -not $e.Tagged
        # The entry as it is without that tag.
        $e.Plain = [byte[]]$b[0..($end - 1)]
    }
    return $e
}

# The partitions of the disks that are here, read once in each look.
$EspType = 'c12a7328-f81f-11d2-ba4b-00a0c93ec93b'
function Get-Parts {
    if ($null -eq $script:Parts) {
        $script:Parts = @([WoaVars]::Partitions() -split '\n' | Where-Object { $_ } | ForEach-Object {
            $f = $_ -split ' '
            [pscustomobject]@{ Id = $f[0]; Type = $f[1]; Disk = [int]$f[2]; Number = [uint32]$f[3]; Start = [uint64]$f[4]; Size = [uint64]$f[5] }
        })
    }
    return $script:Parts
}
# An entry stays when its partition is gone, an earlier install on the same drive, say: that is no other Windows.
# When no disk can be asked, every entry counts.
function Test-Here([string]$Partition) { $p = @(Get-Parts); return ($p.Count -eq 0 -or @($p | Where-Object { $_.Id -eq $Partition }).Count -gt 0) }

function Read-Order {
    $b = [WoaVars]::Get('BootOrder')
    if (-not $b) { return @() }
    return @(for ($i = 0; $i + 1 -lt $b.Length; $i += 2) { [int][BitConverter]::ToUInt16($b, $i) })
}

# What the install in WinPE left (stage-scripts.ts, step 5b), only on a board with another Windows: the answer of
# woa-next.exe, with the id of this Windows' EFI partition as its 16 bytes.
$NoteFile = Join-Path $DataDir '${TWO_WINDOWS_FILE}'
function Get-NotedPartition {
    if (-not (Test-Path -LiteralPath $NoteFile)) { return '' }
    $m = Select-String -LiteralPath $NoteFile -Pattern '\bid ([0-9A-F]{32})\b' | Select-Object -First 1
    if (-not $m) { return '' }
    $h = $m.Matches[0].Groups[1].Value
    return (New-Object Guid (, [byte[]]@(for ($i = 0; $i -lt 32; $i += 2) { [Convert]::ToByte($h.Substring($i, 2), 16) }))).ToString()
}

# The EFI partition of this Windows: what WinPE noted; else that of the entry the firmware started, for as long as
# Windows has not written that one anew; else the one on the disk C: is on. The first two are kept.
function Get-OwnPartition {
    $known = [string](Get-Value $Key 'Partition')
    if ($known) { return $known }
    $p = Get-NotedPartition
    if (-not $p) {
        $c = [WoaVars]::Get('BootCurrent')
        if ($c) { $e = Read-Entry ([BitConverter]::ToUInt16($c, 0)); if ($e -and $e.File -like '*\bootmgfw.efi') { $p = $e.Partition } }
    }
    if ($p) { Set-Value 'Partition' $p; return $p }
    $n = (Get-Partition -DriveLetter $env:SystemDrive[0]).DiskNumber
    $p = [string](Get-Partition -DiskNumber $n | Where-Object { $_.GptType -eq "{$EspType}" } | Select-Object -First 1).Guid
    return $p.Trim('{}').ToLowerInvariant()
}

# What the firmware has: the entry to start this Windows with, and the entries of other Windows. Of several
# entries for this one the firmware keeps the first that Windows wrote itself, else the first (WbpMerge).
function Get-Systems {
    $script:Parts = $null
    $own = Get-OwnPartition
    if (-not $own) { throw 'the partition this Windows starts from is not known' }
    $win = @(Read-Order | ForEach-Object { Read-Entry $_ } | Where-Object { $_ -and $_.Partition -and $_.File -like '*\EFI\Microsoft\Boot\bootmgfw.efi' })
    $mine = @($win | Where-Object { $_.Partition -eq $own })
    # Left by the install of Maskrom Studio 0.5.3: only entries of this Windows' own partition, never another one's.
    foreach ($e in @($mine | Where-Object { $_.Foreign })) {
        [WoaVars]::Set(('Boot{0:X4}' -f $e.Number), $e.Plain)
        $e.Foreign = $false
        Log ('Boot{0:X4} "{1}" named an object that is not in this BCD: written without it' -f $e.Number, $e.Name)
    }
    $mine = @($mine | Where-Object { $_.Active })
    $pick = @($mine | Where-Object { $_.Tagged }) + $mine | Select-Object -First 1
    return [pscustomobject]@{ Partition = $own; Own = $pick; Others = @($win | Where-Object { $_.Partition -ne $own -and $_.Active -and (Test-Here $_.Partition) }) }
}

# Is there another Windows on the board? Not a question for the firmware's entries alone: the entry of the other one
# has the same tag as this one's ({bootmgr} is one number in every Windows), so this Windows takes it for its own at
# its first start and writes it anew, and until the next start the other one has none (TaishanPi 4M, 2026-12-31).
# WinPE saw the other Windows itself; its boot manager can be seen on the disk, too. Once yes, it stays yes.
function Get-Two($s) {
    $w = [string](Get-Value $Key 'Two')
    if ($w) { return $w }
    if (Test-Path -LiteralPath $NoteFile) { $w = 'the install saw it' }
    elseif ($s.Others.Count) { $w = 'the firmware has an entry for it' }
    else {
        $e = @(Get-Parts | Where-Object { $_.Type -eq $EspType -and $_.Id -ne $s.Partition -and [WoaVars]::HasWindows($_.Disk, $_.Number) }) | Select-Object -First 1
        if ($e) { $w = "its boot files are on disk $($e.Disk)" }
    }
    if ($w) { Set-Value 'Two' $w }
    return $w
}

# An entry for this Windows when the firmware has none (any more): as woa-next.exe writes it, last in the order.
function New-Entry([string]$Partition) {
    $p = Get-Parts | Where-Object { $_.Id -eq $Partition } | Select-Object -First 1
    if (-not $p) { throw 'the firmware has no entry for this Windows, and its EFI partition is not found' }
    $order = @(Read-Order)
    for ($n = 0; $n -lt 0x1000; $n++) { if ($order -notcontains $n -and [WoaVars]::Free(('Boot{0:X4}' -f $n))) { break } }
    if ($n -eq 0x1000) { throw 'the firmware has no free entry' }
    $u = [Text.Encoding]::Unicode
    $file = $u.GetBytes('\EFI\Microsoft\Boot\bootmgfw.efi' + [char]0)
    $dp = [byte[]](4, 1, 42, 0) + [BitConverter]::GetBytes([uint32]$p.Number) + [BitConverter]::GetBytes([uint64]$p.Start) + [BitConverter]::GetBytes([uint64]$p.Size) + ([guid]$p.Id).ToByteArray() + [byte[]](2, 2) +
        [byte[]](4, 4) + [BitConverter]::GetBytes([uint16]($file.Length + 4)) + $file + [byte[]](0x7f, 0xff, 4, 0)
    [WoaVars]::Set(('Boot{0:X4}' -f $n), [byte[]]([BitConverter]::GetBytes([uint32]1) + [BitConverter]::GetBytes([uint16]$dp.Length) + $u.GetBytes('Windows Boot Manager' + [char]0) + $dp))
    [WoaVars]::Set('BootOrder', [byte[]]@($order + $n | ForEach-Object { [BitConverter]::GetBytes([uint16]$_) }))
    Log ('Boot{0:X4} made for this Windows: the firmware had no entry for it' -f $n)
}

function Get-Names($list) { return $(if (@($list).Count) { (@($list) | ForEach-Object { 'Boot{0:X4} "{1}"' -f $_.Number, $_.Name }) -join ', ' } else { 'none' }) }

# BootNext on this Windows, when there is another one; false when there is none.
function Set-Next {
    $s = Get-Systems
    $two = Get-Two $s
    if (-not $two) {
        Log "nothing to do: no other Windows on this board (no note of the install, no entry, no boot files on another EFI partition); this one is on $($s.Partition)"
        return $false
    }
    if (-not $s.Own) { New-Entry $s.Partition; $s = Get-Systems }
    if (-not $s.Own) { throw 'the entry made for this Windows is not there' }
    $now = [WoaVars]::Get('BootNext')
    if (-not $now -or [BitConverter]::ToUInt16($now, 0) -ne $s.Own.Number) {
        [WoaVars]::Set('BootNext', [BitConverter]::GetBytes([uint16]$s.Own.Number))
        Log ('the next start is Boot{0:X4} "{1}"; another Windows is on this board: {2}; entries of others: {3}' -f $s.Own.Number, $s.Own.Name, $two, (Get-Names $s.Others))
        $script:Told = $true
    }
    return $true
}

# For the last window: the names in the firmware's list, and which Windows the board starts by itself.
# Our firmware names them by their drive and remembers the default in a variable Windows cannot read: with one other
# Windows and nothing else to start it is that one. With Armbian there, too, or without an entry of the other Windows,
# the window names no default.
function Save-Names {
    $s = Get-Systems
    $other = @($s.Others | ForEach-Object { $_.Name } | Select-Object -Unique)
    $kind = ' \((eMMC|NVMe|SD|USB)\)$'
    $own = if ($s.Own) { $s.Own.Name } else { '' }
    if ($own -notmatch $kind) {
        $own = ''
        try { if ((Get-Disk -Number (Get-Partition -DriveLetter $env:SystemDrive[0]).DiskNumber).BusType -eq 'NVMe') { $own = "Windows $(if ([Environment]::OSVersion.Version.Build -ge 22000) { 11 } else { 10 }) (NVMe)" } } catch { }
    }
    $def = ''
    if ($other.Count -eq 1 -and $other[0] -match $kind -and $other[0] -ne $own) {
        $else = @(Read-Order | ForEach-Object { Read-Entry $_ } | Where-Object { $_ -and $_.Active -and ($_.Name -match 'Armbian' -or ($_.Partition -and $_.File -notlike '*\EFI\Microsoft\Boot\bootmgfw.efi' -and (Test-Here $_.Partition))) })
        if ($else.Count -eq 0) { $def = $other[0] }
    }
    # Seen earlier in this setup, and gone since: what was kept then stays.
    if (-not $other.Count -and [string](Get-Value $Key 'Others') -notin '', 'not named') { return }
    # No entry of the other one right now (Get-Two): the window says that there is one, and names none.
    Set-Value 'Others' $(if ($other.Count) { $other -join ', ' } elseif (Get-Two $s) { 'not named' } else { '' })
    Set-Value 'Own' $own
    Set-Value 'Default' $def
}

function Test-SetupRunning {
    foreach ($v in 'SystemSetupInProgress', 'OOBEInProgress') { if ((Get-Value 'SYSTEM\Setup' $v) -eq 1) { return $true } }
    return $false
}

# The first setup is behind us: Windows setup is over, somebody has a desktop, and woa-firstboot.ps1 is through
# or only waits for a network. A restart it does itself later asks for BootNext by itself (-Phase Once).
$script:Quiet = $null
function Test-Finished {
    if (Test-SetupRunning) { $script:Quiet = $null; return $false }
    $up = $false
    foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='explorer.exe'")) {
        $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner
        if ($o.User -and $o.User -notlike 'defaultuser*') { $up = $true }
    }
    $busy = -not $up
    if ($Hklm.OpenSubKey('SOFTWARE\Maskrom Studio\FirmwareRestartPending')) { $busy = $true }
    if (Get-Value $FirstBoot 'Running') { $busy = $true }
    if ($busy) { $script:Quiet = $null; return $false }
    if (-not $script:Quiet) { $script:Quiet = Get-Date }
    # Both of its starters are gone: every step is finished. Else the first user's steps are, or 15 quiet minutes.
    $quiet = ((Get-Date) - $script:Quiet).TotalSeconds
    $task = Test-FirstBootTask
    $f = Join-Path $DataDir 'firstboot-user.txt'
    $user = (Test-Path -LiteralPath $f) -and ((Get-Content -LiteralPath $f -TotalCount 1) -match ' done$')
    return (($user -or -not $task) -and $quiet -ge 60) -or $quiet -ge 900
}

# In functions of their own: with 'Stop', Windows PowerShell ends at the first line a program writes to stderr.
function Test-FirstBootTask { $ErrorActionPreference = 'Continue'; & (Join-Path $Sys 'schtasks.exe') /query /tn 'Maskrom Studio first boot' >$null 2>$null; return ($LASTEXITCODE -eq 0) }
function Remove-Task { $ErrorActionPreference = 'Continue'; & (Join-Path $Sys 'schtasks.exe') /delete /f /tn $TaskName >$null 2>$null }

function Stop-Watching([string]$Why) {
    $s = Get-Systems
    $now = [WoaVars]::Get('BootNext')
    # Only what this script set: somebody may have asked for another system since.
    if ($now -and $s.Own -and [BitConverter]::ToUInt16($now, 0) -eq $s.Own.Number) { [WoaVars]::Set('BootNext', $null) }
    Set-Value 'Finished' (Get-Date -Format s)
    Log "$Why the board starts its default system again"
}

$PowerShell = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
$Self = Join-Path (Join-Path $env:WINDIR 'Setup\Scripts') '${BOOTNEXT_FILE}'
$WatchArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $Self -Phase Watch"
try {
    [WoaVars]::Privilege()
    if ($Phase -eq 'Status') {
        $s = Get-Systems; $s | Format-List; "another Windows: $(Get-Two $s)"
        'BootOrder ' + ((Read-Order | ForEach-Object { '{0:X4}' -f $_ }) -join ' ')
        $n = [WoaVars]::Get('BootNext'); 'BootNext ' + $(if ($n) { '{0:X4}' -f [BitConverter]::ToUInt16($n, 0) } else { 'not set' })
    } elseif ($Phase -eq 'Once') {
        [void](Set-Next)
    } elseif (Get-Value $Key 'Finished') {
        Log 'nothing to do: the first setup was done before'
        Remove-Task
    } elseif ($Phase -eq 'Arm') {
        $script:Told = $false
        if (Set-Next) {
            if (-not $script:Told) { Log 'the next start is this Windows already' }
            $ErrorActionPreference = 'Continue'
            $out = & (Join-Path $Sys 'schtasks.exe') /create /f /tn $TaskName /sc onstart /ru SYSTEM /rl highest /tr "$PowerShell $WatchArgs" 2>&1
            if ($LASTEXITCODE -ne 0) { Log "task not registered: $out" }
            Start-Process -FilePath $PowerShell -ArgumentList $WatchArgs -WindowStyle Hidden
        }
    } else {
        $mutex = New-Object Threading.Mutex($false, 'Global\MaskromStudioBootNext')
        try { $got = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true }
        if ($got) {
            Log 'watching'
            $named = $false; $wrong = 0
            while ($true) {
                try {
                    if (-not (Set-Next)) { Stop-Watching 'no other Windows is left:'; break }
                    if (-not $named -and -not (Test-SetupRunning)) { Save-Names; $named = $true }
                    if (Test-Finished) { Save-Names; Stop-Watching 'the first setup is done:'; break }
                    $wrong = 0
                } catch {
                    if ($wrong++ -eq 0) { Log "$($_.Exception.Message)" }
                    if ($wrong -ge 300) { Log 'given up until the next start'; break }
                }
                Start-Sleep -Seconds 2
            }
            if (Get-Value $Key 'Finished') { Remove-Task }
        }
    }
} catch { Log "$($_.Exception.Message)" }
exit 0
`;
}
