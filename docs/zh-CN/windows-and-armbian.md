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

在泰山派 3M 上，Armbian 占 24 GB。开始之前可以改 **Armbian 占用的 eMMC 空间**，之后不能改。在 MaskROM 模式下，Armbian 部分写入之后没有检查（[详见](use.md#写入之后检查什么)）。如果 Armbian 不能启动，请把两个系统再写一次。

### 使用自己的 Armbian 映像

在高级模式里，在 **Armbian 来自**下面选**本电脑上的文件**（[详见](armbian.md#使用本电脑上的映像文件)）。自己编译的映像要使用 Armbian 为你这块板提供的 U-Boot。装到泰山派 3M 时，还要求只有一个 ext4 分区和 GPT 分区表：编译时设置 `BOOTSIZE=0`、`UEFISIZE=0` 和 `IMAGE_PARTITION_TABLE=gpt`。应用会原样复制映像：你填写的用户名等设置只用于 Windows。

如果固件不能启动 Armbian，应用会停止，不写入任何内容。请先[更新固件](firmware.md#安装或更新)。

## 给已装好的 Windows 加装 Armbian

适用于泰山派 3M，高级模式，用 Linux 或 macOS 电脑。Windows 和里面的文件都保留。开发板需要 0.7.0 或更新的 UEFI 固件，并使用它的 USB 磁盘模式。

先在 Windows 里腾出空间：

1. 右键点击“开始”按钮，选**磁盘管理**。
2. 右键点击 C: 盘，选**压缩卷**，输入大小（MB，24576 就是 24 GB），点**压缩**。
3. 新空间保持“未分配”。它必须在所有分区的后面。
4. 按住 Shift 再选**关机**。

然后在应用里：

1. 选择开发板、**在 Windows 旁加装 Armbian** 和一种 Armbian。
2. 连接开发板并上电，在系统列表里选**把板子的存储连接到电脑（USB）**。没有列表？出现图标时按 F3。再选 eMMC，并允许电脑写入。
3. 点**连接并写入**，核对开发板屏幕上的数字。
4. 看清提示，勾选方框，点**开始**。

应用会先检查 eMMC。空间不够、有 BitLocker、Windows 处于休眠或需要检查磁盘、已经有 Armbian 时，都会停止，不写入任何内容。应用不会自己缩小 Windows 分区。原来的分区表会保存到你的电脑上，写入失败时会写回去。

## 开机时选择系统

开机时会显示系统列表 5 秒。用上下键选择，按回车。不按键就启动默认系统。

- 没有列表？在倒计时按 Esc，打开启动管理器，选 **Armbian (U-Boot)** 或 Windows。
- 修改默认系统：按 Esc，进入 RK3576 平台配置（RK3576 Platform Configuration），启动（Boot）。

Armbian 第一次启动时会要求设置密码和用户名。

**在 Armbian 里不要运行 `armbian-install`，也不要在 `armbian-config` 里选“安装/更新引导程序”（install/update bootloader）。** 它们会覆盖 UEFI 固件，固件菜单和 Windows 就都没有了。修复办法：进 [MaskROM 模式](use.md#maskrom-模式)，把[固件](firmware.md)重新写一次。

泰山派 3M 接着 DSI 屏：Armbian 第一次启动会自己重启一次，然后回到排在第一的系统。再选一次 Armbian 就行。[详见](no-start.md#7-armbian-又回到了-windows)。
