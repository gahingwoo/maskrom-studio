import { api } from './common';

/**
 * Starts a MaskROM worker's job. On Windows it gets a message port to the USB helper, which the main process
 * runs for this job (main/rockusb-helper.ts); the helper ends when the port closes, that is with the worker.
 * `usb`: also a port for the board's storage as a USB disk (main/usb-disk.ts), with the same life.
 */
export function startWorker<T extends { type: string }>(w: Worker, m: T, usb: { shown: boolean } | null = null): void {
  const ports: MessagePort[] = [];
  const channel = (type: string) => {
    const { port1, port2 } = new MessageChannel();
    window.postMessage({ type }, window.location.origin, [port2]);
    ports.push(port1);
    return port1;
  };
  w.postMessage({
    ...m,
    ...(api.rockusb ? { rockusb: { port: channel('maskrom-rockusb'), blockSectors: api.rockusb.blockSectors } } : {}),
    ...(usb ? { usb: { port: channel('maskrom-usbdisk'), shown: usb.shown } } : {}),
  }, ports);
}
