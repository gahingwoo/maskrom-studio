// What the "Get ready" page says about the USB devices it sees (UX audit D2).
import { describe, expect, it } from 'vitest';
import { maskromStatus, rockusbStatus } from '../src/shared/maskrom-detect';

const rk3576 = { vendorId: 0x2207, productId: 0x350e, opens: null };

describe('the live MaskROM line', () => {
  it('says nothing is there without a Rockchip device', () => {
    expect(maskromStatus([])).toEqual({ kind: 'none' });
    expect(maskromStatus([{ vendorId: 0x046d, productId: 0xc52b, opens: true }])).toEqual({ kind: 'none' });
  });
  it('finds an RK3576 in MaskROM mode', () => {
    expect(maskromStatus([rk3576])).toEqual({ kind: 'ready' });
    expect(maskromStatus([{ ...rk3576, opens: true }])).toEqual({ kind: 'ready' });
  });
  it('tells a missing WinUSB driver apart (Windows)', () => {
    expect(maskromStatus([{ ...rk3576, opens: false }])).toEqual({ kind: 'no-driver' });
  });
  it('names another Rockchip chip by its USB ID, and several devices as such', () => {
    expect(maskromStatus([{ vendorId: 0x2207, productId: 0x350b, opens: null }])).toEqual({ kind: 'other-soc', pid: '2207:350b' });
    expect(maskromStatus([rk3576, rk3576])).toEqual({ kind: 'several', count: 2 });
  });
  it('looks for the chosen board\'s chip: the RK3566 (TaishanPi 1M) answers 2207:350a', () => {
    const rk3566 = { vendorId: 0x2207, productId: 0x350a, opens: null };
    expect(maskromStatus([rk3566], 0x350a)).toEqual({ kind: 'ready' });
    expect(maskromStatus([rk3566])).toEqual({ kind: 'other-soc', pid: '2207:350a' });
    expect(maskromStatus([rk3576], 0x350a)).toEqual({ kind: 'other-soc', pid: '2207:350e' });
  });
  it('takes a board in Loader mode as ready, and says which mode it is', () => {
    expect(maskromStatus([{ ...rk3576, loader: true }])).toEqual({ kind: 'ready', loader: true });
    expect(maskromStatus([{ ...rk3576, loader: false }])).toStrictEqual({ kind: 'ready' });
    expect(maskromStatus([{ ...rk3576, productId: 0x350b, loader: true }])).toEqual({ kind: 'other-soc', pid: '2207:350b' });
    expect(rockusbStatus([{ productId: 0x350e, service: 'Rockusb', loader: true }], 0x350e)).toEqual({ kind: 'ready', loader: true });
    expect(rockusbStatus([{ productId: 0x350e, service: 'WinUSB', loader: true }], 0x350e)).toEqual({ kind: 'wrong-driver', service: 'WinUSB' });
  });
  it('on Windows, names a board that WebUSB cannot see because another driver has it', () => {
    expect(maskromStatus([], 0x350e, [{ productId: 0x350e, service: 'rockusb' }])).toEqual({ kind: 'wrong-driver', service: 'rockusb' });
    expect(maskromStatus([], 0x350e, [{ productId: 0x350e, service: '' }])).toEqual({ kind: 'no-driver' });
    expect(maskromStatus([], 0x350e, [{ productId: 0x350e, service: 'WinUSB' }])).toEqual({ kind: 'none' });
    expect(maskromStatus([], 0x350e, [{ productId: 0x350a, service: 'rockusb' }])).toEqual({ kind: 'none' });
    // WebUSB's own answer wins when it sees the board
    expect(maskromStatus([rk3576], 0x350e, [{ productId: 0x350e, service: 'rockusb' }])).toEqual({ kind: 'ready' });
  });
});
