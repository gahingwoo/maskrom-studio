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
}

export type MaskromStatus =
  | { kind: 'none' }
  | { kind: 'ready' }
  | { kind: 'no-driver' }
  | { kind: 'other-soc'; pid: string }
  | { kind: 'several'; count: number };

const hex = (n: number) => n.toString(16).padStart(4, '0');

export function maskromStatus(devices: SeenDevice[], pid = RK3576_MASKROM_PID): MaskromStatus {
  const rk = devices.filter((d) => d.vendorId === ROCKCHIP_VID);
  if (rk.length === 0) return { kind: 'none' };
  if (rk.length > 1) return { kind: 'several', count: rk.length };
  const d = rk[0];
  if (d.productId !== pid) return { kind: 'other-soc', pid: `${hex(ROCKCHIP_VID)}:${hex(d.productId)}` };
  if (d.opens === false) return { kind: 'no-driver' };
  return { kind: 'ready' };
}
