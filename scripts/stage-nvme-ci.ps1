# CI only (.github/workflows/stage-windows.yml): Windows onto the NVMe drive in the board, from an SD card, as on a
# TaishanPi 4M: woa-stage.cmd as it is, on two virtual disks, and a third one that has to stay as it was, the
# board's eMMC with another Windows. diskpart is the real one behind a small program that calls the drive an NVMe
# drive in the M.2 slot. The WinPE volume is made up, with the names of the RK3588's: nothing starts it here.
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force C:\stage, C:\x\woa-stage, C:\stub, C:\pe | Out-Null
if (-not (Test-Path X:\)) { subst X: C:\x }
Set-Content -Encoding ascii C:\stub\wpeutil.cmd '@echo wpeutil %* >> C:\stage\wpeutil.txt'
# No wmic, as in that WinPE.
Remove-Item C:\stub\wmic.* -ErrorAction SilentlyContinue
Set-Content -Encoding ascii C:\stage\diskpart.cs @"
using System; using System.Diagnostics; using System.IO; using System.Text.RegularExpressions;
class P { static int Main(string[] a) {
  string s = File.ReadAllText(a[1]), n = File.ReadAllText(@"C:\stage\nvme.txt").Trim();
  var i = new ProcessStartInfo(@"C:\Windows\System32\diskpart.exe", "/s " + a[1]) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardInput = true };
  var p = Process.Start(i); string o = p.StandardOutput.ReadToEnd(); p.WaitForExit();
  if (Regex.IsMatch(s, @"select disk " + n + @"\s+detail disk")) {
    o = Regex.Replace(o, @"(?m)^(Type\s*:).*$", "`$1 NVMe");
    o = Regex.Replace(o, @"(?m)^(Location Path\s*:).*$", "`$1 PCIROOT(0)#PCI(0000)#PCI(0000)#NVME(P00T00L00)");
  }
  Console.Write(o); return p.ExitCode; } }
"@
& C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /out:C:\stub\diskpart.exe C:\stage\diskpart.cs
if (-not (Test-Path C:\stub\diskpart.exe)) { throw 'no diskpart.exe' }
$env:PATH = "C:\stub;$env:PATH"

function Report {
  Write-Host '--- the screen'; Get-Content C:\stage\screen.txt -Tail 70 -ErrorAction SilentlyContinue | Out-Host
  Write-Host '--- the log'; Get-Content C:\x\woa-stage\woa-stage.log -Tail 100 -ErrorAction SilentlyContinue | Out-Host
}
function Check([bool]$ok, [string]$what) { if (-not $ok) { Report; throw "FAIL: $what" }; Write-Host "ok: $what" }
function NewDisk([string]$name, [long]$mb) {
  $path = "C:\stage\$name.vhdx"
  Set-Content -Encoding ascii C:\stage\dp.txt "create vdisk file=`"$path`" maximum=$mb type=expandable", "select vdisk file=`"$path`"", 'attach vdisk'
  C:\Windows\System32\diskpart.exe /s C:\stage\dp.txt | Out-Null
  Start-Sleep 3
  $n = (Get-DiskImage -ImagePath $path | Get-Disk).Number
  if ((Get-Disk -Number $n).IsOffline) { Set-Disk -Number $n -IsOffline $false }
  Set-Disk -Number $n -IsReadOnly $false
  $n
}
function Part([int]$disk, [string]$label) { Get-Partition -DiskNumber $disk | ForEach-Object { $v = $_ | Get-Volume -ErrorAction SilentlyContinue; if ($v.FileSystemLabel -eq $label) { [pscustomobject]@{ Partition = $_; Path = $v.Path } } } | Select-Object -First 1 }
function Sum([int]$disk) {
  $f = [IO.File]::Open("\\.\PhysicalDrive$disk", 'Open', 'Read', 'ReadWrite')
  try { $b = New-Object byte[] (32MB); $null = $f.Read($b, 0, $b.Length); [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($b)) } finally { $f.Close() }
}

# From the test before this one, also when it failed.
function FreeLetters {
  # Taken away by diskpart itself: a disk that goes with them keeps them reserved, which a WinPE that starts anew does not know.
  foreach ($l in 'S', 'W', 'P', 'Q', 'T') { if (Test-Path "${l}:\") { Set-Content -Encoding ascii C:\stage\free.txt "select volume $l", "remove letter=$l"; C:\Windows\System32\diskpart.exe /s C:\stage\free.txt | Out-Null } }
}
FreeLetters
if (Test-Path C:\stage\emmc.vhdx) { Dismount-DiskImage -ImagePath C:\stage\emmc.vhdx -ErrorAction SilentlyContinue | Out-Null; Start-Sleep 3 }
Stop-Service vds -Force -ErrorAction SilentlyContinue
Remove-Item C:\stage\screen.txt -Force -ErrorAction SilentlyContinue

# The WinPE volume alone (stage-ci.ts puts a table before it).
$pe = NewDisk 'pe' 300
Set-Content -Encoding ascii C:\stage\dp.txt "select disk $pe", 'clean', 'create partition primary size=200', 'format quick fs=fat32 label=WINPE', 'assign letter=T'
C:\Windows\System32\diskpart.exe /s C:\stage\dp.txt | Out-Host
New-Item -ItemType Directory -Force T:\EFI\Boot, T:\sources, T:\woa-deploy, T:\rk3576-drivers\drivers\rk3xnvme11 | Out-Null
foreach ($f in 'T:\EFI\Boot\bootaa64.efi', 'T:\sources\boot.wim', 'T:\rk3576-drivers\drivers\rk3xnvme11\rk3xnvme11.inf') { Set-Content -Encoding ascii $f 'stands for the file' }
[IO.File]::WriteAllBytes('T:\woa-deploy\deploy-rk3588.cmd', (New-Object byte[] 16384))
$at = (Get-Partition -DiskNumber $pe | Select-Object -First 1).Offset
Set-Content -Encoding ascii C:\stage\dp.txt "select disk $pe", 'select partition 1', 'remove letter=T', 'offline disk'
C:\Windows\System32\diskpart.exe /s C:\stage\dp.txt | Out-Null
$in = [IO.File]::Open("\\.\PhysicalDrive$pe", 'Open', 'Read', 'ReadWrite'); $out = [IO.File]::Create('C:\stage\pe.img')
$null = $in.Seek($at, 'Begin')
$b = New-Object byte[] (1MB); for ($i = 0; $i -lt 200; $i++) { $n = $in.Read($b, 0, $b.Length); $out.Write($b, 0, $n) }
$in.Close(); $out.Close()
Dismount-DiskImage -ImagePath C:\stage\pe.vhdx | Out-Null

# The board: another Windows on its eMMC, an empty NVMe drive, and the card.
$emmc = NewDisk 'other' 4096
Set-Content -Encoding ascii C:\stage\dp.txt "select disk $emmc", 'convert gpt', 'create partition efi size=260', 'format quick fs=fat32 label=OTHER', 'create partition primary', 'format quick fs=ntfs label=OtherWindows'
C:\Windows\System32\diskpart.exe /s C:\stage\dp.txt | Out-Null
$nvme = NewDisk 'drive' 122000
Set-Content -Encoding ascii C:\stage\nvme.txt $nvme
$card = NewDisk 'card' 15193
node C:\stage\stage.cjs tspi4m C:\p ci C:\stage\pe.img C:\w\wim\boot.wim $env:TOOLS_ZIP $card (15193 * 1MB) board-nvme | Out-Host
if ($LASTEXITCODE) { throw 'staging' }
Dismount-DiskImage -ImagePath C:\stage\card.vhdx | Out-Null; Start-Sleep 2; Mount-DiskImage -ImagePath C:\stage\card.vhdx | Out-Null; Start-Sleep 5
$card = (Get-DiskImage -ImagePath C:\stage\card.vhdx | Get-Disk).Number
foreach ($x in @('WINPE', 'P'), @('WOASTAGE', 'Q')) {
  $p = (Part $card $x[0]).Partition
  Check ([bool]$p) "the card has $($x[0])"
  if ("$($p.DriveLetter)".Trim([char]0) -ne $x[1]) { if ("$($p.DriveLetter)".Trim([char]0)) { $p | Remove-PartitionAccessPath -AccessPath "$($p.DriveLetter):\" }; $p | Set-Partition -NewDriveLetter $x[1] }
}
$before = Sum $emmc

function Install([string]$answer) {
  Remove-Item C:\x\woa-stage\*, C:\stage\wpeutil.txt, C:\stage\screen.txt -Force -ErrorAction SilentlyContinue
  # startnet.cmd of that WinPE calls it without a letter. The answer is typed when it is asked for.
  $i = New-Object Diagnostics.ProcessStartInfo 'cmd.exe', '/c P:\woa-deploy\deploy-rk3588.cmd > C:\stage\screen.txt 2>&1'
  $i.UseShellExecute = $false; $i.RedirectStandardInput = $true
  $p = [Diagnostics.Process]::Start($i)
  $end = (Get-Date).AddMinutes(40); $asked = $false
  while (-not $p.HasExited) {
    if ((Get-Date) -gt $end) { cmd /c "taskkill /f /t /pid $($p.Id) >nul 2>&1"; Report; throw 'the install did not end' }
    if (-not $asked) {
      $f = $null; $t = try { $f = [IO.File]::Open('C:\stage\screen.txt', 'Open', 'Read', 'ReadWrite'); (New-Object IO.StreamReader($f)).ReadToEnd() } catch { '' }
      if ($f) { $f.Close() }
      if ($t.Contains('Type ERASE to continue')) { $p.StandardInput.WriteLine($answer); $p.StandardInput.Flush(); $asked = $true }
    }
    Start-Sleep -Milliseconds 300
  }
  $p.WaitForExit(); Start-Sleep 3
}
$screen = { $f = [IO.File]::Open('C:\stage\screen.txt', 'Open', 'Read', 'ReadWrite, Delete'); try { (New-Object IO.StreamReader($f)).ReadToEnd() } finally { $f.Close() } }

Install 'no'
Check ((& $screen) -match 'about to ERASE the NVMe drive') 'it shows the drive before anything is written'
Check ((& $screen) -match 'Stopped\. Nothing was changed') 'and stops without the word'
Check ((Get-Disk -Number $nvme).PartitionStyle -eq 'RAW') 'the drive is as it was'

Install 'ERASE'
Check ((& $screen) -match 'Windows is on the NVMe drive in the board') 'the whole install'
Check (Test-Path C:\stage\wpeutil.txt) 'it restarts the board'
$esp = Part $nvme 'System'; $win = Part $nvme 'Windows'
Check ([IO.File]::Exists("$($esp.Path)EFI\Microsoft\Boot\bootmgfw.efi")) 'the drive has the boot files'
Check ([IO.File]::Exists("$($esp.Path)EFI\Boot\bootaa64.efi")) 'and the removable loader'
if (-not (Test-Path W:\)) { $win.Partition | Set-Partition -NewDriveLetter W; Start-Sleep 1 }
Copy-Item W:\Windows\System32\config\SYSTEM C:\stage\SYSTEM -Force
reg load HKLM\CIOFF C:\stage\SYSTEM | Out-Null
$start = { param($s) (reg query "HKLM\CIOFF\ControlSet001\Services\$s" /v Start) -join ' ' }
$own = & $start 'rk3xnvme11'; $theirs = & $start 'stornvme'
reg unload HKLM\CIOFF | Out-Null
Check ($own -match '0x0\b') "Windows starts its own NVMe driver at boot ($own)"
Check ($theirs -match '0x4\b') "and never Microsoft's ($theirs)"
Check (-not (Test-Path P:\EFI\Boot\bootaa64.efi) -and (Test-Path P:\EFI\Boot\bootaa64.efi.installed)) 'the card no longer starts'
Check (-not (Test-Path P:\sources\boot.wim)) 'and is no installer in the firmware''s list'
$left = if (Test-Path 'W:\ProgramData\Maskrom Studio\install-left-out.txt') { Get-Content 'W:\ProgramData\Maskrom Studio\install-left-out.txt' }
Check (-not $left) "nothing was left out ($left)"
Check ((Sum $emmc) -eq $before) 'the other disk is as it was'
foreach ($x in 'card', 'drive', 'other') { Dismount-DiskImage -ImagePath "C:\stage\$x.vhdx" | Out-Null }
'PASS'
