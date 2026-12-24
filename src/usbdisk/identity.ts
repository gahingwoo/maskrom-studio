// Is a disk on this computer the board in USB disk mode? What the device says
// of itself decides: maker, product and the form of its serial number
// (docs/USB-DISK-AUTO.md of gahingwoo/edk2-extras, "Finding the disk"), and
// its USB ID has to be one the firmware uses. The ID alone says nothing:
// 1d6b:0104 is on every board that runs a Linux gadget.
//
// This only chooses which disks are looked at. Before a write the privileged
// helper still has the firmware prove the session on the disk it writes to.
// No I/O here (main/usb-identity.ts reads the devices).

import { bytesToHex } from '@noble/hashes/utils.js';
import type { ReleaseFeatures } from '../woa/firmware-features';

export interface UsbIdentity {
  /** "1d6b:0104". */
  id: string;
  /** Windows tells the names of the disk behind it, in capitals and with underscores. */
  maker: string | null;
  product: string | null;
  serial: string | null;
}

/** Test firmware; edk2-rk3576 from 0.7.0 until it has a number of its own; the number asked for at pid.codes. */
const BUILT_IN = ['1209:0001', '1d6b:0104', '1209:ed2d'];
const USB_ID = /^[0-9a-f]{4}:[0-9a-f]{4}$/;
export const isUsbId = (x: unknown): x is string => typeof x === 'string' && USB_ID.test(x);

/** The IDs of the firmware the app knows, and those the firmware releases name (FEATURES.json usbDiskWrite.usbId), so that a new one needs no new app. */
export function knownUsbIds(...releases: Array<ReleaseFeatures | null | undefined>): string[] {
  const named = releases.flatMap((r) => Object.values(r?.boards ?? {}).map((b) => b?.features.usbDiskWrite?.usbId));
  return [...new Set([...BUILT_IN, ...named.filter(isUsbId)])];
}

const plain = (s: string | null) => (s ?? '').replace(/[_\s]+/g, ' ').trim().toUpperCase();
const PRODUCT = /^USB DISK (EMMC|SD|NVME)$/;
/** Board (8), unit (16) and token (32) for a session that was asked for; the unit alone from the board's menu. */
const SERIAL = /^([0-9A-F]{56}|[0-9A-F]{16})$/;

/**
 * All of it has to fit. With the token of the session that was asked for in the serial number the USB ID may be one the
 * app has not heard of: the firmware will get another.
 */
export const isBoardDisk = (u: UsbIdentity, ids: string[], token?: Uint8Array): boolean =>
  (ids.includes(u.id.toLowerCase()) || (!!token && /^[0-9A-F]{56}$/i.test(u.serial ?? '') && u.serial!.toUpperCase().endsWith(bytesToHex(token).toUpperCase()))) && plain(u.maker) === 'ROCKCHIP' && PRODUCT.test(plain(u.product)) && SERIAL.test((u.serial ?? '').toUpperCase());

/** The name in the computer's list of drives, where the device cannot be asked: "Rockchip USB Disk eMMC", with what the system adds around it. */
export const namedLikeBoard = (d: { description: string }): boolean => /(^|\s)Rockchip USB[ _]Disk[ _](eMMC|SD|NVMe)(\s|$)/i.test(d.description);

/** What is known of a disk: `identity` undefined or null when the computer did not say. */
export const couldBeBoard = (d: { description: string }, identity: UsbIdentity | null | undefined, ids: string[], token?: Uint8Array): boolean =>
  (identity ? isBoardDisk(identity, ids, token) : namedLikeBoard(d));

/** The serial number names another session than the one with this token: another board, or an older session. */
export const ofAnotherSession = (u: UsbIdentity | null | undefined, token?: Uint8Array): boolean =>
  !!token && /^[0-9A-F]{56}$/i.test(u?.serial ?? '') && !u!.serial!.toUpperCase().endsWith(bytesToHex(token).toUpperCase());
