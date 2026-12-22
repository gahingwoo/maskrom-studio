// The app's WoA worker with a pretend ROCK 4D on navigator.usb: a 16 MiB SPI
// NOR flash (storage 9) holding an older edk2-rk3576 firmware and saved UEFI
// settings, and a 128 MiB UFS module (storage 1) that the loader starts on.
// For scripts/electron-rock4d-e2e.mjs, -hybrid- and -armbian-e2e.mjs; never part of the app.
import { FakeBoard } from '../fake-rockchip';
import { viaRockusb } from './via-rockusb';
import { spiImage, store } from '../edk2-fixture';
import nvdataGz from '../fixtures/nvdata-rock4d.bin.gz';
import bootOptions from '../fixtures/edk2-boot-options.json';
import { planSettings, settingOptions, type SettingOption } from '../../src/woa/uefi-settings';

const MiB = 1024 * 1024;
const board = new FakeBoard({ storages: { 1: 128 * MiB, 9: 16 * MiB }, defaultStorage: 1 });
// ?spl=once: the SPL of the edk2-rk3576 build with the Armbian one-shot on the SD card (rock4d-parity); else a release's SPL.
const once = new URL(self.location.href).searchParams.get('spl') === 'once';
// ?nv=real: the saved UEFI settings of a real ROCK 4D (test/fixtures/nvdata-rock4d.bin.gz), which the settings writer can change.
const real = new URL(self.location.href).searchParams.get('nv') === 'real';
// Unpacking it takes turns of the event loop, in which the page's first message would find no listener: keep them.
const early: unknown[] = [];
const keep = (e: MessageEvent) => { early.push(e.data); };
self.addEventListener('message', keep);
// It predates "Default Boot Entry": the variable is added, set to Windows, as a firmware that has the option writes it.
const realStore = async () => {
  const raw = new Uint8Array(await new Response(new Blob([nvdataGz as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  const options = settingOptions({ schema: 1, options: bootOptions.options }) as SettingOption[];
  return planSettings(raw, { kind: 'edit', edits: { DefaultBootOs: 0 } }, options, true).bytes ?? raw;
};
const nv = real ? await realStore() : store();
const before = spiImage({ version: '0.4.1', settings: nv, spl: once ? 'U-Boot SPL 2026.10-edk2-rk3576\0ArmbianOnce/1\0' : 'U-Boot SPL 2026.04-ge3405917a180\0' });
board.storages.get(9)!.write(0, before);
board.storages.get(1)!.write(0, new Uint8Array(MiB).fill(0x77));
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });
viaRockusb(board);

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type !== 'dump') return;
  const spi = board.storages.get(9)!.read(0, 16 * MiB);
  const next = spiImage({ version: '0.4.2' });
  const cut = 32256 * 512;
  (self as unknown as Worker).postMessage({
    type: 'dump', resets: board.resets, spiUntouched: same(spi, before),
    firmwareIsNew: same(spi.subarray(0, cut), next.subarray(0, cut)),
    settingsKept: same(spi.subarray(cut), before.subarray(cut)),
    ufsUntouched: board.storages.get(1)!.read(0, MiB).every((b) => b === 0x77) && board.storages.get(1)!.read(MiB, 4 * MiB).every((b) => b === 0),
  });
});

await import('../../src/woa/woa-worker');
self.removeEventListener('message', keep);
for (const data of early) self.dispatchEvent(new MessageEvent('message', { data }));
