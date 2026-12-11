// Drivers this app never ships, downloaded at install time when the user
// agrees, pinned by URL and SHA-256, and staged under third-party/ for the
// same DISM step as the board's own drivers (stage-scripts.ts CONFIGURE).
//
// One so far: worproject's usbehci_nointerlocked (Rockchip-Windows-Drivers
// release v0.2), Microsoft's usbehci rebuilt by worproject so it does not use
// interlocked operations on its common buffers. The TaishanPi 1M's USB 2.0
// Type-A port is EHCI (firmware _HID RKCP0D20); the inbox usbehci there
// stops Windows with WHEA_UNCORRECTABLE_ERROR. Its INF binds ACPI\RKCP0D20
// and sets NoInterlockedOpOnCommonBuffers. Builds 26100 and later honour that
// value in the inbox driver, so the modified binary is only needed below.
// It is a modified Microsoft binary: the user decided it is never bundled or
// redistributed by this project, only fetched from worproject's release.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { WoaBoard } from './boards';

/** Where the downloaded packages go on the staging volume. */
export const THIRD_PARTY_STAGE_DIR = 'third-party';

export const EHCI_NOINTERLOCKED = {
  file: 'RkDrvPkg_ARM64_Release_v0.2_testsigned.zip',
  url: 'https://github.com/worproject/Rockchip-Windows-Drivers/releases/download/v0.2/RkDrvPkg_ARM64_Release_v0.2_testsigned.zip',
  size: 2573966,
  sha256: 'd95086a594b430de493727b4a18eb39312f5181e417c7f0e6f119a9baad35fc2',
  /** The folder taken out of the zip: nothing else in it is used. */
  folder: 'usbehci_nointerlocked',
  files: ['usbehci_nointerlocked.inf', 'usbehci_nointerlocked.sys', 'usbehci_nointerlocked.cat'],
  project: 'worproject/Rockchip-Windows-Drivers',
  release: 'v0.2',
};

/** The first build whose inbox usbehci honours NoInterlockedOpOnCommonBuffers (24H2). */
export const EHCI_INBOX_BUILD = 26100;

/** This install would need the download: a board with the EHCI port, a build below 24H2. */
export function ehciNeeded(board: Pick<WoaBoard, 'ehciDownload'> | null | undefined, build: number | null | undefined): boolean {
  return !!board?.ehciDownload && typeof build === 'number' && build > 0 && build < EHCI_INBOX_BUILD;
}

/**
 * The three files of the package out of worproject's zip, as staging files under
 * third-party/usbehci_nointerlocked/, with a SOURCE.txt the install types into its log.
 * Throws when the zip does not hold them. The zip itself is checked against the
 * pinned SHA-256 before this runs (fetchImage).
 */
export function selectEhci(entries: Array<{ path: string; data: Uint8Array }>, zipSha256: string): Array<{ path: string; data: Uint8Array }> {
  const e = EHCI_NOINTERLOCKED;
  if (zipSha256.toLowerCase() !== e.sha256) throw new Error(`${e.file} does not have the pinned SHA-256. Nothing was written.`);
  const out: Array<{ path: string; data: Uint8Array }> = [];
  const lines = [`usbehci_nointerlocked from ${e.project} release ${e.release}, downloaded by Maskrom Studio at install time`, `url=${e.url}`, `zip_sha256=${e.sha256}`];
  for (const name of e.files) {
    const f = entries.find((x) => x.path === `${e.folder}/${name}` && x.data.length > 0);
    if (!f) throw new Error(`${e.file} has no ${e.folder}/${name}. Nothing was written.`);
    out.push({ path: `${THIRD_PARTY_STAGE_DIR}/${e.folder}/${name}`, data: f.data });
    lines.push(`${name} sha256=${bytesToHex(sha256(f.data))}`);
  }
  out.push({ path: `${THIRD_PARTY_STAGE_DIR}/SOURCE.txt`, data: new TextEncoder().encode(`${lines.join('\r\n')}\r\n`) });
  return out;
}
