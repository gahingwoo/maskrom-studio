// The two scripts the staged WinPE runs on the board.
//
// launcher  replaces woa-debug\collect.cmd on the staged copy of the WinPE
//           volume only. woa-rk3576's startnet.cmd calls that file with the
//           volume's letter on every boot (tools/woa-debug/startnet.cmd
//           there), so a release WinPE runs this without being rebuilt.
// install   woa-stage.cmd on the staging exFAT volume. It is
//           woa-rk3576's tools/woa-deploy/deploy-windows.cmd, with what is
//           different when the image is on the same eMMC as the target:
//           the disk is found by the GUID the imager gave it, the
//           partitions go into the gap before the staging partitions, and
//           when Windows is in place the staging partitions are deleted and
//           the Windows partition is extended over them. The DISM, driver,
//           bcdboot and registry steps are deploy-windows.cmd's, unchanged.
//           With stage_disk=sd (target board-nvme, the ROCK 4D) the staged
//           disk is the SD card WinPE started from and Windows goes onto the
//           NVMe drive in the board: exactly one disk diskpart calls NVMe,
//           behind the M.2 slot's PCIe root complex (nvme_location), never
//           the staged card, never USB; its model and size are shown and
//           ERASE must be typed, as in deploy-windows.cmd. The drive is
//           cleaned and gets a fresh GPT; afterwards WinPE is taken off the
//           card's boot path so the card cannot start the install again.
//           The boot files go onto the new ESP last (CONFIGURE step 5): until then
//           the firmware has only WinPE to start, so an install that was cut off
//           starts over, and from then on only a finished Windows. The staging
//           copies of the files with the password stay readable until then.
//           Added: the board's drivers from the release's driver package
//           (driver-package.ts), extra driver packages, the drivers' test certificates
//           (woa-certs.cmd, certs.ts), SetupComplete.cmd, the answer file
//           when setup is skipped, and OpenSSH (setup-files.ts).
//
// WinPE has find.exe but no findstr.exe, and set /a is 32-bit, as the
// comments in deploy-windows.cmd record; nothing here uses either for disk
// sizes or offsets: they are compared as strings.
//
// Written with \n here and given to the board with \r\n (cmd.exe needs CRLF
// for labels and goto to work reliably).

import { notepadFixCmd } from './trim';
import { firstBootRunLine } from './firstboot';

export const LAUNCHER = String.raw`@echo off
rem ---------------------------------------------------------------------------
rem Maskrom Studio, staged install. This file replaces woa-debug\collect.cmd
rem on the imager's staging copy of the woa-rk3576 WinPE volume, which
rem startnet.cmd calls with this volume's letter; in the WinPE for the RK3588
rem (its tools/woa-deploy/rk3588) woa-deploy\deploy-rk3588.cmd, which is called
rem without one. It finds the staging volume (the one with woa-stage.ini), copies the install script to the RAM disk
rem and runs it there, because the staging volumes are deleted at the end.
rem ---------------------------------------------------------------------------
setlocal
set PE=%~1
if "%PE%"=="" set PE=%~d0
set STAGE=
for %%d in (C D E F G H I J K L M N O P Q R S T U V W Y Z) do if not defined STAGE if exist "%%d:\woa-stage.ini" set STAGE=%%d:
if not defined STAGE (
  echo Maskrom Studio: no volume has woa-stage.ini. Nothing to install.
  goto :eof
)
rem What happens, step by step, on the staging volume: for a look on a PC when it stopped without a word.
set "EARLY=%STAGE%\woa-early.log"
>> "%EARLY%" echo --- launcher %DATE% %TIME%, WinPE on %PE%, staging on %STAGE%
mkdir X:\woa-stage 2>nul
copy /y "%STAGE%\woa-stage.cmd" X:\woa-stage\woa-stage.cmd >nul || goto :nocopy
copy /y "%STAGE%\woa-stage.ini" X:\woa-stage\woa-stage.ini >nul || goto :nocopy
if exist X:\woa-stage\ended.txt del /f /q X:\woa-stage\ended.txt
rem A cmd of its own: whatever ends that script ends it alone, and this one can say so.
cmd /d /v:off /c "X:\woa-stage\woa-stage.cmd %PE% %STAGE%"
set RC=%errorlevel%
>> "%EARLY%" echo the install script came back with %RC%, %TIME%
if exist X:\woa-stage\ended.txt goto :eof
echo.
echo Maskrom Studio: the install stopped without saying why ^(exit code %RC%^).
echo To run it again: %~f0
echo The logs, for a report: %EARLY% and X:\woa-stage\woa-stage.log
goto :eof
:nocopy
echo Maskrom Studio: could not copy the install script from %STAGE% to X:.
>> "%EARLY%" echo the script could not be copied to X:
`;

/**
 * A numbered step starts: said in the log, and the log so far is put on the new Windows, so that one that was cut
 * off tells where. On the board the staging volume notes it too (STEPS), for the attempt after this one.
 */
const begins = (step: string, what: string): string => String.raw`echo step ${step} begins: ${what}, %TIME% >> "%LOG%"
if defined STEPS >> "%STEPS%" echo step ${step} begins
if exist W:\Windows\Logs copy /y "%LOG%" W:\Windows\Logs\%LOGCOPY% >nul 2>&1`;

/**
 * The same for a step Windows can do without: TRIES says how often it was begun before. An install that was cut off
 * in it twice goes on without it, or it would start over for ever.
 */
const tries = (step: string, what: string, lost: string): string => String.raw`set TRIES=0
if defined STEPS if exist "%STEPS%" for /f %%n in ('find /c "step ${step} begins" ^< "%STEPS%"') do set TRIES=%%n
${begins(step, what)}
if %TRIES% GEQ 2 (
  echo Left out: ${lost}. The install was cut off here %TRIES% times.
  >> "%LEFT%" echo ${lost}: the install was cut off here %TRIES% times.
)`;

/**
 * With another Windows on the board (OTHER): the new one is the next to start (boot-next.ts). It takes an entry of
 * its own: {bootmgr} may be the other Windows', whose ESP WinPE takes for the system's as well. That entry goes
 * first, for of several entries for one Windows the firmware keeps the first and deletes the others, and BootNext
 * must not name one that is gone; the default system is another matter, which the firmware remembers by itself.
 * NEXT is empty when it did not work, and !NAME! is what the firmware calls the new one. FW was written before the
 * boot files: bcdboot changes the order. No findstr, no pipes: the 24H2 WinPE has little.
 */
export const ENTRIES_BEFORE = String.raw`set "FW=W:\ProgramData\Maskrom Studio\firmware-entries.txt"
if defined STEPS bcdedit /enum firmware > "%FW%" 2>&1
`;
export const NEXT_START = String.raw`rem --- 5b. the next start is the new Windows, on a board that has another one (boot-next.ts) --------------------
set NEXT=
set NAME=
if not defined STEPS goto :nextdone
if not defined OTHER goto :nextdone
set "FW=W:\ProgramData\Maskrom Studio\firmware-entries.txt"
type "%FW%" >> "%LOG%"
set FIRST=
set CUR=
for /f "usebackq tokens=1,2" %%a in ("%FW%") do (
  if /i "%%a"=="displayorder" if not defined FIRST set "FIRST=%%b"
  if /i "%%a"=="identifier" set "CUR=%%b"
  if /i "%%a"=="path" if /i "%%b"=="\EFI\Microsoft\Boot\bootmgfw.efi" if "!CUR!"=="!FIRST!" set FIRST=windows
)
if "%FIRST%"=="windows" >> "%FW%" echo first=windows
for /f "tokens=2 delims={}" %%g in ('bcdedit /copy {bootmgr} /d "Windows Boot Manager" 2^>^&1') do set "NEXT={%%g}"
set "MADE=%NEXT%"
if defined NEXT bcdedit /set %NEXT% device partition=S: >> "%LOG%" 2>&1 || set NEXT=
if defined NEXT bcdedit /set %NEXT% path \EFI\Microsoft\Boot\bootmgfw.efi >> "%LOG%" 2>&1 || set NEXT=
if defined NEXT bcdedit /set {fwbootmgr} displayorder %NEXT% /addfirst >> "%LOG%" 2>&1 || set NEXT=
if defined NEXT bcdedit /set {fwbootmgr} bootsequence %NEXT% >> "%LOG%" 2>&1 || set NEXT=
if not defined NEXT if defined MADE bcdedit /delete %MADE% >> "%LOG%" 2>&1
bcdedit /enum firmware >> "%LOG%" 2>&1
echo the next start: %NEXT% >> "%LOG%"
set "NAME=Windows 11 (NVMe)"
if /i "%W_target%"=="emmc" set "NAME=Windows 11 (eMMC)"
if /i "%W_target%"=="sd" set "NAME=Windows 11 (SD)"
if defined W_build if %W_build% LSS 22000 set "NAME=!NAME:11=10!"
:nextdone
`;

/** The last words on such a board, on every way the install ends. */
const NEXT_WORDS = String.raw`if defined OTHER (
  echo.
  echo This board has another Windows too.
  if defined NEXT (
    echo The board starts the new one by itself until it is set up. Should the
    echo firmware show its list of systems before that, choose the new one there:
  ) else (
    echo At every restart until the new one is set up, choose it by its name in
    echo the firmware's list of systems:
  )
  echo   !NAME!
)
`;

/**
 * Everything done to the applied Windows, the same on the board (INSTALL)
 * and on a Windows PC (HOST_BUILD): deploy-windows.cmd's steps and the
 * first-start files. Needs W: (Windows) and S: (ESP), %WIM%, %DRIVERS%, %AUDIO%,
 * %STAGE% (the folder with the generated files), %LOG%, %APPLY_OPTS% and the
 * W_ settings; jumps to :faillog on an error.
 */
export const CONFIGURE = String.raw`rem --- 4. apply, drivers, boot (deploy-windows.cmd) ----------------------------
rem What did not go in although this install goes on, one line each: shown at the end, kept on the board
rem as install-left-out.txt for the self-test, and shown by the app after a build on the PC.
set "LEFT=%LOG%.left.txt"
if exist "%LEFT%" del /f /q "%LEFT%"
${begins('4', 'the image and the drivers')}
echo.
rem Only the eMMC install on the board has been timed (20 to 40 minutes).
if /i "%W_target%"=="emmc" if /i not "%W_mode%"=="vhd" echo Applying the image. This takes a while ^(20 to 40 minutes on eMMC^).
if /i "%W_target%"=="emmc" if /i "%W_mode%"=="vhd" echo Applying the image. This takes a while.
if /i "%W_target%"=="sd" echo Applying the image. This takes a while; SD cards are slow to write.
if /i "%W_target%"=="nvme" echo Applying the image. This takes a while.
dism /English /Apply-Image /ImageFile:"%WIM%" /Index:%W_index% /ApplyDir:W:\ %APPLY_OPTS% >> "%LOG%" 2>&1 || goto :faillog
if not exist W:\Windows\Logs mkdir W:\Windows\Logs

rem The board's drivers from the release's Windows driver package (driver-package.ts),
rem or, from a release without one, the drivers the WinPE image carries.
if exist "%STAGE%\rk3576-drivers\dwcsdhc" (
  echo Adding the Windows driver package for this board.
  dism /English /Image:W:\ /Add-Driver /Driver:"%STAGE%\rk3576-drivers" /Recurse /ForceUnsigned >> "%LOG%" 2>&1 || goto :faillog
  rem Which release and package, from driver-package.ts driverStamp: into the log, and kept on the board.
  if exist "%STAGE%\rk3576-drivers\VERSION.txt" (
    type "%STAGE%\rk3576-drivers\VERSION.txt" >> "%LOG%"
    mkdir "W:\ProgramData\Maskrom Studio" 2>nul
    copy /y "%STAGE%\rk3576-drivers\VERSION.txt" "W:\ProgramData\Maskrom Studio\rk3576-drivers-VERSION.txt" >> "%LOG%" 2>&1
  )
) else (
  echo Adding the drivers of the WinPE image.
  dism /English /Image:W:\ /Add-Driver /Driver:"%DRIVERS%" /Recurse /ForceUnsigned >> "%LOG%" 2>&1 || goto :faillog
  if exist "%AUDIO%" dism /English /Image:W:\ /Add-Driver /Driver:"%AUDIO%" /Recurse /ForceUnsigned >> "%LOG%" 2>&1 || goto :faillog
)
if exist "%STAGE%\extra-drivers" (
  echo Adding the extra drivers.
  dism /English /Image:W:\ /Add-Driver /Driver:"%STAGE%\extra-drivers" /Recurse /ForceUnsigned >> "%LOG%" 2>&1 || goto :faillog
)
rem Third-party drivers the user agreed to download (third-party-drivers.ts): on the TaishanPi 1M
rem worproject's usbehci_nointerlocked for the USB 2.0 port. Never shipped by Maskrom Studio.
if exist "%STAGE%\third-party" (
  echo Adding the third-party drivers downloaded for this install.
  if exist "%STAGE%\third-party\SOURCE.txt" type "%STAGE%\third-party\SOURCE.txt" >> "%LOG%"
  dism /English /Image:W:\ /Add-Driver /Driver:"%STAGE%\third-party" /Recurse /ForceUnsigned >> "%LOG%" 2>&1 || goto :faillog
)

rem DISM exits 0 although an INF of the folder could not be read (seen in CI): every INF the app staged
rem (infs.txt, install-extras.ts) must be in the image. Without the eMMC and SD card drivers Windows would not start: stop.
if not exist "%STAGE%\rk3576-drivers\infs.txt" goto :infsdone
dism /English /Image:W:\ /Get-Drivers > "%LOG%.drivers.txt" 2>&1
if errorlevel 1 (
  type "%LOG%.drivers.txt" >> "%LOG%"
  goto :faillog
)
type "%LOG%.drivers.txt" >> "%LOG%"
for /f "usebackq delims=" %%i in ("%STAGE%\rk3576-drivers\infs.txt") do (
  find /i "Original File Name : %%i" "%LOG%.drivers.txt" >nul || >> "%LEFT%" echo Driver %%i: DISM did not add it.
)
if exist "%LEFT%" type "%LEFT%" >> "%LOG%"
for %%i in (dwcsdhc dwcmshc) do if exist "%LEFT%" find /i "Driver %%i.inf" "%LEFT%" >nul && goto :faillog
:infsdone
rem The firmware files this computer downloaded (driver-firmware.ts): Wi-Fi, Bluetooth and GPU work without a
rem network at the first start.
if exist "%STAGE%\rk3576-drivers\firmware-files" (
  echo Putting the Wi-Fi, Bluetooth and GPU firmware files in place.
  xcopy "%STAGE%\rk3576-drivers\firmware-files" W:\Windows\System32\drivers\ /e /i /q /y >> "%LOG%" 2>&1 || goto :faillog
)

rem Windows 10 with rk3xnvme staged (CM5-IO, ROCK 4D), or going onto an NVMe drive:
rem woa-rk3576's tools/rk3576-drivers/win10-nvme.cmd, inline and with find.exe
rem (WinPE lacks the tool that script uses). stornvme.inf matches PCI\CC_010802 like rk3xnvme.inf, and an inbox
rem driver outranks a test-signed one, so Plug and Play would give any NVMe drive
rem stornvme, which faults on RK3576 under Windows 10 (bugcheck 0x7E), whatever
rem disk Windows is on. Its value under DriverDatabase\DeviceIds\PCI\CC_010802
rem of the DRIVERS and SYSTEM hives goes; the stornvme service stays. Windows 11 on RK3576 keeps
rem stornvme (the package has no rk3xnvme for it) and is not touched.
rem TaishanPi 4M (RK3588): stornvme freezes Windows 11 at boot with an NVMe drive in the slot, so its
rem package has rk3xnvme11 and the same is done; the stornvme service is turned off below too.
set NVME10=
if /i "%W_windows_family%"=="win10" if exist "%STAGE%\rk3576-drivers\rk3xnvme" set NVME10=1
if /i "%W_windows_family%"=="win10" if /i "%W_target%"=="nvme" set NVME10=1
if exist "%STAGE%\rk3576-drivers\rk3xnvme11" set NVME10=1
if defined NVME10 (
  echo Giving NVMe drives the board's NVMe driver ^(rk3xnvme^) instead of stornvme.
  rem Two driver databases: the DRIVERS hive, and the SYSTEM hive with the drivers needed at boot. NVMe is
  rem listed in either, by Windows build: out of both.
  set NVOEM=
  for %%H in (DRIVERS SYSTEM) do (
    echo %%H hive: >> "%LOG%"
    reg load HKLM\WOANVDB W:\Windows\System32\config\%%H >> "%LOG%" 2>&1 || goto :faillog
    reg query HKLM\WOANVDB\DriverDatabase\DeviceIds\PCI\CC_010802 >> "%LOG%" 2>&1
    reg query HKLM\WOANVDB\DriverDatabase\DeviceIds\PCI\CC_010802 2>nul | find /i "oem" >nul && set NVOEM=1
    reg delete HKLM\WOANVDB\DriverDatabase\DeviceIds\PCI\CC_010802 /v stornvme.inf /f >> "%LOG%" 2>&1
    rem Only SYSTEM may write there. WinPE runs as SYSTEM; built on a PC ^(an administrator^), a task does it.
    reg query HKLM\WOANVDB\DriverDatabase\DeviceIds\PCI\CC_010802 /v stornvme.inf >nul 2>&1 && if exist "%SystemRoot%\System32\schtasks.exe" (
      schtasks /create /tn MaskromStudioNvme /ru SYSTEM /sc once /st 00:00 /f /tr "reg delete HKLM\WOANVDB\DriverDatabase\DeviceIds\PCI\CC_010802 /v stornvme.inf /f" >> "%LOG%" 2>&1
      echo Task MaskromStudioNvme: on a laptop it needs the charger connected. >> "%LOG%"
      schtasks /run /tn MaskromStudioNvme >> "%LOG%" 2>&1
      ping -n 8 127.0.0.1 >nul
      schtasks /delete /tn MaskromStudioNvme /f >> "%LOG%" 2>&1
    )
    reg query HKLM\WOANVDB\DriverDatabase\DeviceIds\PCI\CC_010802 /v stornvme.inf >nul 2>&1 && (
      echo Could not remove stornvme.inf from the DriverDatabase entry for PCI\CC_010802. >> "%LOG%"
      reg unload HKLM\WOANVDB >> "%LOG%" 2>&1
      goto :faillog
    )
    reg unload HKLM\WOANVDB >> "%LOG%" 2>&1
  )
  if not defined NVOEM (
    echo No added driver is registered for PCI\CC_010802: rk3xnvme is not in the image. >> "%LOG%"
    goto :faillog
  )
  echo stornvme.inf is off PCI\CC_010802: NVMe drives take rk3xnvme >> "%LOG%"
)

${begins('4a', 'the registry')}
rem The same settings for every target; only what is said differs.
if /i "%W_target%"=="emmc" echo Making the eMMC's disk driver boot-start, and keeping sdbus off the eMMC.
if /i "%W_target%"=="sd" echo Making the SD card's disk drivers boot-start, and keeping sdbus off the card.
if /i "%W_target%"=="nvme" echo Keeping sdbus off the SD slot, and turning hibernation and Fast Startup off.
reg load HKLM\WOASYS W:\Windows\System32\config\SYSTEM >> "%LOG%" 2>&1 || goto :faillog
set CS=1
for /f "tokens=3" %%v in ('reg query HKLM\WOASYS\Select /v Current ^| find "Current"') do set /a CS=%%v
reg add HKLM\WOASYS\ControlSet00!CS!\Services\sdstor /v Start /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: sdstor does not start at boot.
rem Windows on the SD card: the SD slot's controller driver must start at boot too.
if /i "%W_target%"=="sd" reg add HKLM\WOASYS\ControlSet00!CS!\Services\dwcmshc /v Start /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: dwcmshc does not start at boot.
reg add HKLM\WOASYS\ControlSet00!CS!\Services\sdbus /v Start /t REG_DWORD /d 4 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: sdbus is not off.
rem Windows 10 on an NVMe drive starts from rk3xnvme: DISM installed it as a boot-critical
rem driver (its INF: StartType 0); without its service the first start stops at
rem INACCESSIBLE_BOOT_DEVICE, so the install stops here instead.
if /i "%W_target%"=="nvme" if /i "%W_windows_family%"=="win10" (
  reg query HKLM\WOASYS\ControlSet00!CS!\Services\rk3xnvme >> "%LOG%" 2>&1 || (
    echo The rk3xnvme service is not in the image: Windows 10 could not start from the NVMe drive. >> "%LOG%"
    reg unload HKLM\WOASYS >> "%LOG%" 2>&1
    goto :faillog
  )
  reg add HKLM\WOASYS\ControlSet00!CS!\Services\rk3xnvme /v Start /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1 || goto :faillog
)
rem The TaishanPi 4M's NVMe driver (see above): stornvme off, and rk3xnvme11 a boot driver where Windows starts from it.
if exist "%STAGE%\rk3576-drivers\rk3xnvme11" (
  echo Turning Microsoft's NVMe driver off: it freezes Windows on this board.
  reg delete HKLM\WOASYS\ControlSet00!CS!\Services\stornvme\StartOverride /f >nul 2>&1
  reg add HKLM\WOASYS\ControlSet00!CS!\Services\stornvme /v Start /t REG_DWORD /d 4 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: stornvme is not off; an NVMe drive in the board can freeze Windows.
  if /i "%W_target%"=="nvme" (
    reg query HKLM\WOASYS\ControlSet00!CS!\Services\rk3xnvme11 >> "%LOG%" 2>&1 || (
      echo The rk3xnvme11 service is not in the image: Windows could not start from the NVMe drive. >> "%LOG%"
      reg unload HKLM\WOASYS >> "%LOG%" 2>&1
      goto :faillog
    )
    reg add HKLM\WOASYS\ControlSet00!CS!\Services\rk3xnvme11 /v Start /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1 || goto :faillog
  )
)
rem sata_off=1: Microsoft's SATA driver stops Windows on an RK3588 with a drive on its SATA port.
if "%W_sata_off%"=="1" (
  reg delete HKLM\WOASYS\ControlSet00!CS!\Services\storahci\StartOverride /f >nul 2>&1
  reg add HKLM\WOASYS\ControlSet00!CS!\Services\storahci /v Start /t REG_DWORD /d 4 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: storahci is not off; a SATA drive on the board can freeze Windows.
)
reg add HKLM\WOASYS\ControlSet00!CS!\Control\Power /v HibernateEnabled /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: hibernation is not off.
reg add HKLM\WOASYS\ControlSet00!CS!\Control\Power /v HibernateEnabledDefault /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1
reg add "HKLM\WOASYS\ControlSet00!CS!\Control\Session Manager\Power" /v HiberbootEnabled /t REG_DWORD /d 0 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: Fast Startup is not off.
reg add "HKLM\WOASYS\ControlSet00!CS!\Control\Session Manager" /v PowerSimulateHiberBugcheck /t REG_DWORD /d 0x40 /f >> "%LOG%" 2>&1
rem The boards' RTC keeps UTC (and on the TaishanPi 3M holds no valid time at
rem all): read it as UTC, and let the Windows Time service start on its own.
reg add "HKLM\WOASYS\ControlSet00!CS!\Control\TimeZoneInformation" /v RealTimeIsUniversal /t REG_DWORD /d 1 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: the clock is not read as UTC.
reg add HKLM\WOASYS\ControlSet00!CS!\Services\W32Time /v Start /t REG_DWORD /d 2 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: the Windows Time service does not start by itself.
rem A small eMMC (pagefile_mb, boards.ts smallWindows): a fixed page file instead of one Windows sizes itself.
if defined W_pagefile_mb reg add "HKLM\WOASYS\ControlSet00!CS!\Control\Session Manager\Memory Management" /v PagingFiles /t REG_MULTI_SZ /d "C:\pagefile.sys %W_pagefile_mb% %W_pagefile_mb%" /f >> "%LOG%" 2>&1
reg unload HKLM\WOASYS >> "%LOG%" 2>&1

echo Letting OOBE finish without a network.
reg load HKLM\WOAOFF W:\Windows\System32\config\SOFTWARE >> "%LOG%" 2>&1 || goto :faillog
reg add HKLM\WOAOFF\Microsoft\Windows\CurrentVersion\OOBE /v BypassNRO /t REG_DWORD /d 1 /f >> "%LOG%" 2>&1 || >> "%LEFT%" echo Registry: Windows setup may ask for a network.
rem Windows setup does not look for updates (oobe-updates.ts); the first-boot script takes this back on the desktop.
if exist "%STAGE%\woa-oobe-updates.cmd" (
  echo Windows setup: no search for updates until the desktop.
  set OOBEBAD=
  call "%STAGE%\woa-oobe-updates.cmd" >> "%LOG%" 2>&1
  if defined OOBEBAD >> "%LEFT%" echo Registry: Windows setup may look for updates, which takes a while.
)
rem The first-boot steps at every sign-in until they are finished (firstboot.ts): Windows 10
rem with an OEM key never runs SetupComplete.cmd, and a RunOnce value written here never ran
rem there; the Rockchip Tools' Run value, written the same way, did.
${firstBootRunLine()}
rem The drivers' test certificates in Root and TrustedPublisher, so Plug and
rem Play installs them without asking (woa-rk3576 docs/INSTALL.md).
if exist "%STAGE%\woa-certs.cmd" (
  echo Trusting the drivers' test certificates.
  set CERTBAD=
  call "%STAGE%\woa-certs.cmd" >> "%LOG%" 2>&1
  if defined CERTBAD >> "%LEFT%" echo Registry: a driver certificate is not trusted; Windows may refuse or ask about its drivers.
)
reg unload HKLM\WOAOFF >> "%LOG%" 2>&1
rem A small eMMC (pagefile_mb, set above): no reserved storage either (about 7 GB kept back for updates). Not a reason to stop.
if defined W_pagefile_mb (
  echo Small disk: page file %W_pagefile_mb% MB, reserved storage off.
  dism /English /Image:W:\ /Set-ReservedStorageState /State:Disabled >> "%LOG%" 2>&1 || echo reserved storage could not be turned off >> "%LOG%"
)

rem --- 4b. first start: SetupComplete.cmd, woa-firstboot.ps1, the answer file, OpenSSH -----------
${begins('4b', 'the first start')}
rem What was chosen, for the self-test on the first desktop: chosen and not there is said there.
mkdir "W:\ProgramData\Maskrom Studio" 2>nul
set "CHOSEN=W:\ProgramData\Maskrom Studio\install-chosen.txt"
> "%CHOSEN%" echo windows
if exist "%STAGE%\rk3576-tools\offline-install.cmd" >> "%CHOSEN%" echo rk3576-tools
if exist "%STAGE%\charsiu\charsiu-desktop-setup.exe" >> "%CHOSEN%" echo charsiu-desktop
if exist "%STAGE%\chrome\defaults.xml" >> "%CHOSEN%" echo chrome
rem Where the staging partitions are, until they are gone: woa-firstboot.ps1's staging-partitions step takes away
rem what a power cut in step 6 leaves.
if exist "%STAGE%\woa-stage.ini" if /i not "%W_stage_disk%"=="sd" copy /y "%STAGE%\woa-stage.ini" "W:\ProgramData\Maskrom Studio\staging.ini" >> "%LOG%" 2>&1
mkdir W:\Windows\Setup\Scripts 2>nul
copy /y "%STAGE%\SetupComplete.cmd" W:\Windows\Setup\Scripts\SetupComplete.cmd >nul || goto :faillog
copy /y "%STAGE%\woa-firstboot.ps1" W:\Windows\Setup\Scripts\woa-firstboot.ps1 >nul || goto :faillog
if exist "%STAGE%\woa-bootnext.ps1" copy /y "%STAGE%\woa-bootnext.ps1" W:\Windows\Setup\Scripts\woa-bootnext.ps1 >nul
if exist "%STAGE%\woa-selftest.ps1" copy /y "%STAGE%\woa-selftest.ps1" W:\Windows\Setup\Scripts\woa-selftest.ps1 >nul
if exist "%STAGE%\rk3576-browser-gpu.ps1" copy /y "%STAGE%\rk3576-browser-gpu.ps1" W:\Windows\Setup\Scripts\rk3576-browser-gpu.ps1 >nul
rem The firmware fetcher, for woa-firstboot.ps1's wifi-firmware step (firstboot.ts): Broadcom's
rem Wi-Fi firmware and Bluetooth patchram are not in the driver package, the script downloads and
rem checks them. The package root's copy, staged for Wi-Fi or Bluetooth (driver-package.ts), wins
rem over the Wi-Fi driver's copy (the only one a package before woa-rk3576 63d1afc had staged).
for /d %%d in ("%STAGE%\rk3576-drivers\bcmwl*") do if exist "%%d\install-firmware.ps1" copy /y "%%d\install-firmware.ps1" W:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 >nul || >> "%LEFT%" echo First start: the Wi-Fi and Bluetooth firmware script.
if exist "%STAGE%\rk3576-drivers\install-firmware.ps1" copy /y "%STAGE%\rk3576-drivers\install-firmware.ps1" W:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 >nul || >> "%LEFT%" echo First start: the Wi-Fi and Bluetooth firmware script.
rem The whole driver package, for woa-firstboot.ps1's driver-package step.
if exist "%STAGE%\rk3576-drivers\package.zip" (
  mkdir "W:\ProgramData\Maskrom Studio" 2>nul
  copy /y "%STAGE%\rk3576-drivers\package.zip" "W:\ProgramData\Maskrom Studio\driver-package.zip" >> "%LOG%" 2>&1
)
rem Fix Wi-Fi (desktop-tools.ts), beside the firmware fetcher it runs.
if exist "%STAGE%\rk3576-drivers\woa-wifi-fix.ps1" copy /y "%STAGE%\rk3576-drivers\woa-wifi-fix.ps1" W:\Windows\Setup\Scripts\woa-wifi-fix.ps1 >nul
rem The package's other firmware scripts (driver-package.ts FirmwareScript: the TaishanPi 4M's G610 and
rem RTL8852B files, found as install.cmd /online finds them), with their list, for woa-firstboot.ps1's
rem driver-firmware step.
if exist "%STAGE%\rk3576-drivers\firmware\scripts.tsv" (
  mkdir W:\Windows\Setup\Scripts\woa-firmware 2>nul
  copy /y "%STAGE%\rk3576-drivers\firmware\*" W:\Windows\Setup\Scripts\woa-firmware\ >nul || goto :faillog
  echo firmware scripts for the first start: >> "%LOG%"
  type "%STAGE%\rk3576-drivers\firmware\scripts.tsv" >> "%LOG%"
)
rem The desktop folder's scripts (desktop-tools.ts): they stay here, the folder holds shortcuts.
for %%f in (woa-desktop-tools.ps1 woa-diag.ps1 woa-ssh-fix.ps1) do if exist "%STAGE%\%%f" copy /y "%STAGE%\%%f" W:\Windows\Setup\Scripts\%%f >nul
if exist "%STAGE%\unattend.xml" (
  rem With an account: Windows skips its setup screens. Always: FirstLogonCommands start the first-boot steps.
  echo Writing the answer file.
  mkdir W:\Windows\Panther 2>nul
  copy /y "%STAGE%\unattend.xml" W:\Windows\Panther\unattend.xml >nul || goto :faillog
)
if exist "%STAGE%\woa-autologon.ps1" (
  rem Automatic sign-in on every start, see setup-files.ts.
  copy /y "%STAGE%\woa-autologon.ps1" W:\Windows\Setup\Scripts\woa-autologon.ps1 >nul || goto :faillog
)
if exist "%STAGE%\openssh\sshd.exe" (
  echo Putting OpenSSH into Program Files.
  xcopy "%STAGE%\openssh" "W:\Program Files\OpenSSH\" /e /i /q /y >> "%LOG%" 2>&1 || goto :faillog
  if exist "%STAGE%\ssh-key\administrators_authorized_keys" copy /y "%STAGE%\ssh-key\administrators_authorized_keys" "W:\Program Files\OpenSSH\administrators_authorized_keys" >nul
)

rem --- 4c. Notepad: only on images whose Notepad app cannot start (trim.ts, notepadFixCmd)
${tries('4c', 'Notepad', 'The Notepad fix')}
if %TRIES% GEQ 2 goto :notepaddone
${notepadFixCmd()}:notepaddone

rem --- 4d. trimming, the Rockchip Tools and Charsiu Desktop (each optional; none stops the install)
if not exist "%STAGE%\woa-trim.cmd" goto :trimdone
${tries('4d-trim', 'trimming', 'Trimming Windows, and Chrome if it was chosen')}
if %TRIES% GEQ 2 goto :trimdone
echo Trimming Windows: apps and background services, as chosen. This takes several minutes.
rem Its own cmd, as the tools below: whatever happens in it, this script goes on.
cmd /c ""%STAGE%\woa-trim.cmd"" || >> "%LEFT%" echo Trimming Windows: not all of it was done.
:trimdone
if not exist "%STAGE%\rk3576-tools\offline-install.cmd" goto :toolsdone
${tries('4d-tools', 'the Rockchip Tools', 'The Rockchip Tools')}
if %TRIES% LSS 2 (
  echo Installing the Rockchip Tools.
  rem Its own cmd: the bundle's script keeps its variables to itself. No /hook:
  rem SetupComplete.cmd above already calls its first-boot step.
  cmd /c ""%STAGE%\rk3576-tools\offline-install.cmd" W:\" >> "%LOG%" 2>&1 || (
    echo The Rockchip Tools could not be installed ^(exit !errorlevel!^); Windows goes on without them. >> "%LOG%"
    >> "%LEFT%" echo The Rockchip Tools: their installer failed.
  )
)
:toolsdone
if exist "%STAGE%\charsiu\charsiu-desktop-setup.exe" (
  echo Charsiu Desktop: its installer, for the first sign-in.
  rem charsiu-desktop.ts: woa-firstboot.ps1 runs it once Windows setup is over.
  mkdir "W:\ProgramData\Maskrom Studio" 2>nul
  copy /y "%STAGE%\charsiu\charsiu-desktop-setup.exe" "W:\ProgramData\Maskrom Studio\charsiu-desktop-setup.exe" >> "%LOG%" 2>&1 || >> "%LEFT%" echo Charsiu Desktop: its installer could not be copied.
  if exist "%STAGE%\woa-charsiu.ps1" copy /y "%STAGE%\woa-charsiu.ps1" W:\Windows\Setup\Scripts\woa-charsiu.ps1 >nul
)
if exist "%LEFT%" (
  echo.
  echo LEFT OUT of this install ^(the self-test on the first desktop says so again^):
  type "%LEFT%"
  echo left out: >> "%LOG%"
  type "%LEFT%" >> "%LOG%"
  mkdir "W:\ProgramData\Maskrom Studio" 2>nul
  copy /y "%LEFT%" "W:\ProgramData\Maskrom Studio\install-left-out.txt" >> "%LOG%" 2>&1
)

rem --- 5. the boot files, last ------------------------------------------------
rem Until here the new Windows cannot be started: its ESP has no \EFI. The firmware puts a Windows whose ESP has
rem \EFI\Microsoft\Boot\bootmgfw.efi before everything else, also before the WinPE this runs from, so a power cut
rem after it would start a half finished Windows. Without it WinPE starts again and the install with it.
rem They are made on the staging volume (exFAT, which no firmware reads), copied to the ESP under another name, and
rem then renamed: one change, so that they are never there in part (a BCD without testsigning refuses the drivers).
rem Not on W:: there they keep the owner and rights of \Windows\Boot, and could not be deleted again.
rem Built on a PC there is no staging volume, and no board to start: straight onto the ESP.
${begins('5', 'the boot files')}
echo Writing the boot files.
set "BD=%STAGE%\EFI"
if exist S:\EFI.new rd /s /q S:\EFI.new >> "%LOG%" 2>&1
set BF=
if not defined STEPS goto :bootdone
${ENTRIES_BEFORE}if exist "%BD%" rd /s /q "%BD%" >> "%LOG%" 2>&1
bcdboot W:\Windows /s %STAGE% /f UEFI >> "%LOG%" 2>&1 && if exist "%BD%\Microsoft\Boot\BCD" set BF=1
if defined BF bcdedit /store "%BD%\Microsoft\Boot\BCD" /set {default} testsigning on >> "%LOG%" 2>&1 || set BF=
if defined BF bcdedit /store "%BD%\Microsoft\Boot\BCD" /set {bootmgr} device partition=S: >> "%LOG%" 2>&1 || set BF=
rem Only some stores have the memory test.
if defined BF bcdedit /store "%BD%\Microsoft\Boot\BCD" /set {memdiag} device partition=S: >> "%LOG%" 2>&1
if defined BF xcopy "%BD%" S:\EFI.new\ /e /i /h /k /r /q /y >> "%LOG%" 2>&1 || set BF=
if exist "%BD%" rd /s /q "%BD%" >> "%LOG%" 2>&1
if defined BF if not exist S:\EFI.new\Microsoft\Boot\BCD set BF=
if defined BF if not exist S:\EFI.new\Microsoft\Boot\bootmgfw.efi set BF=
if defined BF if not exist S:\EFI.new\Boot\bootaa64.efi (
  mkdir S:\EFI.new\Boot 2>nul
  copy /y S:\EFI.new\Microsoft\Boot\bootmgfw.efi S:\EFI.new\Boot\bootaa64.efi >> "%LOG%" 2>&1 || set BF=
)
if not defined BF if exist S:\EFI.new rd /s /q S:\EFI.new >> "%LOG%" 2>&1
:bootdone

rem The restarts of Windows setup must come back to it. Until SetupComplete.cmd (or woa-firstboot.ps1) deletes
rem this file, the firmware follows the boot order unasked and does not start Armbian, even when that is the
rem default system. With the boot files, not before: left behind by an install that stopped it would hide the
rem firmware's list of systems for good.
rem auto: not when the board has another Windows, which the boot order starts first; step 5b sees to that one.
set MARK=%W_os_setup_pending%
if /i "%MARK%"=="auto" (
  set MARK=1
  for %%L in (C D E F G H I J K L M N O P Q R T U V Y Z) do if exist %%L:\Windows\System32\config\SYSTEM set MARK=
)
set ESP=S:\EFI
if defined BF set ESP=S:\EFI.new
if "%MARK%"=="1" (
  mkdir %ESP%\Rockchip 2>nul
  echo Windows setup runs. SetupComplete.cmd deletes this file.> %ESP%\Rockchip\os-setup-pending
  echo os-setup-pending written to the ESP >> "%LOG%"
)
set OTHER=
if /i "%W_os_setup_pending%"=="auto" if not "%MARK%"=="1" (
  set OTHER=1
  echo This board has another Windows too.
  echo another Windows is on this board: no os-setup-pending >> "%LOG%"
)
if defined BF (
  rem Onto the disk before the name that makes them count; on the board only, a PC detaches the disk below.
  if defined STEPS fsutil volume dismount S: >> "%LOG%" 2>&1
  ren S:\EFI.new EFI >> "%LOG%" 2>&1 || (
    ping -n 4 127.0.0.1 >nul
    ren S:\EFI.new EFI >> "%LOG%" 2>&1 || goto :faillog
  )
) else (
  echo The boot files go straight onto the ESP. >> "%LOG%"
  bcdboot W:\Windows /s S: /f UEFI >> "%LOG%" 2>&1 || goto :faillog
  bcdedit /store S:\EFI\Microsoft\Boot\BCD /set {default} testsigning on >> "%LOG%" 2>&1 || goto :faillog
)
if not exist S:\EFI\Boot\bootaa64.efi (
  mkdir S:\EFI\Boot 2>nul
  copy /y S:\EFI\Microsoft\Boot\bootmgfw.efi S:\EFI\Boot\bootaa64.efi >> "%LOG%" 2>&1
)
if not exist S:\EFI\Microsoft\Boot\BCD goto :faillog
rem From here on Windows is finished, and it is what the board starts.
set READY=1
echo Windows is finished and can be started >> "%LOG%"
rem They hold the password (encoded): zero the staging copies. Not before: an install that starts over needs them.
for %%f in (unattend.xml woa-autologon.ps1) do if exist "%STAGE%\%%f" (
  fsutil file setzerodata offset=0 length=1048576 "%STAGE%\%%f" >nul 2>&1
  echo %%f in place, staging copy zeroed >> "%LOG%"
)

${NEXT_START}
`;

export const INSTALL = String.raw`@echo off
rem ---------------------------------------------------------------------------
rem woa-stage.cmd - install Windows onto the disk this WinPE was staged on
rem (the board's eMMC, an SD card or an NVMe drive: W_target).
rem Written by Maskrom Studio; adapted from woa-rk3576's
rem tools/woa-deploy/deploy-windows.cmd (see the comments there for why each
rem step is needed). Run from X:\woa-stage\ by the launcher, with
rem   %1  the staged WinPE volume (drivers in woa-drivers\)
rem   %2  the staging data volume (the Windows image, woa-stage.ini)
rem
rem It is safe to run again after a power cut: partitions other than the
rem firmware and the two staging ones are deleted first. The new Windows
rem cannot be started before step 5, which comes after everything else.
rem ---------------------------------------------------------------------------
setlocal enabledelayedexpansion
set PE=%~1
set STAGE=%~2
set LOG=X:\woa-stage\woa-stage.log
set INI=X:\woa-stage\woa-stage.ini
rem The log's name on the new Windows, and the steps of every attempt, on the staging volume (stage-scripts.ts begins).
set LOGCOPY=woa-stage.log
set "STEPS=%STAGE%\woa-steps.txt"
rem The first steps, one line before and after each, also on the staging volume (:note).
set "EARLY=%STAGE%\woa-early.log"
set READY=
echo Maskrom Studio staged install, %DATE% %TIME% > "%LOG%"
call :note the script runs, cmd %CMDEXTVERSION%, %ComSpec%
rem The board's memory, for the logs "Repair Windows on the board" collects (src/repair/report-parts.ts).
reg query "HKLM\HARDWARE\RESOURCEMAP\System Resources\Physical Memory" /v .Translated >> "%LOG%" 2>&1

for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%INI%") do set "W_%%a=%%b"
rem What the target is called on the screen.
set "TGT=this board's eMMC"
if /i "%W_target%"=="sd" set "TGT=the SD card"
if /i "%W_target%"=="nvme" set "TGT=the NVMe drive"
if /i "%W_stage_disk%"=="sd" set "TGT=the NVMe drive in the board"
if /i "%W_stage_disk%"=="sd" for %%k in (nvme_location nvme_location_len) do (
  if not defined W_%%k (
    echo woa-stage.ini has no %%k. Stopping.
    goto :fail
  )
)
for %%k in (target disk_guid disk_bytes fw_offset fw_size boot_offset data_offset windows_offset_kb image index build) do (
  if not defined W_%%k (
    echo woa-stage.ini has no %%k. Stopping.
    goto :fail
  )
)
set DRIVERS=%PE%\woa-drivers
set AUDIO=%PE%\woa-audio
set WIM=%STAGE%\%W_image%
echo.
echo ======================================================================
echo  Maskrom Studio: installing %W_edition%
echo  ^(%W_windows_name%, build %W_build%, index %W_index%^) onto %TGT%.
if not "%W_fw_offset%"=="none" echo  The firmware partition is kept.
echo  Close this window or press Ctrl+C within 15 seconds to stop;
echo  nothing has been changed yet.
echo ======================================================================
call :note waiting 15 seconds
call :wait 15
call :note the wait is over
type "%INI%" >> "%LOG%"
if exist "%STEPS%" (
  find "step 3 begins" "%STEPS%" >nul && echo This install was cut off before. It starts over.
  echo steps of the attempts before this one: >> "%LOG%"
  type "%STEPS%" >> "%LOG%"
)

call :note the letters S and W
for %%L in (S W) do (
  if exist %%L:\ (
    echo Drive letter %%L: is already in use. Stopping before changing anything.
    goto :fail
  )
)
call :note the drivers and the image
if not exist "%STAGE%\rk3576-drivers\dwcsdhc" if not exist "%DRIVERS%\dwcsdhc\dwcsdhc.inf" (
  echo No driver packages at %DRIVERS%. Stopping.
  goto :fail
)
if not exist "%WIM%" (
  echo %WIM% is missing. Stopping.
  goto :fail
)

rem --- 1. the disk the imager staged: its GPT disk GUID ---------------------
${begins('1', 'the disk')}
rem A WinPE of 24H2 has no wmic: there diskpart says what the disks are.
set WMIC=
for %%w in (wmic.exe wmic.cmd) do if not "%%~$PATH:w"=="" set WMIC=1
call :note wmic: %WMIC%
if not defined WMIC echo no wmic in this WinPE: the disks are read with diskpart >> "%LOG%"
call :disks
call :note the disks:%DISKS%
set DISK=
set NDISK=0
for %%b in (%DISKS%) do (
  > X:\woa-stage\dp.txt echo select disk %%b
  >> X:\woa-stage\dp.txt echo uniqueid disk
  diskpart /s X:\woa-stage\dp.txt > X:\woa-stage\dpout.txt 2>&1
  find /i "%W_disk_guid%" X:\woa-stage\dpout.txt >nul && (
    set DISK=%%b
    set /a NDISK+=1
  )
)
if not "%NDISK%"=="1" (
  echo Expected one disk with GUID %W_disk_guid%, found %NDISK%. Stopping.
  goto :fail
)
call :disksize %DISK%
call :note disk %DISK%, size %SIZE%%GIB%
echo disk=%DISK% size=%SIZE%%GIB% >> "%LOG%"
rem wmic reports the size in whole tracks, a little under the real size; the
rem GUID is what identifies the disk, the size only has to agree in whole GB
rem (1e9 bytes): the digits before the last nine. set /a is 32-bit, so the
rem byte counts themselves (12 digits from 100 GB) are never computed with.
set SGB=
set DGB=
if not "!SIZE:~9,1!"=="" if "!SIZE:~18,1!"=="" set /a SGB=!SIZE:~0,-9! 2>nul
if not "!W_disk_bytes:~9,1!"=="" if "!W_disk_bytes:~18,1!"=="" set /a DGB=!W_disk_bytes:~0,-9! 2>nul
set GBOK=
if defined SGB if defined DGB (
  set /a GBD=DGB-SGB
  if !GBD! GEQ 0 if !GBD! LEQ 1 set GBOK=1
)
rem diskpart's size: whole GiB, rounded.
if not defined WMIC if defined GIB if defined W_disk_gib (
  set /a GBD=W_disk_gib-GIB
  if !GBD! GEQ -1 if !GBD! LEQ 1 set GBOK=1
)
if not defined GBOK (
  if defined WMIC (echo Disk %DISK% is %SIZE% bytes, the staged disk was %W_disk_bytes%. Stopping.) else (echo Disk %DISK% is %GIB% GB, the staged disk was %W_disk_gib% GB. Stopping.)
  goto :fail
)

call :checkfw || goto :fail
call :note the disk is the staged one
echo.
set SDDISK=
if /i "%W_stage_disk%"=="sd" goto :tonvme
if "%W_fw_offset%"=="none" (
  echo Target: disk %DISK% ^(%W_target%^), the staged disk.
) else (
  echo eMMC: disk %DISK%. Firmware partition found at sector 64; it is kept.
)
goto :image

:tonvme
rem --- 1b. the NVMe drive in the board (stage_disk=sd): the staged disk is the SD card ---
set SDDISK=%DISK%
echo SD card ^(this WinPE and the Windows image^): disk %SDDISK%. It is not erased.
echo sd_disk=%SDDISK% >> "%LOG%"
call :findnvme || goto :fail
set DISK=%NVDISK%
call :confirmnvme || goto :end

:image

rem --- 2. the image ---------------------------------------------------------
${begins('2', 'the image')}
dism /English /Get-ImageInfo /ImageFile:"%WIM%" /Index:%W_index% > X:\woa-stage\img.txt 2>&1 || (
  echo DISM cannot read index %W_index% of %WIM%. What it said:
  type X:\woa-stage\img.txt
  goto :faillog
)
type X:\woa-stage\img.txt >> "%LOG%"
set ARCH=
for /f "tokens=2 delims=:" %%a in ('type X:\woa-stage\img.txt ^| find /i "Architecture"') do for %%b in (%%a) do set ARCH=%%b
if /i not "%ARCH%"=="arm64" (
  echo The image reports architecture "%ARCH%", not arm64. Stopping.
  goto :faillog
)
set BUILD=
for /f "tokens=5 delims=. " %%v in ('type X:\woa-stage\img.txt ^| find /i "Version :"') do if not defined BUILD set BUILD=%%v
set /a BNUM=%BUILD% 2>nul
rem max_build=none: a SoC with ARMv8.1 (RK3566), which takes 24H2 and later.
if not defined W_max_build set W_max_build=22631
if /i not "%W_max_build%"=="none" if %BNUM% GTR %W_max_build% (
  echo This image is build %BNUM%. Builds above %W_max_build% are not installed: Windows 11 24H2 and later need ARMv8.1 atomics, which RK3576 lacks.
  goto :faillog
)
if %BNUM% LSS 10000 (
  echo Could not read the image's build number ^(got "%BUILD%"^).
  goto :faillog
)
if exist X:\Windows\System32\certutil.exe if defined W_image_sha256 (
  echo Checking the image's SHA-256. This reads the whole image once.
  certutil -hashfile "%WIM%" SHA256 > X:\woa-stage\hash.txt 2>&1
  find /i "%W_image_sha256%" X:\woa-stage\hash.txt >nul || (
    echo The image on %TGT% does not have the SHA-256 the imager wrote:
    type X:\woa-stage\hash.txt
    goto :faillog
  )
  echo image sha256 matches >> "%LOG%"
) else (
  echo no certutil in this WinPE: the image is checked by DISM /Verify while it is applied >> "%LOG%"
)

rem --- 3. partitions: clear the gap, then ESP + MSR + Windows in it ----------
${begins('3', 'the partitions')}
if /i "%W_stage_disk%"=="sd" (
  call :partnvme || goto :faillog
  goto :apply
)
call :listparts || goto :faillog
> X:\woa-stage\dp.txt echo select disk %DISK%
set NDEL=0
for /l %%i in (%NPART%,-1,1) do (
  > X:\woa-stage\dq.txt echo select disk %DISK%
  >> X:\woa-stage\dq.txt echo select partition %%i
  >> X:\woa-stage\dq.txt echo detail partition
  diskpart /s X:\woa-stage\dq.txt > X:\woa-stage\dqout.txt 2>&1
  set OFF=
  for /f "tokens=2 delims=:" %%o in ('type X:\woa-stage\dqout.txt ^| find /i "Offset in Bytes"') do for %%p in (%%o) do set OFF=%%p
  set KEEP=
  if "!OFF!"=="%W_fw_offset%" set KEEP=1
  if "!OFF!"=="%W_fw2_offset%" set KEEP=1
  if "!OFF!"=="%W_boot_offset%" set KEEP=1
  if "!OFF!"=="%W_data_offset%" set KEEP=1
  if "!OFF!"=="%W_linux_offset%" set KEEP=1
  if not defined OFF set KEEP=1
  if not defined KEEP (
    >> X:\woa-stage\dp.txt echo select partition %%i
    >> X:\woa-stage\dp.txt echo delete partition override
    set /a NDEL+=1
  )
)
echo partitions left over from an earlier attempt: %NDEL% >> "%LOG%"
rem The Windows partition: the whole gap, or the size chosen in the imager
rem (windows_create_mb; 0 is the whole gap).
if not defined W_windows_create_mb set W_windows_create_mb=0
set WSIZE=
if not "%W_windows_create_mb%"=="0" set WSIZE= size=%W_windows_create_mb%
>> X:\woa-stage\dp.txt (
  echo create partition efi size=260 offset=%W_windows_offset_kb%
  echo format quick fs=fat32 label=System
  echo assign letter=S
  echo create partition msr size=16
  echo create partition primary!WSIZE!
  echo format quick fs=ntfs label=Windows
  echo assign letter=W
  echo list partition
)
type X:\woa-stage\dp.txt >> "%LOG%"
echo Creating the Windows partitions.
diskpart /s X:\woa-stage\dp.txt >> "%LOG%" 2>&1 || goto :faillog
if not exist S:\ goto :faillog
if not exist W:\ goto :faillog
call :checkfw || goto :faillog

:apply
set APPLY_OPTS=/Compact /Verify
rem compact=0: a board installed without CompactOS (boards.ts uncompressedWindows).
if "%W_compact%"=="0" set APPLY_OPTS=/Verify
${CONFIGURE}if /i "%W_stage_disk%"=="sd" goto :sddone
rem --- 6. remove the staging partitions, give their space to Windows ---------
rem WinPE goes off the boot path first and is deleted first: with the image gone it could do nothing but wait for
rem somebody at a keyboard. A power cut from here on starts Windows, whose first start takes away what is left
rem (woa-firstboot.ps1, staging-partitions).
${begins('6', 'the staging partitions')}
echo Removing the staging partitions and giving their space to Windows (and the data partition).
ren "%PE%\EFI\Boot\bootaa64.efi" bootaa64.efi.installed >> "%LOG%" 2>&1
set PEL=%PE:~0,1%
set STL=%STAGE:~0,1%
rem How far Windows grows over the freed space (windows_extend_mb: all, none
rem or a number of MiB), then the data partition if one was chosen; what
rem is left stays unallocated (for Linux later, or nothing).
if not defined W_windows_extend_mb set W_windows_extend_mb=all
if not defined W_data_fs set W_data_fs=none
> X:\woa-stage\dp.txt (
  echo select volume %PEL%
  echo delete volume override
  echo select volume %STL%
  echo delete volume override
  echo select volume W
)
if /i "%W_windows_extend_mb%"=="all" (
  >> X:\woa-stage\dp.txt echo extend
) else if /i not "%W_windows_extend_mb%"=="none" (
  >> X:\woa-stage\dp.txt echo extend size=%W_windows_extend_mb%
)
if /i not "%W_data_fs%"=="none" (
  >> X:\woa-stage\dp.txt echo select disk %DISK%
  >> X:\woa-stage\dp.txt echo create partition primary size=%W_data_mb%
  >> X:\woa-stage\dp.txt echo format quick fs=%W_data_fs% label=%W_data_label%
)
>> X:\woa-stage\dp.txt echo list partition
set STEPS=
diskpart /s X:\woa-stage\dp.txt >> "%LOG%" 2>&1 && (
  del /f /q "W:\ProgramData\Maskrom Studio\staging.ini" >nul 2>&1
  echo the staging partitions are gone >> "%LOG%"
) || (
  echo Removing the staging partitions failed. Windows is installed, and tries
  echo again at its first start.
  echo the staging partitions are left to the first start of Windows >> "%LOG%"
)
call :checkfw || goto :faillog
copy /y "%LOG%" W:\Windows\Logs\woa-stage.log >nul

echo.
echo Done. The board restarts into Windows in 15 seconds. The first start
echo takes a few minutes and restarts once. The log is in
echo C:\Windows\Logs\woa-stage.log.
${NEXT_WORDS}if defined W_linux_offset if not "%W_linux_offset%"=="none" (
  echo.
  echo Armbian is on the eMMC too. To start it, choose "Armbian (U-Boot^)" in
  echo the firmware's boot manager; the boot after that is Windows again.
)
if "%W_armbian_sd%"=="1" (
  echo.
  echo Armbian is on the SD card Maskrom Studio wrote. Once Windows has
  echo started, put the card in the SD slot and leave it there. To start
  echo Armbian, choose "Armbian (U-Boot^)" in the firmware's boot manager;
  echo the boot after that is Windows again. If Windows offers to format the
  echo card, say no: Windows cannot read Armbian's file system.
)
call :wait 15
call :ended
wpeutil reboot
goto :end

:sddone
rem --- 6 (stage_disk=sd). the SD card off the boot path -------------------------
rem The card would start WinPE and this install again, and while it holds
rem \sources\boot.wim edk2-rk3576 does not start Armbian as the default, and older
rem releases show no list of systems (newer ones do when something else starts first).
rem WinPE runs from its RAM disk by now, so its files on the card can be renamed.
set STEPS=
${begins('6', 'the SD card')}
set SDOFF=1
ren "%PE%\EFI\Boot\bootaa64.efi" bootaa64.efi.installed >> "%LOG%" 2>&1 || set SDOFF=
ren "%PE%\sources\boot.wim" boot.wim.installed >> "%LOG%" 2>&1 || set SDOFF=
ren "%STAGE%\woa-stage.ini" woa-stage.ini.installed >> "%LOG%" 2>&1 || set SDOFF=
if defined SDOFF (echo the SD card no longer starts WinPE >> "%LOG%") else (echo could not rename WinPE's files on the SD card >> "%LOG%")
copy /y "%LOG%" W:\Windows\Logs\woa-stage.log >nul
echo.
echo ======================================================================
echo  Done. Windows is on the NVMe drive in the board.
echo  TAKE THE SD CARD OUT NOW. The board restarts into Windows in 30
echo  seconds; the first start takes a few minutes and restarts once.
if not defined SDOFF (
  echo  WinPE could not be taken off the card: with the card in, the board
  echo  would start this install again ^(it asks before erasing anything^).
)
echo  The log is in C:\Windows\Logs\woa-stage.log.
${NEXT_WORDS}echo ======================================================================
call :wait 30
call :ended
wpeutil reboot
goto :end

:disks
rem DISKS: the numbers of the disks.
set DISKS=
if defined WMIC (
  for /f "tokens=2 delims==" %%a in ('wmic diskdrive get Index /value ^| find "="') do for %%b in (%%a) do set "DISKS=!DISKS! %%b"
  if defined DISKS exit /b 0
  set WMIC=
)
> X:\woa-stage\dl.txt echo list disk
diskpart /s X:\woa-stage\dl.txt > X:\woa-stage\dlout.txt 2>&1
type X:\woa-stage\dlout.txt >> "%LOG%"
for /f "tokens=2" %%a in ('type X:\woa-stage\dlout.txt ^| find "Disk "') do if not "%%a"=="###" set "DISKS=!DISKS! %%a"
exit /b 0

:disksize
rem %1: a disk. SIZE: its bytes, from wmic; without it GIB, from diskpart's list.
set SIZE=
set GIB=
if defined WMIC (
  for /f "tokens=2 delims==" %%a in ('wmic diskdrive where "Index=%1" get Size /value ^| find "="') do for %%b in (%%a) do set SIZE=%%b
  exit /b 0
)
for /f "tokens=2,4,5" %%a in ('type X:\woa-stage\dlout.txt ^| find "Disk "') do if "%%a"=="%1" (
  if /i "%%c"=="GB" set GIB=%%b
  if /i "%%c"=="TB" set /a GIB=%%b*1024
)
exit /b 0

:partition
rem %1: a partition of the disk, from 1. POFF and PSIZE: its first byte and its bytes; diskpart has no exact size.
set POFF=
set PSIZE=
set /a PIDX=%1-1
if defined WMIC (
  for /f "tokens=1,2 delims==" %%a in ('wmic partition where "DiskIndex=%DISK% and Index=%PIDX%" get StartingOffset^,Size /value ^| find "="') do (
    for %%c in (%%b) do (
      if /i "%%a"=="StartingOffset" set POFF=%%c
      if /i "%%a"=="Size" set PSIZE=%%c
    )
  )
  exit /b 0
)
> X:\woa-stage\dq.txt echo select disk %DISK%
>> X:\woa-stage\dq.txt echo select partition %1
>> X:\woa-stage\dq.txt echo detail partition
diskpart /s X:\woa-stage\dq.txt > X:\woa-stage\dqout.txt 2>&1
for /f "tokens=2 delims=:" %%o in ('type X:\woa-stage\dqout.txt ^| find /i "Offset in Bytes"') do for %%p in (%%o) do set POFF=%%p
set PSIZE=any
exit /b 0

:findnvme
rem Every disk WinPE sees, with what diskpart says of it; exactly one must be the NVMe drive.
set NVDISK=
set NVN=0
> X:\woa-stage\disks.txt echo Disks WinPE sees ^(disk, type, location path, size, model^):
for %%b in (%DISKS%) do call :nvmecheck %%b
type X:\woa-stage\disks.txt >> "%LOG%"
echo nvme candidates: %NVN% >> "%LOG%"
if "%NVN%"=="1" exit /b 0
echo.
if "%NVN%"=="0" (
  echo No NVMe drive was found in the board's M.2 slot. Is the drive fitted,
  echo and does the firmware show it? Nothing was changed.
  if /i "%W_max_build%"=="none" echo The firmware setup has "NVMe in Windows": it must be on.
) else (
  echo %NVN% disks look like the NVMe drive in the board's M.2 slot; there
  echo must be exactly one. Nothing was changed.
)
type X:\woa-stage\disks.txt
exit /b 1

:nvmecheck
rem %1: a disk index. Taken only when diskpart calls it NVMe, its Location Path
rem starts with nvme_location (the M.2 slot's PCIe root complex) and has no USB
rem step, and it is not the staged SD card. Values are read with ! only: they hold ( and ).
set D=%1
set TYP=none
set LOC=none
set MODEL=
set LAST=
> X:\woa-stage\dp.txt echo select disk %D%
>> X:\woa-stage\dp.txt echo detail disk
diskpart /s X:\woa-stage\dp.txt > X:\woa-stage\dd.txt 2>&1
for /f "usebackq tokens=1,* delims=:" %%k in ("X:\woa-stage\dd.txt") do (
  set "K=%%k"
  set "K=!K: =!"
  set "V=%%l"
  rem The disk's name is the line before its ID.
  if /i "!K!"=="DiskID" set "MODEL=!LAST!"
  set "LAST=%%k"
  if /i "!K!"=="Type" for /f "tokens=*" %%v in ("!V!") do set "TYP=%%v"
  if /i "!K!"=="LocationPath" for /f "tokens=*" %%v in ("!V!") do set "LOC=%%v"
)
call :disksize %D%
set DGBN=0
if not "!SIZE:~9,1!"=="" if "!SIZE:~18,1!"=="" set /a DGBN=!SIZE:~0,-9! 2>nul
if defined GIB set /a DGBN=GIB*1074/1000
if defined WMIC for /f "tokens=1,* delims==" %%a in ('wmic diskdrive where "Index=%D%" get Model /value ^| find "="') do set "MODEL=%%b"
set HIT=
if /i "!TYP!"=="NVMe" set HIT=1
set "HEAD=!LOC:~0,%W_nvme_location_len%!"
if /i not "!HEAD!"=="!W_nvme_location!" set HIT=
if not "!LOC:USB=!"=="!LOC!" set HIT=
if "%D%"=="%SDDISK%" set HIT=
set WHY=
if "%D%"=="%SDDISK%" set "WHY= (the SD card this WinPE started from)"
if defined HIT set "WHY= (the NVMe drive in the M.2 slot)"
>> X:\woa-stage\disks.txt echo   disk %D%: !TYP!, !LOC!, !DGBN! GB!WHY!, !MODEL!
if not defined HIT exit /b 0
set NVDISK=%D%
set "NVLOC=!LOC!"
set "NVMODEL=!MODEL!"
set NVGB=!DGBN!
set /a NVN+=1
exit /b 0

:confirmnvme
echo.
echo ======================================================================
echo  About to ERASE the NVMe drive in the board's M.2 slot:
echo    disk %DISK%, about !NVGB! GB
echo    model !NVMODEL!
echo    location !NVLOC!
echo  Every partition on it is deleted and everything on it is lost; then
echo  Windows is installed there. The SD card is not erased.
echo ======================================================================
if !NVGB! LSS 32 (
  echo The drive is !NVGB! GB; Windows needs at least 32 GB. Nothing was changed.
  exit /b 1
)
set ANS=
set /p ANS=Type ERASE to continue, anything else to stop: 
if "!ANS!"=="ERASE" (
  echo erase confirmed for disk %DISK% >> "%LOG%"
  exit /b 0
)
echo Stopped. Nothing was changed. Take the SD card out and restart the board
echo to start it as before.
echo erase not confirmed >> "%LOG%"
exit /b 1

:partnvme
rem The NVMe drive, cleaned, a fresh GPT: ESP, MSR, Windows over the whole drive.
if "%DISK%"=="%SDDISK%" exit /b 1
if not defined NVDISK exit /b 1
if not "%DISK%"=="%NVDISK%" exit /b 1
> X:\woa-stage\dp.txt (
  echo select disk %DISK%
  echo clean
  echo convert gpt
  echo create partition efi size=260
  echo format quick fs=fat32 label=System
  echo assign letter=S
  echo create partition msr size=16
  echo create partition primary
  echo format quick fs=ntfs label=Windows
  echo assign letter=W
  echo list partition
)
type X:\woa-stage\dp.txt >> "%LOG%"
echo Erasing the NVMe drive and creating the Windows partitions.
diskpart /s X:\woa-stage\dp.txt >> "%LOG%" 2>&1 || exit /b 1
if not exist S:\ exit /b 1
if not exist W:\ exit /b 1
exit /b 0

:checkfw
rem An SD card or NVMe drive has no firmware partition to keep.
if "%W_fw_offset%"=="none" exit /b 0
call :partition 1
set P0OFF=%POFF%
set P0SIZE=%PSIZE%
if not "%P0OFF%"=="%W_fw_offset%" goto :badfw
if not "%P0SIZE%"=="any" if not "%P0SIZE%"=="%W_fw_size%" goto :badfw
rem The TaishanPi 1M's firmware has a second partition ("uboot", with the UEFI settings): partition 2.
if not defined W_fw2_offset exit /b 0
call :partition 2
set P1OFF=%POFF%
set P1SIZE=%PSIZE%
if not "%P1OFF%"=="%W_fw2_offset%" goto :badfw2
if not "%P1SIZE%"=="any" if not "%P1SIZE%"=="%W_fw2_size%" goto :badfw2
exit /b 0
:badfw
echo Disk %DISK% partition 1 starts at %P0OFF% and is %P0SIZE% bytes long, not
echo the firmware partition ^(%W_fw_offset%, %W_fw_size%^). Stopping.
exit /b 1
:badfw2
echo Disk %DISK% partition 2 starts at %P1OFF% and is %P1SIZE% bytes long, not
echo the firmware's second partition ^(%W_fw2_offset%, %W_fw2_size%^). Stopping.
exit /b 1

:listparts
> X:\woa-stage\dq.txt echo select disk %DISK%
>> X:\woa-stage\dq.txt echo list partition
diskpart /s X:\woa-stage\dq.txt > X:\woa-stage\parts.txt 2>&1 || exit /b 1
type X:\woa-stage\parts.txt >> "%LOG%"
set NPART=0
for /f "tokens=2" %%p in ('type X:\woa-stage\parts.txt ^| find "Partition "') do if not "%%p"=="###" set /a NPART+=1
exit /b 0

:faillog
echo Something failed. The log follows; it is also in %LOG% and, once the
echo Windows partition exists, in W:\Windows\Logs\woa-stage.log.
type "%LOG%"
if exist W:\Windows copy /y "%LOG%" W:\Windows\Logs\woa-stage.log >nul 2>&1
:fail
echo.
if defined READY (
  echo Windows itself is installed: restart the board to start it.
  goto :end
)
if /i "%W_stage_disk%"=="sd" (
  echo The SD card still holds the install: restarting the board with the
  echo card in runs it again ^(it asks before erasing^). To stop for good,
  echo take the card out.
  goto :end
)
echo The staging partitions are still on %TGT%: restarting the board runs
echo this install again.
if "%W_fw_offset%"=="none" (
  echo To stop for good, take the drive out or write it again from Maskrom Studio.
) else (
  echo To stop for good, write the firmware with "whole image" from Maskrom
  echo Studio or flash.gahingwoo.com.
)
:end
call :ended
endlocal
goto :eof

:note
rem A line for the log and the staging volume, which goes at the end.
>> "%LOG%" echo %TIME% %*
if exist "%STAGE%\woa-stage.ini" >> "%EARLY%" echo %TIME% %*
exit /b 0

:ended
rem For the launcher: the script has said all it has to say.
> X:\woa-stage\ended.txt echo ended
exit /b 0

:wait
rem %1 seconds, without a program: one that is stopped from outside would stop this script too, without a word.
set /a WAITN=%1+1
set WAITS=
:waiting
if not "%TIME:~6,2%"=="%WAITS%" (
  set "WAITS=%TIME:~6,2%"
  set /a WAITN-=1
)
if %WAITN% GTR 0 goto :waiting
exit /b 0
`;

/**
 * host-build.cmd: a finished Windows built on a Windows PC with its own DISM,
 * as Windows on Raspberry's tools do it (the PC may be x64; DISM applies and
 * services an ARM64 image). Run elevated by the app from a folder holding
 * host-build.ini, woa-drivers\ (from the WinPE release), and the generated
 * files of the staged install. Two modes:
 *   disk  an SD card or NVMe drive attached to this PC: cleaned, fresh GPT.
 *   vhd   an expandable VHD the size of the board's eMMC, with the first
 *         64 MiB left free for the firmware partition; the app then writes
 *         its partitions to the eMMC over Maskrom (src/woa/host-image.ts).
 */
export const HOST_BUILD = String.raw`@echo off
setlocal enabledelayedexpansion
set HERE=%~dp0
set HERE=%HERE:~0,-1%
set STAGE=%HERE%
set DRIVERS=%HERE%\woa-drivers
set AUDIO=%HERE%\woa-audio
set LOG=%HERE%\host-build.log
set LOGCOPY=woa-host-build.log
set STEPS=
set INI=%HERE%\host-build.ini
echo Maskrom Studio host build, %DATE% %TIME% > "%LOG%"
for /f "usebackq eol=# tokens=1,* delims==" %%a in ("%INI%") do set "W_%%a=%%b"
for %%k in (mode target source source_kind index build) do (
  if not defined W_%%k (
    echo host-build.ini has no %%k.
    goto :faillog
  )
)
for %%L in (S W) do (
  if exist %%L:\ (
    echo Drive letter %%L: is in use on this PC. Free it and try again.
    goto :faillog
  )
)

rem --- the image: install.wim inside the ISO, mounted read-only ----------------
set ISOL=
if /i "%W_source_kind%"=="iso" (
  echo Mounting the ISO.
  for /f %%d in ('powershell -NoProfile -Command "(Mount-DiskImage -ImagePath '%W_source%' -PassThru | Get-Volume).DriveLetter"') do set ISOL=%%d
  if not defined ISOL (
    echo The ISO could not be mounted.
    goto :faillog
  )
  set WIM=!ISOL!:\%W_inner%
) else (
  set WIM=%W_source%
)
dism /English /Get-ImageInfo /ImageFile:"%WIM%" /Index:%W_index% > "%HERE%\img.txt" 2>&1 || goto :faillog
type "%HERE%\img.txt" >> "%LOG%"
set BUILD=
for /f "tokens=5 delims=. " %%v in ('type "%HERE%\img.txt" ^| find /i "Version :"') do if not defined BUILD set BUILD=%%v
set /a BNUM=%BUILD% 2>nul
if %BNUM% GTR 22631 (
  echo This image is build %BNUM%. Builds above 22631 are not installed: Windows 11 24H2 and later need ARMv8.1 atomics, which RK3576 lacks.
  goto :faillog
)

rem --- the target ---------------------------------------------------------------
if /i "%W_mode%"=="vhd" (
  echo Making a virtual disk the size of the eMMC.
  if exist "%W_vhd_path%" del /f /q "%W_vhd_path%"
  > "%HERE%\dp.txt" (
    echo create vdisk file="%W_vhd_path%" maximum=%W_vhd_mb% type=expandable
    echo select vdisk file="%W_vhd_path%"
    echo attach vdisk
    echo convert gpt
    echo create partition efi size=260 offset=65536
    echo format quick fs=fat32 label=System
    echo assign letter=S
    echo create partition msr size=16
    echo create partition primary
    echo format quick fs=ntfs label=Windows
    echo assign letter=W
  )
) else (
  set SIZE=
  rem Not wmic: Windows 11 24H2 and later no longer have it. The same Win32_DiskDrive size.
  for /f %%a in ('powershell -NoProfile -Command "(Get-CimInstance Win32_DiskDrive -Filter 'Index=%W_disk_number%').Size"') do set SIZE=%%a
  set SZA=!SIZE!x
  set SZB=%W_disk_bytes%x
  if not "!SIZE:~0,2!!SZA:~11,1!!SZA:~12,1!"=="%W_disk_bytes:~0,2%!SZB:~11,1!!SZB:~12,1!" (
    echo Disk %W_disk_number% is !SIZE! bytes, not the %W_disk_bytes% bytes chosen. Stopping.
    goto :faillog
  )
  rem Another drive may have got the number since it was chosen (shared/drive-id.ts).
  powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%\same-drive.ps1" > "%HERE%\same-drive.txt" 2>&1
  if errorlevel 1 (
    type "%HERE%\same-drive.txt"
    echo Refresh the list and choose the drive again. Nothing was written. Stopping.
    goto :faillog
  )
  echo Partitioning disk %W_disk_number%.
  > "%HERE%\dp.txt" (
    echo select disk %W_disk_number%
    echo clean
    echo convert gpt
    echo create partition efi size=260
    echo format quick fs=fat32 label=System
    echo assign letter=S
    echo create partition msr size=16
    echo create partition primary
    echo format quick fs=ntfs label=Windows
    echo assign letter=W
  )
)
type "%HERE%\dp.txt" >> "%LOG%"
diskpart /s "%HERE%\dp.txt" >> "%LOG%" 2>&1 || goto :faillog
if not exist S:\ goto :faillog
if not exist W:\ goto :faillog

if /i "%W_target%"=="nvme" (set APPLY_OPTS=/Verify) else (set APPLY_OPTS=/Compact /Verify)
if "%W_compact%"=="0" set APPLY_OPTS=/Verify
${CONFIGURE}
mkdir W:\Windows\Logs 2>nul
copy /y "%LOG%" W:\Windows\Logs\woa-host-build.log >nul
call :release
echo WOA-HOST-BUILD-OK
echo WOA-HOST-BUILD-OK >> "%LOG%"
exit /b 0

:release
rem The letters first, each on its own: a virtual disk detached with them keeps S: and W: reserved, and the
rem next build on this PC stops at "The specified drive letter is not free to be assigned".
if /i "%W_mode%"=="vhd" for %%L in (S W) do if exist %%L:\ (
  > "%HERE%\dr.txt" echo select volume %%L
  >> "%HERE%\dr.txt" echo remove letter=%%L
  diskpart /s "%HERE%\dr.txt" >> "%LOG%" 2>&1
)
if /i "%W_mode%"=="vhd" (
  > "%HERE%\dq.txt" (
    echo select vdisk file="%W_vhd_path%"
    echo detach vdisk
  )
) else (
  > "%HERE%\dq.txt" (
    echo select volume S
    echo remove letter=S
    echo select volume W
    echo remove letter=W
  )
)
diskpart /s "%HERE%\dq.txt" >> "%LOG%" 2>&1
if defined ISOL powershell -NoProfile -Command "Dismount-DiskImage -ImagePath '%W_source%'" >> "%LOG%" 2>&1
exit /b 0

:faillog
call :release
echo WOA-HOST-BUILD-FAILED
echo WOA-HOST-BUILD-FAILED >> "%LOG%"
exit /b 1
`;

export const crlf = (s: string): Uint8Array => new TextEncoder().encode(s.replace(/\r?\n/g, '\r\n'));
