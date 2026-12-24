# The board's storage as a USB drive

The app can show the storage built into the board (eMMC) on your computer like
a USB drive. The system on the board does not have to start. It needs only
the UEFI firmware. If the app says that this comes with a later firmware, it is
not available for your board yet.

1. Choose the board, then **Open the board's storage as a USB drive**.
2. Keep **Only copy files off the board**, unless you want to repair something.
3. Put the board into flashing mode (MaskROM) as the page shows, then start.
   If the firmware on the board is too old, the app asks to update it first.
   Systems, files and settings stay.
4. The drives appear after about a minute. When you are done, click
   **Eject safely**. The board restarts.

| Computer | What you see |
|---|---|
| Windows | New drive letters. "You need to format the disk": click **Cancel**. Linux parts cannot be opened |
| macOS | New drives in Finder. "Not readable": click **Ignore**, never **Initialize**. The Windows part is read only, Linux parts cannot be opened |
| Linux | New drives in the file manager. It may ask for your password. All parts can be opened |
| A virtual machine | Connect the new device **Rockchip USB Disk eMMC** to it once more |

If the cable comes out, plug it in again within 10 minutes. After that the
board starts normally.

## Get my files off

- Windows: open the largest new drive, then `Users` and your name.
- Armbian, on a Linux computer: open the largest new drive, then `home` and
  your name.

Windows may say that you have no permission for a folder and offer
**Continue**. It has to change the folder for that. Open the storage again with
**Allow changes** then.

## Windows does not start after a driver

Use a Windows computer and choose **Allow changes**. In the examples the board's
Windows is drive `E:`. Open the Command Prompt as administrator.

1. List the drivers that were added:

   ```
   dism /Image:E:\ /Get-Drivers
   ```

2. Find the last one by its date, and remove it by its published name:

   ```
   dism /Image:E:\ /Remove-Driver /Driver:oem12.inf
   ```

3. Click **Eject safely**.

Check the drive letter twice. The commands must never name your own `C:`.

## A wrong armbianEnv.txt

Use a Linux computer and choose **Allow changes**. The file is `armbianEnv.txt`
in the folder `boot` of the Armbian drive. It belongs to the administrator, so
open it like this, with the path your file manager shows:

```
sudo nano /media/you/armbi_root/boot/armbianEnv.txt
```

Take back your last change, save, and click **Eject safely**.
