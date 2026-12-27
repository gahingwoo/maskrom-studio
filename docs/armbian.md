# Install Armbian

[简体中文](zh-CN/armbian.md)

Armbian is Linux made for your board. The app downloads and checks it.

Images marked **Prerelease** are newer and less tried. The app checks them with
GitHub's checksum: Armbian does not sign them. You find them in Advanced mode,
below the normal images. Simple mode shows them only for a board that has no
others.

## Onto the eMMC

TaishanPi 3M, CM5-IO, TaishanPi 1M and 4M, and in Advanced mode the Orange Pi 5
Pro. This erases the eMMC.

1. Choose the board, then **Install Linux (Armbian)**.
2. Choose a desktop, or **Without a desktop**. If you can choose a kernel, keep
   **Newest mainline kernel (recommended)**. Take **Board maker's kernel** for a
   MIPI camera with picture processing, for other hardware that does not work with
   mainline yet, or for a desktop that only it has.
3. TaishanPi 3M and CM5-IO: under **How Armbian starts** keep **Keep the UEFI
   firmware (recommended)**. You can then install Windows later.
4. Put the board in [MaskROM mode](use.md#maskrom-mode).
5. Tick the box, click **Start**, then **Erase and write**.
6. The board restarts into Armbian. It asks for a password and a user name.

Another kernel (vendor or mainline) can be chosen in Armbian's setup at the first
start, with a network connection, or later with `armbian-config`: **System**,
**Kernel**. Images from before 26.11.0-trunk.171 do not ask at the first start.

With the UEFI firmware kept, never run `armbian-install` or a boot loader update
in Armbian: they overwrite the firmware.

**Armbian's own U-Boot replaces the firmware** is the other choice. On the
TaishanPi 1M and 4M and the Orange Pi 5 Pro it is always so. To install Windows later, write the
[UEFI firmware](firmware.md) again first.

## ROCK 4D: onto an SD card

This erases the card. Windows on the NVMe drive stays.

1. Put the card in your computer.
2. Choose the ROCK 4D, then **Install Linux (Armbian)** and a desktop.
3. Under **How Armbian starts** choose:
   - **Keep the UEFI firmware (recommended):** the board starts Armbian by
     itself. Put the board in [MaskROM mode](use.md#maskrom-mode) for this.
   - **Only the Armbian card:** the board is not needed now. Choose **Armbian
     (U-Boot)** in its boot menu each time.
4. Choose the card, tick the box and click **Start**.
5. Put the card in the board and power on.

Never run `armbian-install` or a boot loader update in this Armbian.

## From a file on your computer

For an image you downloaded already, or built yourself: `.img.xz`, or `.img`
unpacked.

1. Turn on **Advanced** mode, choose the board, then **Armbian**.
2. Under **Armbian from**, choose **A file on this computer**. Then drop the file
   on the page or click **Choose a file**.
3. Go on as above.

Keep Armbian's `.sha` or `.asc` file in the same folder, if you have it: the app
checks the image with it and stops when it does not match. Without one the app
says that it cannot check the source.

| The page says | Do |
|---|---|
| it is not a disk image, or it is damaged or incomplete | download the image again |
| the name says it is for another board | choose the image for your board. Tick the box only when you know better |
| it cannot go beside Windows, or does not start with the UEFI firmware kept | use an image with one partition and mainline U-Boot, or let Armbian replace everything |

## Other boards: onto an SD card or USB drive

Advanced mode, **Armbian**, then **An SD card or USB drive in this computer**.

| Board | Starts the card |
|---|---|
| TaishanPi 1M, TaishanPi 4M | when the eMMC holds no boot loader |
| CM5-IO | the same, or with **Armbian (U-Boot)** in the UEFI firmware |
| TaishanPi 3M | only with a boot loader on the eMMC, such as the UEFI firmware |
