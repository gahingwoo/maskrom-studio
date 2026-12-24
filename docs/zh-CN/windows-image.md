# 获取 Windows 11 23H2 ARM64 映像（UUP dump）

[English](../windows-image.md)

最快的办法是从 [NTriver](https://ntriver.org/download-windows-11) 下载现成的 ISO。本页是另一种办法：用 [UUP dump](https://uupdump.net) 和微软自己的文件，在你的电脑上生成 ISO。需要有效的 Windows 许可证。

**ARM64** 版 Windows 11 **23H2**（22631）每块板都能用。[每块板能用哪些](troubleshooting.md#用哪个-windows-映像)。

## 1. 生成下载包

1. 打开 <https://uupdump.net/known.php?q=22631+arm64>。
2. 选最新的、名称类似 **"Windows 11, version 23H2 (22631.xxxx) arm64"** 的条目。不要选 26100、26200 或标着 Insider 的版本。
3. 选择语言（例如 "Chinese (Simplified)" 或 "English (United States)"），点 Next。
4. 选择版本。只选 **Windows Pro** 就够了；每多一个版本映像就更大。点 Next。
5. 下载方式选 **"Download and convert to ISO"**，保留 "Include updates" 的勾。点 **Create download package**，会下载一个很小的 zip 文件。

## 2. 生成 ISO

把 zip 解压到路径短、不含空格的文件夹，并留出约 20 GB 空间。生成过程需要 20 到 60 分钟，取决于网速。

- **Windows**（x64 或 ARM64）：运行 `uup_download_windows.cmd`，允许它以管理员身份运行。
- **Linux**：安装 `aria2`、`cabextract`、`wimtools`（wimlib）、`chntpw` 和 `genisoimage`（Debian/Ubuntu 的包名），然后运行 `bash uup_download_linux.sh`。
- **macOS**：`brew install aria2 cabextract wimlib cdrtools`，然后运行 `bash uup_download_macos.sh`。

结果是同一个文件夹里的一个 ISO，文件名类似 `22631.xxxx_CLIENT_PROFESSIONAL_A64FRE_ZH-CN.ISO`。

## 3. 使用

用这个 ISO [安装 Windows](windows.md#装到-emmc)。应用会先读取它，不适合你的开发板时会说明。

别的软件可能把 23H2 的 ISO 显示为“22621”。应用会查看映像内部，显示装好后的版本：23H2（22631）。如果分不清是 22H2 还是 23H2，泰山派 4M 需要换一个 ISO，其他开发板两个版本都能用。

## Windows 10 22H2

步骤相同，从 <https://uupdump.net/known.php?q=19045+arm64> 开始：选最新的 **"Feature update to Windows 10, version 22H2 (19045.xxxx) arm64"**。推荐 Windows 11 23H2。
