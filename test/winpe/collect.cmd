@echo off
rem In place of woa-debug\collect.cmd in the CI's start of WinPE in QEMU: do the
rem scripts have what they call, and does the deploy script run? Answers go to
rem the medium.
set O=%~1\woa-debug\out
mkdir "%O%" 2>nul
ver > "%O%\ver.txt"
echo SystemRoot %SystemRoot% >> "%O%\ver.txt"
for %%s in (dwcsdhc dwcmshc Rk3xGPIO rk3xnvme rk3xnvme11 stornvme) do reg query HKLM\SYSTEM\CurrentControlSet\Services\%%s >> "%O%\services.txt" 2>&1
pnputil /enum-drivers > "%O%\drivers.txt" 2>&1
reg query HKLM\SYSTEM\CurrentControlSet\Control /v SystemStartOptions > "%O%\options.txt" 2>&1
rem As the scripts ask, and more: which part of WMI does not answer, if one does not.
wmic diskdrive get Index,Model,PNPDeviceID,Size /value > "%O%\wmic.txt" 2>&1
echo errorlevel %errorlevel% > "%O%\wmic-more.txt"
for /f "tokens=2 delims==" %%a in ('wmic diskdrive get Index /value ^| find "="') do echo for: %%a >> "%O%\wmic-more.txt"
wmic diskdrive get Index 2>&1 | more >> "%O%\wmic-more.txt"
wmic os get Version /value 2>&1 | more >> "%O%\wmic-more.txt"
wmic path Win32_DiskDrive get Index /format:csv 2>&1 | more >> "%O%\wmic-more.txt"
net start >> "%O%\wmic-more.txt" 2>&1
> X:\q.vbs echo For Each d In GetObject("winmgmts:").ExecQuery("select * from Win32_DiskDrive"): WScript.Echo d.Index ^& " " ^& d.PNPDeviceID: Next
cscript //nologo X:\q.vbs >> "%O%\wmic-more.txt" 2>&1
echo list disk> X:\dp.txt
diskpart /s X:\dp.txt > "%O%\diskpart.txt" 2>&1
bcdboot /? > "%O%\bcdboot.txt" 2>&1
call "%~1\woa-debug\load-drivers.cmd" %~1 > "%O%\load-drivers.txt" 2>&1
drvload "%~1\woa-drivers\rk3xi2c\rk3xi2c.inf" > "%O%\drvload.txt" 2>&1
echo errorlevel %errorlevel% >> "%O%\drvload.txt"
rem The driver itself, by the kernel: test signing and the certificate have to be right for it.
net start Rk3xGPIO > "%O%\start.txt" 2>&1
dism /English /Get-WimInfo /WimFile:%~1\sources\boot.wim /Index:1 > "%O%\dism.txt" 2>&1
cmd /c "%~1\woa-deploy\deploy-windows.cmd" < nul > "%O%\deploy.txt" 2>&1
echo done > "%O%\done.txt"
wpeutil shutdown
