// The app's WoA worker with a pretend TaishanPi 1M on navigator.usb: an RK3566
// (USB ID 2207:350a) whose eMMC of 30535680 sectors holds a factory GPT, the
// primary table at sector 1 and the backup in the last 33 sectors. For
// scripts/electron-tspi1m-armbian-e2e.mjs, electron-tspi1m-windows-e2e.mjs and electron-local-armbian-e2e.mjs; never part of the app.
import { FakeBoard } from '../fake-rockchip';
import { viaRockusb } from './via-rockusb';
import { rk356xEmptyStore, rk356xImage, rk356xStore } from '../rk356x-fixture';
import { parsePrimaryGpt } from '../../src/woa/gpt';
import { SYSTEM_TABLE } from '../../src/woa/system-table';
import { findVariable, parseVarStore, setVariables } from '../../src/woa/uefi-vars';

const SECTORS = 30535680;
const board = new FakeBoard({ storages: { 1: SECTORS * 512 }, defaultStorage: 1, productId: 0x350a });
const emmc = board.storages.get(1)!;
const sig = new TextEncoder().encode('EFI PART');
emmc.write(512, sig);
emmc.write(64 * 512, new TextEncoder().encode('RKNS'));
emmc.write((SECTORS - 33) * 512, new Uint8Array(33 * 512).fill(0x5a));
emmc.write((SECTORS - 1) * 512, sig);
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });
viaRockusb(board);

const config = (name: string, value: number) => ({ name, guid: SYSTEM_TABLE.guid, attributes: 7, data: Uint8Array.of(value & 0xff, value >> 8, 0, 0) });
const startedStore = () => setVariables(rk356xEmptyStore(), [config('SystemTableMode', 2), config('CpuClock', 2), config('CustomCpuClock', 816)], () => true).bytes;

// For the firmware runs: an eMMC that already holds an older UEFI firmware (another pattern), saved
// settings at sector 26368 and a system after the firmware, then what each of them reads as afterwards.
self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type === 'preset-uefi') {
    emmc.write(0, rk356xImage({ seed: 7 }));
    emmc.write(26368 * 512, rk356xStore(0x42));
    emmc.write(32768 * 512, new Uint8Array(512 * 64).fill(0x77));
    return;
  }
  // For the Windows runs: settings as the firmware leaves them after its first start.
  if (e.data?.type === 'preset-store') { emmc.write(26368 * 512, startedStore()); return; }
  if (e.data?.type !== 'dump-fw') return;
  const image = new Uint8Array(e.data.image);
  const same = (a: number, b: number) => emmc.read(a * 512, (b - a) * 512).every((x, i) => x === image[a * 512 + i]);
  (self as unknown as Worker).postMessage({
    type: 'dump-fw', resets: board.resets, loaderBytes: board.loaderBytes,
    whole: same(0, image.length / 512),
    table: emmc.read(0, 34 * 512).every((x, i) => x === image[i]),
    firmware: same(64, 26368) && same(26624, 30720),
    settingsKept: emmc.read(26368 * 512, 0x20000).every((x, i) => x === rk356xStore(0x42)[i]),
    systemKept: emmc.read(32768 * 512, 512 * 64).every((x) => x === 0x77),
  });
});

// For scripts/electron-tspi1m-windows-e2e.mjs: the table after a staged Windows install, and whether the
// firmware's sectors (both partitions, the settings among them) are what preset-uefi wrote.
self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type !== 'dump-stage') return;
  const t = parsePrimaryGpt(emmc.read(0, 34 * 512));
  const old = rk356xImage({ seed: 7 });
  const area = emmc.read(26368 * 512, 0x20000);
  const store = (() => { try { return parseVarStore(area); } catch { return null; } })();
  (self as unknown as Worker).postMessage({
    type: 'dump-stage', resets: board.resets,
    parts: t.partitions.map((p) => ({ name: p.name, first: p.firstLba, last: p.lastLba })),
    firmwareKept: emmc.read(64 * 512, (26368 - 64) * 512).every((x, i) => x === old[64 * 512 + i])
      && emmc.read(26624 * 512, (30720 - 26624) * 512).every((x, i) => x === old[26624 * 512 + i]),
    settingsKept: area.every((x, i) => x === rk356xStore(0x42)[i]),
    settings: store && store.live.map((v) => `${v.name}=${v.data[0] | (v.data[1] << 8)}`).sort(),
    systemTable: store && findVariable(store, SYSTEM_TABLE.name, SYSTEM_TABLE.guid).cur?.data[0],
    backupSig: new TextDecoder().decode(emmc.read((SECTORS - 1) * 512, 8)),
  });
});

self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type !== 'dump') return;
  const image = new Uint8Array(e.data.image);
  const head = emmc.read(0, image.length);
  (self as unknown as Worker).postMessage({
    type: 'dump', resets: board.resets, loaderBytes: board.loaderBytes,
    imageWritten: head.every((b, i) => b === image[i]),
    tailZeroed: emmc.read((SECTORS - 33) * 512, 33 * 512).every((b) => b === 0),
    // Just before the cleared tail: untouched (the image is far smaller than the eMMC).
    beforeTail: emmc.read((SECTORS - 34) * 512, 512).every((b) => b === 0),
  });
});

// For scripts/electron-local-armbian-e2e.mjs: the SHA-256 of the eMMC's first bytes, and what was written at all.
self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type !== 'sum') return;
  const head = emmc.read(0, e.data.bytes);
  void crypto.subtle.digest('SHA-256', head as BufferSource).then((d) => (self as unknown as Worker).postMessage({
    type: 'sum', resets: board.resets, sha256: [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join(''),
    tailZeroed: emmc.read((SECTORS - 33) * 512, 33 * 512).every((b) => b === 0),
  }));
});

await import('../../src/woa/woa-worker');
