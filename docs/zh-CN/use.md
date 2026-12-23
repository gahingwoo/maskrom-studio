# 使用 Maskrom Studio

[English](../use.md)。安装应用本身见[安装](install.md)。

界面有英文和简体中文，默认跟随系统语言，顶部可以切换。**简单模式**（默认）四个步骤，全部用推荐设置：开发板、做什么、准备、确认。在 ROCK 4D 上，简单模式用一张 SD 卡把 Windows 11 装到板上的 NVMe 硬盘（不需要 USB 硬盘盒：电脑写卡，开发板从卡上启动 WinPE，显示找到的 NVMe 硬盘，输入 `ERASE` 后才清除并安装；SPI NOR 闪存不动；装完后 WinPE 让这张卡不再能启动，按提示取出卡）。Armbian 装到 SD 卡（和 Windows 一起时 Windows 装到 USB 硬盘盒里的 NVMe 硬盘，或单独装）。两种模式在每块板上能装的东西相同。**高级模式**多一些选择：固件的各种写法、磁盘布局、其他安装位置、SD 卡和 U 盘、发布类型、可选驱动（设置一步的“同时安装可选驱动”，记录在 `rk3576-drivers-VERSION.txt` 的 `optional=`）、WinPE 启动 U 盘。

## 任何模式都会拒绝

不是 ARM64 的映像、开发板跑不了的 Windows 版本（RK3576 开发板上是 24H2 及以后）、读不了的映像、空间不够的磁盘、接错的开发板、缺少 Windows 启动所需驱动的驱动包。

## 开始之前

- 装 Windows 需要一个 Windows 11 23H2 ARM64 ISO；TaishanPi 1M 和 4M 也可以用 24H2 及以后（见 [Windows 映像](#windows-映像)）。
- 开发板、一根接 MaskROM 口的 USB 线、USB 键盘和显示器。
- 开发板的 SD 卡槽和 USB 口保持空着：固件会先从它们启动，再轮到 eMMC。
- 通过 MaskROM 写入需要 Linux 或 macOS 电脑。Windows（x64）目前只支持 TaishanPi 3M：把 Windows 装到 eMMC，或写入“保留 UEFI 固件”的 Armbian（见[安装](install.md#windows)）。

各开发板进入 MaskROM 的方法（"准备"一步里也有）：

- **JLCLab (LCKFB) TaishanPi 3M：** 没有按键。断电，短接 `RK3576` 丝印下方的两个 `MSK` 焊盘，用标着 `OTG+DP` 的 USB-C 口连电脑，上电。已经装了 edk2-rk3576 的板子，也可以在启动倒计时按 F4。
- **ArmSoM CM5-IO：** 按住 MaskROM 键再上电；USB-C 口就是 MaskROM 口。
- **Radxa ROCK 4D：** 用 USB-A 对 USB-A 线，把上方的 USB 3.0 口接到电脑；按住 MaskROM 键再插电源。
- **JLCLab (LCKFB) TaishanPi 1M：** 没有按键。拔掉线，短接 micro HDMI 口下方的 `GND` 和 `MSK` 两个焊盘，再用 USB-C 口连电脑。板上还是出厂系统时，按住 REC 键再连电脑也可以；Armbian 的 U-Boot 没有这个模式。板上是 UEFI 固件时，可以不短接焊盘，在启动管理器中选“Reset to MaskROM”。
- **JLCLab (LCKFB) TaishanPi 4M：** 给板子通电，用标有 OTG 的 USB-C 口连电脑，按住 MSK 再按一下 RST，大约两秒后松开 MSK。

在 Linux 和 macOS 上，也可以用瑞芯微的 **Loader 模式**。板上是厂家的出厂系统时，开机时按住 REC，或在板子的终端里运行 `reboot loader`，就会进入这个模式。写入之前，应用会先向开发板查询芯片、存储和容量，和所选开发板不符就停止。任务需要 MaskROM 模式，或者板上的引导程序缺少需要的功能时，应用会自动让开发板切换过去；如果没有切换成功，请按上面的方法手动进入 MaskROM。UEFI 固件和 Armbian 没有 Loader 模式。

"准备"页有一行实时状态，检测到 MaskROM 或 Loader 模式的对应芯片时变绿：RK3576（2207:350e），TaishanPi 1M 的 RK3566（2207:350a），或 TaishanPi 4M 的 RK3588（2207:350b）。同一种芯片的开发板 USB ID 都相同，请自己核对是不是选中的那块板。

## 把 Windows 装到 eMMC

默认是全新安装：先清除 eMMC，先写入所选的 edk2-rk3576 固件（第 64 扇区的 SPL、第 16384 扇区的 FIT），再写新分区表和 Windows。开发板已保存的 UEFI 设置有效时保留，否则使用固件默认设置；安装自己的设置（默认系统）在此基础上设定。写入前先在这台电脑上保存分区表和设置的副本。

高级模式在 Windows 设置一步有两个开关：

- **先清除 eMMC（全新安装）：** 关闭后保留开发板上的固件。点开始后先通过 MaskROM 检查（第 64 扇区的引导程序、第 16384 扇区这块板的固件），没有就停下，什么都不写。
- **保留固件的 UEFI 设置：** 关闭后新固件使用默认设置。

1. **开发板。**
2. **做什么：** "安装 Windows"（高级模式：把 Windows 装到 eMMC）。
3. **Windows 映像：** 选择或拖入 ISO（或 install.wim / install.esd）。应用显示读到的内容并列出各个版本；默认专业版。
4. **Windows 设置：**
   - 首次启动："Windows 设置向导（OOBE）"，或"跳过设置向导，直接创建账户"，填用户名和密码（可选计算机名、语言、键盘、时区）。语言、键盘和时区从列表中选，可输入名称或代码搜索；时区默认是本机的，语言默认按本机区域（映像没有这个语言时用映像自己的）。
   - 自动登录（只在"跳过设置向导"时可选，默认关闭）：每次开机都自动登录，不只是第一次。
   - OpenSSH 服务器：默认开启；粘贴公钥可以免密码登录。
   - 驱动：自动安装。应用下载 woa-rockchip 发布页上的 Windows 驱动包（`rk3576-drivers-arm64.zip`），校验后按板子安装：每块 RK3576 板子都装存储、以太网、GPU、视频解码、NPU、音频等（TaishanPi 1M 没有视频解码、NPU、SPI 和 40-pin UART 驱动），TaishanPi 3M 另装触摸屏和蓝牙，CM5-IO 另装蓝牙（驱动包 0.6.1 起），CM5-IO 和 ROCK 4D 另装电源键，ROCK 4D 另装 EEPROM。Wi-Fi、蓝牙和 TaishanPi 4M 的 GPU 所需的固件文件会一起下载，开发板不必为此接网线。这次安装会缺少什么，在确认写入之前和结束时都会列出。
   - 驱动包版本（高级模式）：驱动包来自哪个 woa-rockchip 发布版（正式版、预发布版、带提交号和日期的 CI 构建），只列出带这块板驱动的版本。默认用 WinPE 所在的发布版。Windows 10 映像默认用最新的、驱动包含 Windows 10 驱动的发布版（从该发布版的 `drivers.tsv` 读出），因为 0.5.0 的驱动会让 Windows 10 第一次启动时蓝屏；选了不含 Windows 10 驱动的版本会显示警告。简单模式只显示这个选择，不能更改。安装日志和板子上的 `C:\ProgramData\Maskrom Studio\rk3576-drivers-VERSION.txt` 会记下用的发布版和驱动包。
   - 添加驱动文件夹（可选）：只用于驱动包里没有的驱动，选一个含 .inf、.cat、.sys 的文件夹。
   - 精简：推荐组合（见[精简 Windows](#精简-windows)）。
   - RK3576 工具（监视小组件、NPU 工具）：WinPE 发行版带有时默认安装。只用于 RK3576 开发板。
   - Charsiu Desktop：默认安装。TaishanPi 1M 不提供：RK3566 没有 NPU 驱动。
5. **确认：** 检查要清除的内容，勾选，让开发板进入 MaskROM，然后开始。
6. 应用读取开发板，显示 eMMC 容量和要删除的分区。点"清除并写入"。
7. 开发板重启，从 eMMC 启动 WinPE，安装 Windows（20 到 40 分钟），再重启进入 Windows。

开发板上安装失败时，WinPE 停下并显示日志；暂存分区保留，重启就再试一次。要放弃，重新写一次"UEFI 固件，完整映像"。

装好后：日志在 `C:\Windows\Logs\woa-stage.log`；开了 SSH 的话 `ssh <用户名>@<开发板地址>` 进入 cmd.exe（所有网络上都开放 22 端口，包括公用网络）；桌面显示"测试模式"，因为驱动是测试签名的。Windows 按 UTC 读取时钟，每次开机后校时。

**密码去了哪里。** 选"跳过设置向导"时，密码只写进应答文件，按 Windows 的方式编码（不是加密），设置完成后应答文件被删除。密码不会写进日志。选"自动登录"时，第一次登录后运行一次的任务把密码存为 Windows 自动登录读取的 LSA 机密（和 Sysinternals Autologon 一样），然后删除任务和它的那份密码。

## Windows 映像

可以安装：ARM64 版 Windows 10 2004 到 22H2（版本号 19041 到 19045）和 Windows 11 21H2、22H2、23H2（22000、22621、22631）。推荐 Windows 11 23H2。应用会显示读到的版本，例如“Windows 10 22H2 (19045)”。会被拒绝：不是 ARM64 的映像、版本号大于 22631 的（24H2 及以后需要 ARMv8.1 原子指令，RK3576 的核心没有）、预览版、更旧的版本、PC 用的 ISO（有 bootx64.efi 没有 bootaa64.efi）。TaishanPi 4M 接受 Windows 11 23H2 到 26H2（22631、26100、26200、26300），TaishanPi 1M 还接受 24H2 和 25H2。ISO 原地读取，不会复制。

Windows 10 和 NVMe：Windows 10 使用 RK3576 的 NVMe 驱动（rk3xnvme）；安装时会让 NVMe 硬盘不再使用 Microsoft 的 stornvme（它在 Windows 10 下用于 RK3576 会出错）。woa-rockchip 0.6.0 起，TaishanPi 3M 和 CM5-IO 上的 Wi-Fi 可以用。

TaishanPi 4M 和 NVMe：安装 Windows 之前先把 NVMe 硬盘从板子上拔下来；WinPE 用的是 Microsoft 的 NVMe 驱动，会让这块板卡死。4M 上的 Windows 只能装到 eMMC。

Microsoft 官网的 ARM64 ISO 只有当前版本（26H2），只有 TaishanPi 4M 能用。TaishanPi 1M 上，映像只能含一个版本：16 GB 的 eMMC 最多放得下约 4.7 GB。应用的 Windows 一步列出了 23H2 ARM64 的来源（下面还有这两个网站的 Windows 10 22H2 ARM64）：[NTriver](https://ntriver.org/download-windows-11)（推荐：可直接下载，在中国大陆也能用；批量许可专业版和 IoT 企业版介质）和 [UUP dump](https://uupdump.net/known.php?q=22631+arm64)，后者在你自己的电脑上从 Microsoft 更新服务器生成 ISO（[详细步骤](windows-image.md)）。你需要有效的许可证。

## 磁盘布局

默认 Windows 占满整个磁盘。高级模式下可以给 Windows 设定大小（至少 32 GB），其余建成数据分区（NTFS 或 exFAT），或在末尾留一部分给 Linux。写入前会显示布局。32 GB 的 eMMC（约 31 GB）只放得下 Windows。

eMMC 容量：CM5 模组和 TaishanPi 3M 有 32、64、128 GB 三种 eMMC，都可以安装（至少 28 GB）。无论多大，Windows 都占用 eMMC 的其余空间；在 Windows 电脑上生成的 Windows 会在第一次启动时扩展过去。

## 同一块 eMMC 上装 Windows 和 Armbian

TaishanPi 3M，高级模式，通过 MaskROM 把 Windows 装到 eMMC。在 Windows 设置一步勾选 **同时在 eMMC 上安装 Armbian**，选一个 Armbian 映像（不会预先选好），设定 Armbian 的空间（默认 24 GB；其余给 Windows，至少 32 GB）。

- 映像用 Armbian 的 SHA-256 和签名校验。只写入它的根分区，放在 eMMC 末尾；它的 U-Boot 放进固件在 32 MiB 处的槽位。UEFI 固件和设置保留。
- Armbian 通过 **"Armbian (U-Boot)"** 启动：用 Armbian 自己的 U-Boot、内核和设备树。启动哪个系统：见[下文](#启动哪个系统)。
- Armbian 第一次启动时和普通映像一样询问 root 密码、用户和时区。不要同时在开发板上插一张写有同一个 Armbian 映像的 SD 卡：两者的文件系统 UUID 相同。
- 不要在这块 eMMC 的 Armbian 里运行 `armbian-install` 或更新引导程序：会覆盖 UEFI 固件。
- CM5-IO 不支持（eMMC 太小）：CM5-IO 上 Armbian 写到 SD 卡，见下文。

## ROCK 4D：Windows 装到 NVMe，Armbian 写到 SD 卡

高级模式，把 Windows 装到 NVMe 硬盘（装在硬盘盒里接到电脑）。在 Windows 设置一步勾选 **同时把 Armbian 写到一张 SD 卡上**，选一个 Armbian 映像（厂商或 edge 内核）。最后一页选 NVMe 硬盘和 SD 卡；Armbian 占用整张卡。

- **需要新固件。** 只有用新版 U-Boot SPL（U-Boot v2026.10，单次启动请求放在 SD 卡上）构建的固件，ROCK 4D 才能从卡启动 Armbian。edk2-rk3576 0.5.0 及以后的版本带它。点开始后先通过 MaskROM 读取开发板上的 SPL，没有就停下，什么都不写。
- 启动方式：平时从 NVMe 硬盘启动 Windows。在启动管理器（倒计时期间按 Esc 或 F2）里选 **"Armbian (U-Boot)"**：固件在卡上写一个一次性的请求并重启，SPL 擦掉请求，从卡上加载 Armbian 的 U-Boot。下一次启动又回到 Windows。只有卡插着时才列出这一项。
- 等 Windows 装完再插卡。Windows 提示格式化这张卡时选否。
- 在 Armbian 里不要运行 `armbian-install`，也不要用 `armbian-config` 的引导程序更新：它们可能覆盖 SPI NOR 闪存上的固件。

## CM5-IO：Windows 装到 eMMC 或 NVMe，Armbian 写到 SD 卡

高级模式。Windows 选装到 eMMC（通过 MaskROM）或 NVMe 硬盘。在 Windows 设置一步勾选 **同时把 Armbian 写到一张 SD 卡上**，选一个 Armbian 映像。最后一页选 SD 卡（Windows 装到 NVMe 时也选 NVMe 硬盘）；Armbian 占用整张卡。选 eMMC 时，一次任务里先检查开发板，再把 Windows 暂存到 eMMC，最后写卡。

- **需要 edk2-rk3576 0.5.0 或更新的固件。** Windows 装到 eMMC 时，全新安装会写入所选固件，并先检查它的 SPL 是否带 Armbian 单次启动。关闭"先清除 eMMC"或 Windows 装到 NVMe 时保留开发板上的固件：点开始后先通过 MaskROM 读取它，没有固件或没有 Armbian 单次启动就停下，什么都不写。这时请先写入 UEFI 固件。
- 启动方式：平时启动 Windows。重启，倒计时期间按 Esc 或 F2，打开 Boot Manager（启动管理器），选 **"Armbian (U-Boot)"**：固件在 eMMC 上写一个一次性的请求并重启，SPL 擦掉请求，从卡上加载 Armbian 的 U-Boot。下一次启动又回到 Windows。只有卡插着时才列出这一项。
- 等 Windows 装完再插卡。Windows 提示格式化这张卡时选否。
- 在 Armbian 里不要运行 `armbian-install`，也不要用 `armbian-config` 的引导程序更新：它们可能覆盖 eMMC 上的固件。

## 启动哪个系统

Windows 旁边再装 Armbian 时（上面三种都是），Windows 设置一步会问 **默认启动** 哪个系统（不会预先选好），以及开机时固件列出系统的秒数（3；0 为不显示列表）。

- 两项都在 MaskROM 那一步写入板子的 UEFI 设置（eMMC，或 ROCK 4D 的 SPI NOR 闪存），写之前先把板子的设置备份到这台电脑。确认页会显示要设置的内容。
- 需要板子上是 edk2-rk3576 0.6.0 或更新的固件。固件较旧时什么都不设置，板子启动 Windows，运行结果里会说明。
- 默认系统选 Armbian 时，Windows 安装完成之前每次开机仍然进 Windows。
- 开机时：上下键和 Enter 只启动这一次，Esc 打开设置。以后在设置里修改默认系统：RK3576 Platform Configuration > Boot。

## Windows 第一次进桌面：自检

第一次登录一分半钟后，Windows 检查：设备管理器没有警告、GPU 用 WDDM 2.0 且频率不低于 594 MHz（驱动报告频率时）、有声音输出、有网卡、驱动所需的固件文件齐全、安装时有没有缺少什么、向系统盘（你的 TEMP 文件夹）写入 64 MiB 再读回核对。按设计没有 Windows 驱动的部件（EC20 模块的接口、Wi-Fi 芯片的附加 SDIO 功能）列在报告的 "Known, no action needed" 部分，不算问题。

全部通过时不弹窗，报告保存在 `%LOCALAPPDATA%\Maskrom Studio\RK3576-selftest.txt`。有需要检查的地方时，弹出一个简短的提示并可以打开预先填好的 GitHub 问题报告（不含用户名、计算机名和序列号；只有你自己提交才会发送），完整报告保存在桌面的 `RK3576-selftest.txt`。RK3576 工具文件夹里的"自检"快捷方式会重新运行并总是显示报告。通过 SSH 运行：`powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-selftest.ps1 -Console`，打印报告，最后一行是 PASS 或 FAIL。

## 桌面上的"RK3576 工具"文件夹

每次安装都会在所有账户的桌面上放一个 **RK3576 工具** 文件夹（英文 Windows 上叫 **RK3576 Tools**；TaishanPi 1M 上叫 **RK3566 工具**）。里面只有快捷方式，删掉它不影响任何东西。只有对应的程序装了，才会有那个快捷方式。

- **自检**：重新运行自检并显示报告。
- **RK3576 监视器**：监视器小组件（装了 RK3576 工具时）。
- **驱动安装与更新**：如何安装或更新驱动。
- **收集诊断信息**：在桌面写入 `RK3576-diag-<日期>-<时间>.txt`（网络、设备、驱动、GPU、温度、SSH、启动设置、首次启动日志），不做任何修改。文件里有开发板的地址，发出去之前请先检查。
- **修复 SSH**（开了 SSH 时）：注册并启动 OpenSSH 服务器，在所有网络上开放 22 端口。
- **使用说明**：本页。

收集诊断信息和修复 SSH 会请求管理员权限。要找回这个文件夹，以管理员身份运行：
`powershell -ExecutionPolicy Bypass -File C:\Windows\Setup\Scripts\woa-desktop-tools.ps1`

## 精简 Windows

推荐组合（默认开启；简单模式一个开关，高级模式逐项列出）：删除后台应用、OneDrive 自动设置、Copilot 和小组件，关闭推荐应用、Edge 后台运行和 SysMain，延迟启动搜索索引，诊断数据设为"必需"，恢复经典右键菜单，不让 Windows 更新安装驱动，安装 Chrome arm64 作为默认浏览器。Edge 保留：它是有硬件视频解码的浏览器。删除 Edge 和删除应用商店是可选项，默认不选。不会动 Windows 更新本身、激活、驱动和 WebView2。每一项做了什么、怎么撤销：见[设计文档的"Trimming Windows"](../dev/design.md#trimming-windows)（英文）。

## 让 Edge、Chrome 和 WebView2 用上 GPU

在当前的 GPU 驱动上，它们不需要任何开关就用 GPU 渲染。旧版 RK3576 工具包把 `--disable-direct-composition` 加到了它们的快捷方式上，并用一个计划任务一直保持；这个开关从来没有起作用。每次安装都会在首次启动时把它去掉。

如果板子上已经有这个开关，安装当前的 RK3576 工具（`install.cmd`）也会把它去掉。详情见 [woa-rockchip 的 BROWSER-GPU.zh-CN.md](https://github.com/gahingwoo/woa-rockchip/blob/main/tools/rk3576-tools/BROWSER-GPU.zh-CN.md)。

## 其他位置：SD 卡或 NVMe 硬盘

Windows 也可以装到电脑读卡器里的 SD 卡，或 USB 硬盘盒里的 NVMe 硬盘，写好后装到开发板上（只限有这个位置的开发板，见 README 的表）。开发板第一次从它启动时自己安装 Windows。在 Windows 电脑上，应用也可以直接用 DISM 生成装好的 Windows（需要管理员权限），但不能写到 eMMC，那需要 MaskROM。Windows 本身不能装到 U 盘。

## UEFI 固件

简单模式选 **安装或更新启动固件**（TaishanPi 3M、CM5-IO、ROCK 4D）。应用先读开发板：

- 已有这个固件：更新它，分区、系统、文件和设置都保留。
- 没有（新板子、出厂系统、Armbian、空的 eMMC）：显示读到的内容，并提供全新安装。这会清除 eMMC（ROCK 4D 上是 SPI 闪存），所以要先勾选确认。取消则开发板保持原样。
- 是别的板子的固件：会写出是哪块板。确认接对了板子再继续。
- 读不出来：停下，不写入任何内容。

TaishanPi 1M 和 4M 在两种模式里都把“完整映像”和“保留”列为两个选项。高级模式里这些是分开的：

- **完整映像：** 用于新板子或让 eMMC 重来。替换分区表、已安装的全部内容和 UEFI 设置。
- **保留分区：** 只写固件，分区和设置保留。
- **升级并保留 Windows**（TaishanPi 3M、CM5-IO）：通过 MaskROM 读出已安装的版本，和新版本一起显示，把 UEFI 设置保存到电脑，写入新固件时把设置放回去，从不写分区表，写入的内容全部读回比较。"重置设置"则按映像原样写入。
- **Radxa ROCK 4D**（固件在 16 MiB 的 SPI NOR 上）："UEFI 固件"重写整个闪存，设置会重置。"UEFI 固件，保留设置"不动闪存末尾的设置（扇区见下表）；闪存上还没有 edk2-rk3576 固件时会拒绝。两者都明确选中 SPI NOR，引导组件报告的是别的存储（UFS 模块）时就停下，先把整个闪存复制到电脑，写入的内容全部读回比较。硬盘从不写入。
- **JLCLab (LCKFB) TaishanPi 1M**（RK3566，两种模式都有）：用最新 [quartz64_uefi](https://github.com/gahingwoo/quartz64_uefi/releases) 发布中的 `TAISHANPI-1M_EFI.img.gz`，不是 edk2-rk3576，所以没有设置编辑和升级。"完整映像"从扇区 0 写入全部 16 MiB。"保留分区"只写其中的 `loader` 和 `uboot` 两个分区，不动其中已保存的 UEFI 设置；eMMC 的分区表里没有这两个分区（位置和映像一致）时会拒绝。eMMC 上只能有这个固件或 Armbian 自带的 U-Boot 之一：两者都从第 64 扇区开始。
- **JLCLab (LCKFB) TaishanPi 4M**（RK3588，两种模式都有）：用最新 [edk2-rk3588](https://github.com/gahingwoo/edk2-rk3588/releases) 发布中的 `tspi-4m_UEFI_Release_<版本>.img`（预发布也算，第一个是 v1.1-tspi4m.1）。没有这样的发布时，这两项和 4M 上的 Windows 都不能选。"整个映像"从扇区 0 写入，替换分区表。"保留分区表"只写分区表之后的部分，已装的系统保留；eMMC 第 2048 扇区没有固件的 `uboot` 分区时会拒绝。两者都不写映像之后的已保存 UEFI 设置（扇区见下表）。

每个固件选项写入的范围（来自 `src/woa/boards.ts`）：

<!-- generated:firmware-writes -->

| 开发板 | 选项 | 写入 |
|---|---|---|
| JLCLab (LCKFB) TaishanPi 3M | UEFI 固件，整个映像 | 整个映像，从扇区 0 开始 |
| JLCLab (LCKFB) TaishanPi 3M | UEFI 固件，保留分区 | 扇区 64 到 43647 |
| ArmSoM CM5-IO | UEFI 固件，整个映像 | 整个映像，从扇区 0 开始 |
| ArmSoM CM5-IO | UEFI 固件，保留分区 | 扇区 64 到 43647 |
| Radxa ROCK 4D | UEFI 固件 | 整个映像，从扇区 0 开始 |
| Radxa ROCK 4D | UEFI 固件，保留设置 | 扇区 0 到 32255 |
| JLCLab (LCKFB) TaishanPi 1M | UEFI 固件，整个映像 | 整个映像，从扇区 0 开始 |
| JLCLab (LCKFB) TaishanPi 1M | UEFI 固件，保留分区 | 扇区 64 到 30719，不写已保存的设置（扇区 26368 到 26623） |
| JLCLab (LCKFB) TaishanPi 4M | UEFI 固件，整个映像 | 整个映像，从扇区 0 开始 |
| JLCLab (LCKFB) TaishanPi 4M | UEFI 固件，保留分区表 | 扇区 34 到映像末尾；已保存的设置（扇区 15872 到 16255）在映像之后，不写入 |

<!-- /generated -->

简单模式始终写稳定版；高级模式按"设置"里的发布类型。

## UEFI 设置

高级模式，**查看和修改 UEFI 设置**。应用通过 MaskROM 读取开发板上保存的固件设置，
按固件菜单的页面分组列出每个选项：开发板上的值、默认值，以及设新值的控件。改好后按
**检查改动**，核对列表，再按**写入开发板**。开发板下次启动时使用新值。

- **全部恢复默认值**：删除列表涉及的已保存设置，固件改用默认值，启动项保留。
- **写回保存的副本**：写回之前备份里的 `nvdata-*.bin`（或完整的 `spi-nor-before.bin`）。
- 每次写入前都会重新读取设置区、在备份文件夹保存一份副本，写入后读回比较。
- 选项列表来自固件发布版（FEATURES.json）。0.4.1 及更早的版本没有，无法修改。
  保存的大小与列表不符的选项只显示、不修改。
- **启动顺序**列出固件依次尝试的启动项。用箭头按钮调整，或按 **Windows 排在最前**。
  只写入顺序，不添加、不删除启动项。灰色的启动项已停用或不在启动菜单中显示。
  没有选项列表的发布版也能改启动顺序。

写固件和升级固件时也可以一起设定：在升级步骤或检查页面展开**随固件一起设定 UEFI 设置**。

## 分区

高级模式的“Rockchip 工具”里的**分区**。开发板要处于 MaskROM 模式。应用读取分区表，列出每个分区的起始扇区、大小和内容。选择一个分区，或选**一段扇区**（填起始扇区和数量，例如 `8192` 或 `0x2000`），然后：

- **备份：** 保存到你指定的文件，SHA-256 写在旁边的 `文件名.sha256`。
- **写入文件：** 未压缩的映像。Android sparse 映像会在写入时展开。旁边有 `.sha256` 文件时先核对。文件比目标位置大会被拒绝。
- **清除：** 用零填满，可以全部清除，也可以只清除开头 16 MiB。

每次写入前，应用会再次核对开发板与页面显示的是否一致，列出会被替换的内容，并可以先保存一份。引导程序、UEFI 固件和 UEFI 设置会逐项列出，要逐项勾选。写入后读回并比较。

多数开发板通过 USB 只能读取开头 32 MiB，页面会显示能读到哪里。后面的分区可以写入，但不能备份，也不能读回比较。

**分区表：** 可以保存为 GPT 或 `parameter.txt`，也可以把这两种文件导入同样大小或不同大小的开发板。导入只修改分区表，不移动数据。`parameter.txt` 必须有 `TYPE: GPT` 一行。ROCK 4D 的 SPI NOR 闪存分区表属于固件，不能替换。

两次操作之间开发板一直运行引导组件，点**重启开发板**结束。

## 回到 Linux 或出厂系统

### 保留 UEFI 固件，只装 Armbian

TaishanPi 3M 和 CM5-IO，两种模式，把 Armbian 写到 eMMC：在 **Armbian 的启动方式** 里选 **保留 UEFI 固件**（固件版本支持时默认就是它）。

![Armbian 的启动方式：保留 UEFI 固件，或用 Armbian 自带的 U-Boot](../imgs/armbian-boot-zh-CN.png)

- 固件留在 eMMC 开头（或者先写入固件：“先清除 eMMC”，简单模式总是这样）。Armbian 的根分区占满 eMMC 剩下的空间，它的 U-Boot 放进固件在 32 MiB 处的槽位。Windows 和其他分区都会删除。
- UEFI 设置里的默认系统设为 Armbian，固件倒计时结束后自动启动 Armbian。倒计时期间按 Esc 进入固件（设置、启动菜单、F4 进 MaskROM），以后不用短接 MaskROM 焊盘也能再装 Windows。
- 写入前会检查固件的 SPL（开发板上的，或者这次要写入的）是否支持 Armbian 单次启动，以及能否把 Armbian 设为默认；任何一项不满足就什么都不写。
- 不要在这个 Armbian 里运行 `armbian-install` 或更新引导程序：那会覆盖 UEFI 固件。

### ROCK 4D：Armbian 写到 SD 卡，保留固件

ROCK 4D 没有 eMMC，Armbian 写到插在这台电脑上的 SD 卡（两种模式都可以）。在 **Armbian 的启动方式** 里：

- **保留 UEFI 固件**（推荐）：先通过 MaskROM 检查 SPI NOR 闪存上的固件是否支持 Armbian 单次启动，并把 Armbian 设为它的默认系统（之前先在这台电脑上保存一份闪存副本）。然后把 Armbian 的整个映像写到卡上。插卡开机，固件倒计时结束后启动 Armbian。不支持单次启动或没有这个设置，就什么都不写。NVMe 硬盘上的 Windows 还在，但不再默认启动：可以在启动菜单里启动它（按 Esc），或者在固件的 Boot Settings 里把它重新设为默认系统。
- **只写 Armbian 卡**：不动开发板。固件仍然先启动；在它的启动菜单里选 **“Armbian (U-Boot)”** 启动一次 Armbian。只要固件还在 SPI NOR 闪存上，卡上 Armbian 自带的 U-Boot 就不会运行。
- 在 Armbian 里不要运行 `armbian-install`，也不要用 `armbian-config` 更新引导程序：它们可能覆盖 SPI NOR 闪存上的固件。

### Armbian 自带的 U-Boot，或出厂系统

两者都会替换 eMMC 上的全部内容，包括 Windows 和固件。

- **Armbian**（启动方式选 **用 Armbian 自带的 U-Boot 替换固件**）：Armbian 为 TaishanPi 3M 或 CM5-IO 发布的任意映像（Debian 或 Ubuntu，厂商或 edge 内核，带或不带桌面），用 SHA-256 和 Armbian 的 OpenPGP 签名校验。也可以写到 SD 卡或 U 盘。CM5-IO 只有在 eMMC 上没有引导程序时才从这样的卡启动；TaishanPi 3M 自己从不从 SD 卡启动。
- **出厂映像**（两种模式）：开发板厂商的 `update.img`。应用拒绝其他芯片的包，按 RKDevTool"升级固件"的方式写入。支持 TaishanPi 3M 和 CM5-IO；其他板子，或者不想动 eMMC 时，用 [SD 卡](#把出厂系统写到-sd-卡)。
- **TaishanPi 1M 上的 Windows**（两种模式）：先写"UEFI 固件，整个映像"，Windows 装在它后面，固件和设置都保留。这颗芯片能用 24H2 和 25H2。24H2 之前的版本，USB 2.0 接口需要 worproject 的 usbehci_nointerlocked（修改过的微软驱动）：勾选时安装过程中从 worproject 下载。
- **TaishanPi 4M 上的 Windows**（两种模式）：需要带 4M 固件的 edk2-rk3588 发布。先写"UEFI 固件，整个映像"，Windows 装在它的 `uboot` 分区后面。需要 Windows 11 23H2 或更新版本（24H2、25H2、26H2 也可以）；Windows 10 和更早的 Windows 11 会被拒绝。需要驱动包里列出 4M 的 woa-rockchip 版本（0.8.0 或更新）。
- **TaishanPi 1M**（RK3566，两种模式）：Armbian 为 `lckfb-taishanpi` 发布的映像连同它自带的 U-Boot 写满整个 eMMC，替换出厂系统或 UEFI 固件；eMMC 末尾旧的备份 GPT 会被清除。高级模式也可以写到 SD 卡：只有 eMMC 上没有引导程序或者没有 eMMC 时，这块板才从卡启动。
- **TaishanPi 4M**（RK3588，两种模式）：同上，用 Armbian 的 `lckfb-taishanpi-4m` 映像（vendor 内核）。它的映像在 Armbian 的[社区预发布版](https://github.com/armbian/community/releases)里，但应用读取的映像列表还没有收录，收录之前页面会说明。

### 把出厂系统写到 SD 卡

TaishanPi 1M、TaishanPi 4M 和 CM5-IO，两种模式，Linux、macOS、Windows 都可以：制作一张启动厂商系统的卡。不动 eMMC，也不需要进入 MaskROM 模式。

1. 从厂商处下载这块板的完整 `update.img`，把 SD 卡插进读卡器。TaishanPi 1M 请选 Linux 映像：它的 Android 不能从卡启动。
2. 选择“把出厂系统写到 SD 卡”，再选 `update.img`。页面会显示芯片、分区和最小的卡容量。
3. 选择 SD 卡。卡会被清空、写入并读回校验。
4. 把卡插到板子上，通电。

这些板子都先试 eMMC：只有没有 eMMC，或者 eMMC 上没有引导程序时才从卡启动。TaishanPi 3M 自己不会从这种卡启动。

## 在开发板上直接运行

在开发板上从 SD 卡或 U 盘启动 Linux，安装 arm64 的 AppImage 或 .deb 后运行应用。第一页显示"本机就是开发板"；选"直接写入本机"。写入时要求管理员密码，写完全部读回比较。装 Windows 的话，写完关机，拔掉 SD 卡或 U 盘再开机，开发板从 eMMC 启动 WinPE。当前系统在 eMMC 上时，应用拒绝写 eMMC。ROCK 4D 的 SPI NOR 需要内核把它显示为 `/dev/mtd0`，否则应用会指向 MaskROM。

## 每次写入前的备份

在会替换 eMMC 开头部分的写入之前，应用把分区表和固件的 UEFI 设置（如果有）保存到数据文件夹下的 `nvdata-backups/<开发板>-before-write-<时间>/`，附带记录 SHA-256 的 `backup.txt`。确认页和结果页会显示这个文件夹。存不下来就不写入。应用里暂时还不能把备份写回去。

## 已知问题

**打开 .txt 文件时提示 "Package failed updates, dependency or conflict validation."** 出现在此修复之前、用 22621 ARM64 介质安装的开发板上：映像里的记事本应用只有 x64 版，它需要的 x64 框架（Microsoft.UI.Xaml.2.7）不在映像里，所以重新注册这个应用没有用。可以从应用商店安装最新的记事本（arm64）：

```powershell
Start-Process 'ms-windows-store://pdp/?ProductId=9MSMLRH6LZF3'
```

或者不联网，删掉这个坏掉的应用，让 .txt 用经典的 notepad.exe 打开（以管理员身份运行 PowerShell）：

```powershell
Get-AppxPackage -AllUsers Microsoft.WindowsNotepad | Remove-AppxPackage -AllUsers; Get-AppxProvisionedPackage -Online | Where-Object DisplayName -eq Microsoft.WindowsNotepad | Remove-AppxProvisionedPackage -Online
```

新安装的系统会自动做第二种处理。

**SSH 的 22 端口连不上。** 出现在此修复之前安装、第一个网络被识别为公用网络的开发板上：防火墙规则只放行了域和专用网络。运行新安装的 RK3576 工具文件夹里的"修复 SSH"，或者（以管理员身份运行 PowerShell）：

```powershell
Set-NetFirewallRule -DisplayName 'OpenSSH Server (sshd)' -Profile Any
```

## 出错时

任何失败都不会让你从头再来。结果页提供**重试**（同样的任务和选择；重新寻找开发板，下载好的或下到一半的文件从缓存取）、**返回步骤**、**报告问题**（GitHub issue，带版本、系统、失败的步骤和日志的最后几行；主目录、用户名、地址和序列号会被去掉）和**保存完整日志**。成功之后也可以**保存完整日志**。开发板从 USB 上掉了时，页面显示"开发板已断开"，并再次给出 MaskROM 步骤。

找不到开发板时，检查：是否真的进了 MaskROM 或 Loader 模式（屏幕有画面就说明正常启动了）、数据线和接口、Linux 上的 udev 规则、是否只连了一个 Rockchip 设备。
