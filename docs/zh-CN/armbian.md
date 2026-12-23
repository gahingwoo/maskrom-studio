# 安装 Armbian

[English](../armbian.md)

Armbian 是为你的开发板制作的 Linux，由应用下载并校验。TaishanPi 4M 要等 Armbian 列出它的映像后才能用，页面会说明。

## 装到 eMMC

适用于 TaishanPi 3M、CM5-IO、TaishanPi 1M 和 4M。会清除 eMMC。

1. 选择开发板，再选**安装 Linux（Armbian）**。
2. 选择桌面，或**不带桌面**。内核用推荐的那个，支持的硬件最多。
3. TaishanPi 3M 和 CM5-IO：在 **Armbian 的启动方式**下保持**保留 UEFI 固件（推荐）**，以后还可以装 Windows。
4. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)。
5. 勾选方框，点**开始**，再点**清除并写入**。
6. 开发板重启进入 Armbian，要求设置密码和用户名。

保留 UEFI 固件时，不要在 Armbian 里运行 `armbian-install` 或更新引导程序，它们会覆盖固件。

另一个选项是**用 Armbian 自带的 U-Boot 替换固件**。TaishanPi 1M 和 4M 总是这样。以后要装 Windows，请先重新写入 [UEFI 固件](firmware.md)。

## ROCK 4D：装到 SD 卡

会清除这张卡。NVMe 硬盘上的 Windows 保留。

1. 把卡插到电脑上。
2. 选择 ROCK 4D，再选**安装 Linux（Armbian）**和桌面。
3. 在 **Armbian 的启动方式**下选择：
   - **保留 UEFI 固件（推荐）**：开发板自动启动 Armbian。这时要让开发板进入 [MaskROM 模式](use.md#maskrom-模式)。
   - **只写 Armbian 卡**：现在不需要连接开发板。每次要在启动菜单里选 **Armbian (U-Boot)**。
4. 选择卡，勾选方框，点**开始**。
5. 把卡插到开发板上，上电。

不要在这个 Armbian 里运行 `armbian-install` 或更新引导程序。

## 其他开发板：写到 SD 卡或 U 盘

高级模式，选 **Armbian**，再选**本电脑上的 SD 卡或 U 盘**。

| 开发板 | 什么时候从卡启动 |
|---|---|
| TaishanPi 1M、TaishanPi 4M | eMMC 上没有引导程序时 |
| CM5-IO | 同上，或在 UEFI 固件里选 **Armbian (U-Boot)** |
| TaishanPi 3M | 只有 eMMC 上有引导程序（例如 UEFI 固件）时 |
