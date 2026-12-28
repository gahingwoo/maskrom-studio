# Board checks still to do

CI (unit tests, MaskROM through the WASM against a pretend board, Electron
end-to-end runs, screenshots) is not a board. This is what still needs real
hardware. When an item passes, move it to "Tested" with the date and what
was seen. Procedure: [hardware-test](hardware-test.md).

## To check

- **Factory system on an SD card** ([sd-cards](sd-cards.md)): a maker's Linux
  `update.img` on a card in a TaishanPi 1M, a complete image in a TaishanPi 4M
  and a CM5-IO, each with an erased eMMC and the serial log: the system starts
  from the card. Then the same card with the maker's system on the eMMC: which
  one starts. On a TaishanPi 3M with an erased eMMC: whether a card made for
  it starts at all.
- **Partitions page** (Advanced mode), on a TaishanPi 3M, 1M and 4M: the table
  and contents are right, "Can be read" says 32 MiB or all of it, a backup
  equals what the running system reads from the same sectors, a partition
  written back starts as before, an imported table is taken by the maker's
  U-Boot. CI: scripts/electron-partitions-e2e.mjs, a pretend board.
- **Firmware files without a network**: Windows on a TaishanPi 3M, 1M and 4M
  with no cable until the desktop: Wi-Fi lists networks and a Bluetooth LE
  mouse works (4M: the GPU too) at the first sign-in, no extra restart;
  `woa-selftest.ps1 -Console` says PASS.
- **Simple mode, "Install or update the boot firmware"**: on a TaishanPi 3M
  or CM5-IO with an empty eMMC, with the factory system and with Armbian,
  and on a ROCK 4D whose SPI flash holds no edk2-rk3576: what was found is
  right, Cancel leaves the old system starting, the fresh install starts
  UEFI; with the firmware there, the update keeps Windows and the settings.
  CI: scripts/electron-simple-firmware-e2e.mjs, a pretend board.
- **Orange Pi 5 Pro (RK3588S)**, Advanced mode, firmware from a file: the MaskROM button with a USB-A to
  USB-A cable in the upper USB 3.0 port gives 2207:350b; `db` with the
  rk3588 loader (v1.16.113) brings up its LPDDR5; `rfi` reports the module's
  size; "whole image" then UEFI starts from the eMMC; "keep the partition
  table" over an installed Windows keeps it and a changed setting; Windows 11
  staged behind the firmware reaches the desktop with the eight drivers of
  `driversFrom` bound; Armbian's image over the eMMC boots.
- **TaishanPi 4M (RK3588), MaskROM and Armbian onto the eMMC**, both modes:
  MSK plus RST on the OTG USB-C port gives 2207:350b and the live line
  turns green; `db` with the pinned rk3588 loader (v1.16.113, built from
  rkbin, byte for byte the one that ran); `rfi` reports 121110528 sectors
  on the 64 GB unit; the whole image at sector 0, the last 33 sectors zeroed,
  Armbian boots. The images come from a pre-release of armbian/community
  (26.11.0-trunk.179 on 2026-12-26). On Windows only in a test build
  ([rockusb.md](rockusb.md#test-mode)).
- **TaishanPi 4M UEFI firmware** (edk2-rk3588 v1.1-tspi4m.1): the release is found and the two choices
  open; "whole image" over the factory eMMC and over Armbian, then UEFI
  starts from the eMMC; "keep the partition table" over an installed
  Windows writes from sector 34 only, Windows still boots and a changed
  UEFI setting survives (sector 15872 untouched); refused on the factory
  eMMC; the settings copy on the PC holds sectors 15872..16255.
- **TaishanPi 4M Windows on the eMMC** (that release and woa-rockchip 0.8.0
  or later): 22621 refused, 22631 and 26100 taken;
  the staged WinPE boots behind the firmware, dwcsdhc sees the RK3588 eMMC
  (RKCP0D40 at 0xFE2E0000); wmic lists `uboot` as partition 1; the driver
  package installs rknpu below 26100 and rknpumcdm from 26100, wp-dwcmshc
  for the SD card; the firmware and its settings survive; OOBE reached.
- **TaishanPi 4M, Windows and Armbian on one eMMC** (edk2-rk3588 v1.1-tspi4m.3,
  an Armbian image of armbian/community with vendor 6.1, 64 GB), with the
  feature switched on for the run: the check of the SPL passes; WinPE takes
  partition 1 of 2048..131071 as the firmware's and puts the ESP at 131072;
  Windows grows up to Armbian and not further; the list of systems shows Windows
  and "Armbian (eMMC)", with the default and the time chosen in the app; Armbian
  starts from the eMMC, its first start grows the root file system and leaves
  the partition table alone; Windows starts again after it; Windows setup is not
  interrupted by Armbian as the default; "keep the partition table" afterwards
  keeps both; Windows alone over both makes Windows the default. CI: the pages
  and every write in scripts/electron-tspi4m-dual-e2e.mjs.

- **TaishanPi 1M Windows on the eMMC** (quartz64_uefi v2.3-tspi1m.4 and
  woa-rockchip 0.7.0 or later): the staged WinPE boots from the eMMC behind the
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
- **Rockchip Tools**: tray monitor and widget at first sign-in, counters task,
  listed in Settings, Apps.
- **Pulling the cable during a write** (loader and wl, both boards): "The
  board was disconnected", the live line green again after re-entering
  MaskROM, Try again finishes; the same for an SD card pulled from the
  reader. Report a problem has nothing personal in it on all three hosts;
  Save full log writes the file.
- **Live MaskROM line**: green within two seconds on Linux and macOS; on
  Windows the new Rockusb line (a board on Rockchip's driver) shown with the
  app; a board with no driver at all; unplugging resets it; the write right
  after still finds the board.
- **Copy before a write**: Armbian, factory image, firmware and Windows on
  both boards each leave gpt-sectors-0-33.bin, nvdata-sector-43648-384.bin
  (when there were settings) and backup.txt with matching SHA-256; the
  folder is named on the confirmation and result.
- **Windows onto the eMMC of the TaishanPi 3M from a Windows PC**: opened in
  0.4.1 by decision, not run yet. The other jobs on Windows: each on its board
  before it is opened ([rockusb](rockusb.md)).
- **Staged onto SD from Windows, in the app**: the page and the administrator
  prompt, then the board installs from that card. The writer itself has run,
  see Tested.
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
- **Every Armbian image**: GNOME and KDE Plasma on Ubuntu resolute onto the
  eMMC and a 16 GB SD card on both boards; an 8 GB card refused for a
  desktop; the index read on Windows and macOS (only Linux so far).
- **Add Armbian beside Windows** (3M): the kept copy of the table goes back with
  "Import a table". The rest has run, see Tested.
- **An update.img onto the eMMC** (3M, CM5-IO, and in Advanced mode 1M and
  4M): never run with a real one.
- **Armbian or SD firmware onto SD or USB**: write and read-back on all
  three hosts; CM5-IO starts the card only with no eMMC bootloader,
  TaishanPi 3M never by itself.
- **Coming from WoA RK3576 Imager**: settings, theme, language carried
  over; the .deb replaces the old package.
- **Clear cache**: size shown, list of what goes, backups kept unless
  ticked, refused during a write, freed size shown.
- **Windows window**: mouse wheel and touchpad scrolling on x64 and arm64,
  1366x768 at 125%, no stray text selection.
- **Windows arm64 package**: the app's drive list and an SD write from the page
  (MaskROM is not possible there).
- **Release tiers**: firmware and WinPE on Prerelease and CI; the app
  updating itself from `ci` on each OS.
- **Simple mode**: its three tasks on both boards from a new install; the
  flashing-mode instructions (TaishanPi pads and F4, CM5-IO button);
  switching modes keeps the board; the reset dialog.
- **Targets per board**: only boards.ts targets offered. Windows from SD
  has not run on any board. The ROCK 4D's
  Chinese MaskROM steps are new text.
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

- **Add Armbian beside Windows, TaishanPi 3M** (2026-12-27, the Linux arm64
  AppImage): with c8f5c56, 1.94 GB written and read back, Armbian starts and
  grows to 24 GB, Windows starts. With eedc23d and an edge 7.4.0 image from a
  file on the computer: written and read back, both systems start, `chkdsk` in
  Windows finds nothing before and after.
- **SD card written on Windows** (2026-12-23, Windows 11 build 26300 arm64 on a
  TaishanPi 4M, 64 GB card, the packaged writer with the `drivelist` fix, started
  by a script): a staged Windows with a 4.6 GiB image that DISM made on the spot.
  Written at about 18 MB/s and read back; chkdsk found nothing on either
  partition; `install.wim` on the card is the image byte for byte; 129 of 129
  files of the job are there. Not part of it: the app's page, the
  administrator prompt, a real Windows image, starting a board from the card.
- **Windows x64 through Rockchip's Rockusb driver, TaishanPi 3M**
  (2026-12-23, by a tester; Windows 11 build 26200, test build d3b2bed):
  Armbian with the UEFI firmware kept onto the eMMC (firmware 0.6.2, Armbian
  resolute with GNOME, vendor kernel 6.1.172, trunk.137). 5124.4 MB written
  in 328.0 s, 15.6 MB/s in 64 KiB blocks (4.20 ms on average, 105.1 ms at
  most). The first 32 MiB read back equal; of 13 samples 5 equal and 8, all
  past 32 MiB, 0xCC, the loader's known limit there. The partition table and
  UEFI settings were saved first. On the serial console the firmware starts
  "Armbian (U-Boot)" by default, its U-Boot from the eMMC slot passes its
  hash checks, and Linux reaches the login; Armbian's first-run screen on
  HDMI.
- **Regression runs** (TaishanPi 3M and CM5-IO, from 2026-11-29): Windows
  onto the eMMC over MaskROM, Windows + Armbian on one eMMC, firmware
  upgrade keeping Windows and the settings, UEFI firmware whole image and
  keep the partitions, the first-desktop self-test, trimming (recommended
  set), Armbian onto the eMMC, an SD card or a USB drive.
- **ROCK 4D**: Windows onto the board's NVMe drive from an SD card
  (`board-nvme`), UEFI firmware to the SPI NOR (whole and keeping the
  settings).
- **ROCK 4D, Windows onto NVMe** (2026-11-26): staged from the PC, WinPE
  installed it, desktop reached, the driver package installed, Ethernet
  working after the firmware's RTL8211F delay fix (edk2-rk3576 e43c6d9).
  Found SSH blocked on a Public first network (fixed since).
