# Write an update.img

[简体中文](zh-CN/factory.md)

An `update.img` is a whole system for a Rockchip board in one file. With the
board maker's file you get the factory system back; you can also write one you
built. The app links to the maker's download page.

## Write it to the eMMC

TaishanPi 3M, 1M, 4M and CM5-IO, from Linux or macOS. For the 1M and 4M switch
to Advanced mode. This erases the whole eMMC, Windows, Armbian and the UEFI
firmware too.

1. Choose the board, then **Write an update.img**.
2. Click **Choose update.img**. The page shows the chip and the partitions. A
   file for another chip is refused.
3. Put the board in [MaskROM mode](use.md#maskrom-mode).
4. Tick the box, click **Start**, then **Erase and write**.
5. The board restarts into the new system.

To write only some partitions, see [Partitions](partitions.md).

From a Windows PC, use Rockchip's RKDevTool.
LCKFB explains it for the
[3M](https://wiki.lckfb.com/en/tspi-3-rk3576/img-download/finished-image.html),
[1M](https://wiki.lckfb.com/en/tspi-rk3566/system-usage/img-download.html) and
[4M](https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/finished-image.html).

## Start it from an SD card

TaishanPi 1M, TaishanPi 4M and CM5-IO, from Linux, macOS or Windows. This
erases the card. The eMMC is not touched, and no MaskROM mode is needed.

1. Put the card in your computer.
2. Choose the board, then **Make an SD card that starts the factory system**.
3. Click **Choose update.img**. TaishanPi 1M: take a Linux image, Android does
   not start from a card. The page shows the smallest card that fits.
4. Choose the card, tick the box and click **Start**.
5. If your computer offers to format the card, say no.
6. Put the card in the board and power on.

The board starts the card only when it has no eMMC, or when the eMMC holds no
boot loader.
