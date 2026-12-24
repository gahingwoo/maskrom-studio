# 安装 Maskrom Studio

[English](../install.md)

在 [Releases](https://github.com/gahingwoo/maskrom-studio/releases/latest) 页面下载适合你电脑的安装包。第一次写入需要联网。

安装包没有付费签名，所以系统第一次会提示。

## Windows

1. 运行 `maskrom-studio-<版本>-windows-x64-setup.exe`。
2. 出现“Windows 已保护你的电脑”时，点**更多信息**，再点**仍要运行**。
3. 要通过 USB 写入开发板，还需要安装瑞芯微的驱动：下载 [DriverAssistant](https://dl.radxa.com/tools/windows/DriverAssitant_v5.0.zip)（由 Radxa 提供下载），解压后运行 `DriverInstall.exe`。
4. 使用应用之前，先关闭 RKDevTool。

### Windows 上能用什么

- 写电脑上的 SD 卡、U 盘和 NVMe 硬盘：可以。
- 通过 USB 写泰山派 3M (TaishanPi 3M)（x64 版 Windows）：把 Windows 装到 eMMC，以及写入“保留 UEFI 固件”的 Armbian。
- 通过 USB 的其他功能以后可能直接开放，不用更新应用。应用会在下载之前告诉你能不能用。在那之前请用 Linux 或 macOS。
- ARM 版 Windows：只能写 SD 卡和硬盘。

### 删除 WinUSB 驱动

应用提示开发板用的是 WinUSB 驱动时，按这里操作。

1. 关闭 Maskrom Studio、RKDevTool、Zadig 和所有刷写开发板的网页。
2. 让开发板进入 [MaskROM 模式](use.md#maskrom-模式)并连上电脑。
3. 打开设备管理器，找到开发板，多半在**通用串行总线设备**下，硬件 ID 以 `USB\VID_2207` 开头。
4. 右键点它，选**卸载设备**，勾选删除驱动程序的选项，然后确定。
5. 拔掉开发板，运行 `DriverInstall.exe`，安装驱动。
6. 让开发板重新进入 MaskROM 模式并接上。设备管理器里应出现 **Rockusb Device**。如果没有，重复第 3 到 6 步。

## macOS

1. 打开 DMG，把 Maskrom Studio 拖进“应用程序”。
2. 打开应用。第一次 macOS 会拦住它。
   - macOS 15 及以后：点“完成”，然后在“系统设置”的“隐私与安全性”里点**仍要打开**。
   - macOS 14 及以前：右键点应用，选“打开”。

也可以用 Homebrew：

```sh
brew trust gahingwoo/tap
brew install --cask gahingwoo/tap/maskrom-studio
```

连接开发板不需要驱动。写 SD 卡或硬盘时，macOS 会要求输入密码。写完后如果提示初始化或推出，选“忽略”或“推出”。

## Linux

- `.deb` 或 `.rpm`：用包管理器安装，不需要别的操作。
- AppImage：加上可执行权限。要通过 USB 写入开发板，先运行一次：

  ```sh
  echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="2207", TAG+="uaccess"' | sudo tee /etc/udev/rules.d/70-maskrom-studio.rules
  sudo udevadm control --reload-rules && sudo udevadm trigger
  ```

也可以用这个脚本，它会选好安装包并安装：

```sh
curl -fsSL https://raw.githubusercontent.com/gahingwoo/maskrom-studio/main/install.sh | sh
```

## 命令行

安装应用后，打开一个新的终端窗口，输入：

```sh
maskrom-studio status
```

- Windows 安装程序、`.deb`、`.rpm`、Homebrew：不需要别的操作。
- 用 DMG 安装的 macOS 版和 AppImage：点**帮助**，**AI 助手**，再点**安装命令行工具**。
- Windows zip 版：同一页面会显示要使用的完整路径。

它能做什么：[命令行](command-line.md)。

在同一页面也可以移除这个命令。删除用 DMG 安装的应用或 AppImage 之前，请先移除它。

## 更新

应用每天检查一次新版本。点**更新**，或打开**设置**、**更新**，再点**升级到**新版本，然后重启应用。Windows 的 zip 版不会自己更新，请下载新的。

在同一页可以关闭检查，或选择**预发布版**、**CI 构建**。用 Homebrew 时，对应的是 `maskrom-studio@beta` 和 `maskrom-studio@nightly`，只装其中一个。
