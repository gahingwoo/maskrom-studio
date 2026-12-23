@echo off
rem Read-only test of Rockchip's Rockusb driver: ld, db, ld, rfi.
rem Nothing is written to the eMMC. The loader runs from memory only.
rem Use this rkdeveloptool.exe for ld, db and rfi only. Never write an image
rem with it: above 2 GB it gets the file size wrong and can report success
rem without writing anything.
setlocal
cd /d "%~dp0"
set R=result.txt
echo Rockusb test %DATE% %TIME% > %R%
ver >> %R%
call :driver "before"
call :run ld
if errorlevel 1 (
  echo STOPPED: no board on the Rockusb driver >> %R%
  goto end
)
call :run db rk3576_spl_loader.bin
if errorlevel 1 (
  echo STOPPED: db failed >> %R%
  call :driver "after db"
  goto end
)
powershell -NoProfile -Command "Start-Sleep 5"
call :driver "after db"
call :run ld
call :run rfi
:end
echo. >> %R%
echo ==== log folder ==== >> %R%
if exist log\ type log\* >> %R% 2>nul
echo DONE >> %R%
type %R%
echo.
echo Send the file result.txt
if not "%1"=="nopause" pause
exit /b 0

:run
echo. >> %R%
echo ==== rkdeveloptool %* ==== %TIME% >> %R%
rkdeveloptool.exe %* >> %R% 2>&1
set E=%ERRORLEVEL%
echo exit code %E%, %TIME% >> %R%
if not "%E%"=="0" exit /b 1
exit /b 0

:driver
echo. >> %R%
echo ==== driver %~1 ==== >> %R%
powershell -NoProfile -Command "Get-CimInstance Win32_PnPEntity | Where-Object DeviceID -like 'USB\VID_2207*' | ForEach-Object { $d=$_; $p=Get-CimInstance Win32_PnPSignedDriver | Where-Object DeviceID -eq $d.DeviceID; '{0} | {1} | service {2} | error {3} | {4} {5} {6}' -f $d.DeviceID,$d.Name,$d.Service,$d.ConfigManagerErrorCode,$p.DriverProviderName,$p.DriverVersion,$p.InfName }" >> %R% 2>&1
exit /b 0
