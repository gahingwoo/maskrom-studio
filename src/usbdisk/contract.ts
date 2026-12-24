// What the app and the firmware agree on for a write through USB disk mode:
// docs/USB-DISK-AUTO.md of gahingwoo/edk2-extras, version 1. The app leaves a
// one-shot request at sector 56 of the storage the firmware starts
// from; the firmware then shows the storage as a USB disk, and answers one
// read of exactly that place with a block saying which session, board and
// regions it is. A command written there ends the session. The two C helpers
// (helper/windows/rawdisk.cpp, helper/macos/rawdisk.c) read the answer and
// write the command with the same layout; everything else goes through here.

import { crc32 } from '../woa/gpt';
import type { BoardId } from '../woa/boards';

export const SECTOR = 512;
export const TOKEN_BYTES = 16;
/** The one place: 4096 bytes. */
export const PLACE = 0x7000;
export const PLACE_BYTES = 4096;
export const PLACE_LBA = PLACE / SECTOR;
/** The card of the firmware: sectors 60 to 63 of its image and of the storage it was written to. */
export const CARD_LBA = 60;
export const CARD_SECTORS = 4;
/** The start of the boot loader: without it the boot ROM ends in MaskROM by itself. */
export const LOADER = { first: 64, last: 71 };

const VERSION = 1;
export const STORAGE = { emmc: 1, sd: 2, nvme: 3 } as const;
export type StorageKind = keyof typeof STORAGE;

export const BOARD_IDS: Record<BoardId, number> = {
  tspi3m: 0x35760001, cm5io: 0x35760002, rock4d: 0x35760003, tspi4m: 0x35880001, tspi1m: 0x35660001,
};

/** Bytes, the end not included. */
export interface Span { start: number; end: number }

const span = (first: number, end: number): Span => ({ start: first * SECTOR, end: end * SECTOR });
const RK3576 = [span(34, 16383), span(16384, 65536)];
/**
 * The firmware and its settings on the eMMC, by the document's table. For a session started from the board's menu:
 * there the firmware protects nothing, and its info block says so. Otherwise the card and the info block count.
 */
export const FIRMWARE_PLACES: Record<BoardId, Span[]> = {
  tspi3m: RK3576, cm5io: RK3576, rock4d: [], tspi4m: [span(34, 2047), span(2048, 18432)], tspi1m: [span(34, 8192), span(20480, 30719)],
};

export interface DiskRequest {
  /** Made for this session, never used again. */
  token: Uint8Array;
  boardId: BoardId;
  storage: StorageKind;
  /** Also open the protected regions for this one session (an image that brings its own boot loader). */
  wholeDisk: boolean;
}

const text = (s: string) => new TextEncoder().encode(s);

function seal(b: Uint8Array): Uint8Array {
  new DataView(b.buffer).setUint32(508, crc32(b.subarray(0, 508)), true);
  return b;
}

function block(magic: string, words: number[], tokenAt: number, token: Uint8Array): Uint8Array {
  if (token.length !== TOKEN_BYTES || token.every((x) => x === 0)) throw new Error('the token must be 16 bytes, not all zero');
  const b = new Uint8Array(PLACE_BYTES);
  const v = new DataView(b.buffer);
  b.set(text(magic), 0);
  words.forEach((w, i) => v.setUint32(8 + 4 * i, w, true));
  b.set(token, tokenAt);
  return seal(b);
}

/**
 * How long the board waits for the app, and stays up after the cable was pulled. The first look needs
 * administrator rights, so somebody may be typing a password.
 */
export const TIMEOUT_S = 300;

/**
 * The request, to be written last, at PLACE_LBA, with the card of the firmware that will read it (sectors 60 to 63)
 * behind it. At a timeout the board goes back to MaskROM by itself.
 */
export function requestBlock(r: Omit<DiskRequest, 'boardId'>, card: Uint8Array | null = null, timeout = TIMEOUT_S): Uint8Array {
  const b = block('USBDAUTO', [VERSION, STORAGE[r.storage], 1 | (r.wholeDisk ? 2 : 0) | 4, timeout], 24, r.token);
  if (card) b.set(card.subarray(0, CARD_SECTORS * SECTOR), (CARD_LBA - PLACE_LBA) * SECTOR);
  return b;
}

/**
 * A request for a person who uses the disk with the computer's own tools (version 2, "A session for a person"): the
 * app never opens that disk, an eject ends it, and at a timeout the board restarts. Only for a firmware whose card
 * says that it takes version 2 (Info.takes).
 */
export const PERSON_REQUEST = 2;
export const PERSON_TIMEOUT_S = 600;
export function personRequestBlock(r: { token: Uint8Array; storage: StorageKind; write: boolean }, card: Uint8Array): Uint8Array {
  const b = block('USBDAUTO', [PERSON_REQUEST, STORAGE[r.storage], 8 | (r.write ? 1 : 0), PERSON_TIMEOUT_S], 24, r.token);
  b.set(card.subarray(0, CARD_SECTORS * SECTOR), (CARD_LBA - PLACE_LBA) * SECTOR);
  return b;
}

export const END = { restart: 1, maskrom: 2 } as const;
export type End = keyof typeof END;

export const commandBlock = (what: End, token: Uint8Array): Uint8Array => block('USBDCMD', [VERSION, END[what]], 16, token);

export interface Info {
  boardId: number;
  /** The highest request version this firmware takes. */
  takes: number;
  running: boolean;
  canWrite: boolean;
  wholeDisk: boolean;
  byRequest: boolean;
  storage: number;
  /** Mb/s: 5000, 480 or 12; 0 in a card. */
  link: number;
  bytes: number;
  blockSize: number;
  protect: Span[];
  token: Uint8Array;
  /** Six digits on the board's screen, or ''. */
  code: string;
  board: string;
  firmware: string;
  /** In a card: the 4096 bytes at this place have this CRC-32; it ties the card to its firmware. */
  fit: { at: number; crc: number } | null;
}

const FIT_HEAD = 4096;

/** The info block, or null when the bytes are not a good one. */
export function parseInfo(b: Uint8Array): Info | null {
  if (b.length < 512 || !text('USBDINFO').every((x, i) => b[i] === x)) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint32(508, true) !== crc32(b.subarray(0, 508)) || v.getUint32(8, true) !== VERSION) return null;
  const n = v.getUint32(44, true);
  if (n > 4) return null;
  const protect = Array.from({ length: n }, (_x, i) => ({ start: Number(v.getBigUint64(48 + 16 * i, true)), end: Number(v.getBigUint64(56 + 16 * i, true)) }));
  if (protect.some((p) => p.start % SECTOR || p.end % SECTOR || p.end <= p.start)) return null;
  const ascii = (at: number, len: number) => new TextDecoder('latin1').decode(b.subarray(at, at + len)).split('\0')[0].replace(/[^\x20-\x7e]/g, '?');
  const flags = v.getUint32(20, true);
  return {
    boardId: v.getUint32(12, true), takes: v.getUint32(16, true),
    running: !!(flags & 1), canWrite: !!(flags & 2), wholeDisk: !!(flags & 4), byRequest: !!(flags & 8),
    storage: v.getUint32(24, true), link: v.getUint32(28, true), bytes: Number(v.getBigUint64(32, true)), blockSize: v.getUint32(40, true),
    protect, token: b.slice(112, 128), code: ascii(144, 8), board: ascii(160, 32), firmware: ascii(192, 64),
    fit: v.getUint32(264, true) === FIT_HEAD ? { at: Number(v.getBigUint64(256, true)), crc: v.getUint32(268, true) } : null,
  };
}

/** Sectors of a firmware image or of the board; null when they cannot be read. */
export type ReadSectors = (lba: number, sectors: number) => Promise<Uint8Array | null>;

/**
 * The card of the firmware in an image or on the board, with its sectors; null when that firmware does not know
 * this contract. A card left over beside another firmware does not match its FIT and does not count.
 */
export async function readCard(read: ReadSectors, board: BoardId): Promise<{ info: Info; sectors: Uint8Array } | null> {
  const sectors = await read(CARD_LBA, CARD_SECTORS);
  const info = sectors && sectors.length === CARD_SECTORS * SECTOR ? parseInfo(sectors) : null;
  if (!sectors || !info || !info.fit || info.boardId !== BOARD_IDS[board] || info.takes < VERSION || info.fit.at % SECTOR) return null;
  const head = await read(info.fit.at / SECTOR, FIT_HEAD / SECTOR);
  return head && head.length === FIT_HEAD && crc32(head) === info.fit.crc ? { info, sectors } : null;
}

/** The name the firmware gives its disk. It proves nothing. */
export const namedLikeBoard = (d: { description: string }): boolean => /USB.disk/i.test(d.description);

/**
 * Only which disks are looked at: the name and the size prove nothing. The likely ones come first. Without a
 * size (a session from the board's menu) only disks with such a name.
 */
export function candidates<T extends { description: string; size: number | null; isUSB: boolean | null }>(all: T[], bytes: number | null): T[] {
  const named = (d: T) => (namedLikeBoard(d) ? 0 : 1);
  return all.filter((d) => d.isUSB === true && !!d.size && (bytes === null ? named(d) === 0 : d.size === bytes)).sort((a, b) => named(a) - named(b));
}

/** What a board may do over USB disk mode; both false hides the choice. */
export interface BoardUsb {
  /** Windows, and Armbian with the UEFI firmware kept. */
  on: boolean;
  /** Images that replace the firmware too ("whole disk" in the request). */
  wholeDisk: boolean;
}
const OFF: BoardUsb = { on: false, wholeDisk: false };

/**
 * The boards the app's way over USB is made and tested for. It is offered only when the firmware release says that
 * its image takes it too (usbMayWrite), so a firmware release switches it on. The TaishanPi 4M comes after a full
 * write on a board whose eMMC may be erased.
 */
export const USB_DISK_BOARDS: Partial<Record<BoardId, BoardUsb>> = {
  tspi3m: { on: true, wholeDisk: false },
};

/** The user pages describe it (scripts/gen-docs). Only with a firmware release that has it; until then no text promises it. */
export const USB_DISK_IN_DOCS = false;

export const boardUsb = (id: BoardId, all = false): BoardUsb => (all ? { on: true, wholeDisk: true } : USB_DISK_BOARDS[id] ?? OFF);

/**
 * May this board and job use the USB disk mode? `released`: the firmware release says so (FEATURES.json usbDiskWrite);
 * not known is no. `whole`: the image replaces the firmware too. `test`: the developers' switch, for every board.
 */
export function usbMayWrite(id: BoardId, whole: boolean, released: boolean | null, test = false): boolean {
  const b = boardUsb(id, test);
  return (test || released === true) && (whole ? b.wholeDisk : b.on);
}

/**
 * A USB 2 link below this many bytes a second is not worth staying on. MaskROM wrote about 12 MB/s to a TaishanPi 3M;
 * a USB 2 disk comes to 30 and more.
 */
export const MASKROM_SPEED = 15e6;
