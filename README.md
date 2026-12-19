# Maskrom Studio

[简体中文](README.zh-CN.md)

<img src="resources/icons/maskrom-studio.svg" alt="Maskrom Studio icon: a storage chip with an arrow writing into it" width="96" height="96">

A desktop app that installs Windows 11 23H2 or Windows 10 22H2, the
[edk2-rk3576](https://github.com/gahingwoo/edk2-rk3576) UEFI firmware,
Armbian or a factory image on Rockchip RK3576 boards from a PC over USB
(MaskROM mode), and Windows, the UEFI firmware or Armbian on the
TaishanPi 1M (RK3566) and TaishanPi 4M (RK3588, not tested on a board
yet). No USB stick is needed for Windows.

New to these boards? The
[edk2-rk3576 README](https://github.com/gahingwoo/edk2-rk3576#from-a-new-board-to-windows-or-linux)
has the whole path from a new board to Windows or Linux.

![Simple mode from start to finish: choose the TaishanPi 3M, update the boot firmware, get ready, confirm, and the write against a pretend board](https://github.com/gahingwoo/maskrom-studio/raw/readme-media/demo-en.gif)

## Boards

<!-- generated:boards -->

| Board | Firmware on | Windows on | MaskROM | Windows and Armbian |
|---|---|---|---|---|
| JLCLab (LCKFB) TaishanPi 3M | eMMC | eMMC, SD card | short the MSK pads, or F4 in the firmware | both on the eMMC |
| ArmSoM CM5-IO | eMMC | eMMC, SD card, NVMe | button | Windows on the eMMC or NVMe, Armbian on an SD card |
| Radxa ROCK 4D | SPI NOR | NVMe in the board (from an SD card), NVMe (USB enclosure), SD card | button | Windows on NVMe, Armbian on an SD card |
| JLCLab (LCKFB) TaishanPi 1M | eMMC (quartz64_uefi) | eMMC | short the GND and MSK pads, REC with the factory system, or Reset to MaskROM in the UEFI firmware | no |
| JLCLab (LCKFB) TaishanPi 4M | eMMC (edk2-rk3588) | eMMC | hold MSK and press RST (OTG USB-C port connected) | no |

<!-- /generated -->

Generated from `src/woa/boards.ts` by `scripts/gen-docs`. Windows on the
ROCK 4D needs [edk2-rk3576 0.5.0](https://github.com/gahingwoo/edk2-rk3576/releases/tag/0.5.0) or later.

## Status

Rows marked board-tested passed on real boards (the 2026-11-26 ROCK 4D
NVMe run and the regression runs since). Rows marked CI only have run only
against a pretend board. Board checks still to do:
[docs/dev/testing.md](docs/dev/testing.md).

| Feature | Status |
|---|---|
| Windows onto the eMMC over MaskROM (the board installs it from a staged WinPE) | board-tested |
| A 64 or 128 GB eMMC (CM5 module, TaishanPi 3M) | CI only |
| Windows onto an NVMe drive in the PC | board-tested (ROCK 4D) |
| ROCK 4D: Windows onto the board's NVMe drive from an SD card (no enclosure) | board-tested |
| Windows 10 onto an NVMe drive | not tested on a board |
| Optional drivers of the package (Advanced mode) | not tested on a board |
| Windows onto an SD card in the PC | CI only |
| Windows built on a Windows PC with DISM | CI only |
| Windows and Armbian on one eMMC (TaishanPi 3M) | board-tested, off by default |
| ROCK 4D: Windows on NVMe and Armbian on an SD card | CI only |
| Windows trimming, recommended set | board-tested |
| Browser switch cleanup (an older tools bundle's `--disable-direct-composition` taken out) | CI only |
| Self-test on Windows' first desktop | board-tested |
| Automatic sign-in on every start | off by default |
| UEFI firmware: whole image, keep the partitions | board-tested |
| UEFI firmware upgrade keeping Windows and the settings | board-tested |
| ROCK 4D: UEFI firmware to the SPI NOR, whole or keeping the settings | board-tested |
| Armbian onto the eMMC, an SD card or a USB drive | board-tested |
| TaishanPi 1M (RK3566): Armbian onto the eMMC | CI only |
| TaishanPi 1M (RK3566): Windows onto the eMMC | CI only |
| TaishanPi 4M (RK3588): Armbian onto the eMMC | CI only; Armbian lists no image for the board yet |
| TaishanPi 4M (RK3588): UEFI firmware (edk2-rk3588), whole image or keep the partition table | CI only; off until edk2-rk3588 has a release with the 4M image |
| TaishanPi 4M (RK3588): Windows onto the eMMC | CI only; off until that firmware release exists |
| Factory `update.img` | CI only |
| Writing the board from Linux running on it | CI only |
| WinPE USB stick | CI only |

Windows 11 24H2 and later cannot run on RK3576 (ARMv8.0) and are refused.
The TaishanPi 4M takes Windows 11 23H2 and later only.
The app does not ship or download Windows: you bring the image and a
licence.

## Install

Packages for Windows, macOS and Linux are on the
[releases](https://github.com/gahingwoo/maskrom-studio/releases) page (the
pre-release tagged `ci` is the latest untested build of main). Per system,
including the MaskROM driver: [docs/install.md](docs/install.md).

## Documentation

- [Using the app](docs/use.md), step by step
- [Getting a Windows 11 23H2 ARM64 image](docs/windows-image.md)
- [What the app contacts and keeps](docs/network.md)
- [Screenshots](docs/screenshots.md)
- Developers: [building](docs/dev/building.md), [design](docs/dev/design.md),
  [Windows + Armbian design](docs/dev/hybrid-and-presets.md),
  [testing](docs/dev/testing.md), [board session](docs/dev/hardware-test.md),
  [releasing](docs/dev/release.md)

A fork of [Roxora Imager](https://github.com/roxora-os/imager), keeping its
history; the `upstream` remote points there. The board list and firmware
sectors are [edk2-webflash](https://github.com/gahingwoo/edk2-webflash)'s,
copied unchanged.

## License

GPL-2.0, by Ga Hing Woo. rkdeveloptool is GPL-2.0-or-later, libusb
LGPL-2.1, etcher-sdk Apache-2.0. Rockchip's loader is not in this
repository or the packages; it is downloaded from rkbin when first needed.
