# 应用访问哪些网站，保存什么

[English](../network.md)

Maskrom Studio 不收集统计数据，也没有遥测。它只连接下面这些网站。

## 网站

| 网站 | 什么时候 | 用来做什么 |
|---|---|---|
| github.com | 启动时；每天检查一次应用更新；任务需要文件时 | 发布列表（一个文件，每小时更新）、固件、Windows 工具和驱动、应用更新。dl.armbian.com 上没有的 Armbian 映像。安装里包含时，还有 OpenSSH、Charsiu Desktop 和一个 USB 驱动 |
| api.github.com | 读不到上面那个文件或文件太旧时；检查应用更新时 | 逐个查询同样的发布列表，以及 Armbian 的预发布版 |
| raw.githubusercontent.com | 第一次通过 USB 写入；选择 Windows 时 | 瑞芯微的引导组件、驱动列表、开发板的 Wi-Fi 和蓝牙固件 |
| gitlab.com | 选择 Windows，并且开发板的设备需要时 | linux-firmware 项目的固件文件 |
| cdn.jsdelivr.net | 选择 Windows，但连不上 raw.githubusercontent.com 时 | 同样的 Wi-Fi 和蓝牙固件 |
| git.kernel.org | 选择 Windows，但连不上 gitlab.com 时 | 同样的 linux-firmware 文件 |
| github.armbian.com | 选择 Armbian 时 | Armbian 映像列表 |
| dl.armbian.com | 选择 Armbian 时 | 映像、校验和与签名 |
| cache.armbian.com | 选择 Armbian，但 dl.armbian.com 没有列表里的映像时 | 校验和与签名；映像从 github.com 下载 |
| dl.google.com | 选了 Chrome 时（推荐的 Windows 精简里包含） | Chrome 安装程序 |

github.com、dl.armbian.com 和 cache.armbian.com 会把下载转到自己的服务器或镜像。所有下载都使用 https，文件使用之前会核对校验和。

链接（从哪里获取 Windows、厂商页面、报告问题）在你的浏览器里打开。问题报告只有在你自己提交时才会发出。

打开 AI 助手后，它读到的内容会发给提供该助手的公司：[AI 助手](ai-assistant.md#助手会读到什么)。

## 版本：稳定版、预发布版、CI

**设置**的**更新**页有两个选项，一个管应用自己的更新，一个管要写入的固件和 WinPE。简单模式总是写入稳定版。

- **稳定版**：最新的正式版本。
- **预发布版**：最新的版本，包括预发布。
- **CI**：main 分支最近一次成功的构建。没有时使用预发布版，页面上会说明。

## 保存在你电脑上的内容

在应用的数据文件夹里（Linux `~/.config/Maskrom Studio`，Windows `%APPDATA%\Maskrom Studio`，macOS `~/Library/Application Support/Maskrom Studio`）：

- `settings.json`：设置。主题和语言保存在旁边。
- `nvdata-backups/`：升级固件之前保存的 UEFI 设置，以及其他 eMMC 写入之前复制的分区表和设置。
- `images/`：下载的固件、WinPE 和 Armbian 映像（没下载完的是 `.part`，之后继续下载）。每次使用前都会重新校验。
- `loaders/`：用 rkbin 生成的 MaskROM 引导组件。
- `ai/`：打开过 [AI 助手](ai-assistant.md)之后才有。它在这台电脑上把助手和应用连起来，不会打开网络端口。助手询问状态时，应用会检查 github.com 能不能连上。

**设置**的**下载文件**页里的**清除缓存**会删除 `images/` 和 `loaders/`。`nvdata-backups/` 里的副本会保留，除非你勾选它的方框。
