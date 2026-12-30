# Changelog

## 0.5.4

Fixed:

- **A second Windows on a board** did not start (0xc0000098), or the board went
  back to the first one, because the install wrote a wrong entry into the
  firmware's list. It now writes a right one, and takes it back when something
  fails. A board with one Windows was not affected.
- When the new Windows is set up, the board goes back to its default system at
  once. Before, it started the new one once more.
- **More boards**: the list of places to get Windows names 24H2 and later, which
  these boards need, and no longer 23H2.
- The page for these boards no longer speaks of the eMMC while only the NVMe
  drive is open, nor of HDMI audio.

Changed:

- Installing from an SD card onto the board's NVMe drive: the next steps are
  shorter and say first that the card is only the installer.

**Did 0.5.3 leave a new Windows that does not start?** Nothing in either Windows
is damaged. [Take the wrong entry away](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/no-start.md#10-two-windows-on-the-board-and-the-new-one-shows-0xc0000098).

## 0.5.3

New:

- **Windows on an NVMe drive in the TaishanPi 4M.** Put the drive into a USB
  enclosure and write it from the computer, or write an SD card and let the
  board install Windows onto the drive in it. The NVMe driver is a community
  driver, as Microsoft's stops an RK3588. It comes without a guarantee: report
  problems in
  [woa-rockchip](https://github.com/gahingwoo/woa-rockchip/issues).
- **More boards**: the UEFI firmware for 23 more boards with an RK3588 or
  RK3588S, onto the eMMC, the SPI flash or an SD card. On most of them Windows can
  go onto an NVMe drive, with the drivers for the parts inside the chip. We do
  not have these boards: tell us how it goes.
- **A board with two Windows** finishes the new one's setup by itself: it starts
  the new one at every restart until it is set up, then its default system
  again. The last window on the board says which one that is.
- **Loader mode on Windows**: a board in Loader mode is taken along to MaskROM
  mode, without pressing its button.
- The page Settings shows onto which drive Windows goes.

Changed:

- **Rockchip Tools** can be installed on every board. Charsiu Desktop needs
  them, so ticking it ticks them as well.
- **The self-test on the first desktop** speaks up only when something is broken,
  as the last step, and says in words what it is and what to do first. An
  optional driver that was not chosen, a missing monitor or a network card that
  is not fitted are lines in its report.
- The install on the board writes the boot files last. A power cut before that
  starts the install again, never a half finished Windows.
- The Orange Pi 5 Pro gets the drivers for the video decoder, USB 2.0 and the NPU.

Fixed:

- Unpacking the installer for the RK3588 took several GB of memory and could
  end the app.
- The installer on the board stopped without a word on a WinPE that has no
  wmic (24H2 and later).
- Linux: an NVMe drive in a USB enclosure was missing from the list on ports that
  do not say they can be unplugged.
- Linux: GNOME opened the board's partitions while Repair Windows was at work.

## 0.5.2

New:

- **Windows and Armbian on the TaishanPi 4M**, together on one eMMC. The start list
  of the UEFI firmware has both.
- **Skip** the check after writing: a button beside the progress, once the first
  32 MiB (partition table and boot loader) have been checked. The job then ends
  as always, and the last page says that only this part was checked. For cards,
  drives and boards written as a USB disk. Settings has a switch for it, and the
  command line `--no-check`. The check stays on unless you turn it off.
- A feature can be switched on or off without a new version of the app
  ([features](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/dev/features.md)).
  The app reads this at every start.

Changed:

- When something is switched off, the app says what it is, why, what you can do
  now, and which version has it. With "Windows and Armbian" off, for example,
  it says that "Windows only" can be installed.
- After writing Windows, the last page says that the board still installs
  Windows by itself, that it restarts a few times, and that "Just a moment" can
  take several minutes.
- What to do when Windows stays on "Just a moment" or a black screen: on the last
  page and in
  [The board does not start](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/no-start.md#3-the-first-set-up-hangs).
- **Repair Windows on the board**, Save the logs: also the start entries, the
  monitors, the memory size, the logs of the graphics driver, of the install and
  of the start repair, and small crash files of the graphics driver. The serial
  numbers of the monitors are taken out.
- Charsiu Desktop is installed for all accounts of the board's Windows, without
  a question, when its release has a setup for the whole computer. With 0.4.0 it
  is installed for the first user who signs in, as before.

Fixed:

- The window with the last settings, at the first sign-in on the board, was blurred
  on screens with scaling above 100%.
- The page Updates shows what is new in the language of the app only, not both
  languages one after the other.
- Repair Windows on the board: the logs of the first start were missing from the
  saved file.
- The installer on the board showed question marks in place of the edition's name
  for a Windows file in Chinese and other languages. It now shows the English name.
- An assistant and the command line said that Windows and Armbian together could
  be installed from a Windows PC where the app itself had it switched off.

## 0.5.1

New:

- Armbian images that are so far only in a pre-release can be installed like
  any other, without downloading a file by hand, when they are newer than
  Armbian's own list. They are marked "Prerelease"
  and checked with GitHub's checksum, for Armbian does not sign them. Simple
  mode offers them only for a board that has nothing else, Advanced mode always.
- Windows gets the program [Rockchip Tools](https://github.com/gahingwoo/rockchip-tools)
  instead of the older bundle, now on every board: driver and firmware updates,
  the monitor, SSH setup, Wi-Fi repair and the NPU tools in one window. The
  desktop folder with shortcuts is made only without it. When its release
  cannot be read, the older bundle is installed as before.
- **Add Armbian beside Windows** (TaishanPi 3M, Advanced mode, from Linux and
  macOS): Armbian goes into free space at the end of the eMMC, and the installed
  Windows stays. The app checks first, never makes a Windows partition smaller,
  and reads everything back:
  [Windows and Armbian](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/windows-and-armbian.md#add-armbian-to-an-installed-windows).
- RK3588 boards share one USB ID, so a firmware image, or an eMMC, that names
  another board is refused.
- Type to the board under the boot log: a line for commands, with Enter, Ctrl+C
  and other keys. Passwords are hidden and not kept.
- Partitions page: **Several files at once**. Choose or drop them together; each
  goes to the partition with its name, and you can change that. One question
  lists them all. The next time the same files are offered again:
  [Partitions](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/partitions.md#write-several-files-at-once).
- An assistant, or the command line with `maskrom-studio serial send`, may send
  to the board after you allow it. The app asks you for each line, or only for
  those that are not plainly harmless, and "Stop sending" ends it at once:
  [Boot log](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/boot-log.md#let-it-send).

Changed:

- "Restore the factory system" is now called **Write an update.img**: it takes
  the maker's file and one you built yourself. Advanced mode has it for the
  TaishanPi 1M and 4M too, from Linux and macOS:
  [Write an update.img](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/factory.md).
- The mainline kernel is now the recommended one wherever Armbian has images with
  it, on the ROCK 4D too. The board maker's kernel stays a choice, for a MIPI
  camera with picture processing and other hardware that mainline does not have
  yet.
- The app says when another kernel can be chosen in Armbian's setup at the first
  start.
- TaishanPi 3M: the RECOVERY key comes first among the ways into flashing mode,
  the MSK pads last. Their picture is folded away until you open it.

Fixed:

- Armbian images can be chosen right after Armbian publishes a new release: when
  its download server still has the old one, the app takes the file from the
  address in Armbian's list, with the same checks. A release that is not in the
  list yet is offered too.
- Every message about finding and downloading Armbian is in Chinese in the
  Chinese app.
- Advanced mode: the numbers beside the steps skipped one after a task was
  chosen.

## 0.5.0

New:

- Files can be dragged onto the window wherever one is chosen: Windows (in
  Simple mode too), an Armbian image, firmware, the maker's image, a file or
  table for the Partitions page, and a folder with drivers. A card then shows
  the file and what was found in it.
- Armbian from this computer is now one of two choices at the top, "Download it"
  or "A file on this computer", for Armbian alone and beside Windows.
- **Fix Wi-Fi** in the desktop folder "Rockchip Tools": says why Wi-Fi does not
  work, gets missing firmware files (a USB stick, GitHub, or jsDelivr where
  GitHub is blocked) and restarts the Wi-Fi device. The first start uses the same
  sources, and "Collect diagnostics" has the Wi-Fi driver's state.
- An AI assistant can guide you: it sees which board is connected, explains,
  downloads and prepares a write. Only your click in the app starts it. Off
  until you turn it on; the app remembers the switch, and asks about each
  program again every time it runs. It answers in the language of the app:
  [AI assistant](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/ai-assistant.md).
- Boot log (Help menu): what the board prints on its serial port while it
  starts, where it is or where it stopped, with search and save. The app only
  reads. A port another program has is marked with its name and left alone. An
  assistant can ask for the log; you open the port, and you decide whether it
  may read.
- A command line for a terminal and for scripts, also beside an assistant: it
  looks, plans, asks and waits, with tables or JSON. You start the write in
  the app:
  [Command line](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/command-line.md).
- An assistant you allowed and the command line can name the Windows ISO by its
  path: `maskrom-studio request tspi3m windows --iso PATH`. The window shows the
  whole path and who chose it, before you click Start.
- Armbian from an image on this computer (.img.xz or .img), in Advanced mode:
  the last row of the list, also when the list does not load. The app checks
  what it can (an .asc or .sha beside the file, or what Armbian published),
  refuses a damaged file and warns when the name says another board. The
  command line has `--armbian PATH`:
  [Install Armbian](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/armbian.md#from-a-file-on-your-computer).
- After an installation, type `maskrom-studio status` in a terminal. On a Mac
  and for the AppImage a button on the page "AI assistant" installs the command.
- Writing Windows or Armbian to the eMMC of the TaishanPi 3M can go over USB 3,
  with edk2-rk3576 0.7.0 or later: the app writes the firmware over MaskROM, the
  board restarts and shows its storage as a USB disk, and the rest is written
  there, read back whole and compared. When that does not work the app goes back
  to MaskROM by itself and writes everything again. "How to write" has the
  choice, in both modes:
  [Writing over USB 3](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/use.md#writing-over-usb-3).
- Repair a Windows on the board that no longer starts: save its logs, turn
  drivers off and on, go back to the driver before, add an SSH key:
  [Repair Windows](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/repair-windows.md).
- The board can show its storage as a USB drive, to save files from it, also
  when its system does not start: [USB drive](https://github.com/gahingwoo/maskrom-studio/blob/main/docs/usb-drive.md).
- Windows no longer looks for updates during its first setup, which could take
  long and restart the board. Windows Update works as usual on the desktop.
  Advanced mode has a switch for it.
- At the first sign-in a small window says what is still being installed and,
  at the end, what is there and where, or what did not work.
- The Windows tools have one name on every board: "Rockchip Tools", with
  "Rockchip Monitor". The self-test and the diagnostics name the board's chip.
- Settings are one page with General, Downloads, AI assistant, Updates and About
  on the left. Updates shows the installed version, the last check, what is new
  and the download; About has the same button to upgrade.
- Click "Maskrom Studio" at the top left on any page for the first step; every
  choice stays. A write that is left that way goes on, and a label at the top
  says how far it is, when you are needed and how it ended.
- Links that open in the browser have a mark.
- Pages, options and dialogs come and go with a short movement. With "reduce
  motion" in the system there is none.
- Question marks explain the words a beginner may not know, and the new Help
  menu leads to the guide, a report and the AI assistant.
- One question before every write, short and complete at any window size: the
  board, what is erased, what is installed and how long it takes.
- Changing between Simple and Advanced mode keeps every choice. Simple mode
  names the ones it has no field for and can go back to the recommended ones.
- "Next" says what is still missing while it is grey, the steps to flashing
  mode start with what is on your board, and after a pulled cable the same
  steps and the photo are shown again.
- TaishanPi 3M: with our firmware 0.6.3 or later, hold the RECOVERY key while
  you power on instead of touching the pads.
- Partitions (Advanced mode, "Rockchip tools"): see the partition table of a
  board, back up, write or erase one partition or a range of sectors, and save
  or import the table. Linux and macOS.
- Linux and macOS: a board in Rockchip's Loader mode is written too. The app
  switches it to MaskROM mode when needed.
- A factory `update.img` can be made into an SD card that starts the maker's
  system, for the TaishanPi 1M (Linux images), TaishanPi 4M and CM5-IO. The
  board starts the card when its eMMC holds no boot loader.
- Armbian can be written to an SD card for the TaishanPi 1M and 4M too
  (Advanced mode).
- TaishanPi 4M: Windows 11 26H2, the version Microsoft's ARM64 page offers.
- A Windows install says before the write which devices will have no driver,
  and Wi-Fi works without a network cable at the first start.
- After every run "Save full log" keeps the log and says where it is.
- Shorter guides, one page for each job, in English and Chinese.

Safer:

- "Allow" for an AI assistant now holds for that program itself. Another program
  that uses its name is asked about.
- Logs lose more private data before they go to a report or an assistant: Wi-Fi
  names and keys in typed commands, tokens, private keys, MAC addresses.
- A write goes to the very drive you confirmed. A drive that took its place in
  the meantime is left alone.
- A Windows image, factory image or other file you chose is compared again
  before anything is erased. If it was replaced or changed, the page says so.
- Downloads come only over https and only from the release that lists them.
- The list of drives shows what is open on each one and warns about large and
  fixed drives.
- Simple mode always writes the board on the USB cable, never the computer
  the app runs on.
- An eMMC that is too small for Windows and Armbian together, and a Windows
  image that does not fit the TaishanPi 1M, are refused with the reason
  before anything is written.
- Stop works at any time, and the page says whether anything was written.
- TaishanPi 3M and CM5-IO: an install on the eMMC also takes the old system out
  of the firmware's settings, so the board no longer tries to start it.
- "Report a problem" also removes network names, passwords, product keys and
  access tokens.

Fixed:

- While a job runs, the page lists its steps in the order they run: a tick for
  what is done, the bar and the time left for what runs now. The bar moves
  evenly.
- The confirmation is wider and shorter: each fact once, names on one line, and
  the steps at the left take less room.
- The language is chosen from a menu in the top bar.
- Everything that comes or goes on a page moves in the same way in both
  directions.
- After a run the page says first how it ended and what to do next, then how far
  each part was. While it runs, "Cancel" is in sight.
- The pages say exactly what is read back after a write in MaskROM mode. The
  board checks the Windows file; nothing checks Armbian on the eMMC past the
  first 32 MiB.
- The pages and dialogs have the same gaps everywhere, in small windows too:
  no headings stuck to their text, no options, boxes or buttons that touch, no
  second scroll bar beside a notice. The button that goes on is always the last
  one.
- The app from the Windows installer now updates itself. Before, it took itself
  for the zip and sent you to the release page.
- Another board after the Windows file was chosen: the file is checked again
  for that board. Before, a file its chip cannot run could be written.
- A card that is too small for the image you choose later is not kept.
- After most of a write could not be read back, the page says so instead of
  only "done". That is normal for a board over USB: its loader allows it only
  for the first 32 MiB.
- Microsoft's Windows 11 23H2 ARM64 ISO was taken for 22H2 and refused on the
  TaishanPi 4M. The app now looks inside the image for the version you get;
  Windows 10 22H2 ISOs are named correctly too.
- TaishanPi 1M: Windows did not start with the board's default settings. The
  install now turns on ACPI and sets the CPU clock to 1416 MHz, which needs no
  fan. A clock you chose stays.
- TaishanPi 1M: Wi-Fi and Bluetooth got the firmware of another board. On a
  board installed before, run this as an administrator, then restart:
  `powershell -ExecutionPolicy Bypass -File
  C:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 -Chip 43430`
- TaishanPi 4M: Windows freezes at its start with an NVMe drive in the board
  and driver package 0.8.1 or older. The page says so before the write.
- With Armbian as the default system, the restarts of a new Windows install no
  longer end in Armbian.
- An install stops when the driver package is missing, or when the eMMC or SD
  card driver did not go into the image. Other missing drivers are listed.
- A list or download that failed has "Try again" beside it; before, only a
  restart of the app helped.
- Windows can be built on a PC with Windows 11 24H2 or later.
- Two copies of the app no longer run at once and delete each other's files.
- Working files are removed after a job, also after a failed one.
- On a 4 GB board Windows' services share processes (recommended trimming).
- "Try again" after an interrupted firmware update finishes the update. If the
  power went in the wrong moment, the app used to ask for the whole image,
  which removes the installed systems.
- A board that stops answering ends the job after a minute, on Linux and macOS
  too. A cable pulled during the check, and another program that holds the
  board, are named as what they are.
- Downloads go on after a connection that breaks off often or falls silent.
- Closing the app also ends a write to a card or drive.

Linux and Windows files come first; the macOS files are added to the same
release when they are built. Every package holds the licence texts
(`THIRD_PARTY.md`).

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
