# Maskrom Studio

[English](README.md)

<img src="resources/icons/maskrom-studio.svg" alt="Maskrom Studio 图标：一块存储芯片，一个箭头向它写入" width="96" height="96">

一个桌面应用：在电脑上通过 USB（MaskROM 模式）给 Rockchip RK3576 开发板安装 Windows 11 23H2 或 Windows 10 22H2、[edk2-rk3576](https://github.com/gahingwoo/edk2-rk3576) UEFI 固件、Armbian 或出厂映像，也能给 TaishanPi 1M（RK3566）和 TaishanPi 4M（RK3588）安装 Windows、UEFI 固件或 Armbian。装 Windows 不需要 U 盘。

第一次接触这些板子？[edk2-rk3576 的说明](https://github.com/gahingwoo/edk2-rk3576/blob/main/README.zh-CN.md)里有从新板子到 Windows 或 Linux 的完整路径。

![简单模式全过程：选 TaishanPi 3M，安装或更新启动固件，准备，确认，然后对模拟开发板写入](https://github.com/gahingwoo/maskrom-studio/raw/readme-media/demo-zh-CN.gif)

## 开发板

<!-- generated:boards -->

| 开发板 | 固件位置 | Windows 装到 | MaskROM | Windows 和 Armbian 同时装 |
|---|---|---|---|---|
| JLCLab (LCKFB) TaishanPi 3M | eMMC | eMMC、SD 卡 | 短接 MSK 焊盘，或在固件里按 F4 | 都装在 eMMC 上 |
| ArmSoM CM5-IO | eMMC | eMMC、SD 卡、NVMe | 按键 | Windows 在 eMMC 或 NVMe，Armbian 在 SD 卡 |
| Radxa ROCK 4D | SPI NOR | 板上的 NVMe（用 SD 卡安装）、NVMe（USB 硬盘盒）、SD 卡 | 按键 | Windows 在 NVMe，Armbian 在 SD 卡 |
| JLCLab (LCKFB) TaishanPi 1M | eMMC（quartz64_uefi） | eMMC | 短接 GND 和 MSK 焊盘，在出厂系统下按 REC，或在 UEFI 固件中选 Reset to MaskROM | 不支持 |
| JLCLab (LCKFB) TaishanPi 4M | eMMC（edk2-rk3588） | eMMC | 按住 MSK 键再按 RST（接 OTG USB-C 口） | 不支持 |

<!-- /generated -->

由 `scripts/gen-docs` 根据 `src/woa/boards.ts` 生成。ROCK 4D 上的 Windows 需要 [edk2-rk3576 0.5.0](https://github.com/gahingwoo/edk2-rk3576/releases/tag/0.5.0) 或更新。

## 功能

通过 MaskROM 写入需要 Linux 或 macOS 电脑。Windows（x64）目前支持两项，都只限 TaishanPi 3M：把 Windows 装到 eMMC，以及写入“保留 UEFI 固件”的 Armbian。写电脑上的 SD 卡和硬盘在 Windows 上也可以。

| 功能 | 开发板和说明 |
|---|---|
| 通过 MaskROM 把 Windows 装到 eMMC（开发板从暂存的 WinPE 自行安装） | CM5 模组和 TaishanPi 3M（32、64 或 128 GB）；TaishanPi 1M 和 4M |
| 把 Windows 写到电脑上的 NVMe 硬盘 | Windows 11 或 Windows 10 |
| ROCK 4D：用 SD 卡把 Windows 装到板上的 NVMe 硬盘 | 不需要硬盘盒 |
| 把 Windows 写到电脑上的 SD 卡 | |
| 在 Windows 电脑上用 DISM 生成 Windows | 写到电脑上的 SD 卡或 NVMe 硬盘，不能写到 eMMC |
| 驱动包中的可选驱动 | 高级模式 |
| 同一块 eMMC 上装 Windows 和 Armbian | TaishanPi 3M，默认关闭 |
| ROCK 4D：Windows 装到 NVMe，Armbian 写到 SD 卡 | |
| 精简 Windows（推荐组合） | |
| 浏览器开关清理 | 去掉旧版工具包加上的 `--disable-direct-composition` |
| Windows 第一次进桌面时的自检 | |
| 每次开机自动登录 | 默认关闭 |
| UEFI 固件：完整映像或保留分区 | 升级时保留 Windows 和设置 |
| ROCK 4D：把 UEFI 固件写到 SPI NOR | 整个写入或保留设置 |
| TaishanPi 4M：UEFI 固件（edk2-rk3588） | 需要 edk2-rk3588 v1.1-tspi4m.1 或更新 |
| TaishanPi 4M：Windows | 需要 woa-rockchip 0.8.0 或更新 |
| Armbian 写到 eMMC、SD 卡或 U 盘 | TaishanPi 4M：等 Armbian 的映像列表收录之后 |
| 出厂 `update.img` 写到 eMMC | TaishanPi 3M 和 CM5-IO |
| 用 `update.img` 制作启动出厂系统的 SD 卡 | TaishanPi 1M（Linux）、4M 和 CM5-IO；eMMC 上没有系统时从卡启动 |
| 在开发板上的 Linux 里直接写入本机 | |
| WinPE 启动 U 盘 | |

RK3576 是 ARMv8.0，跑不了 Windows 11 24H2 及更新版本，这些映像会被拒绝。TaishanPi 4M 只接受 Windows 11 23H2、24H2 和 25H2。应用不提供也不下载 Windows：映像和许可证需要你自己准备。

## 安装

Windows、macOS 和 Linux 的安装包在 [Releases](https://github.com/gahingwoo/maskrom-studio/releases) 页面（标签为 `ci` 的预发布版是 main 最新的构建）。各系统的安装方法和 USB 访问：[docs/zh-CN/install.md](docs/zh-CN/install.md)。

## 文档

- [使用说明](docs/zh-CN/use.md)
- [故障排除](docs/zh-CN/troubleshooting.md)
- [获取 Windows 11 23H2 ARM64 映像](docs/zh-CN/windows-image.md)
- [应用访问哪些网站、保存什么](docs/network.md)（英文）
- [AI 助手](docs/zh-CN/ai-assistant.md)：由助手一步一步带你操作
- [截图](docs/screenshots.md)
- 开发文档（英文）：[编译](docs/dev/building.md)、[设计](docs/dev/design.md)、[Windows + Armbian 设计](docs/dev/hybrid-and-presets.md)、[测试](docs/dev/testing.md)、[上板测试步骤](docs/dev/hardware-test.md)、[发布](docs/dev/release.md)

本项目派生自 [Roxora Imager](https://github.com/roxora-os/imager)，保留了它的提交历史；`upstream` 远端指向它。开发板列表和固件扇区取自 [edk2-webflash](https://github.com/gahingwoo/edk2-webflash)，原样复制。

## 许可证

GPL-2.0，作者 Ga Hing Woo。rkdeveloptool 是 GPL-2.0-or-later，libusb 是 LGPL-2.1，etcher-sdk 是 Apache-2.0。本仓库和安装包都不包含 Rockchip 的 loader，首次需要时从 rkbin 下载。
