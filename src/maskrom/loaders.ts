// Where each Maskrom loader comes from. The app does not ship Rockchip's
// loader blobs: the first Maskrom write downloads the pieces from Rockchip's
// rkbin repository at a pinned commit, checks each against its pinned
// SHA-256, builds the loader (loader-merge.ts) and checks the result against
// the SHA-256 of the loader Rockchip built from the same pieces. The desktop
// app keeps the result in its user data folder.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { blobPaths, mergeLoader, parseIni, type BuildTime } from './loader-merge';

export const RKBIN_HOST = 'raw.githubusercontent.com';

export interface LoaderPin {
  /** File name the app knows the loader by (boards.ts). */
  name: string;
  /** rockchip-linux/rkbin commit every piece is taken from. */
  commit: string;
  ini: string;
  /** SHA-256 of the ini and of every rkbin file it names. */
  files: Record<string, string>;
  /** Build time in the header of Rockchip's own build of this loader. */
  when: BuildTime;
  size: number;
  sha256: string;
}

export const LOADERS: Record<string, LoaderPin> = {
  // rk3576_spl_loader_v1.09.107.bin: DDR v1.09, usbplug v1.04, boost v1.03,
  // SPL v1.07, the loader edk2-webflash proved on RK3576 boards.
  'rk3576_spl_loader.bin': {
    name: 'rk3576_spl_loader.bin',
    commit: 'f43a462e7a1429a9d407ae52b4745033034a6cf9',
    ini: 'RKBOOT/RK3576MINIALL.ini',
    files: {
      'RKBOOT/RK3576MINIALL.ini': '3f058df2a1c5f54ae85e60bc69c366d72ecfd2666b11d5c4fcc513272f090c6e',
      'bin/rk35/rk3576_ddr_lp4_2112MHz_lp5_2736MHz_v1.09.bin': '79bdf7eb259274eec83ea2f6330214b0c0035255bc5563746871f6f8ce7cf089',
      'bin/rk35/rk3576_usbplug_v1.04.bin': '77238d47f10e84844d95707024b8171fc9f198e19ad6500f5e8a5810ca6c680b',
      'bin/rk35/rk3576_boost_v1.03.bin': 'ca525f15e54fabd1c84ce40450a01ecd666db408e1cbf1902d62415d91826915',
      'bin/rk35/rk3576_spl_v1.07.bin': 'bd1a688b0b0238e7ed7fbf2632ac5d1303e75a0c3b0f1ea3833f939f0fe26664',
    },
    when: [2025, 4, 11, 19, 54, 33],
    size: 774649,
    sha256: '9aee33d44ecc4b30e76241a6aa6993e433edb42c4d92909aa55b81c21c142a9e',
  },
  // rk356x_spl_loader_v1.21.113.bin (RK3566 and RK3568): DDR v1.21, usbplug v1.17, SPL v1.13. Byte for
  // byte the file armbian/rkbin ships as rk35/rk356x_spl_loader_v1.21.113.bin (its commit e355dd7 built it
  // with boot_merger from this ini), the loader that ran on the TaishanPi 1M.
  'rk356x_spl_loader.bin': {
    name: 'rk356x_spl_loader.bin',
    commit: 'c3e0ee0f9a18013ca0a0b19a4290ffb51dde7e89',
    ini: 'RKBOOT/RK3568MINIALL.ini',
    files: {
      'RKBOOT/RK3568MINIALL.ini': 'aca375c10d19757f21d949e0e38a15ce90ae150f9e030c5a181ebf29a133efba',
      'bin/rk35/rk3568_ddr_1560MHz_v1.21.bin': 'bb19ec7197116d4e12580f947d2b9041876c78f3bdd02e1ab8cd6300c3a8c3de',
      'bin/rk35/rk356x_usbplug_v1.17.bin': '4038b7857b840f539760decc0daf1601b8ff61cc17798101e93b11128a7f333e',
      'bin/rk35/rk356x_spl_v1.13.bin': '180cb012aa8b3351002abdf16dcd0f59b20629a8d54a5c5b53d7d6621d812ff4',
    },
    when: [2024, 6, 28, 18, 56, 45],
    size: 475584,
    sha256: 'aaa3f13c84275bb864e78b5dec29fcce43dec2898ecac6696a06f14a3dec679e',
  },
  // rk3588_spl_loader_v1.16.113.bin (RK3588): DDR v1.16 (LPDDR4 2112 MHz, LPDDR5 2400 MHz), usbplug v1.11,
  // SPL v1.13, from rkbin f02d10e ("rk3588: ddr: update ddrbin to v1.16"). Byte for byte the
  // rk3588_spl_loader_v1.16.113.bin that ran on the TaishanPi 4M (v1.19 did not), with its build time.
  'rk3588_spl_loader.bin': {
    name: 'rk3588_spl_loader.bin',
    commit: 'f02d10e468d8c783c45137d230ff33d42ca670b4',
    ini: 'RKBOOT/RK3588MINIALL.ini',
    files: {
      'RKBOOT/RK3588MINIALL.ini': '0f293b9c25088c94f0547e2ceaa9efcf6bca0e6d4bcc41a25c163e1de1c531ea',
      'bin/rk35/rk3588_ddr_lp4_2112MHz_lp5_2400MHz_v1.16.bin': '5aa6271195e422a2c30a8e801baa64e4a10cbc6a5f1963f9a29e6dc85096c7bf',
      'bin/rk35/rk3588_usbplug_v1.11.bin': 'fa38c130f3dd9160895543f0ef83833612963cc428c11f38ec9ecd66ae64d753',
      'bin/rk35/rk3588_spl_v1.13.bin': '2134bffc64b9a9434fbeeb6bbbbc8218bd8933ee7765fc7a05be5603d8437480',
    },
    when: [2024, 6, 28, 18, 54, 12],
    size: 487872,
    sha256: '4cc43c2ff29e08b5491b4d52528346aa7da6948128c17e670ff8a000029c9408',
  },
};

export const rkbinUrl = (pin: LoaderPin, path: string) => `https://${RKBIN_HOST}/rockchip-linux/rkbin/${pin.commit}/${path}`;

/** Whether `data` is the pinned loader. */
export function isPinnedLoader(pin: LoaderPin, data: Uint8Array): boolean {
  return data.length === pin.size && bytesToHex(sha256(data)) === pin.sha256;
}

/**
 * Download the pieces of `pin` and build the loader. Throws an Error whose
 * message is one sentence for the page. The host answers 503 or 429 now and
 * then: like every other download, a piece is asked for again (`waits`, ms).
 */
export async function buildLoader(pin: LoaderPin, fetchFn: (url: string) => Promise<Response> = fetch, waits: number[] = [1000, 2000, 4000]): Promise<Uint8Array> {
  const ask = async (url: string, tried = 0): Promise<Response> => {
    const r = await fetchFn(url).catch((e: unknown) => { if (tried >= waits.length) throw e; return null; });
    if (r && (tried >= waits.length || (r.status !== 429 && r.status < 500))) return r;
    await new Promise((go) => { setTimeout(go, waits[tried]); });
    return ask(url, tried + 1);
  };
  const get = async (path: string): Promise<Uint8Array> => {
    let r: Response;
    try {
      r = await ask(rkbinUrl(pin, path));
    } catch {
      throw new Error(`Could not download Rockchip's loader from ${RKBIN_HOST}. Check the internet connection and try again.`);
    }
    if (!r.ok) throw new Error(`Could not download Rockchip's loader: ${RKBIN_HOST} answered ${r.status} for ${path}.`);
    const data = new Uint8Array(await r.arrayBuffer());
    if (bytesToHex(sha256(data)) !== pin.files[path]) {
      throw new Error(`Rockchip's loader file ${path} from ${RKBIN_HOST} does not match its pinned checksum.`);
    }
    return data;
  };
  const ini = new TextDecoder().decode(await get(pin.ini));
  const options = parseIni(ini);
  const paths = blobPaths(options);
  for (const p of paths) if (!(p in pin.files)) throw new Error(`The pinned RKBOOT ini names ${p}, which has no pinned checksum.`);
  const blobs = new Map(await Promise.all(paths.map(async (p) => [p, await get(p)] as const)));
  const data = mergeLoader(options, blobs, pin.when);
  if (!isPinnedLoader(pin, data)) throw new Error("The loader built from Rockchip's files does not match its pinned checksum.");
  return data;
}
