# Changelog

## 0.2.0 (unreleased)

Maskrom Studio ("Install and restore systems and UEFI firmware on
Rockchip boards"): repository gahingwoo/maskrom-studio, app id
com.gahingwoo.MaskromStudio. Settings from an earlier install are carried
over on the first start.

- Windows self-test: on a fresh install it no longer pops up for things
  that are expected. Hardware with no Windows driver on purpose (the EC20
  modem's interfaces, the Wi-Fi chip's extra SDIO functions FN_2 and FN_3,
  SDIO Wi-Fi on Windows 11, the CM5-IO's optional Bluetooth, the ROCK 4D's
  AIC8800) is listed in the report under "Known, no action needed" when no
  driver is installed for it; a driver that is there and fails is still a
  problem. A network that is not connected yet is a note. When nothing needs
  a look, the first run shows nothing and saves the report under
  %LOCALAPPDATA%\Maskrom Studio; otherwise a short message lists the
  problems, offers the GitHub report and saves the full report on the
  desktop. The Self-test shortcut always shows the report. The storage test
  failed with "Access to the path 'C:\woa-selftest.bin' is denied": it ran
  as the signed-in user and wrote to the root of C:. It now writes to the
  user's TEMP folder and deletes the file.
- Windows 10: OpenSSH, Chrome, the RK3576 tools, Charsiu Desktop, the
  self-test and automatic sign-in were never set up. Windows 10 IoT
  Enterprise with an OEM key does not run SetupComplete.cmd, and the RunOnce
  fallback never ran either: Windows skips Run and RunOnce commands longer
  than 260 characters, which the native-ARM64 wrapper made every one of
  them (on Windows 11 too, for Charsiu Desktop and the self-test). The
  first-boot work is now woa-firstboot.ps1: each step (SSH, clock, Wi-Fi
  firmware, Chrome, RK3576 tools, browser switch cleanup, desktop folder,
  automatic sign-in, answer file cleanup; per user: Charsiu Desktop,
  self-test) is checked by its result, run only when that is missing, tried
  at most 3 times and recorded under HKLM\SOFTWARE\Maskrom Studio\FirstBoot.
  It is started by SetupComplete.cmd (Windows 11), by the answer file's
  FirstLogonCommands, by a short HKLM Run value and by a SYSTEM task at
  every start and sign-in, which remove themselves when everything is done.
  Log: C:\Windows\Logs\woa-firstboot.log. An installed board is repaired by
  copying the new SetupComplete.cmd and woa-firstboot.ps1 to
  C:\Windows\Setup\Scripts and running woa-firstboot.ps1 -Phase Kick as
  administrator.
- Windows 10 on Arm runs Windows PowerShell as an x86 program, so automatic
  sign-in on every start wrote WOW6432Node instead of the Winlogon key
  Windows reads; it now writes the 64-bit view.
- TaishanPi 3M and CM5-IO: a Windows install turns on "SDIO Wi-Fi" in the
  UEFI settings (off by default), without which Windows has no Wi-Fi device,
  and the first boot fetches the Broadcom firmware where the Wi-Fi driver is
  installed.
- Windows install on the eMMC: a fresh install by default. The chosen
  edk2-rk3576 firmware is written first (keeping the board's saved UEFI
  settings when valid, the default system set on top), then the new
  partition table and Windows, so a board whose boot area was wiped starts
  again. Advanced mode can keep the firmware instead; every install that
  relies on the board's firmware now checks over MaskROM that it is there
  (boot loader at sector 64, this board's FIT) before writing anything.
- The Windows install can take its RK3576 driver package from another
  woa-rk3576 release than WinPE (Advanced mode: stable, pre-release or the
  CI build). A Windows 10 image defaults to the newest release whose
  package has Windows 10 drivers, with a warning when one without them is
  chosen. The release used is in the review, the install log and on the
  board.
- ROCK 4D: the 16 MiB copy of the SPI NOR flash taken before a write over
  MaskROM could not be saved (the backup limit was 1 MiB), so every such
  write stopped before writing.
- UEFI settings over MaskROM (Advanced mode): read the board's firmware
  settings, change them, reset them to defaults or write back a saved copy;
  or set them with a firmware write. Not tried on a board yet.
- Windows and Armbian on one board: the install asks which system starts
  by default (none preselected) and how long the firmware lists the
  systems at boot, and writes both into the board's UEFI settings. Needs
  edk2-rk3576 with "Default Boot Entry" Armbian and "OS Selection Timeout"
  (not released yet); with older firmware the board starts Windows.
- Windows and Armbian on one eMMC (TaishanPi 3M, Advanced mode): Armbian's
  root partition at the end of the eMMC, its U-Boot in the firmware slot,
  started from the firmware's "Armbian (U-Boot)" boot option.
- Radxa ROCK 4D: Windows on the NVMe drive and Armbian (vendor or edge,
  Armbian's own image) on an SD card in one job, Advanced mode. The board's
  SPL is read over MaskROM first: without the Armbian one-shot (new U-Boot
  SPL, not in a release yet) nothing is written.
- Edge, Chrome and WebView2 render on the GPU at WDDM 2.x: woa-rk3576's
  rk3576-browser-gpu.ps1 adds --disable-direct-composition to their launch
  paths at the first start and keeps it there after browser updates.
- NTriver is the recommended place to get Windows for everyone, not only
  in mainland China.
- An in-app update no longer leaves files behind: the DMG in Downloads is
  removed once the new app is in place (macOS), and the download folders an
  update used are cleared at the next start (all systems).
- Stable releases: edk2-rk3576 0.5.0 and woa-rk3576 0.5.0. Windows on the
  Radxa ROCK 4D with that firmware, whose image has ACPI tables.
- What the chosen firmware supports, per board, from the release's
  FEATURES.json, listed where the firmware is chosen. Windows is refused
  with a pointer to the CI builds when the board's image has no ACPI
  tables, and Armbian next to Windows is offered only when the image has
  "Armbian (U-Boot)".
- Charsiu Desktop is installed on Windows by default (the app only, no
  model): charsiu-desktop 0.3.0's arm64 installer, checked against its
  SHA-256 and installed for the first user who signs in. It can be turned
  off in Advanced mode. The installer is read from charsiu-desktop's
  stable release once that release's SHA256SUMS.txt matches its files
  (0.3.1 on); until then v0.3.0's installer is pinned.
- The RK3576 Windows driver package is installed automatically: the
  woa-rk3576 release's rk3576-drivers-arm64.zip (GPU, video decoder, NPU,
  audio, storage, network and the rest), checked against the release's
  SHA-256, with each board's own list. "Add a driver folder" is now only
  for extra drivers.
- An "RK3576 Tools" folder (Chinese name on a Chinese Windows) on the
  Public Desktop, shortcuts only: self-test, RK3576 Monitor, drivers guide,
  collect diagnostics, fix SSH, user guide.
- A self-test on Windows' first desktop, with an optional prefilled GitHub
  issue.
- "Sign in automatically" for a Windows install that skips setup: signs in
  on every start, with the password kept as an LSA secret instead of plain
  text in the registry.
- "Skip setup": language, keyboard and time zone are searchable lists
  with names (Microsoft's language and input profile tables, CLDR's
  Windows zones) instead of typed codes, preselected from this computer.
- Windows image vetting: architecture and build from the image, what was
  found shown, and where to get 23H2 ARM64.
- WinPE's install screen names the disk it installs to (eMMC, SD card or
  NVMe drive) and gives the eMMC timing only for the eMMC.
- Firmware upgrade that keeps Windows and the UEFI settings.
- Radxa ROCK 4D: "UEFI firmware, keep the settings" for its SPI NOR flash
  (sectors 0 to 32255; the settings at 0xFC0000 stay). Every ROCK 4D write
  over MaskROM selects the SPI NOR (`cs 9`), refuses any other storage,
  checks the image is the ROCK 4D's, copies the whole flash to the PC first
  and reads back what it wrote.
- Armbian or a factory update.img onto the whole eMMC.
- Experimental, Advanced mode: Windows and Armbian on one eMMC (TaishanPi
  3M): Armbian's root partition at the end of the eMMC, its U-Boot in the
  firmware slot, started from the firmware's "Armbian (U-Boot)" boot
  option.
- Experimental, Advanced mode: Radxa ROCK 4D with Windows on the NVMe
  drive and Armbian (vendor or edge, Armbian's own image) on an SD card in
  one job. The board's SPL is read over MaskROM first: without the Armbian
  one-shot (edk2-rk3576 0.5.0 or later) nothing is written.
- How to get a Windows 11 23H2 ARM64 image with UUP dump (docs).
- About Maskrom Studio.

## First version

Forked from Roxora Imager 0.1.10 (its changelog is in the git history
before this fork).

- Windows 11 23H2 on the eMMC of the LCKFB TaishanPi 3M and ArmSoM CM5-IO
  over Maskrom, without a USB stick: the app writes woa-rk3576's WinPE and
  the Windows image into the free space of the eMMC, and the board installs
  Windows from there by itself (docs/DESIGN.md).
- The Windows image is a 23H2 ARM64 ISO, install.wim or install.esd, read
  in place; x64 images and builds newer than 25999 are refused.
- edk2-rk3576 firmware from its latest release, "whole image" or "keep the
  partitions", with edk2-webflash's board list and sectors. "Keep the
  partitions" is refused on an eMMC without the edk2-rk3576 layout.
- On an RK3576 board under Linux, the app writes that board's own eMMC or
  SPI NOR, refusing a disk that is mounted, and reads everything back.
- The WinPE image on a USB drive, for the procedure without this app.
- Windows comes out configured: the drivers' test certificates trusted,
  extra driver folders, OpenSSH server (on by default), and a choice
  between Windows' own setup and none at all (a local administrator from
  the name and password given, straight to the desktop).
- English and Simplified Chinese, following the system language.
- Windows onto an SD card or an NVMe drive attached to the PC as well as
  the eMMC, staged for the board to install; and on a Windows PC, built
  finished with DISM (for the eMMC into a virtual disk written over
  Maskrom).
- Not yet run on hardware.
