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

Advanced mode. The app writes the eMMC module; it needs 32 GB or more for
Windows.

No release has this board's firmware yet, so you choose the file yourself:

1. Open the [Nightly runs](https://github.com/gahingwoo/edk2-rk3588/actions/workflows/nightly.yml)
   on GitHub (you need to be signed in). Open the newest run with a green tick
   and download **orangepi-5pro UEFI Release image**.
2. In the app choose the board, then **UEFI firmware, whole image**.
3. Under **Firmware file** choose the .zip you downloaded. The app checks that
   it is for this board and shows its SHA-256.
4. Take the TF card out, put the board in [MaskROM mode](use.md#maskrom-mode),
   tick the box, click **Start** and confirm. This erases the eMMC module.

For an update choose **UEFI firmware, keep the partition table**. Your system
stays.

## Change the UEFI settings

Advanced mode. TaishanPi 3M, CM5-IO and ROCK 4D.

1. Choose **View and change the UEFI settings**.
2. Put the board in MaskROM mode and connect. The page lists the settings.
3. Change what you want. Under **Boot order**, move the entries or press **Put
   Windows first**.
4. Click the button **Review** (it shows the number of changes), then **Write to the board**.

The app saves a copy first. **Write back a saved copy** undoes a change.
**Reset all to defaults** sets the firmware back.
