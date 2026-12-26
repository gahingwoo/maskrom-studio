// The app's WoA worker with a pretend Orange Pi 5 Pro on navigator.usb: an
// RK3588 (USB ID 2207:350b) with a 32 GB eMMC module of 61071360 sectors.
// For scripts/electron-opi5pro-e2e.mjs; never part of the app.
import { FakeBoard } from '../fake-rockchip';
import { rk3588Image, rk3588Store } from '../rk3588-fixture';

const SECTORS = 61071360;
const VARS = 15872;
const board = new FakeBoard({ storages: { 1: SECTORS * 512 }, defaultStorage: 1, productId: 0x350b });
const emmc = board.storages.get(1)!;
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });

// An eMMC that already holds an older build of `device`'s firmware, saved settings and a system after it.
self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type !== 'preset') return;
  emmc.write(0, rk3588Image({ seed: 7, device: e.data.device }));
  emmc.write(VARS * 512, rk3588Store(0x42));
  emmc.write(32768 * 512, new Uint8Array(512 * 64).fill(0x77));
});

self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type !== 'dump') return;
  const image = new Uint8Array(e.data.image);
  const n = image.length / 512;
  const old = rk3588Image({ seed: 7, device: e.data.device });
  const same = (a: number, b: number, want: Uint8Array) => emmc.read(a * 512, (b - a) * 512).every((x, i) => x === want[a * 512 + i]);
  (self as unknown as Worker).postMessage({
    type: 'dump', resets: board.resets, loaderBytes: board.loaderBytes,
    whole: same(0, n, image), firmware: same(34, n, image), untouched: same(0, n, old),
    settingsKept: emmc.read(VARS * 512, 0x30000).every((x, i) => x === rk3588Store(0x42)[i]),
    systemKept: emmc.read(32768 * 512, 512 * 64).every((x) => x === 0x77),
  });
});

await import('../../src/woa/woa-worker');
