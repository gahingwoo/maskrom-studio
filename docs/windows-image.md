# Getting a Windows 11 23H2 ARM64 image (UUP dump)

[简体中文](zh-CN/windows-image.md)

The quickest way is a ready ISO from [NTriver](https://ntriver.org/download-windows-11).
This page is the other way: [UUP dump](https://uupdump.net) builds the ISO on
your computer from Microsoft's own files. You need a valid Windows licence.

Windows 11 **23H2** (build 22631) for **ARM64** works on every board.
[What each board takes](troubleshooting.md#which-windows-image).

## 1. Make the download package

1. Open <https://uupdump.net/known.php?q=22631+arm64>.
2. Choose the newest entry named like **"Windows 11, version 23H2
   (22631.xxxx) arm64"**. Do not take 26100, 26200 or anything marked
   Insider.
3. Choose the language (for example "Chinese (Simplified)" or "English
   (United States)") and press Next.
4. Choose the editions. **Windows Pro** is enough; every extra edition
   makes the image larger. Press Next.
5. Download method: **"Download and convert to ISO"**. Keep "Include
   updates" ticked. Press **Create download package**: a small zip file
   arrives.

## 2. Build the ISO

Unpack the zip into a folder with a short path and no spaces, with about
20 GB free. Building takes 20 to 60 minutes, depending on the connection.

- **Windows** (x64 or ARM64): run `uup_download_windows.cmd` and allow it to
  run as administrator.
- **Linux**: install `aria2`, `cabextract`, `wimtools` (wimlib), `chntpw`
  and `genisoimage` (Debian/Ubuntu package names), then run
  `bash uup_download_linux.sh`.
- **macOS**: `brew install aria2 cabextract wimlib cdrtools`, then
  `bash uup_download_macos.sh`.

The result is an ISO in the same folder, named like
`22631.xxxx_CLIENT_PROFESSIONAL_A64FRE_ZH-CN.ISO`.

## 3. Use it

[Install Windows](windows.md#onto-the-emmc) with this ISO. The app reads it
first and says if it does not fit your board.

Other programs may call a 23H2 ISO "22621". The app looks inside the image and
shows what you get: 23H2 (22631). If it cannot tell 22H2 from 23H2, the
TaishanPi 4M needs another ISO; the other boards take both.

## Windows 10 22H2

The same steps, from <https://uupdump.net/known.php?q=19045+arm64>: take the
newest **"Feature update to Windows 10, version 22H2 (19045.xxxx) arm64"**.
Windows 11 23H2 is recommended.
