// A board's UEFI firmware image given as a file (boards.ts otherUefi.fromFile):
// for a board whose image comes out of the project's CI before a release has
// it. GitHub hands a CI run's artifact to signed-in users only, as a .zip
// with the image in it, so the app takes that .zip or the .img from it. The
// image is checked here the way a write checks it again: its partition
// table, idblock and FIT, and that the FIT names this board.

import type { WoaBoard } from './boards';
import { SECTOR } from './edk2-image';
import { readRk3588Layout, rk3588DeviceProblem } from './rk3588-uefi';
import { unzip } from './zip';

/** The largest file read: the images are about 7 MiB, 16 MiB with their settings. */
export const MAX_FIRMWARE_FILE = 64 * 1024 * 1024;

export interface FirmwareFile { name: string; data: Uint8Array }

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;

/** The image in the file (an .img, or a .zip with one .img), checked for this board, or a sentence saying why not. */
export async function readFirmwareFile(board: WoaBoard, name: string, bytes: Uint8Array, inflateRaw: (d: Uint8Array) => Uint8Array): Promise<FirmwareFile | string> {
  if (board.otherUefi?.layout !== 'rk3588' || !board.otherUefi.fromFile) return `The ${board.name} takes no firmware file.`;
  let img: FirmwareFile = { name, data: bytes };
  if (isZip(bytes)) {
    let inside: FirmwareFile[];
    try {
      inside = unzip(bytes, inflateRaw).filter((e) => /\.img$/i.test(e.path)).map((e) => ({ name: e.path.split('/').pop()!, data: e.data }));
    } catch (e) { return `${name} could not be read: ${(e as Error).message}.`; }
    if (inside.length !== 1) return `${name} holds ${inside.length || 'no'} .img file${inside.length === 1 ? '' : 's'}; one is expected. Extract the image and choose it.`;
    [img] = inside;
  }
  // A plain copy: a Buffer's slice() shares its memory, and the GPT check clears the CRC field in what it is given.
  const d = new Uint8Array(img.data);
  img = { name: img.name, data: d };
  return await firmwareImageProblem(board, img.name, d) ?? img;
}

/** Why this is not the board's image, whole and in order, or null. */
export async function firmwareImageProblem(board: WoaBoard, name: string, d: Uint8Array): Promise<string | null> {
  if (d.length === 0 || d.length % SECTOR) return `${name} is not a whole number of sectors, so it is not a firmware image.`;
  const l = await readRk3588Layout((lba, n) => ((lba + n) * SECTOR <= d.length ? d.slice(lba * SECTOR, (lba + n) * SECTOR) : null));
  if (typeof l === 'string') return `${name} is not the ${board.name} UEFI image: ${l}`;
  const other = rk3588DeviceProblem(board, l);
  if (other) return `${name} is not the ${board.name} UEFI image: ${other}.`;
  if (l.fitEndLba * SECTOR > d.length) return `${name} is shorter than its own FIT says. Download it again.`;
  return null;
}
