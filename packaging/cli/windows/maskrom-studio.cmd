@echo off
rem The command line of Maskrom Studio, in the folder "bin" that the installer
rem puts on the PATH. Without arguments it opens the window. With arguments the
rem app's own program runs as plain Node: cmd waits for it and gets its exit
rem code. Paths are relative to this file, so an update changes nothing here.
setlocal
if "%~1"=="" goto window
set "ELECTRON_RUN_AS_NODE=1"
set "NODE_OPTIONS="
"%~dp0..\maskrom-studio.exe" "%~dp0..\resources\app.asar\build\ai\launcher.js" %*
exit /b %ERRORLEVEL%
:window
set "ELECTRON_RUN_AS_NODE="
start "" "%~dp0..\maskrom-studio.exe"
exit /b 0
