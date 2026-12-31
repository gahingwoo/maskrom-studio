# CI only (.github/workflows/stage-windows.yml): the staged install of a board, woa-stage.cmd as it is, on a virtual
# disk of a Windows runner, cut off at one step after the other. After each cut the question is the firmware's: what
# is there to start? It must be WinPE, which starts the install again, or a finished Windows.
# WinPE's X: is a folder here, wmic and wpeutil are small stand-ins, and Ctrl+C is a killed process.
# On the x64 runner there is no wmic, as in a WinPE of 24H2.
$ErrorActionPreference = 'Stop'
$Bytes = 34GB
$Vhd = 'C:\stage\emmc.vhdx'
New-Item -ItemType Directory -Force C:\stage, C:\x\woa-stage, C:\stub | Out-Null
$env:PATH = "C:\stub;$env:PATH"
Set-Content -Encoding ascii C:\stub\wpeutil.cmd '@echo wpeutil %* >> C:\stage\wpeutil.txt'
Set-Content -Encoding ascii C:\stub\wmic.cmd "@echo off`r`nset ASK=%*`r`npowershell -NoProfile -ExecutionPolicy Bypass -File C:\stub\wmic.ps1"
Set-Content -Encoding ascii C:\stub\wmic.ps1 @'
$a = $env:ASK
if ($a -notmatch '^(diskdrive|partition)\s+(?:where\s+"([^"]*)"\s+)?get\s+([\w,]+)\s+/value') { exit 1 }
$class = @{ diskdrive = 'Win32_DiskDrive'; partition = 'Win32_DiskPartition' }[$matches[1]]
$f = $matches[2]; $names = $matches[3] -split ','
$got = if ($f) { Get-CimInstance $class -Filter $f } else { Get-CimInstance $class }
foreach ($o in $got) { foreach ($n in $names) { "$n=$($o.$n)" } }
'@
if ($env:PROCESSOR_ARCHITECTURE -ne 'ARM64') { Remove-Item C:\stub\wmic.* }
subst X: C:\x
if (-not (Test-Path X:\woa-stage)) { throw 'no X:' }

function Disk { (Get-DiskImage -ImagePath $Vhd | Get-Disk).Number }
function Volumes { Get-Partition -DiskNumber (Disk) | ForEach-Object { $v = $_ | Get-Volume -ErrorAction SilentlyContinue; [pscustomobject]@{ Partition = $_; Path = $v.Path; Label = $v.FileSystemLabel; Fat = "$($v.FileSystem)" -like 'FAT*'; Esp = "$($_.GptType)" -match 'c12a7328' } } }
function Has($volume, [string]$file) { [bool]$volume -and [IO.File]::Exists("$($volume.Path)$file") }
# Letters for the staging volumes, as WinPE gives them; none for the others, as after a start.
function Letters {
  foreach ($v in Volumes) {
    $want = @{ WINPE = 'P'; WOASTAGE = 'Q' }[[string]$v.Label]
    $now = "$($v.Partition.DriveLetter)".Trim([char]0)
    if ($now -and $now -ne $want) { $v.Partition | Remove-PartitionAccessPath -AccessPath "${now}:\" }
    if ($want -and $now -ne $want) { $v.Partition | Set-Partition -NewDriveLetter $want }
  }
}
# The power goes and comes back. What the killed script had open is let go first.
function FreeLetters {
  # Taken away by diskpart itself: a disk that goes with them keeps them reserved, which a WinPE that starts anew does not know.
  foreach ($l in 'S', 'W', 'P', 'Q', 'T') { if (Test-Path "${l}:\") { Set-Content -Encoding ascii C:\stage\free.txt "select volume $l", "remove letter=$l"; C:\Windows\System32\diskpart.exe /s C:\stage\free.txt | Out-Null } }
}
function PowerCut {
  FreeLetters
  foreach ($h in 'WOASYS', 'WOAOFF', 'WOATRIMSW', 'WOATRIMSYS', 'WOATRIMDEF', 'WOATRIMCLS', 'RKTOOLSOFF', 'WOANVDB') { cmd /c "reg unload HKLM\$h >nul 2>&1" }
  Dismount-DiskImage -ImagePath $Vhd | Out-Null
  Start-Sleep 2
  Mount-DiskImage -ImagePath $Vhd | Out-Null
  Start-Sleep 5
  Letters
}
# edk2-rk3576 and edk2-rk3588 (WindowsBoot.c): an ESP with bootmgfw.efi first, then the first FAT volume with the
# removable loader. Both answers when a firmware that knows only the second rule could see another.
function Starts {
  # FAT alone: the firmware reads no NTFS, where the boot files are made before they go onto the ESP.
  $all = @(Volumes | Where-Object Fat)
  $windows = @($all | Where-Object { $_.Esp -and (Has $_ 'EFI\Microsoft\Boot\bootmgfw.efi') })
  $loaders = @($all | Where-Object { Has $_ 'EFI\Boot\bootaa64.efi' } | ForEach-Object { if ($_.Label -eq 'WINPE') { 'winpe' } else { 'windows' } })
  [pscustomobject]@{ First = $(if ($windows.Count) { 'windows' } elseif ($loaders.Count) { $loaders[0] } else { 'nothing' }); Loaders = ($loaders -join ',') }
}
# Who has a file open, asked of Windows (Restart Manager).
Add-Type -TypeDefinition @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Holders {
  [StructLayout(LayoutKind.Sequential)] struct UP { public int Id; public System.Runtime.InteropServices.ComTypes.FILETIME Start; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct PI { public UP P; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service; public int Type; public uint Status; public uint Session; public bool Restartable; }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint h, int f, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint h, uint n, string[] files, uint a, IntPtr b, uint c, IntPtr d);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint h, out uint need, ref uint n, [In, Out] PI[] list, ref uint why);
  public static int[] Of(string file) {
    uint h; var ids = new List<int>(); if (RmStartSession(out h, 0, new StringBuilder(64)) != 0) return ids.ToArray();
    try { RmRegisterResources(h, 1, new[] { file }, 0, IntPtr.Zero, 0, IntPtr.Zero); var l = new PI[32]; uint need, n = 32, why = 0; if (RmGetList(h, out need, ref n, l, ref why) == 0) for (int i = 0; i < n; i++) ids.Add(l[i].P.Id); } finally { RmEndSession(h); }
    return ids.ToArray();
  }
}
"@
$Written = 'C:\stage\screen.txt', 'C:\x\woa-stage\woa-stage.log'
function Held([string]$file) { if (-not (Test-Path $file)) { return $false }; try { [IO.File]::Open($file, 'Open', 'ReadWrite', 'None').Close(); $false } catch { $true } }
# A program that the killed script was just starting outlives its tree, and has what the next run writes still open: the
# next run could then neither remove nor write it, and read the log of the run before. So: those that hold it, by name.
function Kill-Tree($p) { cmd /c "taskkill /f /t /pid $($p.Id) >nul 2>&1"; Get-Process dism, dismhost, diskpart, xcopy, robocopy, reg, bcdboot, bcdedit -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep 1
    $held = @($Written | Where-Object { Held $_ })
    if (-not $held) { return }
    foreach ($id in @($held | ForEach-Object { [Holders]::Of($_) } | Select-Object -Unique | Where-Object { $_ -ne $PID })) {
      Get-CimInstance Win32_Process -Filter "ProcessId=$id" | ForEach-Object { Write-Host "    outlived the cut, with a file of the install open: $($_.Name) $id, $($_.CommandLine)" }
      Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
    }
  }
  throw "still held a minute after the cut: $held"
}
# Runs the launcher as startnet.cmd does; stops everything as soon as the log has $At. Nothing: to the end.
function Install([string]$At) {
  Remove-Item C:\x\woa-stage\*, C:\stage\wpeutil.txt -Force -ErrorAction SilentlyContinue
  # Else what is looked for could be found in the run before.
  if ((Test-Path C:\x\woa-stage\woa-stage.log) -or (Held C:\stage\screen.txt)) { throw "left from the run before: $([Holders]::Of('C:\x\woa-stage\woa-stage.log')) $([Holders]::Of('C:\stage\screen.txt'))" }
  $p = Start-Process cmd -ArgumentList '/c P:\woa-debug\collect.cmd P: > C:\stage\screen.txt 2>&1' -PassThru -WindowStyle Hidden
  $null = $p.Handle
  $end = (Get-Date).AddMinutes(25)
  while (-not $p.HasExited) {
    if ((Get-Date) -gt $end) { Kill-Tree $p; Report; throw 'the install did not end in 25 minutes' }
    if ($At) {
      $file = $null
      $t = try { $file = [IO.File]::Open('C:\x\woa-stage\woa-stage.log', 'Open', 'Read', 'ReadWrite'); (New-Object IO.StreamReader($file)).ReadToEnd() } catch { '' }
      if ($file) { $file.Close() }
      if ($t.Contains($At)) { Kill-Tree $p; return $true }
    }
    Start-Sleep -Milliseconds 100
  }
  return $false
}
function Report {
  Write-Host '--- the screen'; Get-Content C:\stage\screen.txt -Tail 60 -ErrorAction SilentlyContinue | Out-Host
  Write-Host '--- the log'; Get-Content C:\x\woa-stage\woa-stage.log -Tail 120 -ErrorAction SilentlyContinue | Out-Host
  Get-Partition -DiskNumber (Disk) | Format-Table PartitionNumber, Offset, Size, GptType, DriveLetter | Out-Host
}
function Check([bool]$ok, [string]$what) { if (-not $ok) { Report; throw "FAIL: $what" }; Write-Host "ok: $what" }
function Stage {
  FreeLetters
  if (Test-Path $Vhd) { Dismount-DiskImage -ImagePath $Vhd -ErrorAction SilentlyContinue | Out-Null; Remove-Item $Vhd -Force }
  Stop-Service vds -Force -ErrorAction SilentlyContinue
  Set-Content -Encoding ascii C:\stage\dp.txt "create vdisk file=`"$Vhd`" maximum=$($Bytes / 1MB) type=expandable", "select vdisk file=`"$Vhd`"", 'attach vdisk'
  diskpart /s C:\stage\dp.txt | Out-Host
  Start-Sleep 3
  if ((Get-Disk -Number (Disk)).IsOffline) { Set-Disk -Number (Disk) -IsOffline $false }
  Set-Disk -Number (Disk) -IsReadOnly $false
  node C:\stage\stage.cjs tspi3m C:\p ci C:\w\winpe.img C:\w\wim\boot.wim $env:TOOLS_ZIP (Disk) $Bytes | Out-Host
  if ($LASTEXITCODE) { throw 'staging' }
  PowerCut
}
# A Windows letter for the volume that is Windows, to look into it.
function WindowsAt {
  $v = Volumes | Where-Object { $_.Label -eq 'Windows' } | Select-Object -First 1
  if (-not $v) { return }
  if (-not (Test-Path W:\)) { $v.Partition | Set-Partition -NewDriveLetter W; Start-Sleep 1 }
}
function Finished {
  WindowsAt
  $esp = Volumes | Where-Object Esp | Select-Object -First 1
  [IO.File]::Copy("$($esp.Path)EFI\Microsoft\Boot\BCD", 'C:\stage\BCD', $true); [IO.File]::SetAttributes('C:\stage\BCD', 'Normal')
  $bcd = (bcdedit /store C:\stage\BCD /enum all) -join "`n"
  Write-Host $bcd
  Check ($bcd -match 'testsigning\s+Yes') 'the BCD has testsigning'
  Check ($bcd -notmatch 'device\s+unknown') 'the BCD knows its partitions'
  Check (Has $esp 'EFI\Boot\bootaa64.efi') 'the removable loader is there'
  # The runner's own Windows is another one on this board (test/setup-restarts.test.ts has the other case).
  Check (-not (Has $esp 'EFI\Rockchip\os-setup-pending')) 'no note that Windows setup runs, beside another Windows'
  Check (-not (Has $esp 'EFI.new\Microsoft\Boot\BCD')) 'no EFI.new is left'
  Check (-not (Test-Path W:\EFI)) 'no EFI is on C:'
  Check (-not (Test-Path Q:\EFI)) 'nor on the staging volume'
  Check (Test-Path 'W:\Program Files\Rockchip Tools\RockchipTools.exe') 'the Rockchip Tools are there'
  Check (Test-Path 'W:\Windows\Logs\woa-stage.log') 'the log is there'
  $x = [IO.File]::ReadAllText('W:\Windows\Panther\unattend.xml')
  Check ($x.Contains('<unattend') -and -not $x.Contains([char]0)) 'the answer file is whole'
}
function Left { if (Test-Path 'W:\ProgramData\Maskrom Studio\install-left-out.txt') { Get-Content 'W:\ProgramData\Maskrom Studio\install-left-out.txt' } }

Stage
Check ((Starts).First -eq 'winpe') 'before: WinPE starts'
# Twice in the same optional step, then in the step of the boot files.
foreach ($step in 'step 3 begins', 'step 4a begins', 'step 4d-trim begins', 'step 4d-trim begins', 'step 5 begins') {
  Check (Install $step) "cut off when: $step"
  if ($step -notmatch 'step 3') {
    WindowsAt
    if (Test-Path W:\Windows\Logs\woa-stage.log) { Write-Host "    on the new Windows: $(@(Get-Content W:\Windows\Logs\woa-stage.log | Select-String '^step .* begins')[-1])" }
  }
  PowerCut
  $s = Starts
  Check ($s.First -eq 'winpe' -and $s.Loaders -eq 'winpe') "then WinPE starts, and nothing else can ($($s.First); $($s.Loaders))"
}
Check (Install 'Windows is finished and can be started') 'cut off right after the boot files'
Check ([bool](Select-String -Path C:\x\woa-stage\woa-stage.log -Pattern 'step 4d-trim begins' -SimpleMatch)) 'the attempts before are in the log'
PowerCut
Check ((Starts).First -eq 'windows') 'then Windows starts'
Finished
Check ([bool]((Left) -match '^Trimming Windows')) 'trimming, cut off twice, is named as left out'

# Its first start: the step of woa-firstboot.ps1, with this Windows in the place of C:.
Write-Host (Get-Content 'W:\ProgramData\Maskrom Studio\staging.ini' | Select-String 'offset|guid|extend' | Out-String)
$was = (Get-Partition -DriveLetter W).Size
$step = @'
$env:SystemDrive = 'W:'; $env:ProgramData = 'W:\ProgramData'
. W:\Windows\Setup\Scripts\woa-firstboot.ps1 -Phase Status | Out-Null
if (-not (& $MachineSteps['staging-partitions'].Needs)) { 'NOT NEEDED'; exit 1 }
& $MachineSteps['staging-partitions'].Act
if (-not $script:ActOk -or -not (& $MachineSteps['staging-partitions'].Check)) { exit 1 }
'@
Set-Content -Encoding ascii C:\stage\step.ps1 $step
powershell -NoProfile -ExecutionPolicy Bypass -File C:\stage\step.ps1 | Out-Host
Check ($LASTEXITCODE -eq 0) 'the first start takes the staging partitions away'
Check (-not (Volumes | Where-Object { $_.Label -in 'WINPE', 'WOASTAGE' })) 'they are gone'
Check ((Get-Partition -DriveLetter W).Size -gt $was) 'and C: has their space'
Check ((Get-Partition -DiskNumber (Disk) | Sort-Object Offset | Select-Object -First 1).Offset -eq 32768) 'the firmware partition is where it was'

# WinPE gone, the image still there: the cut in the middle of step 6.
Stage
Check (-not (Install '')) 'the whole install, without a cut'
Check (Test-Path C:\stage\wpeutil.txt) 'it restarts the board at the end'
PowerCut
$s = Starts
Check ($s.First -eq 'windows' -and $s.Loaders -eq 'windows') 'Windows starts, and nothing else can'
Finished
Check (-not (Volumes | Where-Object { $_.Label -in 'WINPE', 'WOASTAGE' })) 'the staging partitions are gone'
Check (-not (Test-Path 'W:\ProgramData\Maskrom Studio\staging.ini')) 'and nothing is left for the first start'
$left = Left
Check (-not $left) "nothing was left out ($left)"
Check (Test-Path 'W:\ProgramData\Maskrom Studio\chrome.msi') 'Chrome waits for the first start'
Get-Content W:\Windows\Logs\woa-stage.log | Select-String '^step .* begins' | Out-Host

# Step 5b, for the runner has another Windows. Its program is for ARM64: on the x64 runner cmd stops at a dialog that
# nobody closes, which stands here for a program that never answers. The install went on all the same.
$log = Get-Content W:\Windows\Logs\woa-stage.log -Raw
$x64 = $env:PROCESSOR_ARCHITECTURE -ne 'ARM64'
Get-Content 'W:\ProgramData\Maskrom Studio\two-windows.txt' | Out-Host
Check ((Get-Content 'W:\ProgramData\Maskrom Studio\two-windows.txt' -Raw) -match 'another Windows was on this board') 'the new Windows has the note about the other one'
Check ($log.Contains('woa-next.exe did not answer') -eq $x64) "the program answered: $(-not $x64)"
Check ($x64 -or $log -match 'the EFI partition: number 4, id [0-9A-F]{32}') 'on ARM64 with the partition it found'
# What is left of it has the file of the screen open, handed down from the install, and the next test could not write it.
function Rest { @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*woa-next.exe*' }) }
Rest | Format-Table ProcessId, ParentProcessId, Name, CommandLine -Wrap | Out-Host
Check (((Rest).Count -gt 0) -eq $x64) "something of it is left: $x64"
Check ((Held C:\stage\screen.txt) -eq $x64) "and the file of the screen is held: $x64"
$by = @([Holders]::Of('C:\stage\screen.txt') | Where-Object { $_ -in (Rest).ProcessId })
Check (($by.Count -gt 0) -eq $x64) "by that very process: $x64 ($by)"
Rest | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
Check (-not (Held C:\stage\screen.txt)) 'without it the file is free'
Dismount-DiskImage -ImagePath $Vhd | Out-Null
'PASS'
