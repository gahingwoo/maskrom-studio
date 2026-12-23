# Third-party code in Maskrom Studio

Maskrom Studio is GPL-2.0-or-later ([LICENSE](LICENSE)). The packages
contain Apache-2.0 code, so as a whole they are under GPL version 3 or later
([GPL-3.0](licenses/GPL-3.0.txt)). They also hold the code below. The texts are in [licenses](licenses/); an installed copy
has this file, LICENSE and `licenses` in the app's `resources` folder.

## In every package

| What | Where in the package | Licence |
|---|---|---|
| Electron, Chromium, Node.js, FFmpeg | the app itself | `LICENSE.electron.txt` and `LICENSES.chromium.html`, beside the program or, on macOS, in `Contents/Resources` |
| rkdeveloptool, (C) Fuzhou Rockchip Electronics, with the patches of jjm2473/rktool-webusb and `packaging/rkdeveloptool-status.patch` | `build/renderer/wasm` in `app.asar` | GPL-2.0-or-later |
| libusb 1.0.29, linked into it | the same WebAssembly file | LGPL-2.1-or-later (`LGPL-2.1.txt`) |
| etcher-sdk 10.2.20, Balena | `node_modules` in `app.asar`, and the writer | Apache-2.0 (`Apache-2.0.txt`) |
| the npm packages etcher-sdk and drivelist need | the same | mostly MIT, ISC and Apache-2.0; each package's own licence file, or `npm-bundled.txt` where it has none |
| smol-toml 1.9.1 | compiled into `build/main` | BSD-3-Clause (`npm-bundled.txt`) |
| React, PatternFly, focus-trap, @noble/hashes and the packages they need | compiled into `build/renderer` | MIT, 0BSD (`npm-bundled.txt`) |
| Red Hat Display, Text and Mono fonts | `build/renderer/assets` | OFL-1.1 (`RedHatFont-OFL-1.1.txt`) |
| Font Awesome Free and PatternFly icon fonts | `build/renderer/assets` | OFL-1.1 (`FontAwesome.txt`); MIT |
| xzwasm 0.1.2 with xz-embedded and walloc | `resources/xzwasm` | MIT and public domain (`npm-bundled.txt`) |
| pictures of boards | `resources/boards` | the makers' rights, see its README |
| pictures of GNOME and KDE Plasma | `resources/desktops` | GPL, see its README |

`scripts/build-wasm.sh` names the exact rkdeveloptool, libusb and patch
revisions and builds the WebAssembly file from them. The source of a
release is the tag of the same name in this repository.

## On Linux and Windows

`writer/maskrom-studio-writer` is Node.js 22 with etcher-sdk, drivelist,
mountutils, lzma-native (with liblzma), xxhash-addon and
@ronomon/direct-io packed into it. Node.js's licence
is `Node.js.txt`.

## On Windows

`rockusb/rockusb-helper.exe` contains parts of rkflash (Rockchip, Seth Liu,
GPL-2.0-or-later). Its source is beside it.

## Downloaded, not in the packages

The app fetches these when a job needs them, from the project named.

| What | From | Licence |
|---|---|---|
| Rockchip's DDR init and loader files | Rockchip's rkbin | Rockchip's rkbin licence: use, copy and distribute; no reverse engineering |
| `usbehci_nointerlocked`, a modified Microsoft driver | worproject's release v0.2 | none stated |
| Broadcom and Cypress Wi-Fi and Bluetooth firmware | armbian/firmware | none stated |
| Mali-G610 firmware `mali_csffw.bin` | linux-firmware | `LICENCE.mali-csffw-vpu` |
| Realtek RTL8852BE firmware | linux-firmware | `LICENCE.rtlwifi-firmware.txt` |
| Win32-OpenSSH, Google Chrome, Charsiu Desktop | their publishers | their own terms |
| Windows drivers, WinPE and tools | [woa-rockchip](https://github.com/gahingwoo/woa-rockchip) releases | its THIRD_PARTY.md |
| UEFI firmware | edk2-rk3576, edk2-rk3588 and quartz64_uefi releases | their THIRD_PARTY.md |
| Armbian images | Armbian | Armbian's |

Windows itself is neither shipped nor downloaded.
