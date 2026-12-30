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
mkdir X:\w
subst W: X:\w
mkdir "W:\ProgramData\Maskrom Studio"
mkdir S:\EFI.new\Microsoft\Boot
copy X:\Windows\Boot\EFI\bootmgfw.efi S:\EFI.new\Microsoft\Boot\
set B=S:\EFI.new\Microsoft\Boot\BCD
(
  bcdedit /createstore %B%
  bcdedit /store %B% /create {bootmgr} /d "Windows Boot Manager"
  bcdedit /store %B% /set {bootmgr} device partition=S:
  bcdedit /store %B% /set {bootmgr} path \EFI\Microsoft\Boot\bootmgfw.efi
) >> %LOG% 2>&1
rem As the install does it.
fsutil volume dismount S: >> %LOG% 2>&1
ren S:\EFI.new EFI >> %LOG% 2>&1
set STEPS=1
set OTHER=1
set W_target=nvme
set W_build=26100
@@NEXT_START@@
echo NEXT=%NEXT% NAME=!NAME! >> %LOG%
type "%FW%" >> %LOG%
copy /y %LOG% S:\probe.txt
fsutil volume dismount S: >nul 2>&1
:over
echo step 4 begins>> %~2\woa-early.log
wpeutil shutdown
exit /b 0
