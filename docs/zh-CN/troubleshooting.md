# 故障排除

[English](../troubleshooting.md)。各项功能怎么用，见[使用说明](use.md)。

板子不启动，或者一直黑屏、白屏：[从你看到的画面开始](no-start.md)。

## 找不到开发板

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 显示“还没有检测到刷机模式的开发板”，开发板屏幕有画面 | 开发板正常启动了系统 | 断电，按[你那块板的 MaskROM 步骤](use.md#maskrom-模式)重做一次 |
| 同上，屏幕没有画面 | 接错了口、线只能充电，或者接在集线器上 | 用能传数据的线，直接接电脑。板上的口：泰山派 3M (TaishanPi 3M) 是 `OTG+DP`（不是 `PWR`），泰山派 4M (TaishanPi 4M) 是 `OTG`，泰山派 1M (TaishanPi 1M) 和 CM5-IO 是 USB-C 口，ROCK 4D 是上方的 USB 3.0 口，用 USB-A 对 USB-A 线（它的 USB-C 口不传数据） |
| 同上，Linux 上用 AppImage | 没有访问 USB 设备的权限 | 添加 udev 规则（见[安装](install.md#linux)） |
| 应用在虚拟机里运行 | 开发板连到了另一个系统 | 在 Parallels 或 VMware 的 USB 菜单里把开发板连接到虚拟机，开发板每次重启后都要再连一次。也可以直接在电脑本机上运行应用 |
| “Windows 没有它的驱动” | 没有装瑞芯微的驱动 | 安装 [DriverAssistant](install.md#windows)（`DriverInstall.exe`），然后拔掉开发板重新连接 |
| “它用的是 WinUSB 驱动，不是瑞芯微的 Rockusb 驱动” | 驱动被 Zadig 换过 | [删除 WinUSB，装瑞芯微的驱动](install.md#删除-winusb-驱动) |
| “连接的设备不是处于刷机模式的……开发板” | 选的板和接的板不一样 | 选对开发板。RK3576 是 `2207:350e`，RK3566（泰山派 1M）是 `2207:350a`，RK3588（泰山派 4M、Orange Pi 5 Pro）是 `2207:350b` |
| “连接了……个 Rockchip 设备” | USB 上接了多块开发板 | 只留要写入的那一块 |
| Loader 模式的开发板没有切换到 MaskROM 模式 | 它的引导程序不执行这个命令 | 按 [MaskROM 步骤](use.md#maskrom-模式)手动操作 |

## 应用提示要用 Linux 或 macOS

Windows 电脑只能通过 USB 完成一部分任务（[具体有哪些](install.md#windows-上能用什么)）。其他任务请用 Linux 或 macOS 电脑。

## 写入中断

| 现象 | 原因 | 怎么办 |
|---|---|---|
| “发送引导组件失败”或“请先断开开发板” | 开发板的 USB 没有响应了 | 关闭 RKDevTool。拔掉开发板的电源和 USB 线，等几秒，重新进入 MaskROM，再点**重试** |
| “开发板已断开” | 线松了，或者开发板重启了 | 换一根线或换一个口，重新进入 MaskROM，再点**重试** |
| 系统不能启动或安装失败，而且写入时跳过了校验 | 写入的内容没有比较过 | 重新写一次，并等校验完成 |
| 写入失败后开发板启动不了 | eMMC 只写了一部分 | 重新写一次。MaskROM 在芯片里，总能进入 |

<!-- generated:usb-disk-troubleshooting -->

## 通过 USB 3 写入

| 现象 | 原因 | 怎么办 |
|---|---|---|
| “开发板没有显示为 U 盘” | 数据线、接口，或电脑没有 USB 3 | 重新插线，或换一个 USB 3 接口 |
| 电脑提示格式化或初始化磁盘 | 那就是开发板 | 选**忽略**或关闭窗口，不要推出 |
| “开发板是通过 USB 2 连接的” | 线或接口是 USB 2 | 能用，但较慢。换 USB 3 数据线和接口 |
| “电脑没有允许写入开发板的磁盘” | 权限被拒绝了 | 电脑再次询问时，请允许 |
| “软件会立即通过 MaskROM 全部重新写入” | USB 没有成功 | 按页面提示操作。下次想跳过 USB，选**仅 MaskROM** |

<!-- /generated -->

## 用哪个 Windows 映像

| 开发板 | 芯片 | 应用接受的 Windows（只能是 ARM64） |
|---|---|---|
| 泰山派 3M、CM5-IO、ROCK 4D | RK3576 | Windows 10 2004 到 22H2，Windows 11 21H2 到 **23H2** |
| 泰山派 1M | RK3566 | 同上，另加 Windows 11 24H2 和 25H2 |
| 泰山派 4M、Orange Pi 5 Pro | RK3588 | Windows 11 23H2、24H2、25H2 和 26H2 |

Windows 11 23H2（22631）每块板都能用。下载来源见[获取 Windows 映像](windows.md#获取-windows-映像)。

| 现象 | 原因 | 怎么办 |
|---|---|---|
| “需要 ARMv8.1 原子指令” | RK3576 跑不了 24H2 及以后 | 用 23H2 |
| “这是普通电脑用的 x64 版 Windows ISO” | ISO 是给普通电脑用的 | 换 ARM64 的 ISO |
| 微软官网现在的 ISO 提示“是预览版（Insider）或服务器版” | 26H2（26300）只能装在泰山派 4M 和 Orange Pi 5 Pro 上 | 其他开发板用 23H2 |

## 空间不够

| 现象 | 原因 | 怎么办 |
|---|---|---|
| “只剩……GB 可用于安装，空间不够” | 安装时 Windows 和映像同时放在 eMMC 上，而 ISO 里有很多个版本 | 用只含一个版本的映像（可以用 [UUP dump](windows-image.md) 生成） |
| “不是……的 eMMC 容量” | 选错了开发板，或 eMMC 小于 28 GB（泰山派 3M、4M 和 CM5-IO） | 核对开发板 |
| Windows 和 Armbian 放不下 | 两个一起需要 64 GB 或更大的 eMMC | 32 GB 的 eMMC 只装其中一个 |
| 列表里没有你的卡或硬盘 | 容量太小 | ROCK 4D 的[安装卡](windows.md#rock-4d装到板上的-nvme-硬盘)要 16 GB，直接装 Windows 要 30 GB |
| 电脑自己的硬盘满了 | 下载的文件会保留 | “设置”的“下载文件”里的**清除缓存** |

## 没有画面

| 现象 | 原因 | 怎么办 |
|---|---|---|
| MaskROM 模式下没有画面 | 正常 | 看应用里的进度 |
| 泰山派 3M 接了 DSI 屏，固件里 HDMI 没有画面 | 接了 DSI 屏时，固件显示在 DSI 屏上 | 看 DSI 屏，或者断电后拔掉它的排线 |
| DSI 屏有背光，没有画面 | 屏幕排线松了 | 断电，把排线两端重新插好 |
| 改了显示设置之后没有画面 | 显示器不支持这个设置 | RK3576 开发板在倒计时里按 F9，会重置全部 UEFI 设置 |

## 启动了别的系统，或没有系统列表

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 开发板从卡或 U 盘启动 | 固件先试它们，再轮到 eMMC | 拔掉 SD 卡和 U 盘 |
| 装了两个系统，开机却没有列表 | 板上插着带 Windows 安装程序（`\sources\boot.wim`）的卡或 U 盘 | 拔掉它 |
| | Windows 设置还没有完成 | 先完成设置，之后就有列表 |
| | 列表被关掉了 | 倒计时里按 Esc，进入“启动设置”，“开机方式”选“快速启动” |
| | RK3576 开发板：固件早于 0.6.0 | [更新固件](firmware.md#安装或更新) |
| 没有“Armbian (U-Boot)” | 上电时固件没有找到 Armbian | 先插好 Armbian 卡，再上电 |

## Windows 的网络、Wi-Fi 和蓝牙

| 现象 | 原因 | 怎么办 |
|---|---|---|
| Windows 设置向导要求联网 | Windows 第一次启动时会问 | 不需要网络：不联网继续，用本地账户；或者在应用里选**跳过设置向导，直接创建账户** |
| 第一次启动没有 Wi-Fi 或蓝牙 | Windows 还要下载它们的固件文件 | 插上网线，运行桌面 **Rockchip 工具**里的**修复 Wi-Fi**。没有网络时它会列出文件名：把文件复制到 U 盘，插上再运行一次。没有这个快捷方式时：插上网线，登录，等几分钟，再重启 |
| 泰山派 1M 仍然没有 Wi-Fi，是用 0.4.1 或更早的应用装的 | 装的是另一颗芯片的文件 | 插着网线，以管理员身份运行 `powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-wifi-firmware.ps1 -Chip 43430`，再重启 |
| 泰山派 3M、CM5-IO 完全没有 Wi-Fi 设备 | 固件选项没有打开 | 固件设置，RK3576 平台配置，ACPI / 设备树，**SDIO Wi-Fi** 设为启用 |
| 泰山派 3M、CM5-IO 连不上某个 5 GHz 网络 | 有些 5 GHz 信道（例如 36）不能用 | 用 2.4 GHz，或换一个信道 |
| 每次开机时间都不对，更新驱动时提示 "a required certificate is not within its validity period"，或者网页报证书错误 | 开发板的时钟慢了 | 插上网线再重启，让 Windows 自己对时。或者手动改：设置，时间和语言，日期和时间 |
| ROCK 4D 没有 Wi-Fi 和蓝牙 | 它的模块没有 Windows 驱动 | 用网线 |
| ROCK 4D 网线已连接，但拿不到地址 | 固件早于 0.5.0 | 更新固件 |
| Orange Pi 5 Pro 的 Windows 里没有网口、Wi-Fi、蓝牙和耳机口 | 驱动包里没有它们的驱动 | 请用 USB 网卡 |
| 泰山派 4M 没有蓝牙 | 驱动包 0.8.1 及更早没有它的驱动 | 等之后的[驱动发布](https://github.com/gahingwoo/woa-rockchip/releases) |

## NVMe

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 泰山派 1M 启动不了 Windows 安装程序 | 固件设成了只用设备树；应用能改时会自动加上 ACPI | 屏幕上有标志时按 Esc，打开 **RK356x 平台配置**，把**系统配置表模式**改成 **ACPI + 设备树**，按 F10，再按 Y，然后重启 |
| 泰山派 4M 插着 NVMe 硬盘时，Windows 或它的安装程序启动卡死 | 微软的 NVMe 驱动在这块板上不能用 | 拔掉硬盘。[什么时候可以装上](windows.md#taishanpi-4m-上的-nvme-硬盘) |
| ROCK 4D 的安装程序找不到 NVMe 硬盘，或找到多个 | 只有正好一个时才会安装 | 断电，重新插好硬盘，拔掉其他的 |
| ROCK 4D、CM5-IO 上 Windows 10 蓝屏 | 驱动不支持 Windows 10 | 选 0.6.0 或更新的驱动包 |

## 桌面上的“测试模式”

正常。驱动是测试签名的，Windows 因此显示这行字。不要关闭测试签名，否则 Windows 不再加载这些驱动。

## 以前安装的系统

| 现象 | 怎么办 |
|---|---|
| 打不开 .txt 文件：“Package failed updates, dependency or conflict validation” | 从 Microsoft Store 安装“Windows 记事本” |
| SSH 连不上 | 桌面 **Rockchip 工具**里的**修复 SSH**。没有这个文件夹时，以管理员身份在 PowerShell 里运行 `Set-NetFirewallRule -DisplayName 'OpenSSH Server (sshd)' -Profile Any` |
| 刷入 update.img 后，开发板停在 MaskROM 模式 | [更新应用](https://github.com/gahingwoo/maskrom-studio/releases/latest)，再刷一次 |

## 恢复出厂系统

见[刷入 update.img](factory.md)。

## 保存日志

| 来自 | 方法 |
|---|---|
| 应用 | 最后一页点**保存完整日志**。应用认得出的用户名、地址、密码和序列号会被去掉。发出去之前先看一遍 |
| 开发板上的 Windows | 桌面的 **Rockchip 工具**文件夹，**收集诊断信息**。文件里有开发板的网络地址，发出去之前先看一遍 |
| 开发板上的 Windows 安装程序 | `C:\Windows\Logs\woa-stage.log`，或者拍下停住的画面 |
| UEFI 固件（RK3576 开发板、泰山派 4M） | 板上插一个 FAT 格式的 U 盘，按 Ctrl+Alt+F11，会写入 `uefi-debug` 文件夹 |

请写明开发板、电脑系统、应用版本，以及出错之前做了什么。
