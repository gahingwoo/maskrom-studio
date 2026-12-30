@echo off
rem CI only (.github/workflows/winpe-start.yml, by hand): what bcdedit and bcdboot write into the
rem firmware's variables from this WinPE. Takes the place of woa-stage.cmd on the drive.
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
if not defined P goto :eof
echo probe volume %P%
set L=%P%\probe.txt
call :do ver
call :do bcdedit /enum firmware
call :do bcdedit /enum all
call :do dir /s /b X:\Windows\Boot\EFI\bootmgfw.efi
call :do bcdboot X:\Windows /s %P% /f UEFI
call :do bcdedit /enum firmware
call :do bcdedit /copy {bootmgr} /d "Windows Boot Manager"
set G=
call :do bcdedit /create /d "Probe three" /application bootsector
for /f "tokens=2 delims={}" %%g in ('bcdedit /copy {bootmgr} /d "Probe two" 2^>^&1') do set G=%%g
call :do echo the guid %G%
call :do bcdedit /set {%G%} device partition=%P%
call :do bcdedit /set {%G%} path \EFI\Microsoft\Boot\bootmgfw.efi
call :do bcdedit /set {fwbootmgr} displayorder {%G%} /addlast
call :do bcdedit /set {fwbootmgr} bootsequence {%G%}
call :do bcdedit /enum firmware
fsutil volume dismount %P% >nul 2>&1
echo step 4 begins>> %~2\woa-early.log
wpeutil shutdown
exit /b 0
:do
echo == %*>> %L%
%* >> %L% 2>&1
echo -- %errorlevel%>> %L%
exit /b 0
