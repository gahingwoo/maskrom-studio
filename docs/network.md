# What Maskrom Studio contacts, and what it keeps

[简体中文](zh-CN/network.md)

Maskrom Studio collects no statistics and has no telemetry. It connects to the
sites below and to no others.

## Sites

| Site | When | What for |
|---|---|---|
| github.com | At start, once a day for a new version of the app, and when a job needs a file | The release lists (one file, made every hour), the firmware, the Windows tools and drivers, app updates. Also Armbian images that dl.armbian.com does not have, OpenSSH, Charsiu Desktop and a USB driver, if the install has them |
| api.github.com | When that one file cannot be read or is too old, and for app updates | The same release lists, asked one by one, and Armbian's pre-releases |
| raw.githubusercontent.com | First write over USB; Windows chosen | Rockchip's loader; the list of drivers; Wi-Fi and Bluetooth firmware for the board |
| gitlab.com | Windows chosen, on boards whose devices need it | Firmware files of the linux-firmware project |
| cdn.jsdelivr.net | Windows chosen, and raw.githubusercontent.com does not answer | The same Wi-Fi and Bluetooth firmware |
| git.kernel.org | Windows chosen, and gitlab.com does not answer | The same linux-firmware files |
| github.armbian.com | Armbian chosen | The list of Armbian images |
| dl.armbian.com | Armbian chosen | The image, its checksum and its signature |
| cache.armbian.com | Armbian chosen, and dl.armbian.com does not have the image of the list | The checksum and the signature; the image comes from github.com |
| dl.google.com | Chrome chosen (part of the recommended clean-up of Windows) | The Chrome installer |

github.com, dl.armbian.com and cache.armbian.com pass a download on to their own servers or
mirrors. Every download uses https. Files are checked against a checksum
before they are used.

Links (where to get Windows, makers' pages, a problem report) open in your
browser. A problem report is sent only when you send it there.

With the AI assistant on, what the assistant reads goes to the company that
provides it: [AI assistant](ai-assistant.md#what-it-reads).

## Tiers: Stable, Prerelease, CI

**Settings**, **Updates** has two choices, one for updates of the app, one for the firmware
and WinPE that are written. Simple mode always writes Stable.

- **Stable:** the newest normal release.
- **Prerelease:** the newest release, pre-releases included.
- **CI:** the latest successful build of main. Without one, Prerelease is used
  and the page says so.

## Kept on your device

In the app's data folder (Linux `~/.config/Maskrom Studio`, Windows
`%APPDATA%\Maskrom Studio`, macOS `~/Library/Application Support/Maskrom Studio`):

- `settings.json`; the theme and language in the app's storage beside it.
- `nvdata-backups/`: UEFI settings saved before a firmware upgrade, and the
  partition table and settings copied before other eMMC writes.
- `images/`: downloaded firmware, WinPE and Armbian images (partial
  downloads as `.part`, resumed later). They are checked again before each use.
- `loaders/`: the MaskROM loader built from rkbin.
- `ai/`, once the [AI assistant](ai-assistant.md) was turned on: what connects
  the assistant to the app, on this computer only. No network port is opened.
  When an assistant asks for the state, the app checks that github.com answers.

**Settings**, **Downloads**, **Clear cache** deletes `images/` and `loaders/`.
The copies in `nvdata-backups/` stay unless you tick their box.
