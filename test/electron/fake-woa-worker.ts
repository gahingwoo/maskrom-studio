// The app's WoA worker with a pretend TaishanPi 3M on navigator.usb: an eMMC
// of 62008590336 bytes holding the edk2-rk3576 partition table. For
// scripts/electron-woa-e2e.mjs; never part of the app.
import { FakeBoard } from '../fake-rockchip';
import { viaRockusb } from './via-rockusb';
import { parsePrimaryGpt } from '../../src/woa/gpt';

declare const LOADER_MODE: boolean; // set when the script builds the worker

// Loader mode starts on the SPI NOR, so the job has to select the eMMC.
const board = new FakeBoard({ storages: LOADER_MODE ? { 1: 62008590336, 9: 16 << 20 } : { 1: 62008590336 }, defaultStorage: LOADER_MODE ? 9 : 1, loaderMode: LOADER_MODE });
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });
viaRockusb(board);

self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type === 'seed') board.storages.get(1)!.write(0, new Uint8Array(e.data.head));
  if (e.data?.type === 'dump') {
    const st = board.storages.get(1)!;
    const t = parsePrimaryGpt(st.read(0, 34 * 512));
    const parts = t.partitions.map((p) => ({ name: p.name, first: p.firstLba, last: p.lastLba }));
    const boot = t.partitions.find((p) => p.name === 'WOA-STAGE-BOOT')!;
    const data = t.partitions.find((p) => p.name === 'WOA-STAGE-DATA')!;
    (self as unknown as Worker).postMessage({
      type: 'dump', parts, resets: board.resets, loaderBytes: board.loaderBytes, toMaskromResets: board.toMaskromResets,
      bootSector: Array.from(st.read(boot.firstLba * 512, 512)),
      dataSector: Array.from(st.read(data.firstLba * 512, 512)),
      backupSig: new TextDecoder().decode(st.read((62008590336 / 512 - 1) * 512, 8)),
      // The firmware a fresh install writes first: the idblock header and the FIT.
      spl: new TextDecoder().decode(st.read(64 * 512, 4)),
      fit: Array.from(st.read(16384 * 512, 4)).map((b) => b.toString(16).padStart(2, '0')).join(''),
    });
  }
});

await import('../../src/woa/woa-worker');
