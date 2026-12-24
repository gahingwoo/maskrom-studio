// Which disk is the board in USB disk mode (src/usbdisk/identity.ts), and how each system tells the USB device behind
// a disk (src/main/usb-identity.ts). The Linux facts are those of a TaishanPi 3M; the texts of Windows and macOS are
// made up after their formats.
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linuxIdentity, parseMacUsb, parseWindowsUsb, usbIdentities, type Identities } from '../src/main/usb-identity';
import { couldBeBoard, isBoardDisk, knownUsbIds, namedLikeBoard, ofAnotherSession, type UsbIdentity } from '../src/usbdisk/identity';
import { parseFeatures } from '../src/woa/firmware-features';

const MENU = '44C456441F145273';
const ASKED = `35760001${MENU}101112131415161718191A1B1C1D1E1F`;
const board = (more: Partial<UsbIdentity> = {}): UsbIdentity => ({ id: '1d6b:0104', maker: 'Rockchip', product: 'USB Disk eMMC', serial: ASKED, ...more });
const ids = knownUsbIds();

describe('is it the board', () => {
  it('by maker, product, serial number and a USB ID of the list, all of them', () => {
    for (const id of ['1d6b:0104', '1209:0001', '1209:ed2d', '1D6B:0104']) expect(isBoardDisk(board({ id }), ids), id).toBe(true);
    for (const product of ['USB Disk SD', 'USB Disk NVMe']) expect(isBoardDisk(board({ product }), ids)).toBe(true);
    expect(isBoardDisk(board({ serial: MENU }), ids)).toBe(true);
    expect(isBoardDisk(board({ maker: 'ROCKCHIP', product: 'USB_DISK_EMMC' }), ids)).toBe(true);
    for (const wrong of [{ id: '0525:a4a5' }, { id: '2207:0104' }, { maker: 'Linux Foundation' }, { maker: null }, { product: 'File-Stor Gadget' }, { product: 'USB Disk' }, { product: 'USB Disk 3.0' },
      { serial: '0123456789' }, { serial: null }, { serial: `${ASKED}0` }, { serial: 'Rockchip' }]) expect(isBoardDisk(board(wrong), ids), JSON.stringify(wrong)).toBe(false);
  });
  it('a Linux gadget has the same USB ID and is not it', () => {
    for (const [maker, product, serial] of [['Linux Foundation', 'Multifunction Composite Gadget', ''], ['Linux 6.6.20 with musb-hdrc', 'Mass Storage Gadget', null], ['Rockchip', 'USB download gadget', 'Rockchip'], ['BeagleBoard.org', 'BeagleBone', '1234BBBK5678']] as const) {
      expect(isBoardDisk({ id: '1d6b:0104', maker, product, serial }, ids)).toBe(false);
    }
  });
  it('a firmware release brings a new USB ID with it', () => {
    const f = (usbDiskWrite: object) => ({ from: 'release' as const, boards: parseFeatures(JSON.stringify({ schema: 1, boards: { TaishanPi3M: { features: { usbDiskWrite } } } })) });
    expect(knownUsbIds(null, undefined)).toEqual(ids);
    expect(knownUsbIds(f({ built: true, request: 2, usbId: '1d6b:0104' }))).toEqual(ids);
    expect(isBoardDisk(board({ id: '1209:beef' }), ids)).toBe(false);
    expect(isBoardDisk(board({ id: '1209:beef' }), knownUsbIds(f({ built: true, request: 2, usbId: '1209:beef' })))).toBe(true);
    for (const bad of ['1209:BEEF ', '*', 'beef', 7, null]) expect(knownUsbIds(f({ built: true, usbId: bad }))).toEqual(ids);
  });
  it('the token of the session stands for a USB ID that is not known yet, but not for the names', () => {
    const token = Uint8Array.from({ length: 16 }, (_x, i) => 0x10 + i);
    const other = new Uint8Array(16).fill(9);
    expect(isBoardDisk(board({ id: '1234:5678' }), ids, token)).toBe(true);
    for (const [u, k] of [[{ id: '1234:5678' }, other], [{ id: '1234:5678', serial: MENU }, token], [{ maker: 'Linux Foundation' }, token], [{ product: 'File-Stor Gadget' }, token]] as const) expect(isBoardDisk(board(u), ids, k)).toBe(false);
  });
  it('another board of the same kind is not asked about: its serial number has another token', () => {
    const token = Uint8Array.from({ length: 16 }, (_x, i) => 0x10 + i);
    expect([ofAnotherSession(board(), token), ofAnotherSession(board({ serial: `3576000144C456441F145273${'0'.repeat(32)}` }), token), ofAnotherSession(board({ serial: MENU }), token), ofAnotherSession(null, token), ofAnotherSession(board())]).toEqual([false, true, false, false, false]);
  });
  it('the name counts only while the device is not known', () => {
    for (const x of ['Rockchip USB Disk eMMC', 'Rockchip USB Disk eMMC USB Device', 'Rockchip USB Disk NVMe Media', 'Rockchip USB Disk eMMC (ESP, Windows)', 'Rockchip USB_Disk_eMMC']) expect(namedLikeBoard({ description: x }), x).toBe(true);
    for (const x of ['USB DISK 2.0', 'General USB Disk eMMC', 'Rockchip USB Disk', 'Rockchip USB Disk eMMCX', 'NotRockchip USB Disk eMMC']) expect(namedLikeBoard({ description: x }), x).toBe(false);
    const d = { description: 'Rockchip USB Disk eMMC' };
    expect([couldBeBoard(d, null, ids), couldBeBoard(d, board(), ids), couldBeBoard(d, board({ product: 'Other' }), ids), couldBeBoard({ description: 'Renamed' }, board(), ids)]).toEqual([true, true, false, true]);
  });
});

describe('the USB device behind a disk', () => {
  it('Linux: from sysfs', async () => {
    const sys = mkdtempSync(join(tmpdir(), 'sys-'));
    try {
      const usb = join(sys, 'devices/pci0/usb2/2-9');
      const disk = join(usb, '2-9:1.0/host6/target6:0:0/6:0:0:0/block/sdb');
      mkdirSync(disk, { recursive: true });
      mkdirSync(join(sys, 'block'));
      symlinkSync(disk, join(sys, 'block/sdb'));
      for (const [f, x] of Object.entries({ idVendor: '1d6b', idProduct: '0104', manufacturer: 'Rockchip', product: 'USB Disk eMMC', serial: ASKED })) writeFileSync(join(usb, f), `${x}\n`);
      // The root hub above it is 1d6b too.
      writeFileSync(join(sys, 'devices/pci0/usb2/idVendor'), '1d6b\n'); writeFileSync(join(sys, 'devices/pci0/usb2/idProduct'), '0003\n');
      expect(await linuxIdentity('/dev/sdb', sys)).toEqual(board());
      expect(await linuxIdentity('/dev/sdc', sys)).toBeNull();
      expect(await linuxIdentity('/dev/../etc', sys)).toBeNull();
    } finally { rmSync(sys, { recursive: true, force: true }); }
  });
  it('Windows: from Plug and Play', () => {
    const r = parseWindowsUsb(JSON.stringify([
      { n: 2, disk: `USBSTOR\\DISK&VEN_ROCKCHIP&PROD_USB_DISK_EMMC&REV_1.0\\${ASKED}&0`, usb: `USB\\VID_1D6B&PID_0104\\${ASKED}` },
      { n: 3, disk: 'USBSTOR\\DISK&VEN_LINUX&PROD_FILE-STOR_GADGET&REV_0606\\0123&0', usb: 'USB\\VID_1D6B&PID_0104&MI_01\\7&1A2B&0&0001' },
      { n: 4, disk: 'USBSTOR\\DISK&VEN_X&PROD_Y\\1&0', usb: '' }]));
    expect(isBoardDisk(r['\\\\.\\physicaldrive2']!, ids)).toBe(true);
    expect(r['\\\\.\\physicaldrive3']).toMatchObject({ id: '1d6b:0104', maker: 'LINUX' });
    expect(isBoardDisk(r['\\\\.\\physicaldrive3']!, ids)).toBe(false);
    expect(r['\\\\.\\physicaldrive4']).toBeNull();
    expect(parseWindowsUsb('')).toEqual({});
  });
  it('macOS: from the registry, each disk with the device it is in', () => {
    const dev = (pad: string, maker: string, product: string, serial: string, bsd: string) => [
      `${pad}+-o ${product}@02100000  <class IOUSBHostDevice, id 0x1000, registered, matched, active, busy 0, retain 30>`,
      `${pad}| {`, `${pad}|   "idProduct" = 260`, `${pad}|   "idVendor" = 7531`, `${pad}|   "USB Vendor Name" = "${maker}"`, `${pad}|   "USB Product Name" = "${product}"`, `${pad}|   "USB Serial Number" = "${serial}"`, `${pad}| }`,
      `${pad}| +-o ${product} Media  <class IOMedia, id 0x1001, registered>`, `${pad}|   | {`, `${pad}|   |   "BSD Name" = "${bsd}"`, `${pad}|   | }`,
      `${pad}|   +-o EFI@1  <class IOMedia, id 0x1002, registered>`, `${pad}|     {`, `${pad}|       "BSD Name" = "${bsd}s1"`, `${pad}|     }`];
    const r = parseMacUsb([...dev('', 'Rockchip', 'USB Disk eMMC', ASKED, 'disk4'), '', ...dev('', 'Linux Foundation', 'Mass Storage Gadget', '1', 'disk5')].join('\n'));
    expect(Object.keys(r)).toEqual(['/dev/disk4', '/dev/disk5']);
    expect(r['/dev/disk4']).toEqual(board());
    expect(isBoardDisk(r['/dev/disk5']!, ids)).toBe(false);
  });
  it('asks once for a disk that stays, and again for one that came anew or was not known', async () => {
    const asked: string[][] = [];
    let answer: Identities = { a: board() };
    const which = usbIdentities(async (d) => { asked.push(d); return answer; });
    const d = (device: string, size = 5) => ({ device, size, description: 'x' });
    expect((await which([d('a'), d('b')])).b).toBeNull();
    answer = { b: board({ serial: MENU }) };
    expect((await which([d('a'), d('b')])).b!.serial).toBe(MENU);
    await which([]);
    await which([d('a')]);
    expect(asked).toEqual([['a', 'b'], ['b'], [], ['a']]);
  });
});
