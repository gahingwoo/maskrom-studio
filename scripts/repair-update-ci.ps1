# Does "Update drivers" of the page "Repair Windows" work with a real Windows?
# Run by repair-windows.yml on a Windows runner, as an administrator. The
# app's code puts a package onto a disk with an EFI partition and a Windows
# folder; Windows opens that disk; and the service of the "next start" runs
# here, on this very Windows, with the package from that disk.
$ErrorActionPreference = 'Stop'
$t = Join-Path $env:RUNNER_TEMP 'update'; New-Item -ItemType Directory -Force $t | Out-Null
$failed = 0
function Check($ok, $what) { if ($ok) { Write-Host "ok   $what" } else { Write-Host "FAIL $what"; $script:failed++ } }
function Run($exe) { & $exe @args; if ($LASTEXITCODE) { throw "$exe $args ended with $LASTEXITCODE" } }
function Part($text) { $f = "$t\dp.txt"; Set-Content -Encoding ascii $f $text; Run diskpart /s $f | Out-Host }
function Tool { $r = & node "$t\repair-ci.cjs" @args; if ($LASTEXITCODE) { throw "the tool ended with $LASTEXITCODE" }; $r }
function Action($o) { $f = "$t\action.json"; [IO.File]::WriteAllText($f, ($o | ConvertTo-Json -Compress -Depth 5)); $f }
$service = 'HKLM:\SYSTEM\CurrentControlSet\Services\MaskromStudioRepair'
$graphics = 'HKLM:\SYSTEM\CurrentControlSet\Services\maliwddm'
$log = "$env:ProgramData\MaskromStudio\update-drivers.log"
$place = "$env:ProgramData\Rockchip Tools\drivers"
$version = "$env:ProgramData\Maskrom Studio\rk3576-drivers-VERSION.txt"

Run node_modules\.bin\esbuild.cmd scripts/repair-ci.ts --bundle --platform=node --format=cjs "--outfile=$t\repair-ci.cjs" --log-level=error

# --- a package whose install.cmd only says what it was asked
$pk = "$t\rk3576-drivers"; New-Item -ItemType Directory -Force "$pk\boards", "$pk\drivers\x" | Out-Null
[IO.File]::WriteAllText("$pk\install.cmd", "@echo off`r`necho asked: %*, %USERNAME%`r`nif exist `"$t\fail`" exit /b 1`r`necho %*> `"$t\asked`"`r`necho 0 device(s) marked for reinstall (0 of them not present), 0 service(s) pointed at the new image.`r`nexit /b 0`r`n")
Set-Content "$pk\install-online.ps1" 'x'; Set-Content "$pk\manifest.json" '{"version":"9.9.9"}'; Set-Content "$pk\VERSION.txt" '9.9.9'; Set-Content "$pk\boards\tspi3m.txt" 'x'
[IO.File]::WriteAllBytes("$pk\drivers\x\x.sys", [byte[]](1..3000000 | ForEach-Object { $_ % 251 }))
Get-ChildItem $pk -Recurse -File | Where-Object Name -ne SHA256SUMS.txt | ForEach-Object { "$((Get-FileHash $_.FullName).Hash.ToLower())  $($_.FullName.Substring($pk.Length + 1).Replace('\', '/'))" } | Set-Content "$pk\SHA256SUMS.txt"
Compress-Archive $pk "$t\package.zip" -Force

# --- the disk: an EFI partition as Windows makes it, and a Windows folder with this Windows' registry
$vhd = "$t\u.vhd"
Part "create vdisk file=$vhd maximum=2200 type=fixed`nselect vdisk file=$vhd`nattach vdisk`nconvert gpt`ncreate partition efi size=260`nformat fs=fat32 quick label=System`nassign letter=S`ncreate partition primary`nformat fs=ntfs quick label=Board`nassign letter=W"
New-Item -ItemType Directory -Force 'S:\EFI\Microsoft' | Out-Null
Copy-Item "$env:SystemRoot\Boot\EFI" 'S:\EFI\Microsoft\Boot' -Recurse
Run bcdedit /createstore 'S:\EFI\Microsoft\Boot\BCD' | Out-Null
$before = Get-ChildItem S:\ -Recurse -File | Sort-Object FullName | ForEach-Object { "$($_.FullName.Substring(2)) $((Get-FileHash $_.FullName).Hash)" }
$config = 'W:\Windows\System32\config'
New-Item -ItemType Directory -Force $config, 'W:\ProgramData\Maskrom Studio' | Out-Null
Set-Content 'W:\ProgramData\Maskrom Studio\rk3576-drivers-VERSION.txt' "release=woa-rockchip 0.9.2`npackage=0.9.2`nboard=tspi3m"
$k = 'HKLM\SYSTEM\CurrentControlSet\Services\maliwddm'
Run reg add $k /v Start /t REG_DWORD /d 3 /f | Out-Null
Run reg save HKLM\SYSTEM "$config\SYSTEM" /y | Out-Null
Run reg save HKLM\SOFTWARE "$config\SOFTWARE" /y | Out-Null
# "reg save" leaves no free room in the file; a registry that is in use always has some.
Run reg load HKLM\T "$config\SYSTEM" | Out-Null
$set = 'ControlSet{0:d3}' -f (Get-ItemProperty Registry::HKEY_LOCAL_MACHINE\T\Select).Current
$r = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey("T\$set\Services\maliwddm", $true)
$r.SetValue('Junk', (New-Object byte[] 60000), 'Binary'); $r.Flush(); $r.DeleteValue('Junk'); $r.Close()
[GC]::Collect(); Start-Sleep 1
Run reg unload HKLM\T | Out-Null
function Detach { Part "select vdisk file=$vhd`ndetach vdisk" }
# Windows keeps the letter of an EFI partition that is gone: a new one each time.
$letters = [Collections.Queue]::new([string[]]('T', 'U', 'V', 'X', 'Y'))
function Attach {
  Part "select vdisk file=$vhd`nattach vdisk"; Start-Sleep 3
  $p = Get-Partition -DiskNumber (Get-DiskImage $vhd).Number
  $script:esp = "$($letters.Dequeue()):"
  Part "select vdisk file=$vhd`nselect partition $(($p | Where-Object Type -eq System).PartitionNumber)`nassign letter=$($esp[0])"
  if (![IO.Directory]::Exists('W:\')) { Part "select vdisk file=$vhd`nselect partition $(($p | Where-Object Type -eq Basic).PartitionNumber)`nassign letter=W" }
}

# --- what the app writes. A fixed virtual disk is the raw disk, with a few bytes behind it.
function Put($zip, $label, $plain) {
  Detach
  Tool change $vhd (Action @{ do = 'update'; board = 'tspi3m'; label = $label; zipFile = $zip; noGraphics = $plain }) "$t\update.txt" | ConvertFrom-Json
  Attach
}
$c = Put "$t\package.zip" '9.9.9' $true
Check ($c.state.waiting) 'the update waits for the next start'
Check ($c.state.package.version -eq '0.9.2') 'and the version in use is known'
cmd /c "chkdsk $esp <nul" | Out-Host
Check ($LASTEXITCODE -eq 0) 'chkdsk finds nothing on the EFI partition'
chkdsk W: | Out-Host
Check ($LASTEXITCODE -eq 0) 'nor on the Windows partition'
Check ((Get-FileHash "$esp\MSDRV.ZIP").Hash -eq (Get-FileHash "$t\package.zip").Hash) 'Windows reads the package from the EFI partition'
$after = Get-ChildItem "$esp\" -Recurse -File | Where-Object Name -notlike 'MSDRV.*' | Sort-Object FullName | ForEach-Object { "$($_.FullName.Substring(2)) $((Get-FileHash $_.FullName).Hash)" }
Check (($before -join "`n") -eq ($after -join "`n")) "and the $(@($before).Count) files that were there are the same"
Run reg load HKLM\T "$config\SYSTEM" | Out-Null
$v = Get-ItemProperty "Registry::HKEY_LOCAL_MACHINE\T\$set\Services\MaskromStudioRepair"
$cmd = (Get-Item "Registry::HKEY_LOCAL_MACHINE\T\$set\Services\MaskromStudioRepair").GetValue('ImagePath', '', 'DoNotExpandEnvironmentNames')
Check ($v.Start -eq 2 -and $v.Tries -eq 0 -and $cmd -eq [IO.File]::ReadAllText("$t\update.txt")) 'the service for the next start'
Check ((Get-ItemProperty "Registry::HKEY_LOCAL_MACHINE\T\$set\Services\maliwddm").Start -eq 4) 'the graphics driver is off for it'
[GC]::Collect(); [GC]::WaitForPendingFinalizers(); Start-Sleep 1
Run reg unload HKLM\T | Out-Null

# --- the next start, on this very Windows
# The restart at the end is not for this runner: whoever starts shutdown.exe gets a note of it instead.
[IO.File]::WriteAllText("$t\note.cmd", "@echo %*>> `"$t\restarts`"`r`n")
$instead = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Image File Execution Options\shutdown.exe'
New-Item -Force $instead | Out-Null
Set-ItemProperty $instead Debugger "$env:SystemRoot\System32\cmd.exe /c $t\note.cmd"
shutdown.exe /test | Out-Null
if (!(Test-Path "$t\restarts")) { throw 'shutdown.exe is not held back' }
Remove-Item "$t\restarts"
function Start-Work([int]$tries, [string]$until, [int]$minutes = 3) {
  Remove-Item $log, "$env:ProgramData\MaskromStudio\repair.log" -Force -ErrorAction SilentlyContinue
  $line = [IO.File]::ReadAllText("$t\update.txt")
  if (!(Get-Service MaskromStudioRepair -ErrorAction SilentlyContinue)) {
    $q = Start-Process sc.exe -ArgumentList 'create', 'MaskromStudioRepair', 'type=', 'own', 'start=', 'demand', 'binPath=', 'x' -Wait -PassThru -NoNewWindow
    if ($q.ExitCode) { throw 'sc create' }
  }
  Set-ItemProperty $service ImagePath $line -Type ExpandString
  Set-ItemProperty $service Tries $tries -Type DWord
  # The service manager has its own copy of the command.
  [void](Get-CimInstance Win32_Service -Filter "Name='MaskromStudioRepair'" | Invoke-CimMethod -MethodName Change -Arguments @{ PathName = $line })
  sc.exe start MaskromStudioRepair | Out-Null
  $end = (Get-Date).AddMinutes($minutes); $hit = $false
  while (!$hit -and (Get-Date) -lt $end) {
    Start-Sleep -Milliseconds 300
    $said = @(Get-Content $log, "$env:ProgramData\MaskromStudio\repair.log" -ErrorAction SilentlyContinue) -join "`n"
    $hit = $said -match $until
  }
  # Not before the script has ended.
  for ($i = 0; $i -lt 60 -and (Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object CommandLine -match 'run\.ps1'); $i++) { Start-Sleep 1 }
  $global:LASTEXITCODE = 0
  Write-Host "--- update-drivers.log"; Get-Content $log -ErrorAction SilentlyContinue | Out-Host
  Write-Host "--- repair.log"; Get-Content "$env:ProgramData\MaskromStudio\repair.log" -ErrorAction SilentlyContinue | Out-Host
  $hit
}
function Gone { !(Get-Service MaskromStudioRepair -ErrorAction SilentlyContinue) }
Set-ItemProperty $graphics Start 4 -Type DWord
Copy-Item "$esp\MSDRV.*" $t

Set-Content "$t\fail" 'x'
Check (Start-Work 0 'It is tried again at the next start') 'an install.cmd that fails'
Check (!(Gone) -and (Get-ItemProperty $service).Tries -eq 1) 'leaves the service for the next start, and one try is counted'
Check ((Test-Path "$esp\MSDRV.ZIP") -and (Get-ItemProperty $graphics).Start -eq 4) 'the package stays, and the graphics driver is still off'
Remove-Item "$t\fail"

Check (Start-Work 1 'Windows restarts once') 'the next try'
Check (@(Get-Content "$t\restarts" -ErrorAction SilentlyContinue).Count -eq 1 -and (Get-Content "$t\restarts") -match '/r /t \d+ /c') "Windows is asked to restart once: $(Get-Content "$t\restarts" -ErrorAction SilentlyContinue)"
Check (Gone) 'and the service is gone before that'
Check ((Get-Content "$t\asked" -Raw).Trim() -eq '/online tspi3m') 'install.cmd was asked for /online tspi3m'
Check ((Get-Content $log -Raw) -match "asked: /online tspi3m, $env:COMPUTERNAME\`$") 'as SYSTEM'
Check ((Get-ItemProperty $graphics).Start -eq 3) 'the graphics driver is on again'
Check (!(Test-Path "$esp\MSDRV.ZIP") -and !(Test-Path "$esp\MSDRV.PS1")) 'the EFI partition is as before'
Check ((Get-Content $version -Raw) -match 'package=9\.9\.9' -and (Get-Content $version -Raw) -match 'board=tspi3m') 'the new version is written down'
Check ((Get-FileHash "$place\drivers\x\x.sys").Hash -eq (Get-FileHash "$pk\drivers\x\x.sys").Hash) 'the package lies where Rockchip Tools looks for it'
$owners = @((Split-Path $place), $place) + @(Get-ChildItem $place -Recurse | ForEach-Object FullName) | ForEach-Object { (Get-Acl $_).GetOwner([Security.Principal.SecurityIdentifier]).Value } | Sort-Object -Unique
Check (!($owners | Where-Object { $_ -notin 'S-1-5-18', 'S-1-5-32-544' })) "owned by the system and administrators only ($owners)"
$writers = (Get-Acl "$place\install.cmd").Access | Where-Object { $_.FileSystemRights -match 'Write|Modify|FullControl' } | ForEach-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value }
Check (!($writers | Where-Object { $_ -notin 'S-1-5-18', 'S-1-5-32-544' })) "and nobody else can write there ($writers)"
Check (!(Test-Path "$env:SystemRoot\MaskromStudio\drivers.zip")) 'nothing large is left behind'

# --- too many tries, and a script that is not the one of the registry
Copy-Item "$t\MSDRV.*" "$esp\"; Set-ItemProperty $graphics Start 4 -Type DWord; Remove-Item "$t\asked"
Check (Start-Work 3 'Given up after 3 tries') 'after three tries it gives up'
Check ((Gone) -and !(Test-Path "$t\asked") -and !(Test-Path "$esp\MSDRV.ZIP") -and (Get-ItemProperty $graphics).Start -eq 4) 'the service and the package are gone, and the graphics driver stays off'
Copy-Item "$t\MSDRV.*" "$esp\"; Add-Content "$esp\MSDRV.PS1" "`r`n# changed"
Check (Start-Work 0 'The package is not on the EFI partition') 'a changed script'
for ($i = 0; $i -lt 20 -and !(Gone); $i++) { Start-Sleep 1 }
Check ((Gone) -and !(Test-Path "$t\asked")) 'is not run, and the service goes'
Copy-Item "$t\MSDRV.*" "$esp\"

# --- the real package on an ARM64 Windows. It has none of the devices, so nothing is marked and nothing restarts.
if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {
  Run gh release download 0.9.3 -R gahingwoo/woa-rockchip -p 'rockchip-drivers-arm64-0.9.3.zip' -D $t --clobber
  Detach
  $c = Tool change $vhd (Action @{ do = 'forget-task' }) | ConvertFrom-Json
  Check (!$c.state.waiting) 'the first one, which this disk still waits for, can be called off'
  Tool change $vhd (Action @{ do = 'driver'; service = 'maliwddm'; on = $true }) | Out-Null
  Attach
  Check (!(Test-Path "$esp\MSDRV.ZIP")) 'and its package goes with it'
  $c = Put "$t\rockchip-drivers-arm64-0.9.3.zip" '0.9.3' $false
  Check ($c.state.waiting) 'the released package fits'
  Check (Start-Work 0 'Done\.|Given up|tried again' 15) 'its own install.cmd ran'
  $said = Get-Content $log -Raw
  Check ($said -match 'Done\.') 'to its end'
  Check (Gone) 'and the service is gone'
  Check ((pnputil /enum-drivers | Out-String) -match 'maliwddm\.inf') 'the drivers are in the driver store'
  Check ((Get-Content $version -Raw) -match 'package=0\.9\.3') 'the version is written down'
  Check (@(Get-ChildItem $place -Recurse -File).Count -gt 150) 'the whole package is kept'
}
# --- the package that an install leaves: the step driver-package of the first start, taken out of woa-firstboot.ps1
$step = @'
param($From, $Zip)
$ErrorActionPreference = 'Stop'
$tree = [Management.Automation.Language.Parser]::ParseFile($From, [ref]$null, [ref]$null)
$pairs = $tree.FindAll({ $args[0] -is [Management.Automation.Language.HashtableAst] }, $true) | ForEach-Object KeyValuePairs
$one = ($pairs | Where-Object { $_.Item1.Extent.Text -eq "'driver-package'" -and $_.Item2.Extent.Text -match 'Timeout' }).Item2.Extent.Text
$bounded = $tree.Find({ $args[0] -is [Management.Automation.Language.FunctionDefinitionAst] -and $args[0].Name -eq 'Invoke-Bounded' }, $true).Extent.Text
function Log($m) { $m }
. ([scriptblock]::Create($bounded))
$Sys = "$env:WINDIR\System32"; $PackageZip = $Zip
$st = & ([scriptblock]::Create($one))
if (!(& $st.Needs) -or (& $st.Check)) { throw 'nothing to do' }
& $st.Act
if (!$script:ActOk -or !(& $st.Check)) { throw 'not done' }
'@
Set-Content "$t\step.ps1" $step -Encoding ascii
Copy-Item "$t\package.zip" "$t\driver-package.zip"
powershell -NoProfile -ExecutionPolicy Bypass -File "$t\step.ps1" (Resolve-Path src\woa\firstboot\woa-firstboot.ps1) "$t\driver-package.zip" | Out-Host
Check ($LASTEXITCODE -eq 0 -and !(Test-Path "$t\driver-package.zip")) 'the step of the first start'
Check ((Get-Content "$place\VERSION.txt") -eq '9.9.9' -and (Test-Path "$place\drivers\x\x.sys")) 'puts the package in the same place'
$rights = (Get-Acl "$place\install.cmd").Access | Where-Object { !$_.IsInherited }
Check (!$rights) 'with the rights of that place'

Detach
Remove-Item $instead
if ($failed) { throw "$failed checks failed" }
Write-Host 'Everything is as it should be.'
