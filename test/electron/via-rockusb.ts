// With VIA_ROCKUSB=1 the end-to-end scripts run the same jobs through the
// Windows way (src/rockusb) instead of the WASM rkdeveloptool: the pretend
// board then sits behind a simulated Rockusb driver (test/fake-rockusb.ts),
// inside the worker. Off by default. Never part of the app.
import type { FakeBoard } from '../fake-rockchip';
import { FakeRockusb } from '../fake-rockusb';

declare const VIA_ROCKUSB: boolean; // set when the script builds the worker

export function viaRockusb(board: FakeBoard): void {
  if (!VIA_ROCKUSB) return;
  // No WebUSB at all: a job that passes went through src/rockusb.
  Object.defineProperty(navigator, 'usb', { value: undefined, configurable: true });
  const usb = new FakeRockusb({ pid: board.opts.productId ?? 0x350e, loader: !!board.opts.loaderAlreadyRunning, loaderMode: !!board.opts.loaderMode });
  // The same storages and counters, so the scripts' checks see what was written.
  usb.stores = board.storages as unknown as typeof usb.stores;
  Object.defineProperty(usb, 'current', { get: () => board.current, set: (n: number) => { board.current = n; } });
  self.addEventListener('message', (e: MessageEvent) => {
    if (e.data?.type !== 'woa-start' && e.data?.type !== 'parts-start') return;
    const port = {
      onmessage: null as ((e: MessageEvent) => void) | null,
      postMessage(request: Uint8Array) {
        const before = usb.resets;
        const answer = usb.answer(request);
        board.resets += usb.resets - before;
        board.toMaskromResets = usb.toMaskromResets;
        if (request[0] === 0x56) board.loaderBytes += request.length - 7;
        setTimeout(() => port.onmessage?.({ data: { answer } } as MessageEvent), 0);
      },
    };
    e.data.rockusb = { port, blockSectors: 2048 };
    e.data.loaderMode = true;
  });
}
