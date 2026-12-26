# 刷入 update.img

[English](../factory.md)

`update.img` 是一个文件，包含 Rockchip 开发板的整个系统。用厂商的文件可以恢复出厂系统，也可以刷入你自己编译的。应用里有厂商下载页的链接。

## 写入 eMMC

适用于泰山派 3M、1M、4M (TaishanPi 3M, 1M, 4M) 和 CM5-IO，用 Linux 或 macOS 电脑。1M 和 4M 请先切换到高级模式。会清除整个 eMMC，包括 Windows、Armbian 和 UEFI 固件。

1. 选择开发板，再选**刷入 update.img**。
2. 点**选择 update.img**。页面显示芯片和分区。其他芯片的文件会被拒绝。
3. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)。
4. 勾选方框，点**开始**，再点**清除并写入**。
5. 开发板重启进入新系统。

只写某几个分区，见[分区](partitions.md)。

用 Windows 电脑时，请用瑞芯微的 RKDevTool。立创开发板的说明：[3M](https://wiki.lckfb.com/zh-hans/tspi-3-rk3576/img-download/finished-image.html)、[1M](https://wiki.lckfb.com/zh-hans/tspi-rk3566/img-download/img-download.html)、[4M](https://wiki.lckfb.com/zh-hans/tspi-4-rk3588/img-download/finished-image.html)。

## 从 SD 卡启动

适用于泰山派 1M、泰山派 4M (TaishanPi 4M) 和 CM5-IO，Linux、macOS 和 Windows 电脑都可以。会清除这张卡。不动 eMMC，也不需要 MaskROM 模式。

1. 把卡插到电脑上。
2. 选择开发板，再选**制作启动出厂系统的 SD 卡**。
3. 点**选择 update.img**。泰山派 1M 请用 Linux 映像，Android 不能从卡启动。页面会显示卡至少要多大。
4. 选择卡，勾选方框，点**开始**。
5. 如果电脑提示格式化这张卡，选“否”。
6. 把卡插到开发板上，上电。

只有开发板没有 eMMC，或 eMMC 上没有引导程序时，才会从卡启动。
