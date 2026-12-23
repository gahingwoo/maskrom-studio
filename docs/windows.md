# Install Windows

[简体中文](zh-CN/windows.md). First read [what you need](use.md#what-you-need).

| Board | Windows goes onto |
|---|---|
| TaishanPi 3M, TaishanPi 1M, TaishanPi 4M | the eMMC |
| CM5-IO | the eMMC, or an NVMe drive |
| ROCK 4D | an NVMe drive |

The TaishanPi 3M, CM5-IO and ROCK 4D can also start Windows from an SD card.

## Get a Windows image

You need an ARM64 ISO and a valid Windows licence. **Windows 11 23H2** works on
every board. The app lists sources under **Where to get Windows for ARM64**.
The quickest is [NTriver](https://ntriver.org/download-windows-11); you can
also [build the ISO yourself](windows-image.md).

- TaishanPi 1M: take an image with one edition only, at most about 4.7 GB.
- [Which versions each board takes](troubleshooting.md#which-windows-image).

## Onto the eMMC

This erases the eMMC.

1. TaishanPi 1M and 4M only: first write **UEFI firmware, whole image**
   ([how](firmware.md#taishanpi-1m-and-4m)). TaishanPi 4M: take an NVMe drive
   out of the board.
2. Choose your board, then **Install Windows**.
3. Click **Choose the Windows file** and pick the ISO. The page says "ready to
   install". TaishanPi 1M: leave **Download it from worproject and install it**
   ticked if it is there. The USB 2.0 port needs this driver.
4. Put the board in [MaskROM mode](use.md#maskrom-mode). The line turns green.
5. Tick the box, click **Start**, then **Erase and write**.
6. When the app is done, the board restarts and installs Windows by itself.
   This takes 20 to 40 minutes. Leave the power on.
7. Windows asks for your language and an account. It works without a network.

If the install on the board stops, its screen shows the reason. Restart the
board to try again.

Before you confirm, the page lists devices that will have no driver.

## ROCK 4D: onto the NVMe drive in the board

This erases the SD card and the NVMe drive. The card needs 16 GB or more.
The board needs UEFI firmware 0.5.0 or later
([update it](firmware.md#install-or-update)).

1. Put the SD card in your computer.
2. Choose the ROCK 4D, **Install Windows** and the ISO.
3. On the page **Get ready** choose the card. On the last page tick the box and
   click **Start**.
4. Put the card in the board, with the NVMe drive and a keyboard connected.
   Power on.
5. The screen shows the NVMe drive. Type `ERASE` and press Enter.
6. Take the card out when the screen says so. Windows starts.

Another system starts instead? Press Esc during the countdown, open Boot
Manager and choose the SD card.

## Onto a card or drive in your computer

Advanced mode. For an SD card (TaishanPi 3M, CM5-IO, ROCK 4D) or an NVMe drive
in a USB enclosure (CM5-IO, ROCK 4D). The board needs the UEFI firmware.

1. Choose the board, then **Windows**. Under **Where Windows goes** choose the
   card or the drive.
2. Follow the pages, choose the card or drive by its name, and start.
3. Put it in the board and power on. The board installs Windows.

On a Windows PC you can choose **Finished here, with this PC's DISM**. The
board then starts straight into Windows.

## NVMe drives on the TaishanPi 4M

Windows goes onto the eMMC. An NVMe drive can hold your files.

It needs a [driver package](https://github.com/gahingwoo/woa-rockchip/releases)
with `rk3xnvme11`. Version 0.8.1 and older do not have it: with them, leave the
drive out, or Windows freezes at the start.

1. Install Windows without the drive in the board.
2. When Windows is ready, shut it down and unplug the power.
3. Fit the drive and power on.

## Choices for the installed Windows

**Recommended trimming** is on. It removes background apps, Copilot and
Widgets, and installs Chrome. Windows Update keeps working.
[The full list, and how to undo it](dev/design.md#trimming-windows).

Advanced mode has more:

- **Skip setup, create this account:** your user name and password, without
  Windows' questions. **Sign in automatically** can be added.
- **OpenSSH server:** on. Sign in with `ssh <user>@<board address>`.
- **Disk layout:** give Windows 32 GB or more, and use the rest for data or
  keep it for Linux.
- **Erase the eMMC first:** turn it off to keep the firmware on the board.
- **Driver package release**, **Also install optional drivers** and **Add a
  driver folder**.
- **WinPE USB stick:** installs Windows without this app. The app makes it from
  the Windows ISO you choose.

## After the install

- "Test Mode" on the desktop is normal. Leave test signing on.
- Windows tests its devices once. You see a message only if something needs a
  look.
- The folder **RK3576 Tools** (**RK3566 Tools** on the TaishanPi 1M) has
  **Self-test**, **Collect diagnostics**, **Fix SSH** and help with drivers.
