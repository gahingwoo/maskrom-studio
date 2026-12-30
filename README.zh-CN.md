# Maskrom Studio

[English](README.md)

<img src="resources/icons/maskrom-studio.svg" alt="Maskrom Studio 图标：一块存储芯片，一个箭头向它写入" width="96" height="96">

用电脑通过 USB 给 Rockchip 开发板安装 Windows、Linux（Armbian）、UEFI 固件或出厂系统。免费，支持 Windows、macOS 和 Linux。

**第一次用？** 先[安装应用](docs/zh-CN/install.md)，再看[使用 Maskrom Studio](docs/zh-CN/use.md)。

![简单模式全过程：选泰山派 3M (TaishanPi 3M)，安装或更新启动固件，准备，确认，然后对模拟开发板写入](https://github.com/gahingwoo/maskrom-studio/raw/readme-media/demo-zh-CN.gif)

## 开发板

<!-- generated:boards -->

| 开发板 | 固件位置 | Windows 装到 | MaskROM | Windows 和 Armbian 同时装 |
|---|---|---|---|---|
| JLCLab (LCKFB) 泰山派 3M (TaishanPi 3M) | eMMC | eMMC、SD 卡 | 按住 RECOVERY 键上电（固件 0.6.3 或更新版本），否则短接 MSK 焊盘 | 都装在 eMMC 上 |
| ArmSoM CM5-IO | eMMC | eMMC、SD 卡、NVMe | 按键 | Windows 在 eMMC 或 NVMe，Armbian 在 SD 卡 |
| Radxa ROCK 4D | SPI NOR | 板上的 NVMe（用 SD 卡安装）、NVMe（USB 硬盘盒）、SD 卡 | 按键 | Windows 在 NVMe，Armbian 在 SD 卡 |
| JLCLab (LCKFB) 泰山派 1M (TaishanPi 1M) | eMMC（quartz64_uefi） | eMMC | 短接 GND 和 MSK 焊盘，在出厂系统下按 REC，或在 UEFI 固件中选 Reset to MaskROM | 不支持 |
| JLCLab (LCKFB) 泰山派 4M (TaishanPi 4M) | eMMC（edk2-rk3588） | eMMC | 按住 MSK 键再按 RST（接 OTG USB-C 口） | 都装在 eMMC 上 |
| Orange Pi 5 Pro | eMMC（edk2-rk3588） | eMMC | 按住 MaskROM 按键再上电（用 USB-A 对 USB-A 线接上方的 USB 3.0 口） | 不支持 |

<!-- /generated -->

**更多开发板：**应用还可以写入另外 <!-- generated:more-boards-count -->23<!-- /generated --> 块同类芯片开发板的 UEFI 固件（[列表](docs/zh-CN/firmware.md#更多开发板)）。我们手上没有这些板子，欢迎[告诉我们结果](https://github.com/gahingwoo/wddm-mali/issues/new?template=board_report.yml)。

## 功能

- 把 [Windows 11 或 Windows 10](docs/zh-CN/windows.md) 装到 eMMC、NVMe 硬盘或 SD 卡，驱动自动装好。不需要 U 盘。
- 一块板上装 [Windows 和 Armbian](docs/zh-CN/windows-and-armbian.md)。
- 把 [Armbian](docs/zh-CN/armbian.md) 装到 eMMC、SD 卡或 U 盘。
- [UEFI 固件](docs/zh-CN/firmware.md)：安装、更新、修改设置。
- 把完整的 [update.img](docs/zh-CN/factory.md)（例如出厂系统）刷入 eMMC，或把出厂系统做成 SD 卡。
- [分区](docs/zh-CN/partitions.md)：备份、写入、清除。
- [修复板子上的 Windows](docs/zh-CN/repair-windows.md)：日志、驱动、SSH 密钥。
- 从串口读取[启动日志](docs/zh-CN/boot-log.md)，看启动停在哪一步。
- [命令行](docs/zh-CN/command-line.md)：查看、做计划、提出请求，写入由你在应用里开始。
- [AI 助手](docs/zh-CN/ai-assistant.md)可以带你操作。

写入的内容都会读回检查，前提是开发板能读出那个位置。哪些功能要用 Linux 或 macOS：[Windows 上能用什么](docs/zh-CN/install.md#windows-上能用什么)。

应用不包含也不下载 Windows，映像和许可证要自己准备。

## 文档

- [安装应用](docs/zh-CN/install.md)
- [使用说明](docs/zh-CN/use.md)：每项功能的步骤
- [故障排除](docs/zh-CN/troubleshooting.md)
- [获取 Windows 11 23H2 ARM64 映像](docs/zh-CN/windows-image.md)
- [应用访问哪些网站、保存什么](docs/zh-CN/network.md)
- [AI 助手](docs/zh-CN/ai-assistant.md)：由助手一步一步带你操作
- [截图](docs/screenshots.md)
- 想改点什么？看[参与进来](CONTRIBUTING.zh-CN.md)，一个晚上就够
- 开发文档（英文）：[总览](docs/dev/overview.md)、[编译](docs/dev/building.md)、[设计](docs/dev/design.md)、[Windows + Armbian 设计](docs/dev/hybrid-and-presets.md)、[测试](docs/dev/testing.md)、[上板测试步骤](docs/dev/hardware-test.md)、[发布](docs/dev/release.md)

本项目最初基于 [Roxora Imager](https://github.com/roxora-os/imager)，保留了它的提交历史；`upstream` 远端指向它。开发板列表和固件扇区取自 [edk2-webflash](https://github.com/gahingwoo/edk2-webflash)，原样复制。

## 许可证

GPL-2.0-or-later，作者 Ga Hing Woo。rkdeveloptool 是 GPL-2.0-or-later，libusb 是 LGPL-2.1，etcher-sdk 是 Apache-2.0；安装包里的全部第三方代码见 [THIRD_PARTY.md](THIRD_PARTY.md)。本仓库和安装包都不包含 Rockchip 的 loader，首次需要时从 rkbin 下载。
