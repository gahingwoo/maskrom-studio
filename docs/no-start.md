# The board does not start, or the screen stays black

[简体中文](zh-CN/no-start.md). Other problems: [troubleshooting](troubleshooting.md).

Find the picture you see, then read that part.

| What you see | When | Part |
|---|---|---|
| Black screen, no text | Right after the app finished writing | 1 |
| Black window with white text | The board installs Windows | 1 |
| Black screen, or the picture is small or lies on its side | Any time, with two screens or a DSI screen | 2 |
| "Just a moment" that never ends, a white screen, or black with only the mouse pointer | The first set-up of Windows | 3 |
| The board switched off by itself | Windows, TaishanPi 3M | 4 |
| Windows restarts by itself one minute after the desktop came | The first desktop | 5 |
| No Wi-Fi in the list | The first set-up or the first desktop | 6 |
| You chose Armbian, the screen went black, then Windows came | TaishanPi 3M with its DSI screen | 7 |
| Black screen after Windows was installed over an old Armbian | Every start | 8 |
| Windows works, but Chrome or Rockchip Tools are missing and **WINPE** and **WOASTAGE** are in the Explorer | After the install | 9 |
| Blue or black page with **0xc0000098** when you choose the new Windows | A board with two Windows | 10 |

## 1. What is normal, and how long it takes

Leave the power on in all of these.

| Step | What the screen shows | How long |
|---|---|---|
| The app writes the board | Nothing. The app shows the progress | The progress bar shows the time left |
| The board restarts | Black, then the first text | About 2 minutes |
| The board installs Windows (WinPE) | A black window with white text, one line for each step | 20 to 40 minutes on eMMC |
| Windows starts for the first time | A logo, a turning circle and "Just a moment". The screen goes black for a moment when Windows restarts, which it does a few times | Several minutes. Do not unplug |
| The first desktop | A window that finishes the work, then one restart by itself | A few minutes |

If the install stops, the log stays on the screen. Restart the board and it installs again. The same after a
power cut during the install: it starts over by itself.

## 2. The picture is on another screen

| Board | What happens | What to do |
|---|---|---|
| RK3576 boards with a DSI screen | Windows shows its picture on the DSI screen only, upright. The installer lies on its side there | Use that screen. For HDMI: power off, unplug the ribbon of the DSI screen, power on |
| TaishanPi 4M | The picture can be small (640x480) when the monitor was off at power-on | Switch the monitor on first, then power the board |
| A monitor on USB-C | It can stay dark in Windows | Use HDMI |

More: [no picture](troubleshooting.md#no-picture).

## 3. The first set-up hangs

"Just a moment" stays for more than 20 minutes, or the screen is white or black for more than 10 minutes.

1. Unplug the power once and plug it in again.
2. Still the same: switch the graphics driver off until the set-up is done. Your files stay. One of these:
   - TaishanPi 3M, CM5-IO and ROCK 4D with firmware 0.7.0 or later: press Esc or F2 at the logo. Open **RK3576 Platform Configuration**, **ACPI / Device Tree**, set **Windows graphics driver** to **Off**, press F10, then Y, and restart.
   - In the app: **Help**, **Repair Windows on the board**, switch **Graphics** off. [How to do it](repair-windows.md).
3. After the first desktop switch it on again in the same place.
4. A board that also has Armbian can start Armbian from the list instead.

## 4. The board switched off

On the TaishanPi 3M the RECOVERY key is the power button of Windows. With older firmware a short press shuts Windows down; newer firmware wants the key held for 2 seconds. Do not press it after Windows has started. Power the board again.

## 5. Windows restarts by itself

After the first desktop a window installs the last parts. Then Windows shows a note in English and restarts once after 60 seconds. This is normal. Save nothing important before it.

## 6. No Wi-Fi

Wi-Fi and Bluetooth need firmware files. If the app could not download them on the computer, Windows downloads them at its first start.

1. Plug a network cable into the Ethernet port of the board and into your router.
2. Wait until Windows has restarted once by itself.

The cable to the computer is not a network cable: it only writes the board.

## 7. Armbian goes back to Windows

With the official DSI screen the first start of Armbian sets the screen up and restarts once. The board then starts the system that comes first. Choose Armbian in the list again.

## 8. Black screen at every start

See [the board starts the wrong system](troubleshooting.md#the-board-starts-the-wrong-system-or-shows-no-list). If nothing helps, write the board again: [MaskROM mode](use.md#maskrom-mode) always works.

## 9. The install was cut off

With Maskrom Studio 0.5.2 and earlier, a board that was switched off or restarted near the end of the install could
start Windows before everything was done. Chrome and Rockchip Tools are then missing, and two partitions of the
install, **WINPE** and **WOASTAGE**, still take up space. If Windows is new and has nothing of yours on it, installing
it again is the best way.

To keep this Windows, save what is important to you and then, in Windows:

1. Right-click the Start button and open **Disk Management**.
2. In the row of the disk with **C:**, right-click **WINPE** and choose **Delete Volume**. Do the same with
   **WOASTAGE**. Leave every other partition alone; the one after them can be Armbian.
3. Right-click **C:**, choose **Extend Volume** and click **Next** until it is done.
4. Install [Rockchip Tools](https://github.com/gahingwoo/rockchip-tools/releases/latest), and Chrome from Google's page.

Later versions finish such an install by themselves.

## 10. Two Windows on the board, and the new one shows 0xc0000098

Maskrom Studio 0.5.3 could leave a wrong start entry when the board already had another Windows: the board keeps
starting the old Windows, and the new one stops with **0xc0000098** when you choose it. Nothing in the two Windows is
damaged. Take the entry away; the firmware then makes a right one by itself.

In the old Windows:

1. Right-click the Start button and open **Terminal (Admin)** or **Windows PowerShell (Admin)**. Run `cmd`.
2. Run `bcdedit /enum firmware`. Look for a **Windows Boot Manager** whose **identifier** is a long number in braces, not
   `{bootmgr}`.
3. Run `bcdedit /delete {the long number}`. Delete no other entry.
4. Restart the board and choose the new Windows by its name in the list, at every restart until it is set up.
