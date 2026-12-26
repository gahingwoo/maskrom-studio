# 安装 Windows

[English](../windows.md)。先看[需要准备什么](use.md#需要准备)。

| 开发板 | Windows 装到 |
|---|---|
| 泰山派 3M (TaishanPi 3M)、泰山派 1M (TaishanPi 1M)、泰山派 4M (TaishanPi 4M)、Orange Pi 5 Pro（高级模式） | eMMC |
| CM5-IO | eMMC，或 NVMe 硬盘 |
| ROCK 4D | NVMe 硬盘 |

泰山派 3M、CM5-IO 和 ROCK 4D 也可以从 SD 卡启动 Windows。

## 开始之前

给开发板接上：

- 屏幕、USB 键盘和鼠标。
- 网线，从开发板的网口接到路由器。这样 Windows 第一次启动时就能下载 Wi-Fi 和蓝牙的文件。
- 连电脑的 USB 数据线，插这个口：泰山派 3M 的 `OTG+DP`（不是 `PWR`），泰山派 4M 的 `OTG`，泰山派 1M 和 CM5-IO 的 USB-C 口，ROCK 4D 上面的 USB 3.0 口（用两头都是 USB-A 的线）。

连电脑的线不是网线：它只用来写入开发板。

[哪些是正常的，每一步要多久](no-start.md#1-哪些是正常的各要多久)。

## 获取 Windows 映像

需要一个 ARM64 的 ISO 和有效的 Windows 许可证。**Windows 11 23H2** 每块板都能用。应用在**从哪里获取 ARM64 版 Windows** 下列出了来源。最快的是 [NTriver](https://ntriver.org/download-windows-11)，也可以[自己生成 ISO](windows-image.md)。

- 泰山派 1M：映像里只能有一个版本，最大约 4.7 GB。
- [每块板能用哪些版本](troubleshooting.md#用哪个-windows-映像)。

## 装到 eMMC

会清除 eMMC。

1. 只限泰山派 1M、4M 和 Orange Pi 5 Pro：先写入 **UEFI 固件，完整映像**（[步骤](firmware.md)）。泰山派 4M：先拔掉板上的 NVMe 硬盘。
2. 选择开发板，再选**安装 Windows**。
3. 点**选择 Windows 文件**，选择 ISO。页面显示“可以安装”。泰山派 1M：如果有**从 worproject 下载并安装**，保持勾选，USB 2.0 接口需要这个驱动。
4. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)，那一行提示会变绿。
5. 勾选方框，点**开始**，再点**清除并写入**。
6. 写完后开发板重启，自动安装 Windows，需要 20 到 40 分钟。不要断电。
7. Windows 会询问语言和账户，不联网也能完成。

如果安装在板上停住，屏幕会显示原因。重启开发板会再试一次。

确认之前，页面会列出哪些设备没有驱动。

## ROCK 4D：装到板上的 NVMe 硬盘

会清除 SD 卡和 NVMe 硬盘。卡至少 16 GB。板上的 UEFI 固件要 0.5.0 或更新（[更新固件](firmware.md#安装或更新)）。

1. 把 SD 卡插到电脑上。
2. 选择 ROCK 4D、**安装 Windows** 和 ISO。
3. 在“准备”页选择这张卡。在最后一页勾选方框，点**开始**。
4. 把卡插到开发板上，接好 NVMe 硬盘和键盘，上电。
5. 屏幕显示 NVMe 硬盘。输入 `ERASE`，按回车。
6. 屏幕提示时取出卡，Windows 随后启动。

如果启动了别的系统：在倒计时按 Esc，打开启动管理器，选择 SD 卡。

## 写到电脑上的卡或硬盘

高级模式。可以写 SD 卡（泰山派 3M、CM5-IO、ROCK 4D），或 USB 硬盘盒里的 NVMe 硬盘（CM5-IO、ROCK 4D）。板上要有 UEFI 固件。

1. 选择开发板，再选 **Windows**。在 **Windows 装到哪里**下选择卡或硬盘。
2. 按页面操作，按名称选择卡或硬盘，然后开始。
3. 装到开发板上，上电。开发板会安装 Windows。

在 Windows 电脑上可以选**在本电脑上装好（用本机的 DISM）**，开发板上电后直接进入 Windows。

## TaishanPi 4M 上的 NVMe 硬盘

Windows 装在 eMMC 上，NVMe 硬盘可以放文件。

需要带 `rk3xnvme11` 的[驱动包](https://github.com/gahingwoo/woa-rockchip/releases)。0.8.1 及更早的版本没有它：这时不要插硬盘，否则 Windows 启动时会卡死。

1. 不插硬盘，先安装 Windows。
2. Windows 装好后关机，拔掉电源。
3. 装上硬盘，再上电。

## Windows 的选项

**精简 Windows（推荐）**默认打开：删除后台应用、Copilot 和小组件，并安装 Chrome。Windows 更新照常工作。[完整列表和恢复方法](../dev/design.md#trimming-windows)（英文）。

高级模式还有：

- **跳过设置向导，直接创建账户**：填好用户名和密码，Windows 不再询问。可以加上**自动登录**。
- **OpenSSH 服务器**：默认打开。用 `ssh <用户名>@<开发板地址>` 登录。
- **磁盘布局**：给 Windows 32 GB 或更多，其余放数据或留给 Linux。
- **先清除 eMMC**：关闭后保留板上的固件。
- **驱动包版本**、**同时安装可选驱动**、**添加驱动文件夹**。
- **WinPE 启动 U 盘**：不用本应用安装 Windows。

## 装好之后

- 桌面显示“测试模式”是正常的，不要关闭测试签名。
- Windows 会自检一次，有问题时才会提示。
- 桌面上的 **Rockchip 工具**可以更新驱动和固件、查看温度、运行自检，还有**修复 Wi-Fi** 和**修复 SSH**。如果安装时没选它，桌面上会有一个同名文件夹，里面是自检和修复。
- 泰山派 3M：Windows 启动之后不要按 RECOVERY 键。它在 Windows 里是电源键，旧固件下短按就会关机。[详见](no-start.md#4-板子自己关机了)。

## 更新驱动

用桌面上的 **Rockchip 工具**：打开**更新**页，点**全部更新**，然后重启。手动更新：

1. 插上网线。在开发板上从[最新版本](https://github.com/gahingwoo/woa-rockchip/releases/latest)下载驱动包 `rockchip-drivers-arm64-版本号.zip`，并解压。
2. 在解压出的文件夹里，以管理员身份打开命令提示符，运行下面的命令。把 `tspi3m` 换成你的开发板（`cm5io`、`rock4d`、`tspi1m`、`tspi3m`、`tspi4m`）：

   ```
   install.cmd /online tspi3m
   shutdown /r /t 0
   ```

驱动的更多说明：[woa-rockchip](https://github.com/gahingwoo/woa-rockchip#readme)。
