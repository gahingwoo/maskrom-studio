# What Maskrom Studio contacts, and what it keeps

No analytics, no telemetry. Links to Windows sources and board makers' pages
open in your browser.

## Network

| Host | When | What |
|---|---|---|
| github.com, the `catalog` release of gahingwoo/maskrom-studio | at start | catalog.json: the release lists below and their small files in one, made every hour; without it GitHub is asked itself |
| GitHub API and release downloads | at start | the releases of gahingwoo/edk2-rk3576 (firmware) and gahingwoo/woa-rockchip (WinPE, RK3576 tools); files are downloaded only when a write needs them, checked against the release's SHA-256 |
| raw.githubusercontent.com | at start | each woa-rockchip release's `tools/rk3576-drivers/drivers.tsv` (a few KB), to tell whether its driver package has Windows 10 drivers |
| raw.githubusercontent.com | first MaskROM use | the loader pieces from rockchip-linux/rkbin at a pinned commit, checked against pinned SHA-256 values, then kept |
| raw.githubusercontent.com (armbian/firmware), gitlab.com (linux-firmware) | Windows chosen | the Wi-Fi, Bluetooth and GPU firmware files of the board at a pinned commit, checked against pinned SHA-256 values; one that cannot be downloaded is fetched by Windows at its first start |
| github.armbian.com | Armbian chosen | Armbian's image index (armbian-images.json, about 5 MB) |
| dl.armbian.com and its mirror | Armbian chosen | the image's .sha and .asc, its last 64 KiB (decompressed size), then the image, checked against both |
| github.com/PowerShell/Win32-OpenSSH | SSH server chosen | the pinned OpenSSH-ARM64.zip |
| dl.google.com | Chrome chosen (in the recommended trimming) | Google's arm64 enterprise MSI |
| GitHub | once a day, if update checks are on | the releases of gahingwoo/maskrom-studio |

Downloads use https only. A file is taken only from the release that lists it.

## Tiers: Stable, Prerelease, CI

**Settings** has two choices, one for updates of the app, one for the firmware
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
  When an assistant asks for the state, the app checks that the address of its
  release lists answers.

**Settings**, **Clear cache** deletes `images/` and `loaders/`. The copies in
`nvdata-backups/` stay unless you tick their box.
