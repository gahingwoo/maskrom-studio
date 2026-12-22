// What the app and the firmware agree on for a write through USB disk mode:
// the one-shot request the app leaves on the storage, the answer the firmware
// puts there when it shows the storage as a USB disk, and the regions the
// firmware keeps for itself.
//
// PROVISIONAL. The contract is docs/USB-DISK-AUTO.md of
// gahingwoo/edk2-extras, which is not written yet. Only this file knows the
// layout: when the document is there, it is changed here and nowhere else.
// Until then no board has the way switched on (USB_DISK_BOARDS), so nothing
// of this ever reaches a real board.

import type { BoardId } from '../woa/boards';

export const SECTOR = 512;
export const TOKEN_BYTES = 16;

export type StorageKind = 'emmc';

export interface DiskRequest {
  /** Made for this session, never used again. */
  token: Uint8Array;
  boardId: BoardId;
  storage: StorageKind;
  /** Also open the protected regions for this one session (an image that brings its own boot loader). */
  wholeDisk: boolean;
}

/** Bytes that must be at this place of the disk: compared by the privileged helper on the open handle. */
export interface Proof { offset: number; bytes: Uint8Array }

/** Sectors, first and last included. */
export interface Range { first: number; last: number }

export interface DiskContract {
  /** Where the request goes, and its sectors. */
  request(r: DiskRequest): { lba: number; data: Uint8Array };
  /** What the disk of that session shows once the firmware has answered. */
  proofs(r: DiskRequest, diskBytes: number): Proof[];
  /** Never written over USB, unless the request asked for the whole disk. */
  protectedRanges(boardId: BoardId): Range[];
  /** Does this firmware image have the mode? `read` gives bytes of the image. */
  supports(image: { size: number; read(position: number, length: number): Uint8Array }): boolean;
  /** The name the disk shows itself by (INQUIRY product), only to find candidates: it proves nothing. */
  isCandidate(d: { description: string; size: number | null; isUSB: boolean | null }, diskBytes: number): boolean;
}

/** Between the partition table (sectors 0 to 33) and the boot loader at sector 64. */
const RECORD_LBA = 40;
const MAGIC_REQUEST = 'MSUSBRQ1';
const MAGIC_ANSWER = 'MSUSBAN1';
const FIRMWARE_TAG = 'UsbDiskAuto/1';
const text = (s: string) => new TextEncoder().encode(s);

function record(magic: string, r: DiskRequest, diskBytes: number): Uint8Array {
  if (r.token.length !== TOKEN_BYTES) throw new Error(`the token has ${r.token.length} bytes`);
  const b = new Uint8Array(SECTOR);
  const v = new DataView(b.buffer);
  b.set(text(magic), 0);
  b.set(r.token, 8);
  b.set(text(r.boardId.slice(0, 15)), 24);
  b.set(text(r.storage), 40);
  b[48] = r.wholeDisk ? 1 : 0;
  v.setBigUint64(56, BigInt(diskBytes), true);
  return b;
}

/** The firmware image is searched in pieces that overlap by the tag. */
function hasTag(image: { size: number; read(position: number, length: number): Uint8Array }, tag: Uint8Array): boolean {
  const STEP = 1 << 20;
  for (let at = 0; at < image.size; at += STEP) {
    const d = image.read(at, Math.min(STEP + tag.length - 1, image.size - at));
    for (let i = d.indexOf(tag[0]); i >= 0 && i + tag.length <= d.length; i = d.indexOf(tag[0], i + 1)) {
      if (tag.every((x, k) => d[i + k] === x)) return true;
    }
  }
  return false;
}

export const PROVISIONAL: DiskContract = {
  request: (r) => ({ lba: RECORD_LBA, data: record(MAGIC_REQUEST, r, 0) }),
  proofs: (r, diskBytes) => [{ offset: RECORD_LBA * SECTOR, bytes: record(MAGIC_ANSWER, r, diskBytes).subarray(0, 64) }],
  // The record itself, the boot loader and the firmware with its settings (woa/gpt.ts, the firmware partition).
  protectedRanges: () => [{ first: RECORD_LBA, last: 65535 }],
  supports: (image) => hasTag(image, text(FIRMWARE_TAG)),
  isCandidate: (d, diskBytes) => d.isUSB === true && d.size === diskBytes,
};

export const CONTRACT: DiskContract = PROVISIONAL;

/** What a board may do over USB disk mode; both false hides the choice. */
export interface BoardUsb {
  /** Windows, and Armbian with the UEFI firmware kept. */
  on: boolean;
  /** Images that replace the firmware too ("whole disk" in the request). */
  wholeDisk: boolean;
}
const OFF: BoardUsb = { on: false, wholeDisk: false };

/** Switched on for a board when a firmware with the mode is published and its board test has passed. */
export const USB_DISK_BOARDS: Partial<Record<BoardId, BoardUsb>> = {};

export const boardUsb = (id: BoardId, all = false): BoardUsb => (all ? { on: true, wholeDisk: true } : USB_DISK_BOARDS[id] ?? OFF);

/** Where MaskROM's own speed lies (about this many bytes a second): a USB 2 link below it is not worth staying on. */
export const MASKROM_SPEED = 25e6;
