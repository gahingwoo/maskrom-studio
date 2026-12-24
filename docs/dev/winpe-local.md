# WinPE from the user's ISO

Microsoft's terms do not let us publish WinPE. The app makes it on the user's
computer, from two things:

- the Windows ISO the person has chosen: `sources/boot.wim` is a WinPE with
  DISM, diskpart, bcdboot, wmic, drvload and pnputil, and the `efi` folder
  starts it;
- the kit in the woa-rockchip release (`rockchip-winpe-kit-*.zip`): our drivers
  and scripts, and what DISM writes into the registry for the storage drivers.

Nothing is downloaded from Microsoft. No DISM, no mounting, no administrator
rights; Windows, macOS and Linux get the same bytes.

| File | What it does |
|---|---|
| `src/woa/winpe-local.ts` | puts the image together |
| `src/woa/wim-edit.ts` | takes one image out of `boot.wim`, changes files, copies the rest as it is |
| `src/woa/regf.ts` | changes SYSTEM, SOFTWARE and BCD |
| `src/woa/fat32-make.ts` | the FAT32 partition |
| `src/main/winpe-file.ts` | writes the image into the cache |

In the image: the drivers for eMMC, SD card and GPIO, the NVMe driver where
Windows' own does not work (Windows 10 on the RK3576, every Windows on the
RK3588), the drivers' test certificates, `startnet.cmd`. The TaishanPi 1M's USB
driver goes to `X:\woa-boot\usbehci` when the person agreed to its download.
All other drivers are loaded from the medium.

Two things in Microsoft's image are changed so that the scripts work: the COM
classes of image 1 point to `X:\$windows.~bt`, which breaks wmic, and get
`X:\` instead; and in an image in another language diskpart speaks English,
because the scripts read what it says.

A `.wim` or `.esd` file has no `boot.wim`: installing on the board needs the
ISO. Building Windows on a Windows PC works with all of them.

## By hand

    npx esbuild scripts/winpe-local-ci.ts --bundle --platform=node --outfile=winpe-local-ci.cjs
    node winpe-local-ci.cjs Windows.iso rockchip-winpe-kit-x.zip RK3576 winpe.img

`.github/workflows/winpe-local.yml` compares the registry with DISM's result
and starts the image in QEMU, for Windows 10, 11 23H2 and 11 24H2.
