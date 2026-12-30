# Using Maskrom Studio

[简体中文](zh-CN/use.md). First [install the app](install.md).

## What you need

- The board and its power supply.
- A USB data cable. A charging cable does not work. The ROCK 4D needs a cable
  with USB-A on both ends.
- For Windows and Armbian: a screen and a USB keyboard for the board.
- A Linux or macOS computer. A Windows PC can write SD cards and drives, and
  [some boards over USB](install.md#what-works-on-windows).

Take SD cards and USB sticks out of the board. It would start from them first.

## Choose a job

| You want | Read |
|---|---|
| Windows | [Install Windows](windows.md) |
| <a id="windows-and-armbian-on-one-emmc"></a>Windows and Linux on one board | [Windows and Armbian](windows-and-armbian.md) |
| <a id="armbian-alone-the-uefi-firmware-kept"></a>Linux | [Install Armbian](armbian.md) |
| <a id="uefi-firmware"></a>New boot firmware, or other UEFI settings | [UEFI firmware](firmware.md) |
| <a id="back-to-linux-or-the-factory-system"></a>A whole `update.img`, for example the maker's system, or that system on an SD card | [Write an update.img](factory.md) |
| To back up or write one partition | [Partitions](partitions.md) |
| To repair a Windows that hangs or does not start | [Repair Windows](repair-windows.md) |
| An AI assistant to guide you | [AI assistant](ai-assistant.md) |

## The four steps

The app starts in **Simple** mode, with the recommended settings:

1. **Board:** choose your board. Boards look alike to the app, so check the
   name.
2. **What to do:** choose the job and its file.
3. **Get ready:** connect the board as the page shows. The line at the top
   turns green when the board is found.
4. **Confirm:** read what will be erased, tick the box and click **Start**.

The app then shows what it found on the board. Click **Erase and write** to go
on. Leave the cable in until the page says it is done.

You can leave that page: click **Maskrom Studio** at the top left for the first
step, or open Settings. The write goes on, and a label at the top says how far
it is. Click it to go back. It turns yellow when you have to do something. A
second job can start when the first is done.

**Advanced** mode, at the top of the window, has more choices: disk layout, SD
cards, other firmware versions, partitions. Changing the mode keeps your
choices; Simple mode names those it has no field for.

## MaskROM mode

In MaskROM mode the computer can write the board. The app also calls it
flashing mode. The board's screen stays dark.

**TaishanPi 3M**

1. Unplug the power.
2. Connect the USB-C port marked `OTG+DP` to the computer.
3. A new board, another system, or a board that does not start: touch the two
   `MSK` pads together with tweezers, plug the power in and count to three.
   Then let go.

With the UEFI firmware 0.6.3 or later on the board you need no tweezers: hold
the `RECOVERY` key instead. With an older one, press F4 during its countdown.

**TaishanPi 1M**

1. Unplug the USB-C cable.
2. Touch the `GND` and `MSK` pads together with tweezers. They are below the
   micro HDMI port.
3. Connect the USB-C port to the computer. Let go.

With the factory system on the board, you can hold REC while you connect it
instead. With the UEFI firmware, choose **Reset to MaskROM** in its Boot
Manager.

**TaishanPi 4M**

1. Power the board. Connect the USB-C port marked `OTG` to the computer.
2. Hold MSK and press RST once.
3. Let go of MSK after two seconds.

**Orange Pi 5 Pro**

1. Take the TF card out and unplug the power.
2. Connect the upper (blue) USB 3.0 port, next to the Ethernet port, to the
   computer, with a USB-A to USB-A cable.
3. Hold the MaskROM button next to the HDMI 2.0 port and plug the power into
   the USB-C port. Let go.

**ArmSoM CM5-IO**

1. Unplug the power.
2. Hold the MASKROM button and connect the USB-C port to the computer. Let go.

**Radxa ROCK 4D**

1. Unplug the power.
2. Connect the upper USB 3.0 port to the computer, with the USB-A to USB-A
   cable.
3. Hold the MaskROM button and plug the power into the USB-C port. Let go.

The board is not found? See [troubleshooting](troubleshooting.md#the-board-is-not-found).

### Loader mode

On Linux and macOS, and for the TaishanPi 3M on Windows too, a board with the
factory system can also be in Rockchip's Loader mode: hold REC while it starts, or run `reboot loader` on it. The app
finds it and switches it to MaskROM mode when needed. If the switch fails, use
the steps above.

<!-- generated:usb-disk-use -->

## Writing over USB 3

Where the board's firmware can do it, the page **Get ready** shows
**How to write**:

- **Automatic (USB 3 first):** much faster. Use a USB 3 cable and port.
- **MaskROM only:** slower. It holds until you close the app; each start begins
  with Automatic.

With Automatic:

1. Start with the board in MaskROM mode. The app writes the firmware, and the
   board restarts as a USB disk.
2. If your computer offers to format or initialize a disk, choose **Ignore**
   or close that window. Do not eject it.
3. Allow the write when the computer asks for permission.
4. If the app shows a number, compare it with the board's screen.

In a virtual machine, connect the new device **Rockchip USB Disk eMMC** to the
virtual machine when the page asks for it.

The rest is written and read back. If USB does not work, the app goes back to
MaskROM and writes everything again. Follow the steps on the page.

Is the board already showing its storage as a USB disk, from its own menu? Tick
**The board already shows its storage as a USB disk**. Then no MaskROM mode is
needed.

<!-- /generated -->

## What is checked after a write

| Written | Checked |
|---|---|
| a card or drive in this computer, or the board as a USB disk | everything is read back and compared |
| a firmware upgrade or UEFI settings, in MaskROM mode | everything is read back and compared |
| a system on the eMMC, in MaskROM mode | the start of the eMMC, at most the first 32 MiB: most boards do not let the computer read more |

Where everything is read back you can skip the rest: **Skip** appears beside the
progress once the first 32 MiB, with the partition table and the boot loader,
have been checked. Settings, **Check after writing** turns the rest off for
good. If the system then does not start, write it once more and let the check
finish.

The board checks the Windows file itself while it installs. Nothing checks
Armbian on the eMMC past the first 32 MiB, alone or beside Windows. If it does
not start, write it once more.

## Without a second computer

The TaishanPi 3M and CM5-IO can write themselves. The ROCK 4D can write its own
UEFI firmware.

1. Start Linux on the board from an SD card or USB drive.
2. Install the app there (arm64) and open it. It says **This computer is the
   board**.
3. Choose **Write this board directly**, then Windows or the UEFI firmware.
4. After Windows: power off, take the card or drive out, power on.

## When something fails

- **Try again** starts the same job again. Finished downloads are kept.
- **Back to the steps** lets you change a choice.
- **Save full log** keeps the log. **Report a problem** opens a GitHub issue.

Before a write to the eMMC, the app saves the board's partition table and UEFI
settings on this computer. The page names the folder.

To see how far a board gets when it starts: [Boot log](boot-log.md).

Known faults: [troubleshooting](troubleshooting.md).
