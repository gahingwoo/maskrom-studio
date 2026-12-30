# Repair Windows on the board

[简体中文](zh-CN/repair-windows.md)

For a Windows that hangs, restarts again and again or shows nothing. Works on
Windows, macOS and Linux. Your files stay as they are.

## Connect

1. In the app choose **Help**, **Repair Windows on the board**.
2. Connect the board's USB-C data port to the computer.
3. Turn the board on and press Esc when the logo appears. Choose **USB disk
   mode**, then the storage with Windows, and let the computer write to it.
4. Click **Connect** and allow the access your computer asks about. Compare the
   number with the one on the board's screen.

If the computer offers to format the disk, choose **Cancel**.

On Linux, open this page before the board shows its disk: GNOME then leaves the
disk alone. Another desktop may open it by itself, and the app closes it again.

## What you can do

| Button | What it does |
|---|---|
| **Save the logs** | One zip file for a problem report, with the logs, the start entries, the monitors and the memory size. User names, Wi-Fi names, serial numbers and passwords are taken out. The names of programs stay in, and crash files hold small parts of the memory. Look into it before you send it |
| **Switch off**, **Switch on** | One of the board's drivers. Black or white screen: switch **Graphics** off first. The picture is then slower |
| **Go back to the driver before** | Windows puts the older version in at its next start, if it still has one. The newer one stays on the board |
| **SSH key** (Advanced mode) | Lets you sign in over the network with your key |

Then click **Finish and start the board**.

## Take a change back

Before each change the originals are saved on your computer; the page says
where. **Take the last change back** undoes it. Later use **Use a kept copy**
and the file `change.undo`. This works until Windows has started.

The saved registry file has private data of this Windows. Do not send it to
anybody.

## When the app refuses

| It says | What to do |
|---|---|
| BitLocker | The disk is encrypted. Repair it from inside Windows |
| Asleep | Start Windows and hold Shift while you choose **Shut down** |
| Windows wants to check the disk | Start the board and let the check finish |
| An unfinished change to this file | Start the board once, turn it off, and try again |
| The registry cannot be changed safely | The logs and the switch for the graphics driver still work |
