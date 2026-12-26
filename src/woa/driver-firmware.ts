// The firmware files the board's radios and GPU need and no driver package carries: Broadcom's Wi-Fi
// firmware and Bluetooth patchram, the Mali-G610's, the RTL8852B's. The package's own scripts download
// them on the board (driver-package.ts FIRMWARE_SCRIPT and FirmwareScript), but that needs a network, and
// a board whose only network is Wi-Fi never gets one that way. So this computer downloads them as well,
// from the same pinned addresses with the same SHA-256, and the install puts them in place. A file that
// cannot be downloaded here, or that the package's script does not name, is left to the first start.
//
// test/install-matrix.test.ts compares this table with the scripts of the released packages.

import type { BoardId } from './boards';

export interface FirmwareFile {
  /** The driver folder that reads it. */
  dir: string;
  /** Below System32\drivers, with forward slashes. */
  dest: string;
  url: string;
  size: number;
  sha256: string;
}

/** The module a board has, as install-firmware.ps1 -Chip names it; null on a board without a Broadcom module. */
export const WIFI_CHIP: Record<BoardId, '43456' | '43752' | '43430' | null> = {
  tspi3m: '43456', cm5io: '43752', rock4d: null, tspi1m: '43430', tspi4m: null, opi5pro: null,
};

const ARMBIAN = 'https://raw.githubusercontent.com/armbian/firmware/db8cc456dad5ad511b04f8a5130acda392cad20b';
const LINUX_FIRMWARE = 'https://gitlab.com/kernel-firmware/linux-firmware/-/raw/e19d3541fba68f468f3de861fe10ab191c730e88';

const wifi = (name: string, size: number, sha256: string): FirmwareFile => ({ dir: 'bcmwl', dest: `brcm/${name}`, url: `${ARMBIAN}/brcm/${name}`, size, sha256 });
const bt = (name: string, url: string, size: number, sha256: string): FirmwareFile => ({ dir: 'bcm4345bt', dest: `brcm/${name}`, url, size, sha256 });

/** By chip: what install-firmware.ps1 -Chip downloads (dir "bcmwl" stands for bcmwlwdi and bcmwlwifi). */
export const BROADCOM_FILES: Record<'43456' | '43752' | '43430', FirmwareFile[]> = {
  43456: [
    wifi('brcmfmac43456-sdio.bin', 482927, '3167956a7b2cffc4cfcaf6a282b95728c529eebef18a5d9e6d9ff32de32cc67c'),
    wifi('brcmfmac43456-sdio.clm_blob', 7163, '2dbd7d22fc9af0eb560ceab45b19646d211bc7b34a1dd00c6bfac5dd6ba25e8a'),
    wifi('brcmfmac43456-sdio.txt', 2099, '66c71eb53b47c49d42386b66735134578640b0946f3f46e44f384fef5aacfd9e'),
    bt('BCM4345C5.hcd', 'https://raw.githubusercontent.com/armbian/firmware/6b6f053f6089e08dd2a675cda1ec813de2e842e2/brcm/BCM4345C5.hcd', 45667,
      'f67164f0eda8d4ca96305e177a61542bf8b470f2f1c456b66fe8c660650f1c7a'),
  ],
  43752: [
    wifi('brcmfmac43752-sdio.bin', 743607, '46f62076768e50938d0e29b306b24d4663de20b07b474c4759d5801fcbf0bdde'),
    wifi('brcmfmac43752-sdio.clm_blob', 29225, '5143146e1923f87f7aab8df043abcf89a657fa9fdc3b22a38806399730d9a97a'),
    wifi('brcmfmac43752-sdio.txt', 8355, '2d2723101fe9c66c853ddb1e2d715851ba100a4390f8ac72fc84dd35736cc66f'),
    bt('BCM4362A2.hcd', `${ARMBIAN}/brcm/BCM4362A2.hcd`, 80602, '18901a5bef1d418b6895e92d0afae36234f4160b237465dfca3d75e9844e93ef'),
  ],
  43430: [
    wifi('brcmfmac43430-sdio.bin', 419798, '93f3c40c94340c29a40714cb04e3e89974870fcae42a844b8a4544750159f40d'),
    wifi('brcmfmac43430-sdio.clm_blob', 4733, '3376b9c9b32d16bf762e21c7fafb665365070ae240d092498d0d1987c22022aa'),
    wifi('brcmfmac43430-sdio.txt', 902, 'f7ab3c146da63cd41ab3bc3b07b748704b606372b36930652eef3a1507ae8d99'),
    bt('BCM43430A1.hcd', `${ARMBIAN}/ap6212/bcm43438a1.hcd`, 33376, 'd396912aa4efa7e0ea93dc6b63b1088619b59676ab53404d14fe79f5c71a5da0'),
  ],
};

const lf = (dir: string, dest: string, src: string, size: number, sha256: string): FirmwareFile => ({ dir, dest, url: `${LINUX_FIRMWARE}/${src}`, size, sha256 });

/** By driver folder: what the package's other scripts download (the TaishanPi 4M). */
export const SCRIPT_FILES: Record<string, FirmwareFile[]> = {
  maliwddm: [
    lf('maliwddm', 'mali_csffw.bin', 'arm/mali/arch10.8/mali_csffw.bin', 282624, 'a27847ea11f8efb3136340c3ba8aab413ae25145eeb4a7f64ff5edd829a2405b'),
  ],
  rtw8852bewifi: [
    lf('rtw8852bewifi', 'rtw89/rtw8852b_fw-2.bin', 'rtw89/rtw8852b_fw-2.bin', 1594394, '0b8b054e2e4ac0a5643bb13ad4618d0f1f369a02720602afb9ff0c8ec987aaba'),
    lf('rtw8852bewifi', 'rtw89/rtw8852b_fw-1.bin', 'rtw89/rtw8852b_fw-1.bin', 1245944, '5b68415e3bfe72715d63a70703d4471b04b5475b8ff69cfdc8cdf48233cd5d3a'),
  ],
  rtkbtusb: [
    lf('rtkbtusb', 'rtl_bt/rtl8852bu_fw.bin', 'rtl_bt/rtl8852bu_fw.bin', 195857, 'cab2be475f16080a8ac79f054f39b4bac1f95495b04a60a65d2986b9708f50fd'),
    // linux-firmware links rtl8852bu_config.bin to this file.
    lf('rtkbtusb', 'rtl_bt/rtl8852bu_config.bin', 'rtl_bt/rtl8761bu_config.bin', 6, '6c28a3f07c6a30ed208c4b64862a23f02b7d93543ea980edd24df16bab45095f'),
    lf('rtkbtusb', 'rtl_bt/LICENCE.rtlwifi-firmware.txt', 'LICENSES/LICENCE.rtlwifi-firmware.txt', 2115, 'a61351665b4f264f6c631364f85b907d8f8f41f8b369533ef4021765f9f3b62e'),
  ],
};

/**
 * The files this install needs, with the script of the package each one belongs to: only files whose
 * SHA-256 that script names, so a package with newer firmware gets its own at the first start instead.
 * `broadcom`: the staged install-firmware.ps1; `scripts`: the others, by driver folder.
 */
export function firmwareFiles(board: BoardId, dirs: readonly string[], broadcom: string | null, scripts: ReadonlyMap<string, string>): FirmwareFile[] {
  const out: FirmwareFile[] = [];
  const named = (text: string, f: FirmwareFile) => text.toLowerCase().includes(f.sha256);
  const chip = WIFI_CHIP[board];
  if (chip && broadcom !== null) {
    for (const f of BROADCOM_FILES[chip]) if (dirs.some((d) => d.startsWith(f.dir)) && named(broadcom, f)) out.push(f);
  }
  for (const [dir, text] of scripts) for (const f of SCRIPT_FILES[dir] ?? []) if (named(text, f)) out.push(f);
  return out;
}

/** The same commit's file at another server, for a computer that cannot reach the first one; null: there is none. */
export function mirrorUrl(url: string): string | null {
  const gh = /^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\/([0-9a-f]{40})\/(.+)$/.exec(url);
  if (gh) return `https://cdn.jsdelivr.net/gh/${gh[1]}@${gh[2]}/${gh[3]}`;
  const lf = /^https:\/\/gitlab\.com\/kernel-firmware\/linux-firmware\/-\/raw\/([0-9a-f]{40})\/(.+)$/.exec(url);
  return lf ? `https://git.kernel.org/pub/scm/linux/kernel/git/firmware/linux-firmware.git/plain/${lf[2]}?id=${lf[1]}` : null;
}

/** Where the files go on the staging volume; the install copies the folder over System32\drivers. */
export const FIRMWARE_FILES_STAGE = 'rk3576-drivers/firmware-files';
