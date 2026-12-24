// The app's WoA worker with a pretend board for Simple mode's "Install or
// update the boot firmware" (scripts/electron-simple-firmware-e2e.mjs), never
// part of the app. ?board=tspi3m (a 62 GB eMMC) or rock4d (16 MiB SPI NOR);
// ?has= what is on it: empty, linux (another system's GPT), ours (edk2-rk3576
// 0.4.1 with saved settings), cm5io (that board's firmware), unreadable (ours,
// but reads of the firmware's FIT fail). ?pull= bytes: the cable is pulled when
// so many were written, in the middle of the job. ?slow= ms: each write takes so long. 'dump' tells what was written.
import { FakeBoard } from '../fake-rockchip';
import { edk2Image, spiImage, store } from '../edk2-fixture';
import { buildGpt } from '../../src/woa/gpt';
import head from '../fixtures/tspi3m-emmc-head.bin';

const q = new URL(self.location.href).searchParams;
const spi = q.get('board') === 'rock4d';
const has = q.get('has') ?? 'empty';
const EMMC = 62008590336;
// ?pid= is another chip's USB product ID, in hex.
const board = new FakeBoard({ ...(q.get('pid') ? { productId: parseInt(q.get('pid')!, 16) } : {}), ...(q.get('pull') ? { pullAfterWritten: Number(q.get('pull')) } : {}), storages: spi ? { 9: 16 << 20 } : { 1: EMMC }, defaultStorage: spi ? 9 : 1 });
const st = board.storages.get(spi ? 9 : 1)!;
if (has === 'linux') {
  st.write(0, buildGpt({ diskSectors: EMMC / 512, diskGuid: '11111111-2222-3333-4444-555555555555', keep: null, parts: [
    { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '66666666-7777-8888-9999-aaaaaaaaaaaa', firstLba: 16384, lastLba: 24575, name: 'uboot' },
    { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '66666666-7777-8888-9999-aaaaaaaaaaab', firstLba: 24576, lastLba: 155647, name: 'boot' },
    { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '66666666-7777-8888-9999-aaaaaaaaaaac', firstLba: 155648, lastLba: 121110000, name: 'rootfs' },
  ] }).primary);
} else if (has !== 'empty') {
  if (spi) st.write(0, spiImage({ version: '0.4.1', settings: store() }));
  else {
    st.write(0, edk2Image({ version: '0.4.1', nvdata: store(), ...(has === 'cm5io' ? { dt: 'rk3576-armsom-cm5-io' } : {}) }));
    st.write(0, head);
  }
}
const start = st.read(0, 32 << 20);
if (has === 'unreadable') {
  const read = st.read.bind(st);
  const fit = (spi ? 768 : 16384) * 512;
  st.read = (offset, length) => {
    if (offset <= fit && offset + length > fit) throw new Error('read error');
    return read(offset, length);
  };
}
let writes = 0;
const write = st.write.bind(st);
const slow = Number(q.get('slow') ?? 0);
st.write = (offset, data) => { writes++; for (const end = performance.now() + slow; performance.now() < end;); write(offset, data); };
Object.defineProperty(navigator, 'usb', { value: board.usb(), configurable: true });

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
self.addEventListener('message', (e: MessageEvent) => {
  if (e.data?.type !== 'dump') return;
  const next = spi ? spiImage({ version: '0.4.2' }) : edk2Image({ version: '0.4.2', boot: true });
  const now = has === 'unreadable' ? start : st.read(0, 32 << 20);
  const nv = (spi ? 32256 : 43648) * 512;
  const firmwareEnd = spi ? nv : next.length;
  const cut = (b: Uint8Array) => { const c = b.slice(64 * 512, firmwareEnd); if (!spi) c.fill(0, nv - 64 * 512, nv - 64 * 512 + 0x30000); return c; };
  (self as unknown as Worker).postMessage({
    type: 'dump', writes, resets: board.resets, loader: board.loaderBytes > 0,
    whole: same(now.subarray(0, next.length), next),
    firmware: same(cut(now), cut(next)),
    tableKept: same(now.subarray(0, 64 * 512), start.subarray(0, 64 * 512)),
    settingsKept: same(now.subarray(nv, nv + 0x30000), start.subarray(nv, nv + 0x30000)),
  });
});

await import('../../src/woa/woa-worker');
