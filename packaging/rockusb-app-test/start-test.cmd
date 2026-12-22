@echo off
rem Starts Maskrom Studio in its Rockusb test mode (docs/dev/rockusb.md).
rem MASKROM_STUDIO_ROCKUSB_BLOCK: sectors per command, 128 unless set. Leave it.
setlocal
cd /d "%~dp0"
set MASKROM_STUDIO_ROCKUSB_TEST=1
start "" "app\maskrom-studio.exe"
