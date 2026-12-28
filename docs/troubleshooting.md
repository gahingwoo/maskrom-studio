# Troubleshooting

[简体中文](zh-CN/troubleshooting.md). How to do each job: [using the app](use.md).

The board does not start, or the screen stays black or white: [start from the picture you see](no-start.md).

## The board is not found

| Sign | Cause | What to do |
|---|---|---|
| "No board in flashing mode yet", and the board shows a picture | It started its system | Unplug it and do the [MaskROM steps](use.md#maskrom-mode) of your board again |
| The same, no picture | Wrong port, a charge-only cable, or a USB hub | Use a data cable, straight into the computer. The port on the board: TaishanPi 3M `OTG+DP` (not `PWR`), TaishanPi 4M `OTG`, TaishanPi 1M and CM5-IO the USB-C port, ROCK 4D the upper USB 3.0 port with a USB-A to USB-A cable (its USB-C port has no data) |
| The same on Linux, with the AppImage | No right to use the USB device | Add the udev rule ([install](install.md#linux)) |
| The app runs in a virtual machine | The board is connected to the other system | In the USB menu of Parallels or VMware connect the board to the virtual machine, again after each restart of the board. Or run the app on the computer itself |
| "Windows has no driver for it" | Rockchip's driver is missing | Install [DriverAssistant](install.md#windows) (`DriverInstall.exe`), then unplug the board and connect it again |
| "on the WinUSB driver, not on Rockchip's Rockusb driver" | The driver was replaced with Zadig | [Remove WinUSB, install Rockchip's driver](install.md#remove-a-winusb-driver) |
| "The connected device is not an ... board in flashing mode" | Another board is chosen, or connected | Choose the board you have. RK3576 is `2207:350e`, RK3566 (TaishanPi 1M) `2207:350a`, RK3588 (TaishanPi 4M, Orange Pi 5 Pro) `2207:350b` |
| "... Rockchip devices are connected" | More than one board on USB | Leave only the board you want to write |
| Loader mode: the board does not switch to MaskROM mode | Its boot loader does not follow the command | Do the [MaskROM steps](use.md#maskrom-mode) by hand |

## The app says to use Linux or macOS

A Windows PC does only some jobs over USB
([which ones](install.md#what-works-on-windows)). For the others use a Linux or
macOS computer.

## The write stops

| Sign | Cause | What to do |
|---|---|---|
| "Sending the loader failed" or "Unplug the board first" | The board no longer answers over USB | Close RKDevTool. Unplug the board's power and USB, wait a few seconds, enter MaskROM mode again, then **Try again** |
| "The board was disconnected" | Loose cable, or the board restarted | Use another cable or port, enter MaskROM mode again, then **Try again** |
| The system does not start or its install fails, and the check was skipped | What was written was not compared | Write it once more and let the check finish |
| After a failed write the board does not start | The eMMC is only partly written | Write again. MaskROM mode always works: it is in the chip |

<!-- generated:usb-disk-troubleshooting -->

## Writing over USB 3

| Sign | Cause | What to do |
|---|---|---|
| "The board did not appear as a USB disk" | Cable, port, or a computer without USB 3 | Plug the cable in again, or use another USB 3 port |
| Your computer offers to format or initialize a disk | It is the board | Choose **Ignore** or close the window. Do not eject it |
| "The board is connected over USB 2" | Cable or port is USB 2 | It works, but slower. Use a USB 3 cable and port |
| "The computer did not allow writing to the board's disk" | The permission was refused | Allow it when the computer asks again |
| "The app now writes everything again over MaskROM" | USB did not work | Follow the steps on the page. To skip USB next time, choose **MaskROM only** |

<!-- /generated -->

## Which Windows image

| Board | Chip | Windows the app takes (ARM64 only) |
|---|---|---|
| TaishanPi 3M, CM5-IO, ROCK 4D | RK3576 | Windows 10 2004 to 22H2, Windows 11 21H2 to **23H2** |
| TaishanPi 1M | RK3566 | the same, and Windows 11 24H2 and 25H2 |
| TaishanPi 4M, Orange Pi 5 Pro | RK3588 | Windows 11 23H2, 24H2, 25H2 and 26H2 |

Windows 11 23H2 (build 22631) fits every board. Where to get it:
[get a Windows image](windows.md#get-a-windows-image).

| Sign | Cause | What to do |
|---|---|---|
| "need the ARMv8.1 atomic instructions" | The RK3576 cannot run 24H2 and later | Use 23H2 |
| "This is an x64 Windows ISO" | The ISO is for PCs | Get an ARM64 ISO |
| "is a preview (Insider) or server build" with Microsoft's current ISO | 26H2 (26300) installs only on the TaishanPi 4M and the Orange Pi 5 Pro | On the other boards use 23H2 |

## Not enough space

| Sign | Cause | What to do |
|---|---|---|
| "... which leaves ... GB to install into" | Windows and its image are on the eMMC together during the install; the ISO holds many editions | Use an image with only the edition you want ([UUP dump](windows-image.md) can build one) |
| "not the size of the ...'s eMMC" | The wrong board is chosen, or its eMMC is smaller than 28 GB (TaishanPi 3M and 4M, CM5-IO) | Check the board |
| Windows and Armbian do not both fit | Together they need an eMMC of 64 GB or more | On a 32 GB eMMC install only one of them |
| No card or drive is offered | It is too small | 16 GB for the ROCK 4D's [installer card](windows.md#rock-4d-onto-the-nvme-drive-in-the-board), 30 GB for Windows itself |
| The computer's own disk is full | Downloads are kept | Settings, Downloads, **Clear cache** |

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
| | RK3576 boards: firmware before 0.6.0 | [Update the firmware](firmware.md#install-or-update) |
| "Armbian (U-Boot)" is missing | The firmware did not find Armbian at power-on | Put the Armbian card in before you switch the board on |

## Windows: network, Wi-Fi, Bluetooth

| Sign | Cause | What to do |
|---|---|---|
| Windows setup asks for a network | Windows asks for one at its first start | It is not needed: go on without one, with a local account. Or choose **Skip setup, create this account** in the app |
| No Wi-Fi or Bluetooth at the first start | Windows still has to download their firmware files | Desktop, **Rockchip Tools**, **Fix Wi-Fi**, with a network cable in. Without a network it names the files: copy them to a USB stick, plug it in and start it again. No such shortcut: connect a network cable, sign in, wait a few minutes and restart |
| TaishanPi 1M: still no Wi-Fi, installed with app 0.4.1 or older | It has the files of another chip | With a network cable in, as administrator: `powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 -Chip 43430`, then restart |
| TaishanPi 3M, CM5-IO: no Wi-Fi device at all | The firmware option is off | Setup, RK3576 Platform Configuration, ACPI / Device Tree, **SDIO Wi-Fi**: Enabled |
| TaishanPi 3M, CM5-IO: a 5 GHz network does not connect | Some 5 GHz channels, such as 36, do not work | Use 2.4 GHz or another channel |
| The time is wrong at every start, a driver update says "a required certificate is not within its validity period", or web pages show certificate errors | The clock of the board is behind | Connect a network cable and restart, so Windows can set the time. Or set it by hand: Settings, Time & language, Date & time |
| ROCK 4D: no Wi-Fi or Bluetooth | There is no Windows driver for its module | Use Ethernet |
| ROCK 4D: Ethernet is connected but gets no address | Firmware before 0.5.0 | Update the firmware |
| Orange Pi 5 Pro: no Ethernet, Wi-Fi, Bluetooth or headphone jack in Windows | The driver package has no driver for them | Use a USB network adapter |
| TaishanPi 4M: no Bluetooth | The driver package 0.8.1 and older has no driver for it | Wait for a later [driver release](https://github.com/gahingwoo/woa-rockchip/releases) |

## NVMe

| Sign | Cause | What to do |
|---|---|---|
| TaishanPi 1M: the Windows installer does not start | The firmware is set to Devicetree only; the app sets ACPI when it can | At the logo press Esc, open **RK356x Platform Configuration**, set **System Table Selection** to **ACPI + Devicetree**, press F10, then Y, and restart |
| TaishanPi 4M: Windows, or its installer, freezes at the start with an NVMe drive in the board | Microsoft's NVMe driver does not work on this board | Take the drive out. [When it can go in](windows.md#nvme-drives-on-the-taishanpi-4m) |
| ROCK 4D: the installer finds no NVMe drive, or more than one | It installs only when there is exactly one | Power off, seat the drive again, remove the others |
| ROCK 4D, CM5-IO: Windows 10 stops with a blue screen | Drivers without Windows 10 support | Choose driver package 0.6.0 or later |

## "Test Mode" on the desktop

Normal. The drivers are test-signed, and Windows shows this text for it. Do
not turn test signing off: Windows would no longer load the drivers.

## Older installs

| Sign | What to do |
|---|---|
| A .txt file does not open: "Package failed updates, dependency or conflict validation" | Install Windows Notepad from the Microsoft Store |
| SSH does not answer | Desktop, **Rockchip Tools**, **Fix SSH**. No such folder: as administrator, in PowerShell, `Set-NetFirewallRule -DisplayName 'OpenSSH Server (sshd)' -Profile Any` |
| After writing an update.img the board stays in MaskROM mode | [Update the app](https://github.com/gahingwoo/maskrom-studio/releases/latest) and write it again |

## Back to the factory system

See [Write an update.img](factory.md).

## Save a log

| From | How |
|---|---|
| The app | **Save full log** on the last page. User names, addresses, passwords and serial numbers the app knows are taken out. Read it before you post it |
| Windows on the board | Desktop, **Rockchip Tools**, **Collect diagnostics**. The file holds the board's network addresses: read it before you post it |
| The Windows installer on the board | `C:\Windows\Logs\woa-stage.log`, or a photo of the screen where it stopped |
| The UEFI firmware (RK3576 boards, TaishanPi 4M) | USB stick with FAT in the board, then Ctrl+Alt+F11: it writes a folder `uefi-debug` |

Say which board, which computer, which version of the app and what you did
before the fault.
