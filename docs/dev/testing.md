# Board checks still to do

CI (unit tests, MaskROM through the WASM against a pretend board, Electron
end-to-end runs, screenshots) is not a board. This is what still needs real
hardware. When an item passes, move it to "Tested" with the date and what
was seen. Procedure: [hardware-test](hardware-test.md).

## Untested

- **ROCK 4D, Windows onto the board's NVMe drive from an SD card**
  (`board-nvme`, Simple mode's default there): the firmware starts WinPE
  from the card; WinPE sees the card (dwcmshc) and the NVMe drive; diskpart
  `detail disk` gives the drive Type `NVMe` and a Location Path starting
  `PCIROOT(0)#` (the prefix in boards.ts is a reading of the DSDT, never
  seen); a USB stick and the card are listed but not taken; a wrong answer
  to ERASE changes nothing; after the install `bootaa64.efi`, `boot.wim`
  and `woa-stage.ini` on the card are renamed, a reboot with the card in
  reaches Windows; os-setup-pending removed by SetupComplete; a board whose
  DefaultBootOs was Armbian still reaches Windows through setup.

- **TaishanPi 1M Windows on the eMMC** (Advanced mode; needs a quartz64_uefi
  release with the 1M ACPI and a woa-rockchip release with RK3566 drivers,
  neither out yet): the staged WinPE boots from the eMMC behind the
  firmware; wmic lists `loader` and `uboot` as partitions 1 and 2 (the
  script checks both); Windows applies into the ~11 GB left while staged
  (23H2 and 24H2 ESD); the page file (2 GB), reserved storage off; the
  firmware and its settings survive; with usbehci_nointerlocked downloaded
  (22631) the USB-A port works, skipped it has no driver; 24H2 without it.
- **TaishanPi 1M (RK3566), Armbian onto the eMMC**, both modes: the live
  line turns green for 2207:350a; `db` with the pinned rk356x loader, the
  size from `rfi` (30535680 sectors on the 16 GB unit), the whole image at
  sector 0 and the last 33 sectors zeroed; Armbian vendor and current boot.
  The same from REC (factory U-Boot download mode, no `db`). The GND and MSK
  pads, the USB-C port and the Get ready picture as the page describes them.
- **TaishanPi 1M UEFI firmware** (quartz64_uefi v2.3-tspi1m.1), Advanced
  mode: "whole image" over the factory eMMC and over Armbian, then the board
  starts UEFI from the eMMC; "keep the partitions" on that eMMC keeps a
  changed UEFI setting; "keep the partitions" on the factory eMMC is
  refused; the copy of the settings on the PC; "Reset to MaskROM" in the
  Boot Manager gives 2207:350a; Armbian written afterwards replaces it.
- **Staged Windows on the eMMC** and the setup options: see
  hardware-test sections 2 and 2b, both boards.
- **Trimming**, recommended set, staged and PC build: listed apps gone,
  OneDrive not started, no Copilot or Widgets, SysMain disabled, WSearch
  delayed, Windows Update and activation working, Store present; a new user
  gets the classic menu; woa-stage.log shows each step. Edge gone, WebView2
  apps (the RK3576 monitor) working, Chrome installed after its signature
  check and the default for a new user. Whether Edge returns after a
  cumulative update.
- **RK3576 tools**: tray monitor and widget at first sign-in, counters task,
  listed in Settings, Apps.
- **Pulling the cable during a write** (loader and wl, both boards): "The
  board was disconnected", the live line green again after re-entering
  MaskROM, Try again finishes; the same for an SD card pulled from the
  reader. Report a problem has nothing personal in it on all three hosts;
  Save full log writes the file.
- **Live MaskROM line**: green within two seconds of entering MaskROM on
  Linux, macOS and Windows; without WinUSB it says the driver is missing,
  then green after Zadig; unplugging resets it; the write right after still
  finds the board.
- **Copy before a write**: Armbian, factory image, firmware and Windows on
  both boards each leave gpt-sectors-0-33.bin, nvdata-sector-43648-384.bin
  (when there were settings) and backup.txt with matching SHA-256; the
  folder is named on the confirmation and result.
- **Staged onto SD or NVMe from macOS**: one password dialog, write and
  read-back through rawdisk `--regions` with a real reader and USB NVMe
  enclosure on Apple silicon and Intel, disk ejected; then WinPE installs
  from it on the CM5-IO (SD, NVMe) and JLCLab (LCKFB) TaishanPi 3M (SD). CI only writes
  RAM disks.
- **Staged onto SD or NVMe from Linux**: the same; only the note that the
  PC build needs Windows.
- **Windows image checks**: x64 and 24H2 ISOs refused; NTriver 23H2 VL Pro
  and UUP dump ISOs accepted; Windows 10 and 21H2 with the notice.
- **Disk layout**: 40 GB Windows, exFAT data partition, 8 GB free on the
  TaishanPi 3M; diskpart's `size=` and `extend size=` do what woa-stage.ini
  asks; the data partition appears.
- **Windows + Armbian on one eMMC**: see
  [hybrid-and-presets](hybrid-and-presets.md#to-check-on-a-board).
- **ROCK 4D, Windows on NVMe + Armbian on SD**: all of it, see the same
  page. CI: the check against the pretend board (both SPLs) in
  scripts/electron-rock4d-e2e.mjs, the wizard and the stop before any
  write in scripts/electron-rock4d-hybrid-e2e.mjs.
- **CM5-IO, Windows on eMMC or NVMe + Armbian on SD**: the eMMC SPL check
  over MaskROM, the loader kept running into the staged install, the card
  written after it. CI: both SPLs and the NVMe variant in
  scripts/electron-cm5io-hybrid-e2e.mjs (screenshots in the CI artifact).
- **WinPE texts per target**: the screen names eMMC, SD card or NVMe drive;
  only string checks in CI (test/host-build.test.ts), no cmd.exe run.
- **Self-test**: the message box, the report file, the issue link.
- **Armbian onto the eMMC**: vendor and edge on both boards; first 32 MiB
  equal; the board starts Armbian.
- **Every Armbian image**: GNOME and KDE Plasma on Ubuntu resolute onto the
  eMMC and a 16 GB SD card on both boards; an 8 GB card refused for a
  desktop; the index read on Windows and macOS (only Linux so far).
- **Factory update.img**: never run with a real one.
- **Firmware upgrade keeping Windows**: installed version read, nvdata
  saved, boot entries and settings still there, Windows starts.
- **Armbian or SD firmware onto SD or USB**: write and read-back on all
  three hosts; CM5-IO starts the card only with no eMMC bootloader,
  TaishanPi 3M never by itself.
- **Coming from WoA RK3576 Imager**: settings, theme, language carried
  over; the .deb replaces the old package.
- **Clear cache**: size shown, list of what goes, backups kept unless
  ticked, refused during a write, freed size shown.
- **Windows window**: mouse wheel and touchpad scrolling on x64 and arm64,
  1366x768 at 125%, no stray text selection.
- **Windows arm64 package**: drive list, SD write, MaskROM.
- **Release tiers**: firmware and WinPE on Prerelease and CI; the app
  updating itself from `ci` on each OS.
- **Simple mode**: its three tasks on both boards from a new install; the
  flashing-mode instructions (TaishanPi pads and F4, CM5-IO button);
  switching modes keeps the board; the reset dialog.
- **Targets per board**: only boards.ts targets offered. Windows from SD
  has not run on any board. The ROCK 4D's
  Chinese MaskROM steps are new text.
- **ROCK 4D SPI NOR firmware**: "UEFI firmware" and "keep the settings"
  over MaskROM (`cs 9`, size check, the 16 MiB copy, read-back), and on
  the board itself with flashcp; only against the pretend board so far
  (scripts/electron-rock4d-e2e.mjs). Steps in hardware-test.md.
- **Mode menu**: masthead menu, the dialog going back to Simple, Settings'
  copy, at 100% and 125%.
- **Language, keyboard, time zone pickers** ("Skip setup"): a staged
  install with picked values (zh-CN with Microsoft Pinyin, en-GB with
  0809:00000809, a non-UTC zone) comes up in that language, keyboard and
  zone. A language the image cannot display (en-NZ on an en-US image,
  UILanguage en-NZ) has not run: whether setup stays in en-US or stops.
  The preselection on Windows and macOS hosts (app.getSystemLocale, the
  IANA zone there); only Linux so far. In CI:
  scripts/electron-setup-pickers-e2e.mjs.

## Tested

- **ROCK 4D, Windows onto NVMe** (2026-11-26): staged from the PC, WinPE
  installed it, desktop reached, the driver package installed, Ethernet
  working after the firmware's RTL8211F delay fix (edk2-rk3576 e43c6d9).
  Found SSH blocked on a Public first network (fixed since).
