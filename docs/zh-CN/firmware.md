# UEFI 固件

[English](../firmware.md)

UEFI 固件是开发板最先启动的程序。Windows 需要它。

## 安装或更新

适用于泰山派 3M (TaishanPi 3M)、CM5-IO 和 ROCK 4D：

1. 选择开发板，再选**安装或更新启动固件**。
2. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)。
3. 有方框就勾选，点**开始**。应用会读取开发板。
   - 板上已有这个固件：确认更新。系统、文件和设置都保留。
   - 没有：应用显示现有内容。要继续，就勾选方框，点**清除并安装**。这会清除 eMMC；在 ROCK 4D 上清除的是闪存芯片。
4. 开发板用新固件重启。

## TaishanPi 1M 和 4M

1. 选择开发板，再选其中一项：
   - **UEFI 固件，完整映像**：第一次安装时用。会清除 eMMC 上的系统。
   - **UEFI 固件，保留分区**（1M）或**保留分区表**（4M）：更新固件，系统保留。
2. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)。
3. 勾选方框，点**开始**并确认。
4. 开发板用这个固件重启。

## Orange Pi 5 Pro

写入 eMMC 模块；装 Windows 需要 32 GB 以上的模块。

1. 选择开发板，再选 **UEFI 固件，完整映像**。如果页面要求选择固件文件，说明还没有包含它的发布版本，页面上有下载位置的链接。
2. 取出 TF 卡，让开发板进入 [MaskROM 模式](use.md#maskrom-模式)，勾选方框，点**开始**并确认。会清除 eMMC 模块。

更新时选 **UEFI 固件，保留分区表**，系统会保留。

## 更多开发板

这些开发板的芯片与我们的相同，可以用同样的驱动，但我们手上没有这些板子。应用可以写入它们的 UEFI 固件，其中大多数还可以把 Windows 装到板子上的 NVMe 硬盘。

1. 在第一页展开**更多开发板**，选择你的板子。写错固件可能损坏板子，请与板上印的型号核对。
2. 选择固件写到哪里：
   - **UEFI 固件，完整映像**：通过 MaskROM 写到 eMMC，会清除上面的系统。应用会先把 eMMC 开头的 16 MiB 保存到电脑。
   - **UEFI 固件，保留分区表**：更新固件，系统保留。
   - **UEFI 固件写到 SD 卡**：在这台电脑上写卡，不改动板子。只有 eMMC 和 SPI 闪存里都没有引导程序时，板子才会从卡启动。
3. 写 eMMC 时，让开发板进入 MaskROM 模式。按键或焊盘的位置和 USB 口见板子厂商的说明。
4. 要把 Windows 装到 NVMe 硬盘，在提供这一项的板子上选择 **Windows** 任务。装到别处请[自己安装 Windows 和驱动](https://github.com/gahingwoo/woa-rockchip/blob/main/README.zh-CN.md#支持哪些板子)，并[告诉我们结果](https://github.com/gahingwoo/wddm-mali/issues/new?template=board_report.yml)。

只有文件名、发布版本的清单和映像本身都写着你的板子，应用才会使用这个文件。

<!-- generated:more-boards -->

| 开发板 | 芯片 | eMMC | SD 卡 |
|---|---|---|---|
| ameriDroid Indiedroid Nova | RK3588S | 可以 | 可以 |
| BuzzTV PowerStation 6 | RK3588 | 可以 | 可以 |
| Firefly AIO-3588Q | RK3588 | 可以 | 可以 |
| Firefly ITX-3588J | RK3588 | 可以 | - |
| Firefly ROC-RK3588S-PC | RK3588S | 可以 | 可以 |
| FriendlyELEC CM3588 NAS | RK3588 | 可以 | 可以 |
| FriendlyELEC NanoPC-T6 | RK3588 | 可以 | 可以 |
| FriendlyELEC NanoPi M6 | RK3588S | 可以 | 可以 |
| FriendlyELEC NanoPi R6C | RK3588S | 可以 | 可以 |
| FriendlyELEC NanoPi R6S | RK3588S | 可以 | 可以 |
| Fydetab Duo | RK3588S | 可以 | 可以 |
| Hinlink H88K | RK3588 | 可以 | 可以 |
| Khadas Edge2 | RK3588S | 可以 | 可以 |
| Mekotronics R58 Mini | RK3588 | 可以 | - |
| Mekotronics R58X | RK3588 | 可以 | 可以 |
| Mixtile Blade 3 | RK3588 | 可以 | 可以 |
| Orange Pi 5 | RK3588S | - | 可以 |
| Orange Pi 5 Plus | RK3588 | 可以 | 可以 |
| Radxa ROCK 5 ITX | RK3588 | 可以 | 可以 |
| Radxa ROCK 5A | RK3588S | 可以 | 可以 |
| Radxa ROCK 5B | RK3588 | 可以 | 可以 |
| Radxa ROCK 5B+ | RK3588 | 可以 | 可以 |
| StationPC Station M3 | RK3588S | 可以 | 可以 |

<!-- /generated -->

## 修改 UEFI 设置

高级模式。适用于泰山派 3M、CM5-IO 和 ROCK 4D。

1. 选**查看和修改 UEFI 设置**。
2. 让开发板进入 MaskROM 模式并连接。页面会列出设置。
3. 修改需要的项目。在**启动顺序**下移动启动项，或点 **Windows 排在最前**。
4. 点**检查**按钮（上面写着改动的数量），再点**写入开发板**。

应用会先保存一份副本。**写回保存的副本**可以撤销修改。**全部恢复默认值**会让固件回到默认设置。
