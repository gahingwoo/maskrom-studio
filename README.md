# Maskrom Studio

[简体中文](README.zh-CN.md)

<img src="resources/icons/maskrom-studio.svg" alt="Maskrom Studio icon: a storage chip with an arrow writing into it" width="96" height="96">

A desktop app that installs Windows 11 23H2 or Windows 10 22H2, the
[edk2-rk3576](https://github.com/gahingwoo/edk2-rk3576) UEFI firmware,
Armbian or a factory image on Rockchip RK3576 boards from a PC over USB
(MaskROM mode), and Windows, the UEFI firmware or Armbian on the
TaishanPi 1M (RK3566) and TaishanPi 4M (RK3588). No USB stick is
needed for Windows.

New to these boards? The
[edk2-rk3576 README](https://github.com/gahingwoo/edk2-rk3576#from-a-new-board-to-windows-or-linux)
has the whole path from a new board to Windows or Linux.

![Simple mode from start to finish: choose the TaishanPi 3M, install or update the boot firmware, get ready, confirm, and the write against a pretend board](https://github.com/gahingwoo/maskrom-studio/raw/readme-media/demo-en.gif)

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

## What it does

Writing over MaskROM needs a Linux or macOS computer. On Windows (x64) two
jobs are available so far, both on the TaishanPi 3M: Windows onto the eMMC,
and Armbian with the UEFI firmware kept.
SD cards and drives in the PC can be written on Windows too.

| Feature | Boards and notes |
|---|---|
| Windows onto the eMMC over MaskROM (the board installs it from a staged WinPE) | CM5 module and TaishanPi 3M with 32, 64 or 128 GB; TaishanPi 1M and 4M |
| Windows onto an NVMe drive in the PC | Windows 11 or Windows 10 |
| ROCK 4D: Windows onto the board's NVMe drive from an SD card | no enclosure needed |
| Windows onto an SD card in the PC | |
| Windows built on a Windows PC with DISM | onto an SD card or NVMe drive in the PC, not the eMMC |
| Optional drivers of the package | Advanced mode |
| Windows and Armbian on one eMMC | TaishanPi 3M, off by default |
| ROCK 4D: Windows on NVMe and Armbian on an SD card | |
| Windows trimming, recommended set | |
| Browser switch cleanup | takes out an older tools bundle's `--disable-direct-composition` |
| Self-test on Windows' first desktop | |
| Automatic sign-in on every start | off by default |
| UEFI firmware: whole image, or keep the partitions | upgrades keep Windows and the settings |
| ROCK 4D: UEFI firmware to the SPI NOR | whole, or keeping the settings |
| TaishanPi 4M: UEFI firmware (edk2-rk3588) | needs edk2-rk3588 v1.1-tspi4m.1 or later |
| TaishanPi 4M: Windows | needs woa-rockchip 0.8.0 or later |
| Armbian onto the eMMC, an SD card or a USB drive | TaishanPi 4M: once Armbian's image list has it |
| Factory `update.img` onto the eMMC | TaishanPi 3M and CM5-IO |
| Factory system on an SD card, from an `update.img` | TaishanPi 1M (Linux) and 4M, CM5-IO; starts with nothing on the eMMC |
| Writing the board from Linux running on it | |
| WinPE USB stick | |

Windows 11 24H2 and later cannot run on RK3576 (ARMv8.0) and are refused.
The TaishanPi 4M takes Windows 11 23H2, 24H2 and 25H2 only.
The app does not ship or download Windows: you bring the image and a
licence.

## Install

Packages for Windows, macOS and Linux are on the
[releases](https://github.com/gahingwoo/maskrom-studio/releases) page (the
pre-release tagged `ci` is the latest build of main). Per system,
including access to the board over USB: [docs/install.md](docs/install.md).

## Documentation

- [Using the app](docs/use.md), step by step
- [Troubleshooting](docs/troubleshooting.md)
- [Getting a Windows 11 23H2 ARM64 image](docs/windows-image.md)
- [What the app contacts and keeps](docs/network.md)
- [AI assistant](docs/ai-assistant.md) that guides you
- [Screenshots](docs/screenshots.md)
- Developers: [building](docs/dev/building.md), [design](docs/dev/design.md),
  [Windows + Armbian design](docs/dev/hybrid-and-presets.md),
  [testing](docs/dev/testing.md), [board session](docs/dev/hardware-test.md),
  [releasing](docs/dev/release.md),
  [AI assistants](docs/dev/ai-control.md) and their [security](docs/dev/ai-control-security.md)

A fork of [Roxora Imager](https://github.com/roxora-os/imager), keeping its
history; the `upstream` remote points there. The board list and firmware
sectors are [edk2-webflash](https://github.com/gahingwoo/edk2-webflash)'s,
copied unchanged.

## License

GPL-2.0, by Ga Hing Woo. rkdeveloptool is GPL-2.0-or-later, libusb
LGPL-2.1, etcher-sdk Apache-2.0. Rockchip's loader is not in this
repository or the packages; it is downloaded from rkbin when first needed.
