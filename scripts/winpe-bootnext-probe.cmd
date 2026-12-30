@echo off
rem CI only (.github/workflows/winpe-start.yml): step 5b of the install (stage-scripts.ts NEXT_START), in this
rem WinPE, for a new Windows whose boot files are on the second drive. Takes the place of woa-stage.cmd.
setlocal enabledelayedexpansion
set N=
set M=
rem An ESP has no letter by itself. The new Windows' drive and the other Windows' drive; the staging one is disk 0.
for %%n in (1 2) do (
  > X:\dp.txt echo select disk %%n
  >> X:\dp.txt echo select partition 1
  >> X:\dp.txt echo assign letter=T
  diskpart /s X:\dp.txt
  if exist T:\probe.tag set N=%%n
  if exist T:\old.tag set M=%%n
  > X:\dp.txt echo select volume T
  >> X:\dp.txt echo remove letter=T
  diskpart /s X:\dp.txt
)
if not defined N goto :over
if not defined M goto :over
call :letter %N% S
call :letter %M% O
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
rem The board's other Windows: its boot files and its entry in the firmware.
bcdboot W:\Windows /s O: /f UEFI >> %LOG% 2>&1
call :look with the other Windows
> X:\dp.txt echo select volume O
>> X:\dp.txt echo remove letter=O
diskpart /s X:\dp.txt
set STEPS=1
set OTHER=1
set W_target=nvme
set W_build=26100
rem Step 5.
bcdboot W:\Windows /s %STAGE% /f UEFI >> %LOG% 2>&1
bcdedit /store %STAGE%\EFI\Microsoft\Boot\BCD /set {bootmgr} device partition=S: >> %LOG% 2>&1
xcopy %STAGE%\EFI S:\EFI.new\ /e /i /h /k /r /q /y >> %LOG% 2>&1
rd /s /q %STAGE%\EFI
fsutil volume dismount S: >> %LOG% 2>&1
ren S:\EFI.new EFI >> %LOG% 2>&1
call :look after the boot files
rem What bcdedit makes of it, and a partition that is none of a Windows.
echo ===== bcdedit>> %LOG%
bcdedit /sysstore S: >> %LOG% 2>&1
call :look with bcdedit after /sysstore
echo ===== not an EFI partition>> %LOG%
%STAGE%\woa-next.exe W: >> %LOG% 2>&1 && echo WRONG: it said yes>> %LOG%
echo ===== step 5b>> %LOG%
@@NEXT_START@@
echo NEXT=%NEXT% NAME=!NAME! >> %LOG%
copy /y %LOG% S:\probe.txt
fsutil volume dismount S: >nul 2>&1
:over
echo step 4 begins>> %~2\woa-early.log
wpeutil shutdown
exit /b 0
:look
echo ===== %*>> %LOG%
bcdedit /enum firmware >> %LOG% 2>&1
exit /b 0
:letter
> X:\dp.txt echo select disk %1
>> X:\dp.txt echo select partition 1
>> X:\dp.txt echo assign letter=%2
diskpart /s X:\dp.txt
exit /b 0
