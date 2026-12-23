# Does Windows take what "Repair Windows" writes? Run by repair-windows.yml on
# a Windows runner, as an administrator. A virtual disk with a copy of this
# very Windows' registry is read raw while Windows still uses it: its
# registry then is only in the logs and its journal is not finished, as after
# a power cut. The app's code changes that copy, and Windows opens it.
$ErrorActionPreference = 'Stop'
$t = Join-Path $env:RUNNER_TEMP 'repair'; New-Item -ItemType Directory -Force $t | Out-Null
$failed = 0
function Check($ok, $what) { if ($ok) { Write-Host "ok   $what" } else { Write-Host "FAIL $what"; $script:failed++ } }
function Run($exe) { & $exe @args; if ($LASTEXITCODE) { throw "$exe $args ended with $LASTEXITCODE" } }
function Part($text) { $f = "$t\dp.txt"; Set-Content -Encoding ascii $f $text; Run diskpart /s $f | Out-Host }
function Tool { $r = & node "$t\repair-ci.cjs" @args; if ($LASTEXITCODE) { throw "the tool ended with $LASTEXITCODE" }; $r }
function Action($o) { $f = "$t\action.json"; [IO.File]::WriteAllText($f, ($o | ConvertTo-Json -Compress -Depth 5)); $f }

Run node_modules\.bin\esbuild.cmd scripts/repair-ci.ts --bundle --platform=node --format=cjs "--outfile=$t\repair-ci.cjs" --log-level=error

# --- a disk with a Windows folder
$vhd = "$t\d.vhd"
Part "create vdisk file=$vhd maximum=900 type=fixed`nselect vdisk file=$vhd`nattach vdisk`nconvert gpt`ncreate partition primary`nformat fs=ntfs quick label=Board`nassign letter=W"
$config = 'W:\Windows\System32\config'; $store = 'W:\Windows\System32\DriverStore\FileRepository'
New-Item -ItemType Directory -Force $config, 'W:\Windows\System32\winevt\Logs', 'W:\Windows\inf' | Out-Null
$new = 'maliwddm.inf_arm64_f2c68c68f1325507'; $old = 'maliwddm.inf_arm64_0123456789abcdef'
foreach ($p in @($new, '12/22/2026,13.23.16.746'), @($old, '12/01/2026,13.2.1.10')) {
  New-Item -ItemType Directory -Force "$store\$($p[0])" | Out-Null
  Set-Content -Encoding ascii "$store\$($p[0])\maliwddm.inf" "[Version]`r`nDriverVer = $($p[1])"
  Copy-Item "$env:SystemRoot\System32\drivers\disk.sys" "$store\$($p[0])\maliwddm.sys"
}
$k = 'HKLM\SYSTEM\CurrentControlSet\Services\maliwddm'
Run reg add $k /v Start /t REG_DWORD /d 3 /f | Out-Null
Run reg add $k /v ImagePath /t REG_EXPAND_SZ /d "\SystemRoot\System32\DriverStore\FileRepository\$new\maliwddm.sys" /f | Out-Null
Run reg add $k /v Owners /t REG_MULTI_SZ /d oem9.inf /f | Out-Null
Run reg add HKLM\SYSTEM\CurrentControlSet\Services\sshd /v Start /t REG_DWORD /d 2 /f | Out-Null
Run reg save HKLM\SYSTEM "$config\SYSTEM" /y | Out-Null
Run reg save HKLM\SOFTWARE "$config\SOFTWARE" /y | Out-Null
Run reg delete $k /f | Out-Null
Run reg delete HKLM\SYSTEM\CurrentControlSet\Services\sshd /f | Out-Null
Run wevtutil epl System 'W:\Windows\System32\winevt\Logs\System.evtx'
Copy-Item "$env:SystemRoot\inf\setupapi.dev.log" 'W:\Windows\inf\setupapi.dev.log' -ErrorAction SilentlyContinue
Write-VolumeCache W

# --- in use: a change that is only in the logs, and a journal that is not finished
Run reg load HKLM\T "$config\SYSTEM" | Out-Null
$set = 'ControlSet{0:d3}' -f (Get-ItemProperty Registry::HKEY_LOCAL_MACHINE\T\Select).Current
$r = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey("T\$set\Services\maliwddm", $true)
# "reg save" leaves no free room in the file; a registry that is in use always has some.
$r.SetValue('Junk', (New-Object byte[] 60000), 'Binary'); $r.Flush(); $r.DeleteValue('Junk')
1..40 | ForEach-Object { $r.SetValue("Late$_", $_, 'DWord'); $r.Flush() }
# The log files were made just now; Windows writes their records out within seconds, here at once. The registry stays unfinished.
Write-VolumeCache W
$r.Close()
1..200 | ForEach-Object { New-Item -ItemType Directory "W:\late$_" | Out-Null }
$n = (Get-Partition -DriveLetter W).DiskNumber
$raw = "$t\raw.img"
$in = New-Object IO.FileStream "\\.\PhysicalDrive$n", 'Open', 'Read', 'ReadWrite'
$to = [IO.File]::Create($raw)
$b = New-Object byte[] (4MB); $left = (Get-Disk $n).Size
while ($left -gt 0) { $x = $in.Read($b, 0, [Math]::Min($b.Length, $left)); if (!$x) { break }; $to.Write($b, 0, $x); $left -= $x }
$in.Close(); $to.Close()
[GC]::Collect(); Start-Sleep 1
Run reg unload HKLM\T | Out-Null
Part "select vdisk file=$vhd`ndetach vdisk"

# --- the app's code on the copy
$s = Tool state $raw 2>"$t\state.txt" | ConvertFrom-Json
$said = Get-Content "$t\state.txt" -Raw; Write-Host $said
Check ($said -match 'Journal: not finished') 'the disk is one with an unfinished journal'
Check ($said -match 'SYSTEM: \d+ changes from its logs') 'and a registry whose last changes are only in its logs'
$g = $s.drivers | Where-Object service -eq maliwddm
Check ($null -eq $s.registry) "the registry of the cut off Windows can be changed ($($s.registry))"
Check ($s.build -match '^\d{5}') "Windows $($s.build)"
Check ($g.on -and $g.version.version -eq '13.23.16.746' -and $g.before.version -eq '13.2.1.10') 'the graphics driver, its version and the one before'
Tool logs $raw "$t\logs.zip"
Expand-Archive "$t\logs.zip" "$t\logs" -Force
$c = Tool change $raw (Action @{ do = 'back'; service = 'maliwddm' }) "$t\back.txt" | ConvertFrom-Json
Check ($c.state.waiting) 'going back waits for the next start'
Tool change $raw (Action @{ do = 'forget-task' }) | Out-Null
$pub = "$t\id"
Run ssh-keygen -q -t ed25519 -N '' -f $pub
$kind, $data, $rest = (Get-Content "$pub.pub") -split ' '
$c = Tool change $raw (Action @{ do = 'key-in'; key = @{ kind = $kind; data = $data } }) "$t\key-in.txt" | ConvertFrom-Json
Write-Host "bytes written for the last change: $($c.writes)"

# --- what Windows says about it: the copy as a virtual disk
$foot = New-Object byte[] 512
$f = [IO.File]::OpenRead($vhd); [void]$f.Seek(-512, 'End'); [void]$f.Read($foot, 0, 512); $f.Close()
$f = [IO.File]::Open($raw, 'Append'); $f.Write($foot, 0, 512); $f.Close()
Remove-Item $vhd; $vhd = "$t\back.vhd"; Rename-Item $raw $vhd
Part "select vdisk file=$vhd`nattach vdisk"
Start-Sleep 3
$n = (Get-DiskImage $vhd).Number
$p = Get-Partition -DiskNumber $n | Where-Object Type -eq Basic
if (!$p.DriveLetter) { $p | Set-Partition -NewDriveLetter W; $w = 'W' } else { $w = $p.DriveLetter }
# The last of the 200 folders may not have reached the journal on the disk when it was copied; how many did is only told.
Write-Host "folders that Windows took from the journal or found: $(@(Get-ChildItem "${w}:\late*" -Directory).Count) of 200"
chkdsk "${w}:" | Out-Host
Check ($LASTEXITCODE -eq 0) 'chkdsk finds nothing'
reg load HKLM\T2 "${w}:\Windows\System32\config\SYSTEM"
Check ($LASTEXITCODE -eq 0) 'Windows loads the changed registry'
$v = Get-ItemProperty "Registry::HKEY_LOCAL_MACHINE\T2\$set\Services\maliwddm"
Check ($v.Start -eq 4) "the graphics driver is off (Start = $($v.Start))"
Check ($v.Late40 -eq 40) "what was only in the logs is there (Late40 = $($v.Late40))"
$v = Get-ItemProperty "Registry::HKEY_LOCAL_MACHINE\T2\$set\Services\MaskromStudioRepair"
Check ($v.Start -eq 2 -and $v.ObjectName -eq 'LocalSystem') 'the repair for the next start is a service'
$cmd = (Get-Item "Registry::HKEY_LOCAL_MACHINE\T2\$set\Services\MaskromStudioRepair").GetValue('ImagePath', '', 'DoNotExpandEnvironmentNames')
Check ($cmd -eq [IO.File]::ReadAllText("$t\key-in.txt")) 'its command is what was meant'
# Windows adds to it and saves it: every list in it has to be right.
Run reg add "HKLM\T2\$set\Services\AfterRepair" /v Start /t REG_DWORD /d 4 /f | Out-Null
Run reg save HKLM\T2 "$t\again.hiv" /y | Out-Null
$count = (Get-ChildItem "Registry::HKEY_LOCAL_MACHINE\T2\$set\Services").Count
Check ($count -gt 300) "$count services"
[GC]::Collect(); [GC]::WaitForPendingFinalizers(); Start-Sleep 1
Run reg unload HKLM\T2 | Out-Null
Copy-Item "${w}:\Windows\System32\winevt\Logs\System.evtx" "$t\d.evtx"
Part "select vdisk file=$vhd`ndetach vdisk"

# --- the event logs as text
$ours = Tool events "$t\d.evtx" | ConvertFrom-Json
$theirs = (Get-WinEvent -Path "$t\d.evtx" -ErrorAction Stop).Count
Check ($ours.events -eq $theirs -and $ours.bad -eq 0) "events: $($ours.events) read, $theirs by Windows, $($ours.bad) not readable"
$all = Get-ChildItem "$t\logs" -Recurse -File | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }
Check (!($all -match [regex]::Escape($env:COMPUTERNAME))) 'the computer''s name is not in the report'
Check (!($all -match "\\Users\\$([regex]::Escape($env:USERNAME))")) 'the user''s name is not in the report'

# --- the work of the service, on this very Windows
function Task($file) {
  $c = [IO.File]::ReadAllText($file)
  $q = Start-Process sc.exe -ArgumentList 'create', 'MaskromStudioRepair', 'type=', 'own', 'start=', 'demand', 'binPath=', 'x' -Wait -PassThru -NoNewWindow
  if ($q.ExitCode) { throw 'sc create' }
  Set-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\MaskromStudioRepair' ImagePath $c -Type ExpandString
  # The service manager has its own copy of the command, so it is given with "sc config" as well.
  $s = Get-CimInstance Win32_Service -Filter "Name='MaskromStudioRepair'"
  [void]($s | Invoke-CimMethod -MethodName Change -Arguments @{ PathName = $c })
  sc.exe start MaskromStudioRepair | Out-Null
  for ($i = 0; $i -lt 90; $i++) { Start-Sleep 1; if (!(Get-Service MaskromStudioRepair -ErrorAction SilentlyContinue)) { break } }
  Check (!(Get-Service MaskromStudioRepair -ErrorAction SilentlyContinue)) "the service deleted itself after $i s"
  Start-Sleep 1
  icacls "$env:ProgramData\MaskromStudio\repair.log" | Out-Null
  Write-Host (Get-Content "$env:ProgramData\MaskromStudio\repair.log" -Raw)
}

# OpenSSH as the app puts it onto a board (Win32-OpenSSH), with its own way to sign in with this file.
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'ARM64' } else { 'Win64' }
Run gh release download -R PowerShell/Win32-OpenSSH -p "OpenSSH-$arch.zip" -D $t --clobber
Expand-Archive "$t\OpenSSH-$arch.zip" "$env:ProgramFiles\OpenSSHTest" -Force
$ssh = Get-ChildItem "$env:ProgramFiles\OpenSSHTest" -Directory | Select-Object -First 1
& powershell -ExecutionPolicy Bypass -File "$($ssh.FullName)\install-sshd.ps1" | Out-Host
Start-Service sshd
$auth = "$env:ProgramData\ssh\administrators_authorized_keys"
Task "$t\key-in.txt"
icacls $auth | Out-Host
$a = Get-Acl $auth
Check ($a.AreAccessRulesProtected -and $a.Access.Count -eq 2) 'only Administrators and SYSTEM have rights to the key file'
function Login { (& "$($ssh.FullName)\ssh.exe" -i $pub -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL "$env:USERNAME@127.0.0.1" 'echo signed-in' 2>&1 | Out-String) }
$l = Login; Write-Host $l
if ($l -notmatch 'signed-in') { Get-Content $auth | Out-Host; & "$($ssh.FullName)\ssh.exe" -v -i $pub -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL "$env:USERNAME@127.0.0.1" exit 2>&1 | Out-Host }
Check ($l -match 'signed-in') 'sshd takes the key'
Tool state $vhd | Out-Null
Tool change $vhd (Action @{ do = 'forget-task' }) | Out-Null
Tool change $vhd (Action @{ do = 'key-out'; key = @{ kind = $kind; data = $data } }) "$t\key-out.txt" | Out-Null
Task "$t\key-out.txt"
$l = Login
Check ($l -notmatch 'signed-in') 'and no longer after it was taken out'

# --- a driver package out and in again: any package of this runner that nothing vital uses
$d = Get-WindowsDriver -Online | Where-Object { $_.ClassName -notin 'Net', 'SCSIAdapter', 'System', 'HDC', 'DiskDrive', 'Volume' } | Select-Object -First 1
if ($d) {
  Write-Host "with $($d.Driver) ($($d.OriginalFileName), $($d.ClassName))"
  $name = Split-Path $d.OriginalFileName -Leaf
  $c = [IO.File]::ReadAllText("$t\back.txt").Replace('oem9.inf', $d.Driver)
  [IO.File]::WriteAllText("$t\back-here.txt", $c)
  Task "$t\back-here.txt"
  $there = { @(Get-WindowsDriver -Online | Where-Object { (Split-Path $_.OriginalFileName -Leaf) -eq $name -and $_.Version -eq $d.Version }).Count }
  Check ((& $there) -eq 0) 'the package is out'
  $kept = "$env:ProgramData\MaskromStudio\maliwddm-13.23.16.746"
  Check (Test-Path "$kept\*.inf") 'and a copy of it is kept'
  [IO.File]::WriteAllText("$t\forward.txt", (Tool forward x maliwddm 13.23.16.746))
  Task "$t\forward.txt"
  Check ((& $there) -eq 1) 'the package is in again'
  Check (!(Test-Path $kept)) 'and the copy is gone'
} else { Write-Host 'no driver package to try it with' }

if ($failed) { throw "$failed checks failed" }
Write-Host 'Everything is as it should be.'
