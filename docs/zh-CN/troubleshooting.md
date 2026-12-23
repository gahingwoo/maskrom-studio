# 故障排除

[English](../troubleshooting.md)。各项功能怎么用，见[使用说明](use.md)。

## 找不到开发板

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 显示“还没有检测到 MaskROM 模式的开发板”，开发板屏幕有画面 | 开发板正常启动了系统 | 断电，按[你那块板的 MaskROM 步骤](use.md#开始之前)重做一次 |
| 同上，屏幕没有画面 | 接错了口、线只能充电，或者接在集线器上 | 用能传数据的线，直接接电脑。板上的口：TaishanPi 3M 是 `OTG+DP`（不是 `PWR`），TaishanPi 4M 是 `OTG`，TaishanPi 1M 和 CM5-IO 是 USB-C 口，ROCK 4D 是上方的 USB 3.0 口，用 USB-A 对 USB-A 线（它的 USB-C 口不传数据） |
| 同上，Linux 上用 AppImage | 没有访问 USB 设备的权限 | 添加 udev 规则（见[安装](install.md#linux)） |
| “Windows 没有它的驱动” | 没有装瑞芯微的驱动 | 安装 [DriverAssistant](install.md#windows)（`DriverInstall.exe`），然后拔掉开发板重新连接 |
| “它用的是 WinUSB 驱动，不是瑞芯微的 Rockusb 驱动” | 驱动被 Zadig 换过 | [删除 WinUSB，装瑞芯微的驱动](install.md#删除-winusb-驱动) |
| “已连接的 Rockchip 设备不是处于 MaskROM 模式的……” | 选的板和接的板不一样 | 选对开发板。RK3576 是 `2207:350e`，RK3566（TaishanPi 1M）是 `2207:350a`，RK3588（TaishanPi 4M）是 `2207:350b` |
| “连接了……个 Rockchip 设备” | USB 上接了多块开发板 | 只留要写入的那一块 |

## 应用提示要用 Linux 或 macOS

Windows（x64）只能通过 MaskROM 完成一部分任务，ARM 版 Windows 都不行（[具体有哪些](install.md#windows)）。写电脑上的 SD 卡和硬盘，Windows 也可以。其他任务请用 Linux 或 macOS 电脑。

## 写入中断

| 现象 | 原因 | 怎么办 |
|---|---|---|
| “发送引导组件失败”或“请先断开开发板” | 开发板的 USB 没有响应了 | 关闭 RKDevTool。拔掉开发板的电源和 USB 线，等几秒，重新进入 MaskROM，再点**重试** |
| Windows 上 0.3.1 或更早的版本提示“发送引导组件失败” | 这些版本在 Windows 上连不上开发板 | [更新应用](https://github.com/gahingwoo/maskrom-studio/releases/latest) |
| “开发板已断开” | 线松了，或者开发板重启了 | 换一根线或换一个口，重新进入 MaskROM，再点**重试** |
| 写卡或硬盘时提示 “Cannot find package 'drivelist'” | 0.2.0 到 0.3.1 的错误 | 更新应用 |
| 写入失败后开发板启动不了 | eMMC 只写了一部分 | 重新写一次。MaskROM 在芯片里，总能进入 |

## 用哪个 Windows 映像

| 开发板 | 芯片 | 应用接受的 Windows（只能是 ARM64） |
|---|---|---|
| TaishanPi 3M、CM5-IO、ROCK 4D | RK3576 | Windows 10 2004 到 22H2，Windows 11 21H2 到 **23H2** |
| TaishanPi 1M | RK3566 | 同上，另加 Windows 11 24H2 和 25H2 |
| TaishanPi 4M | RK3588 | Windows 11 23H2、24H2 和 25H2 |

Windows 11 23H2（22631）每块板都能用。下载来源见 [Windows 映像](use.md#windows-映像)。

| 现象 | 原因 | 怎么办 |
|---|---|---|
| “需要 ARMv8.1 原子指令” | RK3576 跑不了 24H2 及以后 | 用 23H2 |
| “是 x64 的 Windows ISO” | ISO 是给普通电脑用的 | 换 ARM64 的 ISO |
| 微软官网现在的 ISO 提示“是预览版（Insider）或服务器版” | 应用不接受 26200 之后的版本，所以 26H2（26300）不行 | 用 23H2 |

## 空间不够

| 现象 | 原因 | 怎么办 |
|---|---|---|
| “只剩……GB 可用于安装，空间不够” | 安装时 Windows 和映像同时放在 eMMC 上，而 ISO 里有很多个版本 | 用只含一个版本的映像（可以用 [UUP dump](windows-image.md) 生成） |
| “不是……的 eMMC 容量” | 选错了开发板，或 eMMC 小于 28 GB（TaishanPi 3M、4M 和 CM5-IO） | 核对开发板 |
| Windows 和 Armbian 放不下 | Windows 至少要 32 GB，Armbian 默认占 24 GB | 32 GB 的 eMMC 只装其中一个 |
| 列表里没有你的卡或硬盘 | 容量太小 | ROCK 4D 的安装卡要 16 GB，直接装 Windows 要 30 GB |
| 电脑自己的硬盘满了 | 下载的文件会保留 | “设置”里的**清除缓存** |

## 没有画面

| 现象 | 原因 | 怎么办 |
|---|---|---|
| MaskROM 模式下没有画面 | 正常 | 看应用里的进度 |
| TaishanPi 3M 接了 DSI 屏，固件里 HDMI 没有画面 | 接了 DSI 屏时，固件显示在 DSI 屏上 | 看 DSI 屏，或者断电后拔掉它的排线 |
| DSI 屏有背光，没有画面 | 屏幕排线松了 | 断电，把排线两端重新插好 |
| 改了显示设置之后没有画面 | 显示器不支持这个设置 | RK3576 开发板在倒计时里按 F9，会重置全部 UEFI 设置 |

## 启动了别的系统，或没有系统列表

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 开发板从卡或 U 盘启动 | 固件先试它们，再轮到 eMMC | 拔掉 SD 卡和 U 盘 |
| 装了两个系统，开机却没有列表 | 板上插着带 Windows 安装程序（`\sources\boot.wim`）的卡或 U 盘 | 拔掉它 |
| | Windows 设置还没有完成 | 先完成设置，之后就有列表 |
| | 列表被关掉了 | 倒计时里按 Esc，进入“启动设置”，“开机方式”选“快速启动” |
| | RK3576 开发板：固件早于 0.6.0 | [更新固件](use.md#uefi-固件)，保留分区 |
| 没有“Armbian (U-Boot)” | 上电时固件没有找到 Armbian | 先插好 Armbian 卡，再上电 |

## Windows 的网络、Wi-Fi 和蓝牙

| 现象 | 原因 | 怎么办 |
|---|---|---|
| Windows 设置向导要求联网 | Windows 第一次启动时会问 | 不需要网络：不联网继续，用本地账户；或者在应用里选**跳过设置向导，直接创建账户** |
| 第一次启动没有 Wi-Fi 或蓝牙（应用 0.4.1 及更早） | 固件文件由 Windows 自己下载 | 插上网线，登录，等几分钟，再重启 |
| TaishanPi 1M 仍然没有 Wi-Fi（应用 0.4.1 及更早） | 装的是另一颗芯片的文件 | 插着网线，以管理员身份运行 `powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 -Chip 43430`，再重启 |
| TaishanPi 3M、CM5-IO 完全没有 Wi-Fi 设备 | 固件选项没有打开 | 固件设置，RK3576 平台配置，ACPI / 设备树，**SDIO Wi-Fi** 设为启用 |
| TaishanPi 3M、CM5-IO 连不上某个 5 GHz 网络 | 在使用 36 信道的路由器上出现过 | 用 2.4 GHz，或换一个信道 |
| ROCK 4D 没有 Wi-Fi 和蓝牙 | 它的模块没有 Windows 驱动 | 用网线 |
| ROCK 4D 网线已连接，但拿不到地址 | 固件早于 0.5.0 | 更新固件 |
| TaishanPi 4M 没有蓝牙 | 驱动包 0.8.1 及更早没有它的驱动 | 等之后的[驱动发布](https://github.com/gahingwoo/woa-rockchip/releases) |

## NVMe

| 现象 | 原因 | 怎么办 |
|---|---|---|
| TaishanPi 4M 插着 NVMe 硬盘时，Windows 启动卡死 | 微软的 NVMe 驱动在这块板上不能用，驱动包 0.8.1 及更早也没有别的驱动 | 拔掉硬盘。Windows 装在 eMMC 上 |
| ROCK 4D 的安装程序找不到 NVMe 硬盘，或找到多个 | 只有正好一个时才会安装 | 断电，重新插好硬盘，拔掉其他的 |
| ROCK 4D、CM5-IO 上 Windows 10 蓝屏 | 驱动不支持 Windows 10 | 选 0.6.0 或更新的驱动包 |

## 桌面上的“测试模式”

正常。驱动是测试签名的，Windows 因此显示这行字。不要关闭测试签名，否则 Windows 不再加载这些驱动。

## 恢复出厂系统

会清除整个 eMMC，包括 Windows、Armbian 和 UEFI 固件。

- **TaishanPi 3M 和 CM5-IO，用 Linux 或 macOS 电脑：** 选**出厂映像**，用开发板厂商的 `update.img`。请用 0.4.0 或更新的版本。用 0.2.0 到 0.3.1 恢复后，开发板会停在 MaskROM 模式：用新版本再恢复一次即可。
- **用 Windows 电脑，或者是 TaishanPi 1M、4M：** 用瑞芯微的 RKDevTool，步骤见立创开发板的说明：[3M](https://wiki.lckfb.com/zh-hans/tspi-3-rk3576/img-download/finished-image.html)、[1M](https://wiki.lckfb.com/zh-hans/tspi-rk3566/img-download/img-download.html)、[4M](https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/finished-image.html)。

## 保存日志

| 来自 | 方法 |
|---|---|
| 应用 | 任务失败的页面上点**保存完整日志**。用户名、主目录、地址和序列号会被去掉 |
| 开发板上的 Windows | 桌面的 **RK3576 工具**（TaishanPi 1M 上是 RK3566 工具）文件夹，**收集诊断信息**。文件里有开发板的网络地址，发出去之前先看一遍 |
| 开发板上的 Windows 安装程序 | `C:\Windows\Logs\woa-stage.log`，或者拍下停住的画面 |
| UEFI 固件（RK3576 开发板、TaishanPi 4M） | 板上插一个 FAT 格式的 U 盘，按 Ctrl+Alt+F11，会写入 `uefi-debug` 文件夹 |

请写明开发板、电脑系统、应用版本，以及出错之前做了什么。
