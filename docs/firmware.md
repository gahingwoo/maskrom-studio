# UEFI firmware

[简体中文](zh-CN/firmware.md)

The UEFI firmware is what the board starts first. Windows needs it.

## Install or update

TaishanPi 3M, CM5-IO and ROCK 4D:

1. Choose the board, then **Install or update the boot firmware**.
2. Put the board in [MaskROM mode](use.md#maskrom-mode).
3. Tick the box if there is one and click **Start**. The app reads the board.
   - It has this firmware: confirm the update. Your systems, files and settings
     stay.
   - It does not: the app shows what it found. To go on, tick the box and click
     **Erase and install**. This erases the eMMC, or the flash chip on the
     ROCK 4D.
4. The board restarts with the new firmware.

## TaishanPi 1M and 4M

1. Choose the board, then one of these:
   - **UEFI firmware, whole image:** for the first time. Erases the system on
     the eMMC.
   - **UEFI firmware, keep the partitions** (1M) or **keep the partition
     table** (4M): updates the firmware. Your system stays.
2. Put the board in [MaskROM mode](use.md#maskrom-mode).
3. Tick the box, click **Start** and confirm.
4. The board restarts with the firmware.

## Orange Pi 5 Pro

The app writes the eMMC module; it needs 32 GB or more for Windows.

1. Choose the board, then **UEFI firmware, whole image**. If the page asks for
   a firmware file, no release has it yet: the page links to where it is.
2. Take the TF card out, put the board in [MaskROM mode](use.md#maskrom-mode),
   tick the box, click **Start** and confirm. This erases the eMMC module.

For an update choose **UEFI firmware, keep the partition table**. Your system
stays.

## More boards

These boards have the same chips as ours and take the same drivers. We do not
have them. The app writes their UEFI firmware, and on most of them it can put
Windows onto an NVMe drive in the board.

1. On the first page open **More boards** and choose yours. The wrong firmware
   can damage a board: compare the name with what is printed on it.
2. Choose where the firmware goes:
   - **UEFI firmware, whole image:** onto the eMMC, over MaskROM. Erases the
     system on it. The app first saves the start of the eMMC, 16 MiB, on your
     computer.
   - **UEFI firmware, keep the partition table:** updates it. Your system stays.
   - **UEFI firmware on an SD card:** the card is written on this computer, the
     board is not touched. It starts the card only while there is no boot loader
     on its eMMC or in its SPI flash.
3. For the eMMC, put the board in MaskROM mode. The maker's page shows the button
   or the pads, and the USB port.
4. For Windows on an NVMe drive choose **Windows** as the task, on the boards that
   offer it. For another place [install Windows and the drivers yourself](https://github.com/gahingwoo/woa-rockchip/blob/main/README.md#which-boards)
   and [tell us how it went](https://github.com/gahingwoo/wddm-mali/issues/new?template=board_report.yml).

The app takes a file only when its name, the release's list and the image itself
name your board.

<!-- generated:more-boards -->

| Board | Chip | eMMC | SD card |
|---|---|---|---|
| ameriDroid Indiedroid Nova | RK3588S | yes | yes |
| BuzzTV PowerStation 6 | RK3588 | yes | yes |
| Firefly AIO-3588Q | RK3588 | yes | yes |
| Firefly ITX-3588J | RK3588 | yes | - |
| Firefly ROC-RK3588S-PC | RK3588S | yes | yes |
| FriendlyELEC CM3588 NAS | RK3588 | yes | yes |
| FriendlyELEC NanoPC-T6 | RK3588 | yes | yes |
| FriendlyELEC NanoPi M6 | RK3588S | yes | yes |
| FriendlyELEC NanoPi R6C | RK3588S | yes | yes |
| FriendlyELEC NanoPi R6S | RK3588S | yes | yes |
| Fydetab Duo | RK3588S | yes | yes |
| Hinlink H88K | RK3588 | yes | yes |
| Khadas Edge2 | RK3588S | yes | yes |
| Mekotronics R58 Mini | RK3588 | yes | - |
| Mekotronics R58X | RK3588 | yes | yes |
| Mixtile Blade 3 | RK3588 | yes | yes |
| Orange Pi 5 | RK3588S | - | yes |
| Orange Pi 5 Plus | RK3588 | yes | yes |
| Radxa ROCK 5 ITX | RK3588 | yes | yes |
| Radxa ROCK 5A | RK3588S | yes | yes |
| Radxa ROCK 5B | RK3588 | yes | yes |
| Radxa ROCK 5B+ | RK3588 | yes | yes |
| StationPC Station M3 | RK3588S | yes | yes |

<!-- /generated -->

## Change the UEFI settings

Advanced mode. TaishanPi 3M, CM5-IO and ROCK 4D.

1. Choose **View and change the UEFI settings**.
2. Put the board in MaskROM mode and connect. The page lists the settings.
3. Change what you want. Under **Boot order**, move the entries or press **Put
   Windows first**.
4. Click the button **Review** (it shows the number of changes), then **Write to the board**.

The app saves a copy first. **Write back a saved copy** undoes a change.
**Reset all to defaults** sets the firmware back.
