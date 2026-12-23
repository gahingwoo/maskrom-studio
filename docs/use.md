# Using Maskrom Studio

[简体中文](zh-CN/use.md). Installing the app: [install](install.md).

The app is in English and Simplified Chinese; it follows the system
language until you pick one at the top. **Simple** mode (the default) has
four steps with the recommended choices: board, what to do, get ready,
confirm. On the ROCK 4D, Simple mode puts Windows 11 on the NVMe drive in
the board through an SD card (below), and Armbian on an SD card, beside
Windows (then Windows goes to an NVMe drive in a USB enclosure) or alone.
Both modes install the same things on every board. **Advanced** mode adds
choices: firmware variants, disk layout, other targets, SD cards and USB
drives, release tiers, optional drivers ("Also install optional drivers"
on the setup step, recorded as `optional=` in
`rk3576-drivers-VERSION.txt`), the WinPE stick.

## Refused in every mode

Images that are not ARM64, Windows versions the board cannot run (24H2 and
later on RK3576 boards, [Windows images](#windows-images)), unreadable images, a disk that is too small, the wrong
board, a driver package without the drivers Windows starts from.

## Before you start

- For Windows, a Windows 11 23H2 ARM64 ISO; the TaishanPi 1M and 4M also
  take 24H2 and later ([Windows images](#windows-images)).
- The board, a USB cable for its MaskROM port, a USB keyboard and a screen.
- The board's SD slot and USB ports empty: the firmware boots them before
  the eMMC.
- For what is written over MaskROM, a Linux or macOS computer. Windows (x64)
  does it only on the TaishanPi 3M, for Windows onto the eMMC and for Armbian
  with the UEFI firmware kept ([install](install.md#windows)).

MaskROM mode, per board (the Get ready step shows the same):

- **JLCLab (LCKFB) TaishanPi 3M:** no button. Power off, short the two `MSK` pads
  under the `RK3576` silkscreen, connect the USB-C port marked `OTG+DP` to
  the PC, power on. With edk2-rk3576 already on it, F4 during the boot
  countdown also works.
- **ArmSoM CM5-IO:** hold the MaskROM button while powering on; the USB-C
  port is the MaskROM port.
- **Radxa ROCK 4D:** a USB-A to USB-A cable from the upper USB 3.0 port to
  the PC; hold the MaskROM button while plugging in the power.
- **JLCLab (LCKFB) TaishanPi 1M:** no button. Unplug it, short the `GND` and
  `MSK` pads below the micro HDMI port and connect the USB-C port to the PC.
  With the factory system still on it, holding REC while connecting works
  too; Armbian's U-Boot has no such mode. With the UEFI firmware on it,
  choose "Reset to MaskROM" in its Boot Manager instead of the pads.
- **JLCLab (LCKFB) TaishanPi 4M:** power it, connect the USB-C port marked
  OTG to the PC, hold MSK and press RST, then let go of MSK after about two
  seconds.

Rockchip's **Loader mode** works too, on Linux and macOS. A board with the
maker's factory system goes there when REC is held while it starts, or with
`reboot loader` in its terminal. The app asks such a board for its chip, its
storage and the storage's size before anything is written, and stops when they
are not the chosen board's. When a job needs MaskROM mode, or the board's own
loader cannot do what is needed, the app switches the board there by itself;
if the board does not follow, use the steps above. The UEFI firmware and
Armbian have no Loader mode.

The Get ready page shows a live line that turns green when the board's chip
is seen in MaskROM or Loader mode: an RK3576 (2207:350e), the TaishanPi 1M's RK3566
(2207:350a) or the TaishanPi 4M's RK3588 (2207:350b). All boards with one chip share the ID, so check it is the board
you chose.

## Install Windows on the eMMC

By default the install is a fresh one: it erases the eMMC, writes the
chosen edk2-rk3576 firmware first (SPL at sector 64, FIT at 16384), then a
new partition table and Windows. The board's saved UEFI settings are kept
when they are valid, else the firmware's defaults; the install's own
settings (the default system) are set on top. A copy of the partition
table and the settings is saved on this computer first.

Advanced mode has two switches on the Windows setup step:

- **Erase the eMMC first (fresh install):** off keeps the firmware on the
  board. Start then checks it over MaskROM (boot loader at sector 64, this
  board's firmware at 16384) and stops, with nothing written, if it is
  missing.
- **Keep the firmware's UEFI settings:** off starts the new firmware with
  its defaults.

1. **Board.**
2. **What to do:** "Install Windows" (Advanced: Windows onto the eMMC).
3. **Windows image:** choose or drop the ISO (or install.wim/install.esd).
   The app shows what it read and lists the editions; Pro is the default.
4. **Windows setup:**
   - First start: "Windows setup (OOBE)", or "Skip setup, create this
     account" with user name and password (optional computer name,
     language, keyboard, time zone). Language, keyboard and time zone are
     lists you search by typing a name or code. The time zone starts as
     this computer's; the language as this computer's region when the
     image has that language (else the image's).
   - Sign in automatically (with "Skip setup" only, off by default): signs
     in on every start, not only the first.
   - OpenSSH server: on by default; paste a public key to sign in without
     a password.
   - Drivers: installed automatically. The app downloads the woa-rockchip
     release's Windows driver package (`rk3576-drivers-arm64.zip`), checks
     it, and installs the board's list: storage, Ethernet, GPU, video
     decoder, NPU, audio and the rest on every RK3576 board (no video
     decoder, NPU, SPI or 40-pin UART on the TaishanPi 1M), plus the touch screen
     and Bluetooth on the TaishanPi 3M, Bluetooth on the CM5-IO (driver
     package 0.6.1 and later), the power button on the CM5-IO and ROCK 4D,
     and the EEPROM on the ROCK 4D. The firmware files for Wi-Fi, Bluetooth
     and the TaishanPi 4M's GPU are downloaded with it, so the board needs
     no network cable for them. What this Windows will lack is named before
     the write is confirmed and again at the end.
   - Driver package release (Advanced mode): which woa-rockchip release the
     package comes from (stable releases, pre-releases, the CI build with
     its commit and date), among those with drivers for the board. Default: the WinPE release's. For a Windows 10
     image the default is the newest release whose package has Windows 10
     drivers (read from that release's `drivers.tsv`), since 0.5.0's stop
     Windows 10 at its first start; choosing one without them shows a
     warning. Simple mode shows the choice without changing it. The
     install log and `C:\ProgramData\Maskrom Studio\rk3576-drivers-VERSION.txt`
     on the board name the release and package used.
   - Add a driver folder (optional): only for a driver that is not in the
     package, as a folder with .inf, .cat and .sys files.
   - Trimming: the recommended set ([Trimming Windows](#trimming-windows)).
   - RK3576 tools (monitor widget, NPU tools): on when the WinPE release
     carries them. RK3576 boards only.
   - Charsiu Desktop: on by default. Not offered on the TaishanPi 1M: the
     RK3566 has no NPU driver.
5. **Confirm:** check what is erased, tick the box, put the board in
   MaskROM mode and start.
6. The app reads the board and shows the eMMC size and the partitions it
   deletes. Click "Erase and write".
7. The board restarts into WinPE on the eMMC, installs Windows (20 to 40
   minutes) and restarts into it.

If the install fails on the board, WinPE stops with its log on screen; the
staging partitions stay, so a restart tries again. To give up, write "UEFI
firmware, whole image" again.

After the install: the log is `C:\Windows\Logs\woa-stage.log`; with SSH on,
`ssh <user>@<board address>` opens cmd.exe (port 22 is open on every
network, Public too); the desktop shows "Test Mode"
because the drivers are test-signed. Windows' clock is read as UTC and
synced after every start.

**The password.** With "Skip setup", it is written only into the answer
file, encoded as Windows encodes it (not encrypted), and the answer file is
deleted when setup is done. It is never logged. With "Sign in
automatically", a one-time task after the first sign-in stores it as the
LSA secret Windows reads for automatic sign-in (as Sysinternals Autologon
does), then deletes itself and its copy.

## Windows images

Installed: Windows 10 2004 to 22H2 (builds 19041 to 19045) and Windows 11
21H2, 22H2 and 23H2 (22000, 22621, 22631), ARM64. Windows 11 23H2 is
recommended. The app shows the version it read, for example "Windows 10
22H2 (19045)". Refused: images that are not ARM64, builds above 22631 on the
RK3576 boards (24H2 and later need ARMv8.1 atomics, which its cores lack),
previews, older builds, and PC ISOs (bootx64.efi without bootaa64.efi). The
TaishanPi 4M takes Windows 11 23H2 to 26H2 (22631, 26100, 26200, 26300), the
TaishanPi 1M also 24H2 and 25H2. An ISO is read
in place, never copied.

Windows 10 and NVMe: Windows 10 uses the RK3576 NVMe driver (rk3xnvme);
the install takes Microsoft's stornvme off NVMe drives, which faults on
RK3576 under Windows 10. Wi-Fi works on the TaishanPi 3M and CM5-IO with
woa-rockchip 0.6.0 or later.

TaishanPi 4M and NVMe: take an NVMe drive out of the board before you
install Windows; WinPE has Microsoft's NVMe driver, which freezes this board.
Windows on the 4M goes onto the eMMC only.

Microsoft's ARM64 ISO page offers only the current release (26H2), which
only the TaishanPi 4M takes. On the TaishanPi 1M the image must hold one
edition only: its 16 GB eMMC has no room for more than about 4.7 GB of it. The Windows step lists sources for 23H2 ARM64 (and, further down,
Windows 10 22H2 ARM64 from the same two sites):
[NTriver](https://ntriver.org/download-windows-11) (recommended: direct
downloads that also work from mainland China; volume licence Pro and IoT
Enterprise media) and
[UUP dump](https://uupdump.net/known.php?q=22631+arm64), which builds the
ISO on your computer from Microsoft's update servers
([step by step](windows-image.md)). You need a valid licence.

## Disk layout

By default Windows takes the whole disk. In Advanced mode Windows can get a
size (32 GB or more) and the rest becomes a data partition (NTFS or exFAT)
or stays partly free at the end for Linux. The layout is shown before
anything is written. A 32 GB eMMC (about 31 GB) has room for Windows
only.

eMMC sizes: the CM5 module and the TaishanPi 3M come with 32, 64 or 128 GB
of eMMC, and every one of them is taken (at least 28 GB). Windows gets the
rest of the eMMC whatever its size; built on a Windows PC, Windows grows
over it at its first start.

## Windows and Armbian on one eMMC

TaishanPi 3M, Advanced mode, Windows onto the eMMC over MaskROM. On the
Windows setup step tick **Also install Armbian on the eMMC**, choose an
Armbian image (none is preselected) and Armbian's share (24 GB by default;
Windows gets the rest, at least 32 GB).

- The image is checked against Armbian's SHA-256 and signature. Only its
  root partition is written, at the end of the eMMC; its U-Boot goes into
  the firmware's slot at 32 MiB. The UEFI firmware and its settings stay.
- Armbian runs through **"Armbian (U-Boot)"**: Armbian's own U-Boot,
  kernel and device tree. Which system starts:
  [below](#which-system-starts).
- Armbian's first start asks for the root password, a user and the time
  zone, as on any Armbian image. Do not put the same Armbian image on an
  SD card in the board as well: both have the same file system UUID.
- Do not run `armbian-install` or a bootloader update on this eMMC: it
  would overwrite the UEFI firmware.
- Not on the CM5-IO (eMMC too small): there Armbian goes onto an SD card,
  see below.

## ROCK 4D: Windows onto the board's NVMe drive from an SD card

No USB enclosure: the app writes WinPE and the Windows image to an SD card
(16 GB or more); the SPI NOR flash is not touched.

1. Write the card, put it in the ROCK 4D (NVMe drive fitted, keyboard
   connected) and power on. If another system starts, choose the SD card
   in Boot Manager (Esc or F2 during the countdown).
2. WinPE shows the NVMe drive it found (model, size, PCIe location) and
   erases it only after you type `ERASE`. It stops if it finds no NVMe
   drive or more than one.
3. When it says so, take the card out. WinPE has already made the card
   unbootable, so it cannot start the install again; write it again to
   reuse it.

## ROCK 4D: Windows on NVMe, Armbian on an SD card

Advanced mode, Windows onto the NVMe drive (in a USB enclosure on the PC).
On the Windows setup step tick **Also write Armbian to an SD card** and
choose an Armbian image (vendor or edge kernel). On the last page choose
the NVMe drive and the SD card; Armbian takes the whole card.

- **Needs new firmware.** The ROCK 4D starts Armbian from the card only
  with firmware built with the new U-Boot SPL (U-Boot v2026.10 with the
  one-shot request on the SD card), edk2-rk3576 0.5.0 or later. Start first reads the SPL from the board
  over MaskROM and stops, with nothing written, if it is not there.
- How it starts: Windows from the NVMe drive, as usual. Choose
  **"Armbian (U-Boot)"** in the boot manager (Esc or F2 during the
  countdown): the firmware writes a one-time request to the card and
  restarts, the SPL erases it and loads Armbian's U-Boot from the card. The
  next start is Windows again. The entry is listed only while the card is
  in.
- Put the card in after Windows has finished installing. If Windows offers
  to format it, say no.
- In Armbian, do not run `armbian-install` or the boot loader update of
  `armbian-config`: they can write over the firmware on the SPI NOR flash.

## CM5-IO: Windows on the eMMC or NVMe, Armbian on an SD card

Advanced mode. Choose the eMMC (over MaskROM) or the NVMe
drive for Windows. On the Windows setup step tick **Also write Armbian to
an SD card** and choose an Armbian image. On the last page choose the SD
card (and the NVMe drive, if Windows goes there); Armbian takes the whole
card. With the eMMC, one job checks the board, stages Windows on the eMMC
and then writes the card.

- **Needs edk2-rk3576 0.5.0 or later.** With Windows on the eMMC the
  fresh install writes the chosen firmware and checks its SPL for the
  Armbian one-shot first. With "Erase the eMMC first" off, or Windows on
  NVMe, the firmware on the board is kept: Start first reads it over
  MaskROM and stops, with nothing written, if it is missing or has no
  Armbian one-shot. Then write the UEFI firmware first.
- How it starts: Windows as usual. Restart, press Esc or F2 during the
  countdown, open Boot Manager and choose **"Armbian (U-Boot)"**: the
  firmware writes a one-time request to the eMMC and restarts, the SPL
  erases it and loads Armbian's U-Boot from the card. The next start is
  Windows again. The entry is listed only while the card is in.
- Put the card in after Windows has finished installing. If Windows offers
  to format it, say no.
- In Armbian, do not run `armbian-install` or the boot loader update of
  `armbian-config`: they can write over the firmware on the eMMC.

## Which system starts

With Armbian next to Windows (all three above), the Windows setup step
asks which system **Starts by default** (nothing is preselected) and how
many seconds the firmware lists the systems at boot (3; 0 = no list).

- Both are written into the board's UEFI settings in the MaskROM step
  (the eMMC, or the ROCK 4D's SPI NOR flash), after a copy of the board's
  settings is saved on this computer. The review page shows what is set.
- They need edk2-rk3576 0.6.0 or later on the board. With older firmware
  nothing is set, the board starts Windows, and the run says so.
- With Armbian as the default, Windows still gets every start until its
  setup has finished.
- At boot: Up/Down and Enter start a system once; Esc opens Setup. Change
  the default later in Setup: RK3576 Platform Configuration > Boot.

## Self-test on Windows' first desktop

A minute and a half after the first sign-in Windows checks: Device Manager
without warnings, the GPU on WDDM 2.0 at 594 MHz or more where the driver
reports its clock, an audio output, a network adapter, the firmware files of the drivers, what
the install left out, and 64 MiB written to the system disk (your TEMP
folder) and read back. Parts that have no Windows driver on purpose (the EC20
modem's interfaces, the Wi-Fi chip's extra SDIO functions) are listed as
"Known, no action needed", not as problems.

When everything passes nothing is shown; the report is saved as
`%LOCALAPPDATA%\Maskrom Studio\RK3576-selftest.txt`. When something needs a
look, a short message lists it and can open a prefilled GitHub issue (no user
name, computer name or serial numbers; nothing is sent unless you submit it),
and the full report is saved as `RK3576-selftest.txt` on the desktop. The
**Self-test** shortcut in the RK3576 Tools folder runs it again and always
shows the report. Over SSH:
`powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-selftest.ps1 -Console`
prints it and ends with PASS or FAIL.

## The RK3576 Tools folder on the desktop

Every install puts a folder **RK3576 Tools** (**RK3576 工具** on a Chinese
Windows; **RK3566 Tools** on the TaishanPi 1M) on the desktop of every account. It holds shortcuts only;
deleting it changes nothing. A shortcut is there only when what it opens
is installed.

- **Self-test:** runs the self-test again and shows the report.
- **RK3576 Monitor:** the monitor widget (with the RK3576 tools).
- **Drivers, install and update:** how to add or update a driver.
- **Collect diagnostics:** writes `RK3576-diag-<date>-<time>.txt` to your
  desktop (network, devices, drivers, GPU, temperatures, SSH, boot
  settings, the first-start log). It changes nothing. It holds the board's
  addresses: check it before posting it.
- **Fix SSH** (with SSH on): registers and starts the OpenSSH server and
  opens port 22 on every network.
- **User guide:** this page.

Collect diagnostics and Fix SSH ask for administrator
rights. To bring the folder back, run as administrator:
`powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-desktop-tools.ps1`

## Trimming Windows

The recommended set (on by default; one switch in Simple mode, a list in
Advanced mode) removes background apps, OneDrive setup, Copilot and
Widgets, turns off suggested apps, Edge's background mode and SysMain,
delays the search indexer, sets diagnostic data to Required, brings back
the classic right-click menu, stops Windows Update from installing drivers
and installs Chrome arm64 as the default browser. Edge stays: it is the
browser with hardware video decode. Removing Edge and removing the Store are
choices that are off. Windows Update itself, activation, the
drivers and WebView2 are not touched. Each item and how to undo it:
[design, Trimming Windows](dev/design.md#trimming-windows).

## Edge, Chrome and WebView2 on the GPU

They render on the GPU without any switch on the current GPU driver. An
older RK3576 tools bundle added `--disable-direct-composition` to their
shortcuts and a scheduled task that kept it there; it never helped. Every
install takes that out again at the first start.

On a board that already has the switch, install the current RK3576 tools
(`install.cmd`): that takes it out too. Details:
[woa-rockchip, BROWSER-GPU.md](https://github.com/gahingwoo/woa-rockchip/blob/main/tools/rk3576-tools/BROWSER-GPU.md).

## Other targets: an SD card or an NVMe drive

Windows can go onto an SD card in the PC's reader or an NVMe drive in a USB
enclosure, which then goes into the board (where the board has that slot:
see the README's table). The board installs Windows from it on its first
start. On a Windows PC the app can instead build the finished Windows with
DISM (needs administrator rights), except for the eMMC, which needs MaskROM. There is no USB-drive target for Windows
itself.

## UEFI firmware

In Simple mode choose **Install or update the boot firmware** (TaishanPi
3M, CM5-IO, ROCK 4D). The app reads the board first:

- This firmware is there: it is updated. Partitions, systems, files and
  settings stay.
- It is not there (a new board, the factory system, Armbian, an empty
  eMMC): the app shows what it found and offers a fresh install. That
  erases the eMMC, on the ROCK 4D the SPI flash, so you tick a box first.
  Cancel leaves the board as it is.
- Another board's firmware is there: the app names it. Go on only if the
  right board is connected.
- The board cannot be read: the app stops and writes nothing.

The TaishanPi 1M and 4M list "whole image" and "keep" as two choices in
both modes. Advanced mode has these separately:

- **Whole image:** for a new board or a fresh eMMC. Replaces the partition
  table, everything installed and the UEFI settings.
- **Keep the partitions:** writes only the firmware; partitions and
  settings stay.
- **Upgrade, keeping Windows** (TaishanPi 3M, CM5-IO): reads the installed
  version over MaskROM and shows it beside the new one, saves the UEFI
  settings on the PC, writes the new firmware with the settings put back,
  never touches the partition table, and reads back everything written.
  "Reset the settings" writes the image as it is.
- **Radxa ROCK 4D** (firmware on the 16 MiB SPI NOR):
  "UEFI firmware" rewrites the whole flash and resets the settings. "UEFI
  firmware, keep the settings" leaves the settings at the end of the flash
  alone (sectors in the table below); it refuses a flash that does
  not already hold edk2-rk3576 firmware. Both select the SPI NOR
  explicitly and stop if the loader reports any other storage (a UFS
  module), copy the whole flash to the PC first, and read back everything
  written. Disks are never touched.
- **JLCLab (LCKFB) TaishanPi 1M** (RK3566; both modes): the
  `TAISHANPI-1M_EFI.img.gz` image of the newest
  [quartz64_uefi](https://github.com/gahingwoo/quartz64_uefi/releases)
  release, not edk2-rk3576, so no settings editor or upgrade.
  "Whole image" writes its 16 MiB from sector 0. "Keep the partitions"
  writes only its `loader` and `uboot` partitions and leaves the saved
  UEFI settings inside them alone; it refuses an eMMC whose table does not
  have both partitions at the image's sectors. The eMMC holds the firmware
  or Armbian's own U-Boot, never both: both start at sector 64.
- **JLCLab (LCKFB) TaishanPi 4M** (RK3588; both modes): the
  `tspi-4m_UEFI_Release_<version>.img` image of the newest
  [edk2-rk3588](https://github.com/gahingwoo/edk2-rk3588/releases) release
  (pre-releases count; the first is v1.1-tspi4m.1). Without one, these
  choices and Windows on the 4M stay off. "Whole image" writes the file from sector 0 and
  replaces the partition table. "Keep the partition table" writes
  everything after the table, so an installed system stays; it refuses an
  eMMC without the firmware's `uboot` partition at sector 2048. Neither
  writes the saved UEFI settings, which lie past the image (sectors in the
  table below).

What each firmware choice writes (from `src/woa/boards.ts`):

<!-- generated:firmware-writes -->

| Board | Choice | Writes |
|---|---|---|
| JLCLab (LCKFB) TaishanPi 3M | UEFI firmware, whole image | the whole image, from sector 0 |
| JLCLab (LCKFB) TaishanPi 3M | UEFI firmware, keep the partitions | sectors 64 to 43647 |
| ArmSoM CM5-IO | UEFI firmware, whole image | the whole image, from sector 0 |
| ArmSoM CM5-IO | UEFI firmware, keep the partitions | sectors 64 to 43647 |
| Radxa ROCK 4D | UEFI firmware | the whole image, from sector 0 |
| Radxa ROCK 4D | UEFI firmware, keep the settings | sectors 0 to 32255 |
| JLCLab (LCKFB) TaishanPi 1M | UEFI firmware, whole image | the whole image, from sector 0 |
| JLCLab (LCKFB) TaishanPi 1M | UEFI firmware, keep the partitions | sectors 64 to 30719, without the saved settings (sectors 26368 to 26623) |
| JLCLab (LCKFB) TaishanPi 4M | UEFI firmware, whole image | the whole image, from sector 0 |
| JLCLab (LCKFB) TaishanPi 4M | UEFI firmware, keep the partition table | sectors 34 to the end of the image; the saved settings (sectors 15872 to 16255) lie past the image and are not written |

<!-- /generated -->

Simple mode always writes the Stable release; Advanced mode follows the
tier in Settings.

## UEFI settings

Advanced mode, **View and change the UEFI settings**. The app reads the
board's saved firmware settings over MaskROM and lists each option of the
firmware's menu, grouped by its page, with the value on the board, the
default and a control for a new value. Change what you want, press
**Review changes**, check the list, then **Write to the board**. The board
uses the new values from its next start.

- **Reset all to defaults** deletes the saved settings the list covers; the
  firmware uses its defaults. Boot entries stay.
- **Write back a saved copy** writes an `nvdata-*.bin` (or a whole
  `spi-nor-before.bin`) from an earlier backup.
- Before any write the settings area is read again, a copy goes into the
  backup folder, and the write is read back and compared.
- The list comes from the firmware release (FEATURES.json). Releases 0.4.1
  and older have none, so nothing can be changed there. An option whose
  stored size differs from the list is shown read-only.
- **Boot order** lists the entries the firmware tries, from the top. Move
  them with the arrow buttons, or press **Put Windows first**. Only the
  order is written; no entry is added or removed. Grey entries are turned
  off or hidden from the boot menu. This works on releases without a
  settings list too.

Firmware writes and upgrades can set values in the same job: open **Set
UEFI settings with this firmware** on the upgrade step or the review page.

## Partitions

Advanced mode, "Rockchip tools", **Partitions**. The board must be in MaskROM
mode. The app reads the partition table and shows each partition with its first
sector, its size and what it holds. Choose a partition, or **A range of
sectors** (first sector and number, such as `8192` or `0x2000`), then:

- **Back up:** into a file you name, with its SHA-256 in `NAME.sha256`.
- **Write a file:** an unpacked image. Android sparse images are unpacked while
  writing. A file with a `.sha256` file beside it is checked first. A file that
  is larger than its place is refused.
- **Erase:** fills with zeros, all of it or the first 16 MiB.

Before each write the app compares the board with what is on the page, shows
what is replaced and offers to save that first. The boot loader, the UEFI
firmware and its settings are named and ticked one by one. What was written is
read back and compared.

Most boards are read over USB only up to 32 MiB from the start; the page says
how far. Partitions behind that can be written, but not backed up or compared.

**Partition table:** save it as GPT or as `parameter.txt`, and import either on a
board of the same or another size. Importing changes the table only: no data is
moved. A `parameter.txt` needs the line `TYPE: GPT`. The table of the ROCK 4D's
SPI NOR flash belongs to its firmware and cannot be replaced.

The board keeps running the loader between two jobs. **Restart the board** ends
that.

## Back to Linux, or the factory system

### Armbian alone, the UEFI firmware kept

TaishanPi 3M and CM5-IO, both modes, Armbian onto the eMMC: under **How
Armbian starts** choose **Keep the UEFI firmware** (the default where the
firmware release can do it).

![How Armbian starts: Keep the UEFI firmware, or Armbian's own U-Boot](imgs/armbian-boot.png)

- The firmware stays at the start of the eMMC (or is written first, with
  "Erase the eMMC first", always in Simple mode). Armbian's root partition
  fills the rest of the eMMC; its U-Boot goes into the firmware's slot at
  32 MiB. Windows and any other partition are removed.
- The default system is set to Armbian in the UEFI settings, so after the
  firmware's countdown Armbian starts by itself. Esc during the countdown
  opens the firmware (Setup, boot menu, F4 for MaskROM), so Windows can be
  installed later without the MaskROM pads.
- Before writing, the app checks that the firmware's SPL (the board's, or
  the one it writes) has the Armbian one-shot and that Armbian can be made
  the default; without either nothing is written.
- Do not run `armbian-install` or a bootloader update in this Armbian: it
  would overwrite the UEFI firmware.

### ROCK 4D: Armbian on an SD card, the firmware kept

The ROCK 4D has no eMMC, so Armbian goes onto an SD card in this computer
(both modes). Under **How Armbian starts**:

- **Keep the UEFI firmware** (recommended): first, over MaskROM, the app
  checks that the firmware on the SPI NOR flash has the Armbian one-shot
  and sets Armbian as its default system (a copy of the flash is saved on
  this computer first). Then Armbian's whole image goes onto the card.
  Put the card in and power on: the firmware starts Armbian after its
  countdown. Without the one-shot or the setting nothing is written.
  Windows on the NVMe drive stays but no longer starts by default: start
  it from the boot menu (Esc), or set it as the default system again in
  the firmware's Boot Settings.
- **Only the Armbian card**: the board is not touched. The firmware still
  starts first; choose **"Armbian (U-Boot)"** in its boot menu to start
  Armbian once. Armbian's own U-Boot on the card does not run while the
  firmware is on the SPI NOR flash.
- In Armbian, do not run `armbian-install` or the boot loader update of
  `armbian-config`: they can write over the firmware on the SPI NOR flash.

### Armbian's own U-Boot, or the factory system

Both replace everything on the eMMC, Windows and the firmware included.

- **Armbian** (How Armbian starts: **Armbian's own U-Boot replaces the
  firmware**): any image Armbian publishes for the TaishanPi 3M or the
  CM5-IO (Debian or Ubuntu, vendor or edge kernel, with or without a
  desktop), checked against its SHA-256 and Armbian's OpenPGP signature.
  It can also go onto an SD card or USB drive. The CM5-IO starts such a
  card only when the eMMC has no bootloader; the TaishanPi 3M never starts
  one by itself.
- **Factory image** (both modes): an `update.img` from the board
  maker. The app refuses one for another chip and writes it as RKDevTool's
  "Upgrade Firmware" does. TaishanPi 3M and CM5-IO; on the other boards, and
  to keep the eMMC, an [SD card](#the-factory-system-on-an-sd-card).
- **TaishanPi 1M** (RK3566, both modes): Armbian's image for
  `lckfb-taishanpi` goes over the whole eMMC with its own U-Boot, replacing
  the factory system or the UEFI firmware; the old backup GPT at the end of
  the eMMC is cleared.
  Advanced mode can write it to an SD card too: the board starts a card
  only without a boot loader on its eMMC, or without an eMMC.
- **TaishanPi 4M** (RK3588, both modes): the
  same, with Armbian's `lckfb-taishanpi-4m` image (vendor kernel). Its
  images are in Armbian's
  [community pre-releases](https://github.com/armbian/community/releases), but
  not yet in the image list the app reads; the page says so until they are.
- **Windows on the TaishanPi 1M** (both modes): write "UEFI firmware,
  whole image" first; Windows is staged behind it, keeping the firmware and
  its settings. 24H2 and 25H2 work on this chip. Below 24H2 the USB 2.0
  port needs worproject's usbehci_nointerlocked, a modified Microsoft
  driver: the app downloads it from worproject during the install if you
  leave its box ticked.
- **Windows on the TaishanPi 4M** (both modes):
  needs an edk2-rk3588 release with the 4M firmware. Write "UEFI
  firmware, whole image" first; Windows is staged behind its `uboot`
  partition. Windows 11 23H2 or later (24H2, 25H2 and 26H2 too); Windows 10 and
  older Windows 11 are refused. Needs a woa-rockchip release whose driver
  package names the 4M (0.8.0 or later).

### The factory system on an SD card

TaishanPi 1M, TaishanPi 4M and CM5-IO, both modes, on Linux, macOS and
Windows: a card that starts the maker's system. The eMMC is not touched, and
no MaskROM mode is needed.

1. Download the board's complete `update.img` from its maker and put the
   card into a card reader. On the TaishanPi 1M take a Linux image: its
   Android does not start from a card.
2. Choose "Factory system on an SD card", then the `update.img`. The page
   shows the chip, the partitions and the smallest card.
3. Choose the card. It is erased, written and read back.
4. Put it into the board and power on.

The boards try the eMMC first. The card starts only on a board without an
eMMC, or when the eMMC holds no boot loader. The TaishanPi 3M does not start
such a card by itself.

## Running on the board itself

Start Linux on the board from an SD card or USB drive, install the arm64
AppImage or .deb and run the app. The first page says "This computer is the
board"; choose "Write this board directly". It asks for the administrator
password and reads back everything it wrote. For Windows, power off
afterwards, remove the SD card or USB drive and power on: the board starts
WinPE from the eMMC. The app refuses the eMMC when the running system is on
it. The ROCK 4D's SPI NOR needs a kernel that shows it as `/dev/mtd0`;
otherwise the app points to MaskROM.

## A copy before each write

Before a write that replaces the start of the eMMC, the app saves the
partition table and, when present, the firmware's UEFI settings to
`nvdata-backups/<board>-before-write-<time>/` in its data folder, with a
`backup.txt` of SHA-256 sums. The confirmation and result name the folder.
If the copy cannot be saved, nothing is written. Putting a copy back is not
in the app yet.

## Known issues

**Opening a .txt file says "Package failed updates, dependency or conflict
validation."** Boards installed before this fix, from the 22621 ARM64 media:
the image's Notepad app is x64 only and the x64 framework it needs
(Microsoft.UI.Xaml.2.7) is not in the image, so re-registering the app does
not help. Either install the current Notepad (arm64) from the Store:

```powershell
Start-Process 'ms-windows-store://pdp/?ProductId=9MSMLRH6LZF3'
```

or, offline, remove the broken app so .txt files open in the classic
notepad.exe (PowerShell as administrator):

```powershell
Get-AppxPackage -AllUsers Microsoft.WindowsNotepad | Remove-AppxPackage -AllUsers; Get-AppxProvisionedPackage -Online | Where-Object DisplayName -eq Microsoft.WindowsNotepad | Remove-AppxProvisionedPackage -Online
```

New installs do the second one by themselves.

**SSH does not answer on port 22.** Boards installed before this fix whose
first network came up as Public: the firewall rule allowed only Domain and
Private. Run "Fix SSH" from a new install's RK3576 Tools folder, or
(PowerShell as administrator):

```powershell
Set-NetFirewallRule -DisplayName 'OpenSSH Server (sshd)' -Profile Any
```

## When something fails

No failure sends you back to the start. The result page offers **Try
again** (same job and choices; the board is looked for again, finished or
partial downloads come from the cache), **Back to the steps**, **Report a
problem** (a GitHub issue with version, system, failed step and the last
log lines, with home folder, user name, addresses and serial numbers
removed) and **Save full log**. After a good
run **Save full log** is there too. If the board left the USB bus, the page
says "The board was disconnected" and shows its MaskROM steps again.

If no board is found, check that it is really in MaskROM or Loader mode (a
picture on its screen means it booted normally), the cable and port, the udev rule
on Linux, and that only one Rockchip device is connected.
