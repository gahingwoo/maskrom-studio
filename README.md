# Maskrom Studio

[简体中文](README.zh-CN.md)

<img src="resources/icons/maskrom-studio.svg" alt="Maskrom Studio icon: a storage chip with an arrow writing into it" width="96" height="96">

Puts Windows, Linux (Armbian), the UEFI firmware or the maker's system on
Rockchip boards, from your computer over USB. Free, for Windows, macOS and
Linux.

**New here?** [Install the app](docs/install.md), then follow
[Using Maskrom Studio](docs/use.md).

![Simple mode from start to finish: choose the TaishanPi 3M, install or update the boot firmware, get ready, confirm, and the write against a pretend board](https://github.com/gahingwoo/maskrom-studio/raw/readme-media/demo-en.gif)

## Boards

<!-- generated:boards -->

| Board | Firmware on | Windows on | MaskROM | Windows and Armbian |
|---|---|---|---|---|
| JLCLab (LCKFB) TaishanPi 3M | eMMC | eMMC, SD card | hold RECOVERY while powering on (firmware 0.6.3 or later), else short the MSK pads | both on the eMMC |
| ArmSoM CM5-IO | eMMC | eMMC, SD card, NVMe | button | Windows on the eMMC or NVMe, Armbian on an SD card |
| Radxa ROCK 4D | SPI NOR | NVMe in the board (from an SD card), NVMe (USB enclosure), SD card | button | Windows on NVMe, Armbian on an SD card |
| JLCLab (LCKFB) TaishanPi 1M | eMMC (quartz64_uefi) | eMMC | short the GND and MSK pads, REC with the factory system, or Reset to MaskROM in the UEFI firmware | no |
| JLCLab (LCKFB) TaishanPi 4M | eMMC (edk2-rk3588) | eMMC | hold MSK and press RST (OTG USB-C port connected) | both on the eMMC |
| Orange Pi 5 Pro | eMMC (edk2-rk3588) | eMMC | hold the button while connecting power (USB-A to USB-A cable in the upper USB 3.0 port) | no |

<!-- /generated -->

**More boards:** the app also writes the UEFI firmware of <!-- generated:more-boards-count -->23<!-- /generated -->
other boards with the same chips ([list](docs/firmware.md#more-boards)). We do
not have them; [tell us how it went](https://github.com/gahingwoo/wddm-mali/issues/new?template=board_report.yml).

## What it does

- [Windows 11 or Windows 10](docs/windows.md) on the eMMC, an NVMe drive or an
  SD card, with the board's drivers. No USB stick needed.
- [Windows and Armbian](docs/windows-and-armbian.md) on one board.
- [Armbian](docs/armbian.md) on the eMMC, an SD card or a USB drive.
- [UEFI firmware](docs/firmware.md): install, update and change its settings.
- [A whole update.img](docs/factory.md), for example the maker's system, on the
  eMMC, or the maker's system on an SD card.
- [Partitions](docs/partitions.md): back up, write and erase.
- [Repair Windows](docs/repair-windows.md) on the board: logs, drivers, SSH key.
- [The boot log](docs/boot-log.md) from the board's serial port, and where the start stopped.
- A [command line](docs/command-line.md) that looks, plans and asks; you start the write in the app.
- [An AI assistant](docs/ai-assistant.md) can guide you.

Everything written is read back, as far as the board can be read. What needs
Linux or macOS: [what works on Windows](docs/install.md#what-works-on-windows).

The app does not include or download Windows. You bring the image and a
licence.

## Documentation

- [Install the app](docs/install.md)
- [Using the app](docs/use.md): all jobs, step by step
- [Troubleshooting](docs/troubleshooting.md)
- [Getting a Windows 11 23H2 ARM64 image](docs/windows-image.md)
- [What the app contacts and keeps](docs/network.md)
- [AI assistant](docs/ai-assistant.md) that guides you
- [Screenshots](docs/screenshots.md)
- Want to change something? [CONTRIBUTING](CONTRIBUTING.md), one evening is enough
- Developers: [overview](docs/dev/overview.md), [building](docs/dev/building.md), [design](docs/dev/design.md),
  [Windows + Armbian design](docs/dev/hybrid-and-presets.md),
  [testing](docs/dev/testing.md), [board session](docs/dev/hardware-test.md),
  [releasing](docs/dev/release.md),
  [AI assistants](docs/dev/ai-control.md) and their [security](docs/dev/ai-control-security.md),
  [boot log](docs/dev/serial-log.md)

Originally based on [Roxora Imager](https://github.com/roxora-os/imager), keeping its
history; the `upstream` remote points there. The board list and firmware
sectors are [edk2-webflash](https://github.com/gahingwoo/edk2-webflash)'s,
copied unchanged.

## License

GPL-2.0-or-later, by Ga Hing Woo. rkdeveloptool is GPL-2.0-or-later, libusb
LGPL-2.1, etcher-sdk Apache-2.0; [THIRD_PARTY.md](THIRD_PARTY.md) lists
everything in the packages. Rockchip's loader is not in this
repository or the packages; it is downloaded from rkbin when first needed.
