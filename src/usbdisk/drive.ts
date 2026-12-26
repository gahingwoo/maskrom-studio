// "Open the board's storage as a USB drive": what this task and the firmware
// agree on. The app leaves a request for a person (contract.ts
// personRequestBlock), the board shows its eMMC to the computer, and the
// computer's own tools do the rest: the app never opens that disk and needs
// no rights for it. An eject ends it and restarts the board. No I/O here.

import type { ReleaseFeatures } from '../woa/firmware-features';
import { woaBoard, type BoardId } from '../woa/boards';
import { bytesToHex } from '@noble/hashes/utils.js';
import { BOARD_IDS, PERSON_REQUEST } from './contract';
import { couldBeBoard, type UsbIdentity } from './identity';

/** The boards whose request and storage are the eMMC; the ROCK 4D starts from its SPI NOR flash. Not a board whose firmware does not know the contract. */
export const driveBoard = (id: BoardId): boolean => { const b = woaBoard(id); return !!b?.emmc && !b.spi && BOARD_IDS[id] > 0; };

/** Offered only when the firmware release says that its image takes such a request, which it does with a USB ID of its own only. */
export function driveOffered(id: BoardId, rf: ReleaseFeatures | null | undefined, test = false): boolean {
  if (!driveBoard(id)) return false;
  const f = rf?.boards[id]?.features.usbDiskWrite;
  return test || (!!f?.built && (f.request ?? 0) >= PERSON_REQUEST);
}

/** The board's storage as this computer shows it now. */
export interface OpenDrive {
  /** "/dev/sdb", "/dev/disk4" or "\\\\.\\PhysicalDrive2". */
  device: string;
  bytes: number;
  /** The person allowed changes. The firmware and its settings stay refused by the board all the same. */
  writable: boolean;
  /** Where its partitions are mounted ("E:\\", "/Volumes/ESP"); those the computer cannot read are not among them. */
  places: Array<{ path: string; label: string | null }>;
}

export interface SeenDisk { device: string; description: string; size: number | null; isUSB: boolean | null; isReadOnly?: boolean; mountpoints: Array<{ path: string; label?: string | null }> }

/** What a drive's serial number says: this session's, another board's, or nothing (the computer did not tell it). */
export function serialSays(serial: string | null | undefined, token: Uint8Array): 'mine' | 'other' | 'unknown' {
  const s = (serial ?? '').toUpperCase();
  if (s.includes(bytesToHex(token).toUpperCase())) return 'mine';
  return /^[0-9A-F]{56}$|^[0-9A-F]{16}$/.test(s) ? 'other' : 'unknown';
}

/** The disk of this session; 'several' when more than one could be it, null when none is there. `who`: the USB devices behind them, null or missing when not known. */
export function sessionDisk<T extends SeenDisk>(all: T[], who: Record<string, UsbIdentity | null | undefined>, token: Uint8Array, ids: string[]): T | 'several' | null {
  const could = all.filter((d) => d.isUSB !== false && !!d.size && couldBeBoard(d, who[d.device], ids, token));
  const says = (d: T) => serialSays(who[d.device]?.serial, token);
  const mine = could.find((d) => says(d) === 'mine');
  if (mine) return mine;
  const maybe = could.filter((d) => says(d) === 'unknown');
  return maybe.length > 1 ? 'several' : maybe[0] ?? null;
}
