# 使用 Maskrom Studio

[English](../use.md)。先[安装应用](install.md)。

## 需要准备

- 开发板和它的电源。
- 一根能传数据的 USB 线，只能充电的线不行。ROCK 4D 要用两头都是 USB-A 的线。
- 装 Windows 和 Armbian 时：给开发板接显示器和 USB 键盘。
- 一台 Linux 或 macOS 电脑。Windows 电脑可以写 SD 卡和硬盘，也能通过 USB 写[一部分开发板](install.md#windows-上能用什么)。

先拔掉开发板上的 SD 卡和 U 盘，否则它会先从那里启动。

## 选择要做的事

| 想要 | 看这里 |
|---|---|
| Windows | [安装 Windows](windows.md) |
| 一块板上同时有 Windows 和 Linux | [Windows 和 Armbian](windows-and-armbian.md) |
| Linux | [安装 Armbian](armbian.md) |
| 新的启动固件，或修改 UEFI 设置 | [UEFI 固件](firmware.md) |
| 恢复出厂系统，或从 SD 卡启动它 | [出厂系统](factory.md) |
| 备份或写入某个分区 | [分区](partitions.md) |
| 修复卡住或无法启动的 Windows | [修复 Windows](repair-windows.md) |
| 让 AI 助手带你操作 | [AI 助手](ai-assistant.md) |

## 四个步骤

应用打开时是**简单模式**，使用推荐设置：

1. **开发板**：选择你的开发板。同一种芯片的板子应用分不出来，请核对名称。
2. **做什么**：选择要做的事和需要的文件。
3. **准备**：按页面上的步骤连接开发板。找到开发板后，那一行提示会变绿。
4. **确认**：看清会清除什么，勾选方框，点**开始**。

应用随后显示开发板上现有的内容。点**清除并写入**继续。页面提示完成之前不要拔线。

窗口顶部可以切换到**高级模式**，选项更多：磁盘布局、SD 卡、其他固件版本、分区。

## MaskROM 模式

在 MaskROM 模式下，电脑可以写入开发板。应用里也叫“刷机模式”。这时开发板的屏幕不亮。

**泰山派 3M (TaishanPi 3M)**

1. 拔掉电源。
2. 把标有 `OTG+DP` 的 USB-C 口接到电脑。
3. 新板子、其他系统或不能启动的板子：用镊子短接两个 `MSK` 焊盘，插上电源，数到三再松开。

板子上有 UEFI 固件 0.6.3 或更新版本时不用镊子，改为按住 `RECOVERY` 键。固件较旧时，在启动倒计时按 F4。

**泰山派 1M (TaishanPi 1M)**

1. 拔掉 USB-C 线。
2. 用镊子短接 `GND` 和 `MSK` 两个焊盘，它们在 micro HDMI 口下方。
3. 把 USB-C 口接到电脑，然后松开。

板上是出厂系统时，也可以按住 REC 再接线。板上是 UEFI 固件时，可以在启动管理器里选 **Reset to MaskROM**。

**泰山派 4M (TaishanPi 4M)**

1. 给开发板通电，把标有 `OTG` 的 USB-C 口接到电脑。
2. 按住 MSK，再按一下 RST。
3. 两秒后松开 MSK。

**ArmSoM CM5-IO**

1. 拔掉电源。
2. 按住 MASKROM 键，把 USB-C 口接到电脑，然后松开。

**Radxa ROCK 4D**

1. 拔掉电源。
2. 用两头都是 USB-A 的线，把上方的 USB 3.0 口接到电脑。
3. 按住 MaskROM 键，把电源插到 USB-C 口，然后松开。

找不到开发板？见[故障排除](troubleshooting.md#找不到开发板)。

### Loader 模式

在 Linux 和 macOS 上，装着出厂系统的开发板也可以用瑞芯微的 Loader 模式：开机时按住 REC，或在板上运行 `reboot loader`。应用能识别它，需要时会自动切换到 MaskROM 模式。切换不成功时，请按上面的步骤操作。

<!-- generated:usb-disk-use -->
<!-- /generated -->

## 没有第二台电脑

泰山派 3M 和 CM5-IO 可以写入自己。ROCK 4D 可以写入自己的 UEFI 固件。

1. 在开发板上从 SD 卡或 U 盘启动 Linux。
2. 在上面安装应用（arm64）并打开。它会显示**本机就是开发板**。
3. 选**直接写入本机**，再选 Windows 或 UEFI 固件。
4. 装 Windows 时：完成后断电，拔掉卡或 U 盘，再上电。

## 出错时

- **重试**：重新做同一件事，已下载的文件会保留。
- **返回步骤**：修改选择。
- **保存完整日志**：保存日志。**报告问题**：在 GitHub 上新建问题报告。

写入 eMMC 之前，应用会把开发板的分区表和 UEFI 设置保存到这台电脑上，页面会写明文件夹。

想看开发板启动到哪一步：[启动日志](boot-log.md)。

常见故障见[故障排除](troubleshooting.md)。
