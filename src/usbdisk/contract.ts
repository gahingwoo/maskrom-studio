// What the app and the firmware agree on for a write through USB disk mode:
// docs/USB-DISK-AUTO.md of gahingwoo/edk2-extras, version 1. The app leaves a
// one-shot request at sectors 56 to 63 of the storage the firmware starts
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

const VERSION = 1;
export const STORAGE = { emmc: 1, sd: 2, nvme: 3 } as const;
export type StorageKind = keyof typeof STORAGE;

export const BOARD_IDS: Record<BoardId, number> = {
  tspi3m: 0x35760001, cm5io: 0x35760002, rock4d: 0x35760003, tspi4m: 0x35880001, tspi1m: 0x35660001,
};

export interface DiskRequest {
  /** Made for this session, never used again. */
  token: Uint8Array;
  boardId: BoardId;
  storage: StorageKind;
  /** Also open the protected regions for this one session (an image that brings its own boot loader). */
  wholeDisk: boolean;
}

/** Bytes, the end not included. */
export interface Span { start: number; end: number }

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

/** The request, to be written last, at PLACE_LBA. At a timeout the board goes back to MaskROM by itself. */
export function requestBlock(r: Omit<DiskRequest, 'boardId'>, timeout = TIMEOUT_S): Uint8Array {
  return block('USBDAUTO', [VERSION, STORAGE[r.storage], 1 | (r.wholeDisk ? 2 : 0) | 4, timeout], 24, r.token);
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
  /** Mb/s: 5000, 480 or 12; 0 in a stored block. */
  link: number;
  bytes: number;
  blockSize: number;
  protect: Span[];
  token: Uint8Array;
  /** Six digits on the board's screen, or ''. */
  code: string;
  board: string;
  firmware: string;
}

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
  };
}

/** The stored block of a firmware image or of the board: null when that firmware does not know this contract. */
export function storedInfo(b: Uint8Array | null, board: BoardId): Info | null {
  const i = b && parseInfo(b);
  return i && i.boardId === BOARD_IDS[board] && i.takes >= VERSION ? i : null;
}

/**
 * Only which disks are looked at: the name and the size prove nothing. The likely ones come first. Without a
 * size (a session from the board's menu) only disks with such a name.
 */
export function candidates<T extends { description: string; size: number | null; isUSB: boolean | null }>(all: T[], bytes: number | null): T[] {
  const named = (d: T) => (/USB.disk/i.test(d.description) ? 0 : 1);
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

/** Switched on for a board when a firmware with the mode is published and its board test has passed. */
export const USB_DISK_BOARDS: Partial<Record<BoardId, BoardUsb>> = {};

export const boardUsb = (id: BoardId, all = false): BoardUsb => (all ? { on: true, wholeDisk: true } : USB_DISK_BOARDS[id] ?? OFF);

/** Where MaskROM's own speed lies (about this many bytes a second): a USB 2 link below it is not worth staying on. */
export const MASKROM_SPEED = 25e6;
