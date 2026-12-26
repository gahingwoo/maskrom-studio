# 安装 Armbian

[English](../armbian.md)

Armbian 是为你的开发板制作的 Linux，由应用下载并校验。

标有**预发布版**的映像更新，但经过的测试更少。泰山派 4M (TaishanPi 4M) 目前只有这种映像。Armbian 没有给它们签名，应用用 GitHub 的校验和核对。其他开发板的预发布版在高级模式里，排在普通映像后面。

## 装到 eMMC

适用于泰山派 3M (TaishanPi 3M)、CM5-IO、泰山派 1M (TaishanPi 1M) 和 4M，高级模式里还有 Orange Pi 5 Pro。会清除 eMMC。

1. 选择开发板，再选**安装 Linux（Armbian）**。
2. 选择桌面，或**不带桌面**。内核用推荐的那个，支持的硬件最多。
3. 泰山派 3M 和 CM5-IO：在 **Armbian 的启动方式**下保持**保留 UEFI 固件（推荐）**，以后还可以装 Windows。
4. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)。
5. 勾选方框，点**开始**，再点**清除并写入**。
6. 开发板重启进入 Armbian，要求设置密码和用户名。

保留 UEFI 固件时，不要在 Armbian 里运行 `armbian-install` 或更新引导程序，它们会覆盖固件。

另一个选项是**用 Armbian 自带的 U-Boot 替换固件**。泰山派 1M、4M 和 Orange Pi 5 Pro 总是这样。以后要装 Windows，请先重新写入 [UEFI 固件](firmware.md)。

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

## 使用本电脑上的映像文件

适用于已经下载好的映像，或自己编译的映像：`.img.xz`，或解压后的 `.img`。

1. 切换到**高级**模式，选择开发板，再选 **Armbian**。
2. 在 **Armbian 来自**下面选**本电脑上的文件**，然后把文件拖到页面上，或点**选择文件**。
3. 其余步骤同上。

有 Armbian 的 `.sha` 或 `.asc` 文件时，请放在同一个文件夹里：应用会用它核对映像，对不上就停止。都没有时，应用会说明无法核对来源。

| 页面的提示 | 怎么做 |
|---|---|
| 不是磁盘映像，或已损坏、不完整 | 重新下载映像 |
| 从文件名看是给另一块板用的 | 换成你这块板的映像。只有确定适用时才勾选 |
| 不能和 Windows 装在一起，或保留 UEFI 固件时不能启动 | 使用只有一个分区、带主线 U-Boot 的映像，或让 Armbian 替换全部内容 |

## 其他开发板：写到 SD 卡或 U 盘

高级模式，选 **Armbian**，再选**本电脑上的 SD 卡或 U 盘**。

| 开发板 | 什么时候从卡启动 |
|---|---|
| 泰山派 1M、泰山派 4M | eMMC 上没有引导程序时 |
| CM5-IO | 同上，或在 UEFI 固件里选 **Armbian (U-Boot)** |
| 泰山派 3M | 只有 eMMC 上有引导程序（例如 UEFI 固件）时 |
