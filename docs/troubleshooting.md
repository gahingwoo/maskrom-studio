# Troubleshooting

[简体中文](zh-CN/troubleshooting.md). How to do each job: [using the app](use.md).

## The board is not found

| Sign | Cause | What to do |
|---|---|---|
| "No board in MaskROM mode yet", and the board shows a picture | It started its system | Unplug it and do the [MaskROM steps](use.md#before-you-start) of your board again |
| The same, no picture | Wrong port, a charge-only cable, or a USB hub | Use a data cable, straight into the computer. The port on the board: TaishanPi 3M `OTG+DP` (not `PWR`), TaishanPi 4M `OTG`, TaishanPi 1M and CM5-IO the USB-C port, ROCK 4D the upper USB 3.0 port with a USB-A to USB-A cable (its USB-C port has no data) |
| The same on Linux, with the AppImage | No right to use the USB device | Add the udev rule ([install](install.md#linux)) |
| "Windows has no driver for it" | Rockchip's driver is missing | Install [DriverAssistant](install.md#windows) (`DriverInstall.exe`), then unplug the board and connect it again |
| "on the WinUSB driver, not on Rockchip's Rockusb driver" | The driver was replaced with Zadig | [Remove WinUSB, install Rockchip's driver](install.md#remove-a-winusb-driver) |
| "A Rockchip device that is not an ... in MaskROM mode" | Another board is chosen, or connected | Choose the board you have. RK3576 is `2207:350e`, RK3566 (TaishanPi 1M) `2207:350a`, RK3588 (TaishanPi 4M) `2207:350b` |
| "... Rockchip devices are connected" | More than one board on USB | Leave only the board you want to write |

## The app says to use Linux or macOS

Windows (x64) writes only some jobs over MaskROM, and Windows on Arm none
([which ones](install.md#windows)). SD cards and drives in the PC can be
written on Windows too. For the other jobs use a Linux or macOS computer.

## The write stops

| Sign | Cause | What to do |
|---|---|---|
| "Sending the loader failed" or "Unplug the board first" | The board no longer answers over USB | Close RKDevTool. Unplug the board's power and USB, wait a few seconds, enter MaskROM mode again, then **Try again** |
| Windows: "Sending the loader failed" with version 0.3.1 or older | Those versions do not reach the board on Windows | [Update the app](https://github.com/gahingwoo/maskrom-studio/releases/latest) |
| "The board was disconnected" | Loose cable, or the board restarted | Use another cable or port, enter MaskROM mode again, then **Try again** |
| "Cannot find package 'drivelist'" when writing a card or drive | A fault in versions 0.2.0 to 0.3.1 | Update the app |
| After a failed write the board does not start | The eMMC is only partly written | Write again. MaskROM mode always works: it is in the chip |

## Which Windows image

| Board | Chip | Windows the app takes (ARM64 only) |
|---|---|---|
| TaishanPi 3M, CM5-IO, ROCK 4D | RK3576 | Windows 10 2004 to 22H2, Windows 11 21H2 to **23H2** |
| TaishanPi 1M | RK3566 | the same, and Windows 11 24H2 and 25H2 |
| TaishanPi 4M | RK3588 | Windows 11 23H2, 24H2, 25H2 and 26H2 |

Windows 11 23H2 (build 22631) fits every board. Where to get it:
[Windows images](use.md#windows-images).

| Sign | Cause | What to do |
|---|---|---|
| "need the ARMv8.1 atomic instructions" | The RK3576 cannot run 24H2 and later | Use 23H2 |
| "it is an x64 Windows ISO" | The ISO is for PCs | Get an ARM64 ISO |
| "is a preview (Insider) or server build" with Microsoft's current ISO | 26H2 (26300) installs only on the TaishanPi 4M | On the other boards use 23H2 |

## Not enough space

| Sign | Cause | What to do |
|---|---|---|
| "... which leaves ... GB to install into" | Windows and its image are on the eMMC together during the install; the ISO holds many editions | Use an image with only the edition you want ([UUP dump](windows-image.md) can build one) |
| "not the size of the ...'s eMMC" | The wrong board is chosen, or its eMMC is smaller than 28 GB (TaishanPi 3M and 4M, CM5-IO) | Check the board |
| Windows and Armbian do not both fit | Windows needs 32 GB, Armbian gets 24 GB by default | On a 32 GB eMMC install only one of them |
| No card or drive is offered | It is too small | 16 GB for the ROCK 4D's [installer card](use.md#rock-4d-windows-onto-the-boards-nvme-drive-from-an-sd-card), 30 GB for Windows itself |
| The computer's own disk is full | Downloads are kept | Settings, **Clear cache** |

## No picture

| Sign | Cause | What to do |
|---|---|---|
| Nothing in MaskROM mode | Normal | The app shows the progress |
| TaishanPi 3M with a DSI screen: HDMI stays dark in the firmware | The firmware shows its picture on the DSI screen when one is connected | Use that screen, or power off and unplug its ribbon |
| DSI screen: light, but no picture | Its ribbon is loose | Power off and seat the ribbon again at both ends |
| No picture after a change in the display settings | A setting the monitor cannot show | On RK3576 boards press F9 during the countdown: it resets all UEFI settings |

## The board starts the wrong system, or shows no list

| Sign | Cause | What to do |
|---|---|---|
| The board starts from a card or stick | The firmware tries them before the eMMC | Take SD cards and USB sticks out |
| No list of systems, although there are two | A card or stick with a Windows installer (`\sources\boot.wim`) is in the board | Take it out |
| | Windows setup has not finished | Finish it; the list comes after it |
| | The list is turned off | Esc during the countdown, **Boot Settings**, **Boot Style**: Quick start |
| | RK3576 boards: firmware before 0.6.0 | [Update the firmware](use.md#uefi-firmware), keeping the partitions |
| "Armbian (U-Boot)" is missing | The firmware did not find Armbian at power-on | Put the Armbian card in before you switch the board on |

## Windows: network, Wi-Fi, Bluetooth

| Sign | Cause | What to do |
|---|---|---|
| Windows setup asks for a network | Windows asks for one at its first start | It is not needed: go on without one, with a local account. Or choose **Skip setup, create this account** in the app |
| No Wi-Fi or Bluetooth at the first start (app 0.4.1 and older) | Windows downloads their firmware files itself | Connect a network cable, sign in, wait a few minutes and restart |
| TaishanPi 1M: still no Wi-Fi (app 0.4.1 and older) | The files of another chip were installed | With a network cable in, as administrator: `powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 -Chip 43430`, then restart |
| TaishanPi 3M, CM5-IO: no Wi-Fi device at all | The firmware option is off | Setup, RK3576 Platform Configuration, ACPI / Device Tree, **SDIO Wi-Fi**: Enabled |
| TaishanPi 3M, CM5-IO: a 5 GHz network does not connect | Seen with a router on channel 36 | Use 2.4 GHz or another channel |
| ROCK 4D: no Wi-Fi or Bluetooth | There is no Windows driver for its module | Use Ethernet |
| ROCK 4D: Ethernet is connected but gets no address | Firmware before 0.5.0 | Update the firmware |
| TaishanPi 4M: no Bluetooth | The driver package 0.8.1 and older has no driver for it | Wait for a later [driver release](https://github.com/gahingwoo/woa-rockchip/releases) |

## NVMe

| Sign | Cause | What to do |
|---|---|---|
| TaishanPi 4M: Windows freezes at the start with an NVMe drive in the board | Microsoft's NVMe driver does not work on it, and the driver package 0.8.1 and older has no other | Take the drive out. Windows goes onto the eMMC |
| ROCK 4D: the installer finds no NVMe drive, or more than one | It installs only when there is exactly one | Power off, seat the drive again, remove the others |
| ROCK 4D, CM5-IO: Windows 10 stops with a blue screen | Drivers without Windows 10 support | Choose driver package 0.6.0 or later |

## "Test Mode" on the desktop

Normal. The drivers are test-signed, and Windows shows this text for it. Do
not turn test signing off: Windows would no longer load the drivers.

## Back to the factory system

This erases the whole eMMC, Windows, Armbian and the UEFI firmware included.

- **TaishanPi 3M and CM5-IO, from Linux or macOS:** choose **Factory image**
  with the `update.img` of the board maker. Use version 0.4.0 or later. After
  a restore with 0.2.0 to 0.3.1 the board comes back in MaskROM mode: restore
  it again with a newer version.
- **From a Windows PC, and the TaishanPi 1M and 4M:** use Rockchip's
  RKDevTool, as LCKFB describes for the
  [3M](https://wiki.lckfb.com/en/tspi-3-rk3576/img-download/finished-image.html),
  [1M](https://wiki.lckfb.com/en/tspi-rk3566/system-usage/img-download.html) and
  [4M](https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/finished-image.html).

## Save a log

| From | How |
|---|---|
| The app | **Save full log** on the page of the failed job. User name, home folder, addresses and serial numbers are taken out |
| Windows on the board | Desktop, **RK3576 Tools** (RK3566 Tools on the TaishanPi 1M), **Collect diagnostics**. The file holds the board's network addresses: read it before you post it |
| The Windows installer on the board | `C:\Windows\Logs\woa-stage.log`, or a photo of the screen where it stopped |
| The UEFI firmware (RK3576 boards, TaishanPi 4M) | USB stick with FAT in the board, then Ctrl+Alt+F11: it writes a folder `uefi-debug` |

Say which board, which computer, which version of the app and what you did
before the fault.
