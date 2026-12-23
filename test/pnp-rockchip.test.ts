// Windows Plug and Play answer for Rockchip USB devices (main/pnp-rockchip.ts).
import { describe, expect, it } from 'vitest';
import { parsePnp } from '../src/main/pnp-rockchip';

describe('parsing the Plug and Play list', () => {
  it('reads one device (ConvertTo-Json gives an object) and several (an array)', () => {
    expect(parsePnp('{"id":"USB\\\\VID_2207&PID_350E\\\\5&1A2B","service":"rockusb"}')).toEqual([{ productId: 0x350e, service: 'rockusb' }]);
    expect(parsePnp('[{"id":"USB\\\\VID_2207&PID_350E\\\\5&1&0&1","service":"WinUSB"},{"id":"USB\\\\VID_2207&PID_350A\\\\5&1&0&2","service":""}]'))
      .toEqual([{ productId: 0x350e, service: 'WinUSB' }, { productId: 0x350a, service: '' }]);
  });
  it('knows Loader mode by a serial number that is not the one of the loader this app sends', () => {
    const one = (serial: string) => parsePnp(`{"id":"USB\\\\VID_2207&PID_350E${serial}","service":"Rockusb"}`)[0];
    expect(one('\\\\C3D9B8674F4B94F6').loader).toBe(true);
    for (const s of ['\\\\ROCKCHIP', '\\\\Rockchip', '\\\\5&1A60D403&0&1', '\\\\', '']) expect(one(s), s).toStrictEqual({ productId: 0x350e, service: 'Rockusb' });
  });
  it('skips interfaces of composite devices, other text and nothing at all', () => {
    expect(parsePnp('{"id":"USB\\\\VID_2207&PID_0006&MI_00\\\\1","service":"WinUSB"}')).toEqual([]);
    expect(parsePnp('')).toEqual([]);
    expect(parsePnp('not json')).toEqual([]);
    expect(parsePnp('{"id":null,"service":null}')).toEqual([]);
  });
});
