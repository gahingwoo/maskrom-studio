# 一块板上装 Windows 和 Armbian

[English](../windows-and-armbian.md)

| 开发板 | Windows | Armbian |
|---|---|---|
| 泰山派 3M (TaishanPi 3M)，eMMC 64 GB 或更大 | eMMC | eMMC |
| CM5-IO | eMMC（高级模式也可以是 NVMe） | SD 卡 |
| ROCK 4D | USB 硬盘盒里的 NVMe 硬盘 | SD 卡 |

其他开发板一次只能装一个系统。

## 安装两个系统

会清除表中写到的每个存储。

1. CM5-IO 和 ROCK 4D：把 SD 卡插到电脑上。ROCK 4D：再接上 NVMe 硬盘。
2. 选择开发板、**安装 Windows** 和 [Windows 文件](windows.md#获取-windows-映像)。
3. 在**系统**下选 **Windows 和 Armbian**。
4. 选择一种 Armbian。推荐 GNOME；KDE Plasma 用起来像 Windows。
5. 在**默认启动**下选择一个系统。
6. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)。
7. 页面要求时选择卡和硬盘，勾选方框，点**开始**。
8. ROCK 4D：把 NVMe 硬盘装到开发板上，先不插卡，上电。
9. 开发板安装 Windows，需要 20 到 40 分钟。
10. CM5-IO 和 ROCK 4D：Windows 装好后，再插上 Armbian 卡。如果 Windows 提示格式化，选“否”。

在泰山派 3M 上，Armbian 占 24 GB。开始之前可以改 **Armbian 占用的 eMMC 空间**，之后不能改。在 MaskROM 模式下，结果页会写明开发板安装之前会不会检查 Armbian 部分（[详见](use.md#写入之后检查什么)）。如果开发板提示出错，或者 Armbian 不能启动，请把两个系统再写一次。Windows 装好之前不要启动 Armbian，否则开发板会发现 Armbian 有变化并停止安装。

### 使用自己的 Armbian 映像

在高级模式里，Armbian 映像的最后一项是**本电脑上的映像文件**（[详见](armbian.md#使用本电脑上的映像文件)）。自己编译的映像要使用 Armbian 为你这块板提供的 U-Boot。装到泰山派 3M 时，还要求只有一个 ext4 分区和 GPT 分区表：编译时设置 `BOOTSIZE=0`、`UEFISIZE=0` 和 `IMAGE_PARTITION_TABLE=gpt`。应用会原样复制映像：你填写的用户名等设置只用于 Windows。

如果固件不能启动 Armbian，应用会停止，不写入任何内容。请先[更新固件](firmware.md#安装或更新)。

## 开机时选择系统

开机时会显示系统列表 3 秒。用上下键选择，按回车。不按键就启动默认系统。

- 没有列表？在倒计时按 Esc，打开启动管理器，选 **Armbian (U-Boot)** 或 Windows。
- 修改默认系统：按 Esc，进入 RK3576 平台配置（RK3576 Platform Configuration），启动（Boot）。

Armbian 第一次启动时会要求设置密码和用户名。

**在 Armbian 里不要运行 `armbian-install`，也不要在 `armbian-config` 里选“安装/更新引导程序”（install/update bootloader）。** 它们会覆盖 UEFI 固件，固件菜单和 Windows 就都没有了。修复办法：进 [MaskROM 模式](use.md#maskrom-模式)，把[固件](firmware.md)重新写一次。

泰山派 3M 接着 DSI 屏：Armbian 第一次启动会自己重启一次，然后回到排在第一的系统。再选一次 Armbian 就行。[详见](no-start.md#7-armbian-又回到了-windows)。
