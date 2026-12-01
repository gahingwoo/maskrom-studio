# Screenshots

Taken from the built app with `node scripts/readme-shots.mjs docs/imgs`
(1100x780, made-up releases, a fresh profile shown as
`/home/user/.config/Maskrom Studio`). The firmware upgrade runs against a
pretend JLCLab (LCKFB) TaishanPi 3M with edk2-rk3576 0.4.1 on its eMMC; nothing here is a
real board.

Simple mode:

| | |
|---|---|
| ![Simple mode, choose the board](imgs/simple-board.png) Board | ![Simple mode, what to do, a Windows file ready](imgs/simple-what.png) What to do |
| ![Simple mode, flashing mode for the TaishanPi 3M with the MSK pads photo](imgs/simple-ready.png) Get ready, TaishanPi 3M | ![Simple mode, flashing mode for the CM5-IO with its button](imgs/simple-ready-cm5io.png) Get ready, CM5-IO |
| ![Simple mode, confirm](imgs/simple-confirm.png) Confirm | ![Switching from Advanced to Simple lists what goes back to the recommended choices](imgs/mode-switch.png) Switching to Simple |
| ![Simple mode at a narrow window: the mode choice is in Settings](imgs/simple-narrow.png) Narrow window | ![Settings at a narrow window with the mode choice](imgs/simple-narrow-settings.png) Mode in Settings |
| ![The masthead's mode menu: Simple mode, recommended settings; Advanced mode, all options](imgs/mode-menu.png) The mode menu | ![Get ready on a Windows PC: the CM5-IO's button, then the WinUSB driver in four steps with Zadig](imgs/simple-ready-windows.png) Get ready, on Windows |

Advanced mode:

| | |
|---|---|
| ![The Board step: JLCLab (LCKFB) TaishanPi 3M, ArmSoM CM5-IO and Radxa ROCK 4D](imgs/board.png) Board | ![The What to write step for the TaishanPi 3M with every task](imgs/task.png) What to write |
| ![A Windows 11 23H2 ARM64 ISO read: architecture, builds, boot files, editions; its 24H2 edition refused with the reason](imgs/windows-image.png) A Windows image, one edition refused | ![An x64 install.wim refused: "This edition is for x64, not ARM64"](imgs/windows-image-refused.png) An x64 image refused |
| ![Windows setup with a chosen disk layout: 40 GB Windows, an exFAT data partition, 8 GB kept for Linux](imgs/windows-setup.png) Disk layout | ![The Review step with the disk layout, what is erased and written](imgs/review.png) Review |
| ![Every Armbian image for the TaishanPi 3M in a table: desktop, distribution, kernel, download size, build date](imgs/armbian.png) Armbian images | ![Armbian written to an SD card, with the note that this board does not start from an SD card by itself](imgs/armbian-drive.png) Armbian to an SD card |
| ![How Armbian starts on the eMMC: Keep the UEFI firmware (recommended), or Armbian's own U-Boot replaces the firmware](imgs/armbian-boot.png) How Armbian starts | |
| ![Simple mode's Armbian choice: GNOME (recommended), KDE Plasma, and without a desktop, with pictures](imgs/simple-armbian.png) Simple mode, which Armbian | ![The firmware upgrade's confirmation: eMMC SAMSUNG 62.0 GB, installed 0.4.1, new 0.4.2, UEFI settings kept with the path of the saved copy](imgs/upgrade-confirm.png) Firmware upgrade, confirmation |
| ![The finished firmware upgrade: the first 32.0 MiB read back equal](imgs/upgrade-done.png) Firmware upgrade, done | ![Settings: updates, downloads with Clear cache, appearance, language](imgs/settings.png) Settings |
| ![Clear the cache: downloaded images and loader pieces listed, the UEFI settings backups kept unless ticked](imgs/clear-cache.png) Clear cache | ![About Maskrom Studio](imgs/about.png) About |
| ![Windows onto an SD card from Linux: installed on the board in 20 to 40 minutes, with a note that building on the PC needs Windows](imgs/windows-method.png) Install method on Linux and macOS | ![同上，中文](imgs/windows-method-zh-CN.png) 安装方式（Linux、macOS） |

Dark theme:

| | |
|---|---|
| ![Simple mode, what to do, dark](imgs/simple-what-dark.png) | ![Simple mode, get ready, dark](imgs/simple-ready-dark.png) |
| ![What to write, dark](imgs/task-dark.png) | ![Disk layout, dark](imgs/windows-setup-dark.png) |
| ![Settings, dark](imgs/settings-dark.png) | ![About, dark](imgs/about-dark.png) |

简体中文:

| | |
|---|---|
| ![简单模式：选开发板](imgs/simple-board-zh-CN.png) | ![简单模式：做什么](imgs/simple-what-zh-CN.png) |
| ![简单模式：准备](imgs/simple-ready-zh-CN.png) | ![简单模式：确认](imgs/simple-confirm-zh-CN.png) |
| ![写入内容](imgs/task-zh-CN.png) | ![磁盘布局](imgs/windows-setup-zh-CN.png) |
| ![设置](imgs/settings-zh-CN.png) | ![关于](imgs/about-zh-CN.png) |
