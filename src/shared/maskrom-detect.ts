// What the "Get ready" page says about the USB devices it sees (UX audit
// D2): a Rockchip device (vendor 0x2207) with the chosen board's MaskROM
// product ID (0x350e for the RK3576, 0x350a for the RK3566) is a board ready
// to be written; another Rockchip product ID is another SoC; on Windows, a
// device that cannot be opened has no WinUSB driver yet. All boards with one
// SoC answer with the same IDs, so the page names the board the user chose
// and says the chip, not the board, was seen.
// No browser APIs here, so the tests use it directly.

export const ROCKCHIP_VID = 0x2207;
export const RK3576_MASKROM_PID = 0x350e;

export interface SeenDevice {
  vendorId: number;
  productId: number;
  /** Windows: could the device be opened (false: no WinUSB driver)? null when not tried. */
  opens: boolean | null;
  /** Rockchip's Loader mode (an odd USB version) instead of MaskROM. */
  loader?: boolean;
}

export type MaskromStatus =
  | { kind: 'none' }
  /** `loader`: in Loader mode, which the app takes as well (maskrom/loader-mode.ts). */
  | { kind: 'ready'; loader?: true }
  | { kind: 'no-driver' }
  | { kind: 'wrong-driver'; service: string }
  | { kind: 'other-soc'; pid: string }
  | { kind: 'several'; count: number };

const hex = (n: number) => n.toString(16).padStart(4, '0');

/**
 * Windows only: a Rockchip USB device as Plug and Play lists it (main/pnp-rockchip.ts).
 * WebUSB cannot see a device bound to another driver at all, so to WebUSB "no board"
 * and "board on the wrong driver" look the same; Plug and Play tells them apart.
 */
export interface PnpDevice {
  productId: number;
  /** The bound driver's service name ("WinUSB", "rockusb", ...); "" when no driver is installed. */
  service: string;
  /** It has the serial number of a running system's U-Boot, not of the loader this app sends: Loader mode. */
  loader?: boolean;
}

const ready = (loader?: boolean): MaskromStatus => (loader ? { kind: 'ready', loader: true } : { kind: 'ready' });

/**
 * Windows: the state of the chosen board's driver. The app reaches the board through Rockchip's Rockusb
 * driver (src/rockusb), so only a board bound to that is ready.
 */
export function rockusbStatus(pnp: PnpDevice[], pid: number): MaskromStatus {
  if (pnp.length === 0) return { kind: 'none' };
  if (pnp.length > 1) return { kind: 'several', count: pnp.length };
  const d = pnp[0];
  if (d.productId !== pid) return { kind: 'other-soc', pid: `${hex(ROCKCHIP_VID)}:${hex(d.productId)}` };
  if (!d.service) return { kind: 'no-driver' };
  return d.service.toLowerCase() === 'rockusb' ? ready(d.loader) : { kind: 'wrong-driver', service: d.service };
}

const isWinusb = (service: string) => service.toLowerCase() === 'winusb';

export function maskromStatus(devices: SeenDevice[], pid = RK3576_MASKROM_PID, pnp: PnpDevice[] = []): MaskromStatus {
  const rk = devices.filter((d) => d.vendorId === ROCKCHIP_VID);
  if (rk.length === 0) {
    // Seen by Plug and Play but not by WebUSB: bound to another driver (usually the
    // Rockusb driver of Rockchip's own tools), or to none.
    const mine = pnp.filter((d) => d.productId === pid);
    const wrong = mine.find((d) => d.service && !isWinusb(d.service));
    if (wrong) return { kind: 'wrong-driver', service: wrong.service };
    if (mine.some((d) => !d.service)) return { kind: 'no-driver' };
    return { kind: 'none' };
  }
  if (rk.length > 1) return { kind: 'several', count: rk.length };
  const d = rk[0];
  if (d.productId !== pid) return { kind: 'other-soc', pid: `${hex(ROCKCHIP_VID)}:${hex(d.productId)}` };
  if (d.opens === false) return { kind: 'no-driver' };
  return ready(d.loader);
}
