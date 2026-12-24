# Installing Maskrom Studio

[简体中文](zh-CN/install.md)

Get the package for your computer from the
[releases](https://github.com/gahingwoo/maskrom-studio/releases/latest) page.
The first write needs an internet connection.

The packages have no paid signature, so your system warns the first time.

## Windows

1. Run `maskrom-studio-<version>-windows-x64-setup.exe`.
2. "Windows protected your PC" appears. Click **More info**, then **Run
   anyway**.
3. To write a board over USB, install Rockchip's driver too: download
   [DriverAssistant](https://dl.radxa.com/tools/windows/DriverAssitant_v5.0.zip) (hosted by
   Radxa), unpack it and run `DriverInstall.exe`.
4. Close RKDevTool before you use the app.

### What works on Windows

- SD cards, USB drives and NVMe drives in the PC: yes.
- TaishanPi 3M over USB (Windows x64): Windows onto the eMMC, and Armbian with
  the UEFI firmware kept.
- Other jobs over USB may be opened later without a new version. The app tells
  you before it downloads anything. Until then use Linux or macOS.
- Windows on Arm: SD cards and drives only.

### Remove a WinUSB driver

For when the app says that the board is on the WinUSB driver.

1. Close Maskrom Studio, RKDevTool, Zadig and every web page that writes
   boards.
2. Connect the board in [MaskROM mode](use.md#maskrom-mode).
3. Open Device Manager and find the board, often under **Universal Serial Bus
   devices**. Its hardware ID starts with `USB\VID_2207`.
4. Right-click it, choose **Uninstall device**, tick the box that also deletes
   the driver, and confirm.
5. Unplug the board. Run `DriverInstall.exe` and install the driver.
6. Connect the board in MaskROM mode again. Device Manager now shows **Rockusb
   Device**. If not, repeat steps 3 to 6.

## macOS

1. Open the DMG and drag Maskrom Studio to Applications.
2. Open the app. macOS refuses the first time.
   - macOS 15 and later: click Done, then System Settings, Privacy and
     Security, **Open Anyway**.
   - macOS 14 and older: right-click the app and choose Open.

Or with Homebrew:

```sh
brew trust gahingwoo/tap
brew install --cask gahingwoo/tap/maskrom-studio
```

Boards need no driver. For an SD card or drive, macOS asks for your password.
If it then offers to initialise or eject the drive, choose Ignore or Eject.

## Linux

- `.deb` or `.rpm`: install it with your package manager. Nothing else is
  needed.
- AppImage: make it executable. To reach boards over USB, run this once:

  ```sh
  echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="2207", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-maskrom-studio.rules
  sudo udevadm control --reload-rules && sudo udevadm trigger
  ```

Or let this script pick the package and install it:

```sh
curl -fsSL https://raw.githubusercontent.com/gahingwoo/maskrom-studio/main/install.sh | sh
```

## Command line

After you installed the app, open a new terminal and type:

```sh
maskrom-studio status
```

- Windows installer, `.deb`, `.rpm`, Homebrew: nothing else to do.
- macOS from the DMG, and AppImage: open **Help**, **AI assistant** and click
  **Install command line tool**.
- Windows zip: the same page shows the full path to use.

What it can do: [Command line](command-line.md).

The same page removes the command again. Do that before you delete the app from
a DMG or the AppImage.

## Updates

The app looks for a new version once a day. Click **Update**, or open
**Settings**, **Updates**. **Upgrade to** installs the new version; then restart
the app. The Windows zip does not update itself: download the new one.

On the same page you can turn the check off, or choose **Prerelease** or **CI**
builds. With Homebrew the casks for these are `maskrom-studio@beta` and
`maskrom-studio@nightly`; install only one.
