// Does a Rockchip board on WebUSB really answer? On Windows, open() only
// checks that the board has the WinUSB driver; nothing is sent. rkdeveloptool's
// libusb reads the descriptors from the board itself and leaves a board out of
// its list, without a word, when that fails. This does the same steps one by
// one and says which one fails. Only descriptors are read.

export type ProbeKind =
  /** The descriptors were read. */
  | 'answers'
  /** No Rockchip device on WebUSB. */
  | 'absent'
  /** open() refused: no usable driver, or no permission (Linux). */
  | 'cannot-open'
  /** The interface is taken: another program uses the board. */
  | 'busy'
  /** The board is listed but a descriptor request fails or times out (5 s with WinUSB). Why is not known. */
  | 'silent';

export interface UsbProbe { kind: ProbeKind; detail: string }

export interface ProbeDevice {
  vendorId: number; productId: number; serialNumber?: string | null; opened?: boolean; configuration?: unknown;
  open(): Promise<void>; close(): Promise<void>;
  selectConfiguration(n: number): Promise<void>; claimInterface(n: number): Promise<void>; releaseInterface(n: number): Promise<void>;
  controlTransferIn(setup: { requestType: 'standard'; recipient: 'device'; request: number; value: number; index: number }, length: number):
    Promise<{ status?: string; data?: DataView }>;
}

const VID = 0x2207;
const words = (e: unknown) => `${(e as Error)?.name ?? 'Error'}: ${(e as Error)?.message ?? e}`;

const within = <T,>(p: Promise<T>, ms: number): Promise<T> => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} s`)), ms);
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

/** One device, step by step; closed again at the end. */
export async function probeDevice(d: ProbeDevice, timeoutMs = 8000): Promise<UsbProbe> {
  const id = `${d.vendorId.toString(16)}:${d.productId.toString(16)}${d.serialNumber ? `, serial ${d.serialNumber}` : ''}`;
  // libusb chains its opens and closes on the device object: after one open() that failed, all later ones
  // fail with the same error. Nothing of libusb runs now, so start a new chain for the next try.
  delete (d as unknown as Record<symbol, unknown>)[Symbol.for('libusb.open_close_chain')];
  try { await within(d.open(), timeoutMs); } catch (e) { return { kind: 'cannot-open', detail: `${id}: open failed (${words(e)})` }; }
  let claimed = false;
  try {
    try {
      if (!d.configuration) await within(d.selectConfiguration(1), timeoutMs);
      await within(d.claimInterface(0), timeoutMs);
      claimed = true;
    } catch (e) { return { kind: 'busy', detail: `${id}: the USB interface could not be claimed (${words(e)})` }; }
    // The requests libusb makes (with packaging/libusb-patches): the configuration header first, then its
    // exact length. Asking for more, 4096 bytes, can fail with a board that is fine (libusb #1493).
    let total = 9;
    for (const [what, type] of [['device', 1], ['configuration header', 2], ['configuration', 2]] as const) {
      const from = Date.now();
      const length = type === 1 ? 18 : total;
      try {
        const r = await within(d.controlTransferIn({ requestType: 'standard', recipient: 'device', request: 6, value: type << 8, index: 0 }, length), timeoutMs);
        if (r.status !== 'ok' || (r.data?.byteLength ?? 0) < length) return { kind: 'silent', detail: `${id}: reading the ${what} descriptor gave ${r.status ?? 'nothing'}, ${r.data?.byteLength ?? 0} of ${length} bytes` };
        if (what === 'configuration header') total = Math.max(9, r.data!.getUint16(2, true));
      } catch (e) {
        return { kind: 'silent', detail: `${id}: reading the ${what} descriptor failed after ${Date.now() - from} ms (${words(e)})` };
      }
    }
    return { kind: 'answers', detail: `${id}: answers` };
  } finally {
    if (claimed) await within(d.releaseInterface(0), timeoutMs).catch(() => {});
    await within(d.close(), timeoutMs).catch(() => {});
  }
}

/** The Rockchip device WebUSB lists; with several, the first that has a problem. */
export async function probeBoard(usb: { getDevices(): Promise<ProbeDevice[]> } | undefined, timeoutMs?: number): Promise<UsbProbe> {
  const list = (await usb?.getDevices() ?? []).filter((d) => d.vendorId === VID);
  let last: UsbProbe = { kind: 'absent', detail: 'no Rockchip device on WebUSB' };
  for (const d of list) {
    last = await probeDevice(d, timeoutMs);
    if (last.kind !== 'answers') return last;
  }
  return last;
}
