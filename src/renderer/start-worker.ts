import { api } from './common';

/**
 * Starts a MaskROM worker's job. On Windows it gets a message port to the USB helper, which the main process
 * runs for this job (main/rockusb-helper.ts); the helper ends when the port closes, that is with the worker.
 */
export function startWorker<T extends { type: string }>(w: Worker, m: T): void {
  if (!api.rockusb) { w.postMessage(m); return; }
  const { port1, port2 } = new MessageChannel();
  window.postMessage({ type: 'maskrom-rockusb' }, window.location.origin, [port2]);
  w.postMessage({ ...m, rockusb: { port: port1, blockSectors: api.rockusb.blockSectors } }, [port1]);
}
