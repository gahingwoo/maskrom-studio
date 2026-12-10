// The app's WoA worker with a pretend TaishanPi 1M on navigator.usb: an RK3566
// (USB ID 2207:350a) whose eMMC of 30535680 sectors holds a factory GPT, the
// primary table at sector 1 and the backup in the last 33 sectors. For
// scripts/electron-tspi1m-armbian-e2e.mjs; never part of the app.
import { FakeBoard } from '../fake-rockchip';

const SECTORS = 30535680;
const board = new FakeBoard({ storages: { 1: SECTORS * 512 }, defaultStorage: 1, productId: 0x350a });
const emmc = board.storages.get(1)!;
const sig = new TextEncoder().encode('EFI PART');
emmc.write(512, sig);
emmc.write(64 * 512, new TextEncoder().encode('RKNS'));
emmc.write((SECTORS - 33) * 512, new Uint8Array(33 * 512).fill(0x5a));
emmc.write((SECTORS - 1) * 512, sig);
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });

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

await import('../../src/woa/woa-worker');
