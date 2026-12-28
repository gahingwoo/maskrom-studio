# Design: Windows + Armbian on one board, Armbian presets

What is built, what is decided but not built, and what to check.
Main design: [design](design.md). Prototype screens (static PatternFly 6,
not the app): `docs/dev/img/hybrid/1-install-mode.png` to `6-confirm.png`.

## Built

- **Hybrid on one eMMC**, JLCLab (LCKFB) TaishanPi 3M, Advanced mode, over MaskROM
  (`src/woa/armbian-hybrid.ts`, `stage-layout.ts`, `woa-stage.cmd`): the
  Armbian image's root partition at the end of the eMMC, its U-Boot FIT in
  the firmware slot at 0x10000, staging and Windows before it. The user
  picks the image (none preselected) and its size (slider, 24 GB default).
- **Hybrid on one eMMC, JLCLab (LCKFB) TaishanPi 4M** (RK3588), both modes:
  the same job behind another project's firmware, edk2-rk3588, which is on
  the board already and is not written with it. Closed until the catalog
  opens `windows-armbian` for `tspi4m`. See
  [TaishanPi 4M](#taishanpi-4m) below.
- **ROCK 4D: Windows on NVMe, Armbian on an SD card**, Advanced mode
  (`hybrid: 'nvme-and-sd'` in `src/woa/boards.ts`, `src/woa/armbian-once.ts`,
  `startHybridSd` in `use-run.ts`): one job, three steps. (1) Over MaskROM,
  read only: `cs 9`, the SPI NOR size check, sectors 64..767 (the SPL, up to
  the FIT at 768) searched for `ArmbianOnce/1`; without it the job stops
  and nothing is written. (2) Windows staged on the NVMe drive (or built on
  a Windows PC), as without Armbian; `woa-stage.ini` gets `armbian_sd=1`
  so WinPE says how Armbian starts. (3) Armbian's whole image onto the SD
  card (`restore:write-drive`, SHA-256 and signature as for any card).
  Images: Armbian's `radxa-rock-4d`; vendor is only published as nightly
  builds (`dl.armbian.com/nightly/`, same signing key), marked so in the
  list. Both branches use mainline U-Boot v2026.04 with the FIT at sector
  16384 (checked in the 26.8.2 edge and 26.11.0-trunk.140 vendor images).
- **CM5-IO: Windows on the eMMC or NVMe, Armbian on an SD card**,
  Advanced mode (`hybrid: 'windows-and-sd'`, `startHybridSdEmmc` in
  `use-run.ts`). The firmware stays on the eMMC and writes the request to eMMC
  sector 0x3FFF itself (target 1, the SD card); the app only checks it.
  (1) Over MaskROM, read only: eMMC sectors 64..2111 (the first MiB from
  64, as `ArmbianOnceSplTakesRequests` searches) for `ArmbianOnce/1`. A
  Windows install keeps the firmware partition, so the SPL on the board
  counts, not FEATURES.json of the release (which only gates the offer).
  With the eMMC the check leaves the loader running and the staged install
  follows in the same MaskROM session. (2) Windows staged on the eMMC (or
  the NVMe drive, as on the ROCK 4D), `armbian_sd=1`; (3) Armbian's whole
  image onto the SD card. Board-tested by hand 2026-11-27 (0.5.0 SPL,
  request on the eMMC, one-shot SD boot, back to Windows).
- **Armbian alone, firmware kept** (TaishanPi 3M, CM5-IO; `armbianSlot` in
  `src/woa/boards.ts`, `src/woa/armbian-alone.ts`, worker job
  `armbian-keep`, the "How Armbian starts" choice of the Armbian task in
  both modes): the hybrid without Windows. GPT = the firmware partition
  (64..131071, kept or written first by the fresh-firmware path) plus one
  Armbian partition from 131072 to the last usable sector (type B921B045,
  legacy-bootable, `resizeLeavesTableAlone` holds); the image's ext4 root
  byte for byte, its FIT into the slot 0x10000..0x17FFF. Pre-write backup
  as for every eMMC write. Before writing: the SPL that will run (board's,
  or the fresh image's) must contain `ArmbianOnce/1`, and DefaultBootOs = 5
  must be written (board's settings area through `boardSettingsRegion`, or
  the fresh image's store); either missing stops the job, because without
  the default the board stays in the boot manager. No OsPickerTimeout: with
  one system the list is never shown (`WbpPickerShown` needs two).
  Firmware behaviour (edk2-rk3576 main): `PlatformSyncArmbianOnceOption`
  (PlatformBm.c) lists the option when the probe finds the FIT in the slot
  (ArmbianOnceLib `ArmbianOnceProbe`, slot checked free of other
  partitions), makes it active and moves it to the front of BootOrder when
  DefaultBootOs = 5 and no OS setup is pending; the boot manager starts it
  after the logo countdown. The CM5-IO's SPL is built with the same patch
  and options as the TaishanPi 3M's (`uboot/v2026.10/cm5io/spl.config`), so
  it takes target 2; only target 1 has run there.
- **ROCK 4D: Armbian alone on an SD card, firmware kept** (both modes;
  `armbianKeepsFirmwareOnSd`, `armbianTargets`, `armbianKeepOffered` in
  `src/woa/armbian-alone.ts`; the drive branch of `startJob` in `use-run.ts`):
  the ROCK 4D hybrid without Windows. The Armbian task is offered on the
  ROCK 4D with one target, an SD card in this computer. (1) Over MaskROM:
  the worker job `armbian-once-check` with `boot` = DefaultBootOs 5 and
  `bootRequired`: `cs 9`, the SPL searched for `ArmbianOnce/1`, the whole
  SPI NOR saved first (`keepFirst`), then the settings area written through
  `boardSettingsRegion` and read back. A skipped setting stops the job
  (without the default the firmware would not start Armbian by itself),
  unlike the hybrid. (2) Armbian's whole image onto the card
  (`restore:write-drive`, SHA-256 and signature). The same gate as the eMMC
  path: `fwHas('armbianOnce')` and `bootSup.armbian` (the release's
  FEATURES.json settings list has DefaultBootOs with value 5); edk2 0.6.1's
  asset lacks that list, so the choice stays disabled until it is fixed.
  The other choice, **Only the Armbian card**, writes the card only: the
  SPL on the SPI NOR flash boots "same-as-spl" first and, without a
  request, loads the firmware's FIT, so Armbian runs only through
  "Armbian (U-Boot)" in the boot manager, once per choice. The e2e `scripts/electron-rock4d-armbian-e2e.mjs` covers the page,
  both stops (old SPL, settings not writable) and the default written into
  a real ROCK 4D store, against the pretend board.
- **Default system** (`src/woa/boot-choice.ts`): the user picks Windows or
  Armbian (none preselected) and the boot list's timeout. The values go
  into the board's settings area through the settings writer
  (`boardSettingsRegion`): in the staged install's MaskROM write (one eMMC)
  or in the Armbian check's (ROCK 4D SPI NOR, CM5-IO eMMC), after the
  pre-write backup, never stopping the job: a board whose firmware lacks the
  options (release list newer than the board, variable missing) gets
  nothing and the log says so. Armbian is offered only when the release's
  settings list has DefaultBootOs = 5 (edk2-rk3576 branch `os-picker`).
  Every staged install writes `\EFI\Rockchip\os-setup-pending` to the new
  ESP as its last step before the staging partitions go, and
  SetupComplete.cmd deletes it: the default may be Armbian from an earlier
  install, which the app cannot see on a drive. While the file is there the
  firmware follows the boot order unasked and does not start Armbian. Not
  written when the board has another Windows: the boot order starts that one
  first, and only the list gets past it. `\sources\boot.wim` (the staged
  WinPE, or an installer card) holds Armbian back too; it hides the list
  in older firmware wherever it is, in newer firmware only when the boot
  order starts that medium. A Windows built on the PC gets the file only
  when the job makes Armbian the default: the PC cannot see the board.
- **No presets:** Armbian's first login asks for passwords, user and time
  zone. So no ext4 writes: the file system UUID is the image's (do not keep
  the same image on an SD card in the board), no read-only NTFS mount, no
  mirror or extras.
- **Resize:** the Armbian partition ends within the last MiB of the eMMC,
  past the 99% line `armbian-resize-filesystem` computes, so that script
  never edits the partition table and only runs `resize2fs`
  (`resizeLeavesTableAlone`, checked when planning and in tests).
- **First-desktop self-test** (`src/woa/selftest.ts`): Device Manager
  without warnings (EC20 `MI_04` allowed), GPU on WDDM 2.0 at 594 MHz or
  more where maliwddm reports `GpuClkHz`, an audio output, network with
  name resolution, 64 MiB written and read back; a message box and a
  prefilled GitHub issue link. Nothing is uploaded. No NPU test.
- **Windows defaults**: the recommended trimming installs Chrome arm64 and
  keeps drivers out of Windows Update; Edge stays (removing it is off);
  OpenSSH on.

## Boot path and layout

Armbian starts only through the firmware's one-shot "Armbian (U-Boot)"
option (edk2-rk3576 ArmbianOnce, `RK_ARMBIAN_ONCE_ENABLE`, request in eMMC
sector 0x3FFF, docs/ARMBIAN-CHAINLOAD.md there): Armbian's own U-Boot,
boot.scr, kernel and DT, vendor or edge. That path passed on the
TaishanPi 3M from an SD card. The UEFI and
GRUB route (branch `armbian-uefi`) is not taken further. The CM5-IO's SPL
has ArmbianOnce from edk2-rk3576 0.5.0 on.

ROCK 4D (ARMBIAN-CHAINLOAD.md "SPI NOR boards"): the SPL and the firmware
are on the SPI NOR flash and there is no eMMC, so the request is sector
0x3FFF of the SD card and the only target is the FIT at sector 0x4000 of
that card (`PcdArmbianOnceRequestOnSd`,
`CONFIG_SPL_ROCKCHIP_ARMBIAN_ONCE_SD_REQUEST`). No slot, no copy from NVMe,
USB or a file system: Armbian can only be a whole Armbian SD card, so
Windows and Armbian on one NVMe drive is not possible. What the firmware
must provide, and whether it exists (edk2-rk3576 0.5.0):

| Needed | Where | Exists |
|---|---|---|
| SPL with ArmbianOnce and the SD request, tag `ArmbianOnce/1` in SPI 0x8000..0x5FFFF | edk2-rk3576 c81c13f, U-Boot v2026.10 (`scripts/build-spl.sh rock4d`) | in release 0.5.0; board-tested 2026-11-27 |
| `RK_ARMBIAN_ONCE_ENABLE` and `PcdArmbianOnceRequestOnSd` in ROCK4D.dsc | same commit | same |
| ArmbianOnceLib SD request path | main 5e0c941 | merged, off by default |

The board test firmware (branch `rock4d-win-test`, PR #11) has the old SPL
(U-Boot 2026.04, no tag): the check refuses it, and its firmware has no
"Armbian (U-Boot)" entry. The app reads the tag, not the build stamp: no
version number says whether a ROCK 4D image has the new SPL.

Risks on the ROCK 4D: Armbian's U-Boot keeps its environment on the SPI
NOR at 0xC00000 (Armbian's `rock4d_enable_ufs_and_spi_env`), inside the UEFI
firmware; it only reads it (bad CRC, default environment) unless someone
runs `saveenv`, which would break the firmware. `armbian-install` can flash
`u-boot-rockchip-spi.bin` to `/dev/mtd0`, the same. A one-shot from Windows does not work
on the TaishanPi (no RTC power, BootNext does not survive).

There is one ESP, Windows'; Armbian needs none (U-Boot reads `/boot/boot.scr`
from ext4).

TaishanPi 3M eMMC, 62008590336 bytes (121110528 sectors):

    0..33          GPT (written last)
    64..131071     firmware partition (64 MiB), not touched:
                     64..         SPL
                     0x3FFE       default-system hint (planned)
                     0x3FFF       ArmbianOnce request
                     16384..      firmware FIT; nvdata 43648..44031
                     0x10000..0x17FFF  ArmbianOnce slot (32..48 MiB): Armbian's FIT
    131072..       ESP 260 MiB, MSR 16 MiB, Windows NTFS (staging at its end during the install)
    ..             Armbian rootfs, type B921B045, legacy BIOS bootable attribute
    end-33..end-1  backup GPT

- The slot is inside the firmware partition above the 32 MiB the firmware
  images cover; nothing else here writes 32..64 MiB (the upgrade stops at
  sector 65535).
- Windows at least 32 GB (`MIN_WINDOWS_CHOSEN`); Armbian at least the image's
  root plus 1 GiB (minimal) or 4 GiB (desktop), as `minimumDiskBytes`.
- Armbian is last, so `windows_create_mb` / `windows_extend_mb` build
  Windows before it, and `linux_offset` stops the script deleting it.
- Only the root partition is written. The bootable attribute (GPT bit 2)
  makes bootstd scan it first (the SPL sets `bootmeths script extlinux;
  bootflow scan -lb`, so Windows' ESP is not started through EFI).
- The slot gets Armbian's FIT (image sector 16384). It cannot be read back
  over MaskROM, but a bad copy is harmless: the SPL checks the FIT hashes
  and falls back, and ArmbianOnce recopies
  `/usr/lib/linux-u-boot-*/u-boot-rockchip.bin` from the root file system
  when it differs.
- Armbian must never install its bootloader on this eMMC (`armbian-install`,
  `FORCE_UBOOT_UPDATE=yes`): it would overwrite the firmware.
- CM5-IO eMMC (32 GB on the module tried) has no room for both: Armbian goes onto an SD card.
  Per board: `hybrid` in `src/woa/boards.ts` (`one-emmc`, `nvme-and-sd`,
  `windows-and-sd` or none).

## TaishanPi 4M

The facts are edk2-rk3588's at v1.1-tspi4m.3: `ArmbianOnce.h`,
`ArmbianOnceLib.c`, `ArmbianPlan.h`, `ArmbianOnce.c`,
`DefaultBoot.c`, `BootSettingsFormSet.h`, `RK3588Base.dsc.inc`.

64 GB eMMC, 62008590336 bytes (121110528 sectors), Armbian with 24 GB:

    0..33               GPT (written last)
    64..2046            idblock (DDR init, SPL), not written
    2047 (0x7FF)        ArmbianOnce request, not written
    2048..131071        "uboot", entry 1, made longer (the whole image's ends at 18431):
                          2048..           firmware FIT, not written
                          15872..16255     UEFI settings: only the default system and the list
                          65536..98303     place for Armbian's U-Boot (0x10000, 0x8000 sectors)
    131072..70776831    Windows: ESP 260 MiB, MSR 16 MiB, NTFS (staging at its end during the install)
    70776832..121108479 Armbian root file system, type B921B045, legacy BIOS bootable
    121110495..         backup GPT

- **Why "uboot" is made longer.** The firmware lists "Armbian (U-Boot)" and
  copies a U-Boot only while no partition lies over 0x10000..0x17FFF but the
  one that starts at 0x800 (`ArmbianOnceSlotIsFree`). Its own whole image has
  "uboot" at 2048..18431, and Windows alone starts at 32768, over that place.
  Longer, the place belongs to the firmware's entry, diskpart finds no free
  space before Windows, and Windows starts at 131072 as on the TaishanPi 3M.
  A "uboot" of 64 MiB (woa-rockchip's own deploy, to 133119) stays, and Windows
  starts at 133120.
- **What goes by the partition.** WinPE compares partition 1's start and size
  with `fw_offset` and `fw_size`, which are the new table's. "Keep the
  partition table" needs "uboot" at 2048 as entry 1. Its end only has to
  lie past the image and the settings.
- **Windows alone** keeps its layout, also on a board that is installed anew
  from both: there "uboot" stays long.
- **Room.** Without /Compact Windows needs 20 GiB while the image is staged. On
  64 GB there are 57.7 GiB after the firmware. With 24 GiB for Armbian and an
  install image of 5.5 GB about 28 GiB are left for it, with 25 GiB, the most
  Armbian can have (Windows keeps 32 GiB), about 27. An image up to about 11 GB
  fits the largest share. 32 GB is refused: 29 GiB are left after the firmware.
- **Armbian's images** (26.11.0-trunk.181, vendor 6.1.172, all four): GPT with
  one ext4 root partition from sector 32768, mainline U-Boot v2026.10, its FIT
  at sector 16384, 1434872 bytes (2803 sectors), the same bytes in all four.
  Root partitions: trixie minimal 2.08 GiB, resolute minimal 2.05, GNOME 5.49,
  KDE Plasma 6.56. `/aliases` in its device tree: `mmc0` is the SD card
  (fe2c0000), `mmc1` the eMMC (fe2e0000), as the firmware needs them.
- **Default system.** `DefaultBootOs` and `OsPickerTimeout` (UINT8,
  NV+BS+RT, `gRK3588DxeFormSetGuid` 10f41c33-a468-42cd-85ee-7043213f73a3) at
  sector 15872, by the release's FEATURES.json (`src/woa/rk3588-boot.ts`). The
  board has no build stamp to compare: the variables are made on the word of the
  SPL's `ArmbianOnce/1`, since every release with it has them. With
  `BootStyle` at Normal the list never shows, so a time asked for sets it
  back. `DefaultArmbianDrive` (NV+BS, 6b57d6bf-5d25-4798-863a-86b9d464a5ba)
  is set to 2, the eMMC, where it names another drive.
- **Different from the RK3576**: FIT at 0x800 (0x4000 there), request at 0x7FF
  (0x3FFF), settings at 15872 (43648) and past the image's end, the tag searched
  in sectors 64..2047 (the first MiB from 64), an entry for every drive with an
  Armbian, each with a command that looks at that drive only
  (`ArmbianCommand/1`, from v1.1-tspi4m.3 on; before it one entry, and U-Boot
  takes the eMMC first), menu Boot Settings > Default System. The same:
  the place at 0x10000, the record's format, target 2.
- **Healing itself**: when Armbian is started the firmware compares the place with
  `/usr/lib/linux-u-boot-*/u-boot-rockchip.bin` in the root file system and
  copies it when it differs; without that file it uses what is in the place.
- **Not there**: Armbian alone with this firmware kept (`armbianSlot`) and adding
  Armbian to an installed Windows. An installed Windows starts at 32768 and lies
  over the place at 0x10000, so there is nowhere to put the U-Boot without
  moving Windows.

## Decided, not built

- **Default system** chosen in the app, changeable in the firmware: a setup
  option "Default system: Windows / Armbian (U-Boot)" in edk2-rk3576 that
  runs ArmbianOnce after the countdown when no key is pressed. The app
  cannot write UEFI variables over MaskROM, so it writes a hint sector at
  0x3FFE: `"MSKDFLT1"`, version, default (1 Windows, 2 Armbian), CRC-32; the
  firmware imports and zeroes it. Flashing clears it.
- **Armbian presets**: time zone, locale, keyboard, user, password, root
  password, host name, SSH on/off and key, Wi-Fi. Only crypt hashes on
  disk; the preset is deleted after the first start. Details below.
- **Armbian extras**: TUNA or USTC mirrors (suggested for zh_CN, never
  forced; only Armbian's deb822 files rewritten), charsiu without a model,
  apt full-upgrade on first start.
- **Windows defaults**: OOBE skipped with a local account by default,
  region presets from the PC, charsiu installed. No preinstalled models. The EC20 MBIM switch belongs
  in the Rockchip Tools.
- **Adding Armbian to an existing Windows**: GPT and nvdata saved over
  MaskROM; a one-shot WinPE medium runs `woa-shrink.cmd` (disk by GUID,
  `shrink querymax`, refuse if too small, `shrink desired= minimum=`,
  `create partition primary id=b921b045-1df0-41c3-af44-4c6f280d3fae`,
  System Restore off and the pagefile emptied first, undone after); then a
  second MaskROM session compares the GPT, writes the root image, slot and
  hint, and names the entry "Armbian".
- **Sharing**: Windows mounted read-only in Armbian by default (the
  first-start hook adds `UUID=<ntfs> /mnt/windows ntfs3
  ro,nofail,x-systemd.automount 0 0`, ntfs-3g as fallback); an optional exFAT
  partition between Windows and Armbian, made by WinPE's diskpart, mounted
  at `/mnt/shared` with the user's uid and gid.
- **Windows on eMMC with Armbian on SD or NVMe**: two existing writes in
  one job.
- **Driver package**: one woa-rockchip asset
  `rk3576-windows-drivers-<version>.zip` with `SHA256SUMS.txt` and a
  `manifest.json` (`schema`, `version`, `windows.minBuild/maxBuild`,
  `boards`, `drivers[]` with `id`, `path`, `inf`, `boards`, `bootCritical`,
  `bootStart` per target, `testSigned`, `requires`; `apps[]` with `install`
  and `firstBoot`; `certificates`). The app refuses an unknown schema and
  paths leaving the zip, and uses `bootStart` instead of the hard-coded
  dwcsdhc / sdstor / dwcmshc logic. Until it exists, an adapter builds a
  manifest from the WinPE release.
- **Windows image**: the UUP download is shelved; `docs/windows-image.md`
  explains UUP dump.
- **Full eMMC backup**: a separate tool, blocked by the 32 MiB MaskROM read
  limit (could run from Linux on the board).

## Armbian presets: how they would work

`armbian-firstlogin` (armbian/build `packages/bsp/common/usr/lib/armbian/`)
runs at the root autologin when `/root/.not_logged_in_yet` exists and
sources it as bash. Variables: `PRESET_NET_CHANGE_DEFAULTS`,
`PRESET_NET_ETHERNET_ENABLED`, `PRESET_NET_WIFI_ENABLED`,
`PRESET_NET_WIFI_SSID`, `PRESET_NET_WIFI_KEY`, `PRESET_NET_WIFI_COUNTRYCODE`,
`PRESET_NET_USE_STATIC`, `PRESET_NET_STATIC_{IP,MASK,GATEWAY,DNS}`,
`PRESET_CONNECT_WIRELESS`, `SET_LANG_BASED_ON_LOCATION`, `PRESET_LOCALE`,
`PRESET_TIMEZONE`, `PRESET_ROOT_PASSWORD`, `PRESET_ROOT_KEY`,
`PRESET_USER_NAME`, `PRESET_USER_PASSWORD`, `PRESET_USER_KEY`,
`PRESET_DEFAULT_REALNAME`, `PRESET_USER_SHELL`, `PRESET_CONFIGURATION`
(Armbian's user-guide page on autoconfig). Passwords there are plaintext;
there is no host name, keyboard or SSH variable; `/root/provisioning.sh`
does not run on desktop images. The marker is removed only after success.

Plan:

1. The preset carries user name, real name, locale, time zone,
   `SET_LANG_BASED_ON_LOCATION="n"`, `PRESET_USER_SHELL="bash"`,
   `PRESET_CONNECT_WIRELESS="n"`, Wi-Fi, and two random 24-character
   throwaway passwords.
2. `/root/.maskrom-firstboot` (0700) holds the `$6$` sha512-crypt hashes
   (5000 rounds, 16-character salt, computed on the PC in TypeScript),
   the key, SSH choices and extras.
3. `/etc/profile.d/zz-maskrom-firstboot.sh` runs it after firstlogin
   succeeded: `chpasswd -e` (or `passwd -l root`), `authorized_keys`, extras
   via `systemd-run` logging to `/var/log/maskrom-firstboot.log`, then
   deletes itself (`shred -u` or `rm`).
4. Wi-Fi is written as the 64-hex WPA-PSK (PBKDF2-HMAC-SHA1, SSID salt,
   4096 rounds), not as typed.

Offline file edits: `/root/.not_logged_in_yet` (0600), the two new files,
`/etc/hostname`, `/etc/hosts`, `/etc/default/keyboard`, apt sources,
`/etc/ssh/sshd_not_to_be_run` (SSH off), `/etc/ssh/sshd_config.d/10-maskrom.conf`
(`PermitRootLogin prohibit-password`), and for the hybrid a new file system
UUID in `/etc/fstab` and `rootdev=` in `/boot/armbianEnv.txt`.

The rk35xx images have no FAT boot partition (one ext4 `rootfs` from sector
32768, U-Boot at 64), so this needs an ext4 writer. Chosen: a small
TypeScript ext4 writer in `src/woa/`, not written yet (fallback: Armbian Imager's Rust
`armbian-write-conf` in WASM). Scope: read superblock, 64-bit descriptors,
extents, linear and htree directories; write only file contents and modes,
new files up to 64 KiB in existing linear directories, and the UUID (the
images have `metadata_csum_seed`, so only the superblock changes); refuse a
dirty file system, unknown incompat features, `inline_data` and encryption.
Writes go to an in-memory copy-on-write overlay over the verified image,
checked by a separate read path before anything is written, with
`e2fsck -fn` and `debugfs` as the CI oracle.

## To check

ROCK 4D:

- The SPL from `rock4d-parity` on a ROCK 4D at all (U-Boot v2026.10, XMC
  flash on v1.12 boards), then the check over MaskROM passing on it.
- "Armbian (U-Boot)" listed with the card in, the request on the card, our
  SPL loading Armbian's v2026.04 FIT, `boot.scr` found on the card with
  Windows on the NVMe (the bootcmd override).
- WinPE installing to the NVMe; the card put in afterwards; Windows not
  touching the card; the text WinPE shows at the end.
- Armbian's vendor (nightly) and edge images on the card.

CM5-IO (the job; the boot path itself passed by hand on 2026-11-27):

- The check over MaskROM passing on a 0.5.0 eMMC and refusing a 0.4.x one;
  the staged install starting without a second MaskROM entry.
- WinPE installing to the eMMC with the card out; then the card in,
  "Armbian (U-Boot)" listed, Armbian started, the next boot Windows.
- The same with Windows on the NVMe drive.

- The eMMC slot path end to end; U-Boot picking the bootable Armbian
  partition with Windows on the same disk.
- The resize leaving the table alone, and online `resize2fs` on a GPT
  shared with Windows.
- For presets: `chpasswd -e` running before the first desktop sign-in on
  GNOME and KDE; netplan and NetworkManager taking a 64-hex PSK;
  `sshd_not_to_be_run` not breaking firstlogin's ssh restart; Ext4Dxe with
  a changed UUID; ntfs3 in Armbian's vendor 6.1 kernel; apt source names in
  each variant.
- How far 23H2's shrink goes on these boards.

## Adding Armbian to an installed Windows

`src/woa/add-armbian.ts` has the checks and the plan, `src/woa/add-armbian-job.ts`
the job. It is offered on boards that have both systems on one eMMC and the
firmware's slot there (the TaishanPi 3M).

It goes through a session of the firmware's USB disk mode that the person
starts from the board's menu, not over MaskROM: there the loader answers with
filler past 32 MiB, so neither Windows nor the backup table could be read, and
nothing could be compared. On Windows PCs it is the function `add-armbian` in
`src/shared/maskrom-host.ts`, open in the test build only.

Checked before the question, each with its own sentence: this board's firmware
with `ArmbianOnce/1` in its SPL; both copies of the table whole, equal and made
for this disk; only partitions a Windows installation has, FAT and NTFS where
the table says; no BitLocker; no dirty and no sleeping Windows
(`src/repair/ntfs.ts`); no Linux partition; enough free space at the end of the
disk. Free space in front of another partition is not used. Both tables and what
lies in the slot are kept on the computer.

The order: root file system, read back; slot, read back; backup table (entries,
header), read back; primary table (entries, header), read back; a flush after
each. When a step fails, the old primary goes back first, then the old backup,
then the old slot, so one whole table is there at every moment. The new entry
goes behind the last used one: every old entry keeps its bytes and its number.
Sector 0, the UEFI settings and Windows are not written.

`test/add-armbian.test.ts` cuts at every write and at every sector of the
tables, breaks every write and every read back, and pulls the cable for good.
`scripts/electron-add-armbian-e2e.mjs` runs the page.
