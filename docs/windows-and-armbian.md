# Windows and Armbian on one board

[简体中文](zh-CN/windows-and-armbian.md)

| Board | Windows | Armbian |
|---|---|---|
| TaishanPi 3M, eMMC of 64 GB or more | eMMC | eMMC |
| CM5-IO | eMMC (or NVMe, in Advanced mode) | SD card |
| ROCK 4D | NVMe drive in a USB enclosure | SD card |

The other boards take one system at a time.

## Install both

This erases every storage named in the table.

1. CM5-IO and ROCK 4D: put the SD card in your computer. ROCK 4D: connect the
   NVMe drive too.
2. Choose the board, **Install Windows** and the
   [Windows file](windows.md#get-a-windows-image).
3. Under **Systems** choose **Windows and Armbian**.
4. Choose an Armbian. GNOME is recommended; KDE Plasma feels like Windows.
5. Under **Starts by default** choose a system.
6. Put the board in [MaskROM mode](use.md#maskrom-mode).
7. Choose the card and the drive if the page asks, tick the box and click
   **Start**.
8. ROCK 4D: fit the NVMe drive in the board, without the card, and power on.
9. The board installs Windows. This takes 20 to 40 minutes.
10. CM5-IO and ROCK 4D: when Windows is ready, put the Armbian card in. If
    Windows offers to format it, say no.

On the TaishanPi 3M Armbian gets 24 GB. You can change **Armbian's share of the
eMMC** before you start, not later. In MaskROM mode the
result page says whether the board checks Armbian's part before it installs
([more](use.md#what-is-checked-after-a-write)). If the board reports a fault, or
Armbian does not start, write both once more. Do not start Armbian before
Windows is installed: the board then finds a changed Armbian and stops.

### With your own Armbian image

In Advanced mode, choose **An image file on this computer** at the end of the
Armbian images ([more](armbian.md#from-a-file-on-your-computer)). An image you
built yourself needs the U-Boot Armbian uses for your board. For the TaishanPi
3M it also needs one ext4 partition and a GPT table: build with `BOOTSIZE=0`,
`UEFISIZE=0` and `IMAGE_PARTITION_TABLE=gpt`. The app copies the image as it is:
the user name and other settings you enter are for Windows only.

The app stops with nothing written if the firmware cannot start Armbian. Then
[update the firmware](firmware.md#install-or-update) first.

## Choose the system at boot

The board shows a list of systems for 3 seconds. Choose with Up and Down, then
Enter. Without a key, the default system starts.

- No list? Press Esc during the countdown, open Boot Manager and choose
  **Armbian (U-Boot)** or Windows.
- To change the default: Esc, then RK3576 Platform Configuration, Boot.

On its first start Armbian asks for a password and a user name.

**In Armbian, never run `armbian-install`, and never choose
"install/update bootloader" in `armbian-config`.** They overwrite the UEFI
firmware. The
firmware menu and Windows are then gone. To repair it, write the
[firmware](firmware.md#install-or-update) again in
[MaskROM mode](use.md#maskrom-mode).

TaishanPi 3M with its DSI screen: the first start of Armbian restarts once and
goes back to the first system. Choose Armbian again.
[More](no-start.md#7-armbian-goes-back-to-windows).
