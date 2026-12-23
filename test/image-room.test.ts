// Which Windows images are refused when they are chosen because no eMMC of the board holds them (image-room.ts).
import { describe, expect, it } from 'vitest';
import { woaBoard } from '../src/woa/boards';
import { largestImage } from '../src/woa/image-room';
import { MIN_WINDOWS_BYTES } from '../src/woa/stage-layout';

const GB = 1e9;

describe('largestImage', () => {
  it('the TaishanPi 1M (16 GB): one edition fits, the image of a volume licence ISO does not', () => {
    const r = largestImage(woaBoard('tspi1m')!, 'emmc')!;
    expect(r.emmcGB).toBe(16);
    expect(r.bytes).toBeGreaterThan(4.6 * GB);
    expect(r.bytes).toBeLessThan(4.8 * GB);
  });
  it('never the limit on the boards sold with 128 GB', () => {
    for (const id of ['tspi3m', 'cm5io', 'tspi4m']) expect(largestImage(woaBoard(id)!, 'emmc')!.bytes, id).toBeGreaterThan(100 * GB);
  });
  it('uses the staged install\'s own smallest Windows', () => {
    expect(largestImage(woaBoard('tspi3m')!, 'emmc')!.bytes).toBe(128 * GB - 64 * 1024 ** 2 - 500e6 - MIN_WINDOWS_BYTES);
  });
  it('says nothing about cards and drives', () => {
    expect(largestImage(woaBoard('cm5io')!, 'nvme')).toBeNull();
    expect(largestImage(woaBoard('rock4d')!, 'board-nvme')).toBeNull();
  });
});
