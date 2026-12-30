# CI only (.github/workflows/winpe-start.yml): X: is the folder of the RK3588 installer's boot.wim, and its own cmd.exe runs
# its own startnet.cmd and the app's scripts with nothing else in the path. No board and no staged disk: the install has
# to say that and stop, and every script around it has to go on to its end.
$ErrorActionPreference = 'Stop'
subst X: C:\m; subst P: C:\pe\media; subst Q: C:\q
New-Item -ItemType Directory -Force Q:\rk3576-drivers\dwcsdhc, C:\out | Out-Null
$env:SCRIPTS_ONLY = '1'
Copy-Item C:\pe\media\sources\boot.wim Q:\install.wim
# The layout wants the volume itself; the ini of a real job is enough here.
@'
# Maskrom Studio staged install. Read by woa-stage.cmd on the board.
tool=Maskrom Studio ci
board=tspi4m
disk_guid=86569382-0000-4000-8000-000000000000
disk_bytes=128035676160
disk_gib=119
target=nvme
fw_offset=none
fw_size=none
max_build=none
compact=0
windows_offset_kb=1024
boot_offset=118977724416
data_offset=119814488064
image=install.wim
image_sha256=
index=2
edition=Windows 11 IoT Enterprise
build=26300
windows_family=win11
windows_name=Windows 11 26H2
windows_kmdf=1.33
windows_wificx=1.0
skip_setup=1
ssh=0
certificates=none
linux_offset=none
os_setup_pending=auto
windows_create_mb=0
windows_extend_mb=all
data_fs=none
data_label=none
data_mb=0
'@ -replace "`r?`n", "`r`n" | Set-Content -NoNewline -Encoding ascii Q:\woa-stage.ini
gh run download $env:GITHUB_RUN_ID -R $env:GITHUB_REPOSITORY -n scripts -D C:\s
# wpeinit sets up a WinPE that runs, and is not for this; the rest of startnet.cmd is as it is.
(Get-Content X:\Windows\System32\startnet.cmd) -replace '^wpeinit$', 'echo wpeinit' | Set-Content -Encoding ascii X:\Windows\System32\startnet-ci.cmd
# A console of its own, as on the board; its text is read through a scrape at the end.
$start = @'
$i = New-Object Diagnostics.ProcessStartInfo 'X:\Windows\System32\cmd.exe', '/d /c X:\Windows\System32\startnet-ci.cmd'
$i.UseShellExecute = $false; $i.WorkingDirectory = 'X:\Windows\System32'
$i.EnvironmentVariables['PATH'] = 'X:\Windows\System32;X:\Windows;X:\Windows\System32\Wbem;X:\Windows\System32\WindowsPowerShell\v1.0\'
$i.EnvironmentVariables['ComSpec'] = 'X:\Windows\System32\cmd.exe'; $i.EnvironmentVariables['TEMP'] = 'X:\Windows\Temp'
$i.RedirectStandardOutput = $true; $i.RedirectStandardError = $true
$p = [Diagnostics.Process]::Start($i)
$o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
if (-not $p.WaitForExit(300000)) { taskkill /f /t /pid $p.Id; Set-Content C:\out\late.txt 'it did not end' }
Set-Content C:\out\screen.txt ($o.Result + "`n--- errors`n" + $e.Result + "`n--- exit " + $p.ExitCode)
'@
Set-Content C:\out\start.ps1 $start
foreach ($c in 'X:\Windows\System32\cmd.exe /d /c echo hello', 'X:\Windows\System32\cmd.exe /d /c ver', 'X:\Windows\System32\cmd.exe /d /c nosuchprogram', 'C:\m\Windows\System32\cmd.exe /d /c nosuchprogram', 'C:\m\Windows\System32\cmd.exe /d /c type X:\Windows\System32\startnet-ci.cmd') {
  Write-Host "--- $c"; cmd /c "$c 2>&1" | Select-Object -First 5 | Out-Host; Write-Host "exit $LASTEXITCODE"
}
Get-ChildItem X:\Windows\System32\startnet*, X:\Windows\System32\cmd.exe, X:\Windows\System32\en-US\cmd.exe.mui -ErrorAction Continue | Format-Table | Out-Host
foreach ($which in 'C:\s\before', 'C:\s') {
  Write-Host "=================== $which"
  Copy-Item $which\woa-stage.cmd Q:\ -Force; Copy-Item $which\deploy-rk3588.cmd P:\woa-deploy\ -Force
  Remove-Item Q:\woa-early.log, Q:\woa-steps.txt, X:\woa-stage, C:\out\screen.txt -Recurse -Force -ErrorAction SilentlyContinue
  powershell -NoProfile -ExecutionPolicy Bypass -File C:\out\start.ps1
  Write-Host '--- the screen'; Get-Content C:\out\screen.txt
  Write-Host '--- the staging volume'; Get-Content Q:\woa-early.log, Q:\woa-steps.txt -ErrorAction SilentlyContinue
  Write-Host '--- the log'; Get-Content X:\woa-stage\woa-stage.log -ErrorAction SilentlyContinue
}
$s = Get-Content -Raw C:\out\screen.txt
if ($s -notmatch 'Expected one disk with GUID' -or $s -notmatch 'To run the installer again') { throw 'it did not come to its end' }
'PASS'
