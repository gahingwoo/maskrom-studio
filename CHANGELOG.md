# Changelog

## Unreleased

- An AI assistant can guide you: it sees which board is connected, plans,
  downloads and asks through the Model Context Protocol. Only your click in
  this app starts a write. Off until you turn it on in Settings:
  [AI assistant](docs/ai-assistant.md). The same functions are there as a
  command line with JSON answers.
- macOS: a new version is offered once its DMG is there. Linux and Windows
  files can now come out earlier, and `install.sh` takes the release before
  it until then.
- Downloads: a file is taken only from the release that lists it and only
  over https, and a kept decompressed image is checked again before each use.
  The WinPE and Armbian images kept by 0.4.1 are decompressed once more.
- A write to an SD card, USB drive or NVMe drive goes to the very drive that
  was confirmed. If another one got its place in the meantime, or it was
  taken out and put back, nothing is written.
- A Windows image, factory image, firmware or partition file you chose is
  compared again before the write: when it was replaced or changed after the
  check, nothing is erased and the page says so. While it is written it stays
  open, so another file under the same name is never read.
- Report a problem also removes network names, passwords of several words,
  product keys, access tokens and other users' folder names.
- A new Windows on a board whose default system is Armbian: every install now
  tells the firmware that Windows setup is not done, so its restarts no
  longer go to Armbian. Before, only installs that also wrote Armbian did,
  and Windows onto the NVMe drive from an SD card.
- Linux and macOS: a board in Rockchip's Loader mode is written too, not only
  one in MaskROM mode. The app asks it for its chip, storage and size first
  and stops when they are not the chosen board's; when MaskROM mode is needed
  it switches the board there by itself. On Windows Loader mode is not
  available yet: the app says so and sends nothing to the board.
- TaishanPi 4M: with a driver package that has rk3xnvme11, the installed
  Windows uses it for NVMe drives, and Microsoft's stornvme, which freezes
  this board, is turned off. Windows itself still goes onto the eMMC only.
- TaishanPi 1M: installing Windows turns on ACPI in the board's UEFI settings
  ("System Table Selection"). The board comes with Devicetree only, and
  Windows does not start then. When the settings cannot be written, the page
  says how to do it in the firmware's menu. The CPU clock is set to 1416 MHz
  when it is still at the firmware's default, which gets too hot without a
  fan; a clock you chose stays.
- TaishanPi 4M: with a driver package without rk3xnvme11 (0.8.1 and older),
  the page says before the write that Windows freezes at its start while an
  NVMe drive is in the board.
- Windows built on a PC: the working folder with the virtual disk goes when the
  job has ended, also after a failed one or Stop; a failed build leaves only
  its log. Job files of an app that was killed go at the next start.
- Installs with an RK3576 or RK3588 NVMe driver take stornvme off NVMe
  drives in both of Windows' driver databases; which one lists them depends
  on the Windows build.
- Windows built on a PC with an RK3576 or RK3588 NVMe driver: taking
  stornvme off NVMe drives now runs as SYSTEM, because an administrator may
  not change that registry key.
- A factory `update.img` can be made into an SD card that starts the maker's
  system, for the TaishanPi 1M (Linux images), TaishanPi 4M and CM5-IO, in
  both modes and on all three systems. The eMMC is not touched; the board
  starts the card when its eMMC holds no boot loader.
- Armbian can be written to an SD card for the TaishanPi 1M and 4M too
  (Advanced mode).
- Advanced mode, "Rockchip tools", Partitions: shows the partition table of a
  board and what each partition holds, backs up, writes and erases one
  partition or a range of sectors, and saves and imports the table (GPT or
  `parameter.txt`). Linux and macOS; on Windows it is not available yet.
- Trimming, in the recommended set: on a 4 GB board Windows' services share
  processes, as Windows does by itself with less memory.
- TaishanPi 1M: Wi-Fi and Bluetooth get their own firmware. Until now the
  first start downloaded the TaishanPi 3M's files and counted that as done,
  so Wi-Fi did not start and Bluetooth ran without its patch. A board
  installed before: as an administrator run
  `powershell -ExecutionPolicy Bypass -File
  C:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 -Chip 43430`, then restart.
- Windows installs name what they leave out: a device without a driver in
  the chosen package, a missing firmware file, the firmware's SDIO Wi-Fi
  option when the job cannot turn it on. Shown before the write is
  confirmed and at the end, or that nothing is missing.
- The Wi-Fi, Bluetooth and TaishanPi 4M GPU firmware files are downloaded on
  this computer and put into Windows, so a board without a network cable has
  Wi-Fi. If that fails, Windows fetches them as before, now also as soon as
  a network is connected, and no longer gives up after three tries.
- A woa-rockchip release without a usable driver package stops the install.
  Before, Windows was installed with WinPE's few drivers.
- WinPE checks that every driver went into the image. A missing eMMC or SD
  card driver stops the install; anything else is listed on the screen and
  by the self-test.
- Self-test: also checks the firmware files and what the install left out.
  A missing Wi-Fi driver on Windows 11, or Bluetooth driver on the CM5-IO,
  is a problem again and not "expected". `-Console` prints PASS or FAIL.
- Windows built on a Windows PC onto an SD card or NVMe drive also works when
  that PC has Windows 11 24H2 or later, which has no wmic.
- Windows built on the PC for the eMMC is still not available (see 0.4.1).
  Two faults in it are fixed for when it is: SDIO Wi-Fi stayed off in the
  board's settings, and a second build on the same PC stopped because the
  first one left its drive letters reserved.
- Windows and Armbian on one eMMC: an eMMC that is too small, such as one of
  32 GB, is refused with the reason. Before, a small share for Armbian was
  taken and Windows got less than the 32 GB it needs.
- Windows and Armbian on one eMMC with the firmware kept: stops when that
  firmware is too old to start Armbian. Before, Armbian was written and could
  not be started.
- Armbian downloads: the free space on the computer is checked first, a full
  disk is named as the reason, and the bar for unpacking shows how far it is.
- On Windows a downloaded or unpacked image no longer fails when a virus
  scanner has the new file open for a moment.

- After every run, a good one too, "Save full log" keeps the log with the
  result, the time it took, each step and what was read back. The page says
  where the file is.
- Starting the app a second time shows the window that is already open. Two
  copies used the same download folder and could delete each other's files.
- SD cards and drives of this computer: right before the write the app checks
  that the drive is still the one you chose. A drive changed during a long
  download could get the old one's name and be erased.
- The list of drives also shows the volumes that are open on each one, and
  warns about large and fixed drives. The confirmation names the drive with
  its size and device.
- Simple mode always writes the board on the USB cable and always uses the
  stable firmware and WinPE. On a computer that is itself one of the boards
  it could write that computer's own storage, and the release tier for
  firmware could be changed in Settings.
- A list or image that could not be loaded has "Try again" beside the reason,
  also in Simple mode. After one failed download the firmware choice stayed
  dead until the app was started again. The download shows how far it is, and
  no longer blocks another job or shows up for another board.
- Stop works at any time: also between two downloads, and while the password
  is asked for, where the write began anyway once it was given. The page
  then says whether anything was written.
- Windows with Armbian on an SD card: Armbian is downloaded and checked before
  anything is erased. A failed download used to end the run after Windows
  was written.
- TaishanPi 1M: a Windows image that cannot fit its 16 GB eMMC is refused
  when it is chosen, with the largest size and what to use instead, not after
  every download with the board connected.
- TaishanPi 4M: Windows 11 26H2 (26300), the version Microsoft's ARM64 page
  offers, can be installed. The list of sources shows only pages whose Windows
  the chosen board takes, and a refused version names those that work there.
- Armbian images with an encrypted disk (one for the ROCK 4D) are not listed.
- When Google Chrome cannot be downloaded, the page says that it is Chrome and
  how to install without it. A full disk ends that download with the reason.
- ROCK 4D on a Windows PC: the page names "Only the Armbian card", which writes
  the card there.
- Every package holds the licence texts and a list of the third-party code in
  it (`THIRD_PARTY.md`).

## 0.4.1

- Windows (x64): Windows can now be written onto the eMMC of the TaishanPi 3M
  over MaskROM, in Simple and Advanced mode; the board then installs it by
  itself. Building Windows for the eMMC on the PC is not available yet. The
  other jobs over MaskROM still need Linux or macOS, except Armbian with the
  UEFI firmware kept on the same board.
- More jobs over MaskROM can be opened on Windows without a new version of
  the app: it reads what is open with the release lists at the start. A job
  in which a fault was found can be switched off the same way; the app then
  shows the reason.

## 0.4.0

- Windows (x64): the first job over MaskROM works, Armbian with the UEFI
  firmware kept onto the eMMC of the TaishanPi 3M. The app uses Rockchip's
  own driver (DriverAssistant), no longer WinUSB. The other jobs and boards
  are opened one by one, each after it ran on that board from a Windows PC;
  until then the app says before any download that they need Linux or macOS.
  In 0.3.1 and before they could be started on Windows, but on the PCs tried
  no data reached the board.
- Windows onto an SD card or an NVMe drive in the PC never worked from the
  Linux and Windows packages, from 0.2.0 to 0.3.1: the writer stopped with
  "Cannot find package 'drivelist'" before anything was written. Fixed;
  macOS was not affected.
- When the list of releases could not be loaded, the app said that the
  firmware does not support something ("keep the UEFI firmware" for Armbian
  was off, and replacing the firmware was chosen instead). It now says that
  the list is missing and why, tries again by itself, and chooses nothing in
  its place.
- The app reads one small file with all release lists at the start, instead
  of asking GitHub's API several times, which GitHub limits by internet
  address. If that file cannot be read it asks the API, then github.com, and
  last it uses the lists it saved before. The checksums are checked as ever.
- Restoring the factory system on an RK3576 board wrote a boot loader that
  the board does not start, from 0.2.0 to 0.3.1: a part of it was missing.
  The restore reported success and the board came back in MaskROM mode. The
  loader is now written whole, checked against its own checksums before
  anything is written, and read back. A board this happened to is not
  damaged: put it in MaskROM mode and restore the factory system again with
  this version, or write any other image.
- Factory packages (update.img) over 4 GiB were misread, from 0.2.0 to 0.3.1:
  the wrong data could be written to a partition. They are read right now,
  and one that does not say clearly where its parts are is refused.
- Writes over MaskROM are safer:
  - Only the chosen board is written. Before, the page warned about a board
    with another chip, but the write could be started. Right before the
    first write the board is asked again: it must have the same chip, the
    same storage and the same partition table as when the write was planned.
  - A command the board ends with a phase error counts as failed.
    rkdeveloptool took it for success.
  - A partition table that could not be read is read again, and if that
    fails nothing is written. Before, the confirmation could look as if the
    eMMC were empty, and the write went on without the copy on the computer.
  - The confirmations of a whole image and a factory image list the
    partitions that will be lost.
  - A write that fails after it began says that the board may not start
    until it is written again.
- The computer does not go to sleep while a write runs, to a board, a card
  or a drive.
- Simple mode: "Update the boot firmware" is now "Install or update the
  boot firmware" (TaishanPi 3M, CM5-IO, ROCK 4D). Before, a new board, or
  one with the factory system or Armbian on it, could not get the UEFI
  firmware in Simple mode. Now, when the firmware is not there, the same
  run shows what was found and offers a fresh install, which erases the
  eMMC (ROCK 4D: the SPI flash) only after a box is ticked. Another
  board's firmware is named. A read that fails stops the run and is never
  taken for a missing firmware. With the firmware there, the update is
  unchanged.
- The "Not tested on a board yet" warnings are gone, in both modes:
  Windows 10 onto an NVMe drive, Armbian next to Windows, the factory
  image, optional drivers and Windows on the TaishanPi 4M are ordinary
  choices. The review page, the run log and `woa-stage.ini` no longer
  carry an `untested=` list. Real checks (releases, Windows build, sizes)
  stay.
- TaishanPi 4M: Windows is applied without CompactOS (`/Compact`), on
  the board and in a PC build. Code Integrity re-reads every driver
  catalog at boot, and decompressing them added seconds to the boot.
  Staged on the eMMC, Windows now needs 20 GiB while the image sits next
  to it (16 GiB before), which a 28 GB eMMC still has with a 6 GB image.
  Other boards are unchanged.
- JLCLab (LCKFB) TaishanPi 4M (RK3588), in both modes: Armbian (`lckfb-taishanpi-4m`, vendor kernel) over the
  eMMC; the edk2-rk3588 UEFI firmware, as the whole image or from sector
  34 so an installed system's partition table stays, never writing the
  saved settings at sector 15872; and Windows staged on the eMMC behind
  the firmware's `uboot` partition. MaskROM 2207:350b with the
  rk3588_spl_loader v1.16.113 that ran on the board, rebuilt from rkbin
  f02d10e and pinned. The firmware and Windows need a
  gahingwoo/edk2-rk3588 release with `tspi-4m_UEFI_Release_*.img`
  (stay off, saying why, without one); Armbian lists no 4M image yet.
  Windows 11 23H2 and later only (24H2 and 25H2 too), with the
  woa-rockchip package that names the board (0.8.0): rknpu below
  24H2, rknpumcdm from 24H2, worproject's RK3588 SD card driver.
- TaishanPi 4M: the firmware is taken from edk2-rk3588's releases,
  pre-releases included (v1.1-tspi4m.1, the first, is one), and never the
  `-from-lba34` copy of the image those releases also carry: the app cuts
  the whole image itself. With it and woa-rockchip 0.8.0 (whose package
  names the 4M), the 4M's firmware and Windows tasks open.
- First start: every firmware script the driver package names for the
  board now runs, not only the Broadcom one. They are found the way the
  package's install.cmd /online finds them (install-online.ps1's
  per-board table, and any driver folder's install-firmware.ps1 that
  takes no -Chip), checked against the package's SHA-256 list, and run
  until each succeeded once, with one restart when new files were placed;
  each result goes into woa-firstboot.log. On the TaishanPi 4M: the
  Mali-G610 mali_csffw.bin and the RTL8852B Wi-Fi files.

## 0.3.1

- TaishanPi 1M: no longer says Windows has not started on the board.
  Windows 11 23H2 (22631) runs there since 2026-12-12 with quartz64_uefi
  firmware and woa-rockchip 0.7.0 drivers (Ethernet, touch, Wi-Fi,
  Bluetooth, and the GPU on the DSI screen and HDMI). This app's own 1M
  install has still not been run on the board.
- UEFI boot order over MaskROM: the settings view lists BootOrder's entries
  (description, device, file), moves them up and down, puts Windows first,
  and writes only BootOrder. Not tried on a board yet.

## 0.3.0

- Simple and Advanced mode now install the same things on every board;
  Advanced mode only adds choices (other targets, release tiers, optional
  drivers, disk layout, skipping OOBE). Simple mode gains: Windows and both
  UEFI firmware writes on the TaishanPi 1M, Windows 10 onto the ROCK 4D's
  NVMe drive (with the "not tested on a board yet" warning), the factory
  image (untested, as in Advanced mode), and every edition the image can
  install. The setup page now words the drivers of the woa-rockchip
  package of 2026-12-13 per board, the TaishanPi 1M's included (touch
  screen, backlight, Bluetooth, Wi-Fi, power button, speaker, USB 2.0).
- JLCLab (LCKFB) TaishanPi 1M: Windows onto the eMMC over MaskROM,
  staged like the RK3576 boards behind the quartz64_uefi
  firmware (its `loader` and `uboot` partitions and the saved UEFI
  settings are kept; Windows starts at 16 MiB). The RK3566 has ARMv8.2
  cores, so Windows 11 24H2 and 25H2 are taken there; RK3576 boards stay at
  23H2 and older. Small eMMC: CompactOS, a fixed 2 GB page file, reserved
  storage and hibernation off. Below 24H2 the app offers worproject's
  usbehci_nointerlocked for the USB 2.0 port: downloaded during the install
  from worproject's v0.2 release (pinned URL and SHA-256), never shipped
  with the app, with a notice and a choice to skip it. Needs a firmware
  release with RK3566 ACPI and a woa-rockchip release with RK3566 drivers;
  the install stops before writing without them (quartz64_uefi
  v2.3-tspi1m.3 and woa-rockchip 0.7.0 are those releases). Tested in CI
  with a simulated RK3566 only; not yet run on the board, and Windows has
  not been run with the mainline SPL of v2.3-tspi1m.3.

## 0.2.8

- JLCLab (LCKFB) TaishanPi 1M: UEFI firmware, in Advanced mode. The app
  takes `TAISHANPI-1M_EFI.img.gz` from the newest
  [quartz64_uefi](https://github.com/gahingwoo/quartz64_uefi) release
  (v2.3-tspi1m.1 first) and offers **UEFI firmware, whole image** (16 MiB
  from sector 0) and **UEFI firmware, keep the partitions** (only its
  `loader` and `uboot` partitions, the saved UEFI settings kept; refused on
  an eMMC without them). The settings are copied to the computer before
  either write. Armbian with its own U-Boot stays the other choice; the
  eMMC holds one or the other, as both start at sector 64. MaskROM steps
  now mention "Reset to MaskROM" in the firmware's Boot Manager. Known
  limit: Linux started through this firmware has no picture on the 3.1in
  DSI screen until the panel is in mainline Linux. Tested in CI with a
  simulated RK3566 only; not yet run on the board.

## 0.2.7

- JLCLab (LCKFB) TaishanPi 1M (RK3566): writes Armbian's image over the
  whole eMMC from MaskROM, in both modes. The board has no UEFI firmware
  here yet, so it offers no firmware, Windows or settings tasks. Tested
  in CI with a simulated RK3566 only; not yet run on the board.

## 0.2.6

- eMMC installs take the 32, 64 and 128 GB parts of the CM5 and the
  TaishanPi 3M (before: only 32 GB on the CM5-IO and 64 GB on the
  TaishanPi). Partitions follow the size the board reports. Windows built
  on this computer is extended over the whole eMMC at the first start.
  The 64 and 128 GB parts are tested in CI only.

## 0.2.5

- ROCK 4D: the Armbian task, in both modes. Armbian goes onto an SD card
  in this computer, and "How Armbian starts" offers **Keep the UEFI
  firmware** (recommended): over MaskROM the app checks the firmware on
  the SPI NOR flash for the Armbian one-shot and sets Armbian as its
  default system, then writes Armbian's image to the card, so the
  firmware starts Armbian at every boot. **Only the Armbian card** writes
  the card and leaves the board alone (start Armbian from the boot menu).
  Offered when the firmware release can set Armbian as the default.
  Choosing it warns that Windows on the NVMe drive then no longer starts
  by default (it stays in the boot menu).

## 0.2.4

- Armbian onto the eMMC can keep the UEFI firmware (TaishanPi 3M and
  CM5-IO, both modes, the default where the firmware release can do it):
  Armbian's root partition after the firmware, its U-Boot in the
  firmware's slot, and Armbian set as the default system, so the firmware
  starts it at every boot and Setup, the boot menu and MaskROM (F4) stay.
  Armbian's own U-Boot over the whole eMMC is still offered.

## 0.2.3

- Windows: Wi-Fi and Bluetooth work after the first start without a
  manual restart. The firmware is downloaded during the first start, after
  the drivers have started, so Windows now restarts once by itself (with a
  minute's notice, at the first sign-in) to load it. The self-test runs
  after that restart. Not tested on a board yet (it needs a fresh install).

## 0.2.2

- Simple mode: "Windows and Armbian" on one eMMC (TaishanPi 3M) lets you
  set Armbian's share, with the same slider and limits as Advanced mode.
  It still starts at 24 GB, or the image's minimum when larger.
- Simple mode: a Windows image with several editions offers them in
  Advanced mode's edition table (Pro is still preselected). Only editions tested on these boards
  are listed, or every edition it can install when none is.

## 0.2.1

The Stable channel takes woa-rk3576 0.6.1 (Wi-Fi on Windows 11, Bluetooth
patchram, online update fixes), edk2-rk3576 0.6.0 and Charsiu Desktop
0.3.1. Not tested on a board yet: Simple mode on the ROCK 4D and
"Windows and Armbian" on any board.

- Simple mode on the Radxa ROCK 4D: Windows 11 onto an NVMe drive
  connected to this computer (then fitted in the board), and the firmware
  update as the SPI NOR image that keeps the saved UEFI settings. A
  Windows 10 image is refused there with the reason (starting Windows 10
  from NVMe is untested; Advanced mode still offers it with the warning).
  Armbian alone needs an eMMC, so on the ROCK 4D it comes with Windows.
  No board is Advanced-only any more.
- Simple mode offers "Windows and Armbian" on every board whose layout
  fits: one eMMC (TaishanPi 3M, Armbian 24 GB), eMMC and SD card
  (CM5-IO), NVMe and SD card (ROCK 4D). The default system is chosen as in
  Advanced mode, the firmware is still checked over MaskROM before an SD
  card is written, and a short note says the whole install is new.
- Simple mode lets you pick Armbian's kernel: the board maker's (vendor,
  recommended) or the newest mainline (edge), for Armbian alone and for
  Armbian next to Windows.
- Simple mode picks no disk: the NVMe drive and the SD card are chosen by
  name on the Confirm step, and Start stays off for the same reasons as
  Advanced mode's review.

- Advanced mode offers what has not run on a board yet, with a short
  "Not tested on a board yet" warning instead of a block: Windows 10 onto
  an NVMe drive, optional drivers of the package ("Also install optional
  drivers (untested on this board)"), Armbian next to Windows and the
  factory image. The review lists them; `woa-stage.log` records
  `untested=` and the driver stamp `optional=`. Simple mode is unchanged.
- Windows 10 on the CM5-IO and ROCK 4D: every install that stages rk3xnvme
  takes stornvme off PCI\CC_010802 in the image (as woa-rk3576's
  win10-nvme.cmd does), so an NVMe drive no longer gets Microsoft's driver,
  which bugchecks (0x7E) under Windows 10. Onto an NVMe drive, the install
  also checks that rk3xnvme is a boot-start service and refuses a driver
  package without rk3xnvme.
- Bluetooth patchram on Windows 10 and 11: every install with bcm4345bt or
  a Broadcom Wi-Fi driver runs the driver package's install-firmware.ps1
  at first boot, once, from the package root. With woa-rk3576 63d1afc or later it also
  fetches BCM4345C5.hcd (TaishanPi 3M) or BCM4362A2.hcd (CM5-IO); without
  it Bluetooth LE mice and keyboards connect but give no input. The step is
  done without running anything when the files are there with a pinned
  SHA-256.

## 0.2.0

First stable version. Installs Windows 10 or 11 (ARM64, builds 19041 to
22631) and UEFI firmware on the LCKFB TaishanPi 3M, ArmSoM CM5-IO and
Radxa ROCK 4D over MaskROM, without a USB stick. The Stable channel takes
edk2-rk3576 0.6.0, woa-rk3576 0.6.0 and Charsiu Desktop 0.3.1.

**Windows install**

- The RK3576 driver package (GPU, video decoder, NPU, audio, storage,
  network and the rest) is installed with each board's list. A Windows 10
  image takes the newest release whose package has Windows 10 drivers.
- Windows 10: Ethernet, Wi-Fi (TaishanPi 3M, CM5-IO), audio, GPU and NPU
  come from the package. Windows 10 cannot go onto an NVMe drive yet:
  starting it from NVMe has not been tried on a board.
- First-boot setup (OpenSSH, clock, Wi-Fi firmware, Chrome, RK3576 tools,
  Charsiu Desktop, self-test, automatic sign-in) runs from one script that
  checks each step and retries it at most 3 times. Log:
  C:\Windows\Logs\woa-firstboot.log. This fixes Windows 10, where none
  of it ran.
- A fresh install writes the chosen firmware first, keeping valid UEFI
  settings. Advanced mode can keep the board's firmware.
- Charsiu Desktop (the app, no model) is installed for the first user who
  signs in. It can be turned off in Advanced mode.
- An "RK3576 Tools" folder on the Public Desktop and a self-test on the
  first desktop that stays quiet when nothing needs a look.
- "Skip setup" with searchable language, keyboard and time zone lists, and
  "Sign in automatically" with the password kept as an LSA secret.

**Windows and Armbian on one board** (Advanced mode, experimental)

- The install asks which system starts by default and how long the
  firmware's list is shown (needs edk2-rk3576 0.6.0).
- TaishanPi 3M: both on one eMMC. ROCK 4D: Windows on NVMe, Armbian on an
  SD card; the board's SPL is checked over MaskROM before anything is
  written.

**Firmware**

- Firmware upgrade that keeps Windows and the UEFI settings, on eMMC and on
  the ROCK 4D's SPI NOR (a full copy of the flash is saved first).
- What the chosen firmware supports, per board, from its FEATURES.json.
- UEFI settings over MaskROM (Advanced mode): read, change, reset or
  restore. Not tried on a board yet.

**How it was tested**

- Board runs: Windows 11 installs on the TaishanPi 3M and CM5-IO with
  earlier builds; Windows 10 plus Armbian on one eMMC on the TaishanPi 3M
  from macOS (2026-11-29; its Windows 10 then needed woa-rk3576 0.6.0).
- Not yet run end to end with the 0.6.0 releases on the Stable channel, and
  not on the ROCK 4D.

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
