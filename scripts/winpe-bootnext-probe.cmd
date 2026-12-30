@echo off
rem CI only (.github/workflows/winpe-start.yml): step 5b of the install (stage-scripts.ts NEXT_START), in this
rem WinPE, for a new Windows whose boot files are on the second drive. Takes the place of woa-stage.cmd.
setlocal enabledelayedexpansion
set P=
rem An ESP has no letter by itself.
for %%n in (1 0) do if not defined P (
  > X:\dp.txt echo select disk %%n
  >> X:\dp.txt echo select partition 1
  >> X:\dp.txt echo assign letter=S
  diskpart /s X:\dp.txt
  if exist S:\probe.tag (set P=S:) else (
    > X:\dp.txt echo select volume S
    >> X:\dp.txt echo remove letter=S noerr
    diskpart /s X:\dp.txt
  )
)
if not defined P goto :over
set LOG=X:\probe.txt
set STAGE=%~2
rem The new Windows, as far as bcdboot looks at it: the second partition, as W: like the install's.
for %%d in (C D E F G H I J K L M N O P Q R T U V Y Z) do if exist %%d:\w.tag (
  > X:\dp.txt echo select volume %%d
  >> X:\dp.txt echo remove letter=%%d
  >> X:\dp.txt echo assign letter=W
  diskpart /s X:\dp.txt
)
mkdir "W:\ProgramData\Maskrom Studio"
xcopy X:\Windows\Boot W:\Windows\Boot\ /e /i /h /k /q /y >nul 2>&1
xcopy X:\Windows\System32\Boot W:\Windows\System32\Boot\ /e /i /h /k /q /y >nul 2>&1
mkdir W:\Windows\System32\config
copy X:\Windows\System32\config\BCD-Template W:\Windows\System32\config\ >> %LOG% 2>&1
copy X:\Windows\System32\winload.efi W:\Windows\System32\ >> %LOG% 2>&1
mkdir W:\Windows\System32\en-US
copy X:\Windows\System32\bootstr.dll W:\Windows\System32\ >> %LOG% 2>&1
copy X:\Windows\System32\en-US\bootstr.dll.mui W:\Windows\System32\en-US\ >> %LOG% 2>&1
copy X:\Windows\System32\en-US\winload.efi.mui W:\Windows\System32\en-US\ >> %LOG% 2>&1
call :look at the start
rem As step 5 does it.
bcdboot W:\Windows /s %STAGE% /f UEFI >> %LOG% 2>&1
call :look after bcdboot onto the staging volume
bcdedit /store %STAGE%\EFI\Microsoft\Boot\BCD /set {bootmgr} device partition=S: >> %LOG% 2>&1
xcopy %STAGE%\EFI S:\EFI.new\ /e /i /h /k /r /q /y >> %LOG% 2>&1
rd /s /q %STAGE%\EFI
fsutil volume dismount S: >> %LOG% 2>&1
ren S:\EFI.new EFI >> %LOG% 2>&1
call :look after the boot files
set STEPS=1
set OTHER=1
set W_target=nvme
set W_build=26100
call :five as the install does it
if not defined NEXT (
  reg load HKLM\BCD00000000 S:\EFI\Microsoft\Boot\BCD >> %LOG% 2>&1
  call :five with the store loaded by hand
)
if not defined NEXT (
  reg unload HKLM\BCD00000000 >> %LOG% 2>&1
  bcdboot W:\Windows /s S: /f UEFI /v >> %LOG% 2>&1
  call :five after bcdboot straight onto the ESP
)
if not defined NEXT (
  reg load HKLM\BCD00000000 S:\EFI\Microsoft\Boot\BCD >> %LOG% 2>&1
  call :five after bcdboot, loaded by hand
)
type "%FW%" >> %LOG%
copy /y %LOG% S:\probe.txt
fsutil volume dismount S: >nul 2>&1
:over
echo step 4 begins>> %~2\woa-early.log
wpeutil shutdown
exit /b 0
:look
echo ===== %*>> %LOG%
reg query HKLM >> %LOG% 2>&1
reg query HKLM\SYSTEM\Setup /v SystemPartition >> %LOG% 2>&1
bcdedit /enum firmware >> %LOG% 2>&1
exit /b 0
:five
echo ##### step 5b, %*>> %LOG%
@@NEXT_START@@
echo NEXT=%NEXT% NAME=!NAME! >> %LOG%
call :look after it
exit /b 0
