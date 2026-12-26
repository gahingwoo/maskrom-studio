// A factory update.img as a card that starts the maker's system
// (src/woa/factory-card.ts), the card compared byte by byte, and read by sfdisk.
import { spawnSync } from 'node:child_process';
import { closeSync, ftruncateSync, mkdtempSync, openSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { driveJobMinBytes, planDriveJob } from '../src/helper/board-write';
import { translateMessage } from '../src/shared/i18n';
import { MESSAGE_PATTERNS } from '../src/renderer/messages';
import { armbianTargets } from '../src/woa/armbian-alone';
import { WOA_BOARDS, woaBoard, type BoardId } from '../src/woa/boards';
import { factoryCardMinBytes, factoryCardProblem, planFactoryCard } from '../src/woa/factory-card';
import { parsePrimaryGpt } from '../src/woa/gpt';
import { loaderBlock } from '../src/woa/loader-block';
import { bytesSource } from '../src/woa/pieces';
import { readUpdateImage } from '../src/woa/rkfw';
import { simpleTasks } from '../src/woa/simple-mode';
import { LOADER, synthSparse, synthUpdateImg } from './update-fixture';

const TABLE = 'mtdparts=:0x00002000@0x00004000(uboot),0x00000800@0x00006000(misc),0x00020000@0x00006800(boot),-@0x00026800(userdata:grow)';
const PARAMETER = `FIRMWARE_VER: 1.0\nTYPE: GPT\nCMDLINE: ${TABLE}\nuuid:userdata=614e0000-0000-4b53-8000-1d28000054a9\n`;
const CARD = 512 << 20;
const board = (id: string) => woaBoard(id as BoardId)!;
let seed = 1;
const rand = (n: number) => Uint8Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16);
const image = (o: Parameters<typeof synthUpdateImg>[0] = {}) => synthUpdateImg({ parameter: PARAMETER, sparse: synthSparse(7), ...o });
const plan = (id: string, file: Uint8Array, cardBytes = CARD) => planFactoryCard({ board: board(id), file: bytesSource(file), img: readUpdateImage(bytesSource(file)), cardBytes, rand });
const regionsOf = (p: ReturnType<typeof plan>) => { if ('stop' in p) throw new Error(p.stop); return p.regions; };
/** The first MiB of old data every sector of a used card may hold. */
function card(regions: ReturnType<typeof regionsOf>, from: number, sectors: number): Uint8Array {
  const out = new Uint8Array(sectors * 512).fill(0xee);
  for (const r of regions) {
    const a = Math.max(r.lba, from); const b = Math.min(r.lba + r.source.size / 512, from + sectors);
    if (a < b) out.set(r.source.read((a - r.lba) * 512, (b - a) * 512), (a - from) * 512);
  }
  return out;
}

describe('a card that starts the factory system', () => {
  it('has the table, the loader and the partitions where they are on the eMMC, the table last', () => {
    const r = regionsOf(plan('cm5io', image()));
    expect(r.at(-1)).toMatchObject({ lba: 0 });
    expect(r.at(-2)).toMatchObject({ lba: 64 });
    expect(r.every((x) => x.source.size > 0 && x.source.size % 512 === 0)).toBe(true);
    const gpt = parsePrimaryGpt(card(r, 0, 34));
    expect(gpt.partitions.map((p) => [p.name, p.firstLba])).toEqual([['uboot', 0x4000], ['misc', 0x6000], ['boot', 0x6800], ['userdata', 0x26800]]);
    expect(gpt.partitions[3].lastLba).toBe(CARD / 512 - 34);
    const block = loaderBlock(LOADER);
    expect(card(r, 64, Math.ceil(block.length / 512)).slice(0, block.length)).toEqual(block);
    expect(card(r, 0x4000, 8).every((x) => x === 0x55)).toBe(true);
    // boot.img is 6000 bytes: the rest of its last sector is zeros, what follows is left.
    const boot = card(r, 0x6800, 13);
    expect([boot[5999], boot[6000], boot[6143], boot[6144]]).toEqual([0xbb, 0, 0, 0xee]);
    // The sparse image unpacked: data, a hole, the filled blocks.
    expect(card(r, 0x26800, 1)[0]).toBe(7);
    expect(Array.from(card(r, 0x26800 + 12 * 8, 1).slice(0, 4))).toEqual([1, 2, 3, 4]);
    // misc is not in the package: an old "boot-recovery" there would start an upgrade.
    expect(card(r, 0x6000, 0x800).every((x) => x === 0)).toBe(true);
    expect(card(r, CARD / 512 - 1, 1).slice(0, 8)).toEqual(new TextEncoder().encode('EFI PART'));
  });

  it('says which card is large enough, and refuses a smaller one', () => {
    const file = image();
    const min = factoryCardMinBytes(readUpdateImage(bytesSource(file)));
    expect(min).toBe(0x26800 * 512 + (256 << 20) + 33 * 512);
    regionsOf(plan('cm5io', file, min));
    const small = plan('cm5io', file, 64 << 20) as { stop: string };
    expect(small.stop).toMatch(/^The card is 0\.1 GB; this update\.img needs at least 0\.3 GB\. Nothing was written\.$/);
    expect(translateMessage(small.stop, MESSAGE_PATTERNS, 'zh-CN')).toBe('这张卡是 0.1 GB；这个 update.img 至少需要 0.3 GB。没有写入任何内容。');
  });

  it('is offered on the boards whose BootROM starts a card, in both modes, never on the 3M or ROCK 4D', () => {
    expect(WOA_BOARDS.filter((b) => b.factoryCard).map((b) => b.id)).toEqual(['cm5io', 'tspi1m', 'tspi4m']);
    for (const b of WOA_BOARDS) expect(simpleTasks(b).includes('factory-card'), b.id).toBe(!!b.factoryCard);
    expect(plan('tspi3m', image())).toEqual({ stop: 'The JLCLab (LCKFB) TaishanPi 3M does not start a factory system from an SD card. Nothing was written.' });
    expect(WOA_BOARDS.map((b) => armbianTargets(b))).toEqual([['emmc', 'drive'], ['emmc', 'drive'], ['drive'], ['emmc', 'drive'], ['emmc', 'drive'], ['emmc']]);
  });

  it('takes a package only for the board\'s chip; the RK3566\'s may say RK3568', () => {
    const problem = (id: string, o: Parameters<typeof image>[0]) => factoryCardProblem(board(id), readUpdateImage(bytesSource(image(o))));
    expect(problem('cm5io', {})).toBeNull();
    expect(problem('tspi4m', {})).toBe('This update.img is for RK3576, not RK3588.');
    expect(problem('tspi1m', { chip: 0x33353838 })).toBe('This update.img is for RK3588, not RK3566.');
    const rk3568 = { chip: 0x33353638, loaderChip: 0x33353638 };
    expect(problem('tspi1m', rk3568)).toBeNull();
    expect(problem('cm5io', rk3568)).toBe('This update.img is for RK3568, not RK3576.');
    expect(translateMessage('This update.img is for RK3576, not RK3588.', MESSAGE_PATTERNS, 'zh-CN')).toBe('这个 update.img 适用于 RK3576，不是 RK3588。');
  });

  it('refuses Android on the TaishanPi 1M only, and a parameter.txt without GPT', () => {
    const android = image({ chip: 0x33353638, loaderChip: 0x33353638, parameter: PARAMETER.replace('(misc)', '(super)') });
    expect(factoryCardProblem(board('tspi1m'), readUpdateImage(bytesSource(android)))).toMatch(/holds Android/);
    expect(factoryCardProblem(board('cm5io'), readUpdateImage(bytesSource(image({ parameter: PARAMETER.replace('(misc)', '(vbmeta)') }))))).toBeNull();
    expect(plan('cm5io', image({ parameter: PARAMETER.replace('TYPE: GPT\n', '') }))).toMatchObject({ stop: expect.stringMatching(/no GPT partition table/) });
  });

  it('refuses what would run into another partition: a sparse image, overlapping entries', () => {
    const tiny = PARAMETER.replace('-@0x00026800(userdata:grow)', '0x00000010@0x00026800(userdata),-@0x00026810(rest:grow)');
    expect(plan('cm5io', image({ parameter: tiny }))).toMatchObject({ stop: expect.stringMatching(/more data for the userdata partition than the partition takes/) });
    const overlap = PARAMETER.replace('0x00000800@0x00006000(misc)', '0x00001000@0x00006000(misc)');
    expect(plan('cm5io', image({ parameter: overlap }))).toMatchObject({ stop: expect.stringMatching(/misc and boot of this update.img overlap/) });
  });

  it('refuses a damaged loader before anything is written', () => {
    const loader = LOADER.slice(); loader[9000] ^= 1;
    expect(plan('cm5io', image({ loader }))).toEqual({ stop: 'The boot loader in this package cannot be used: its checksum is wrong. Nothing was written.' });
  });

  it('is planned from the job file as the writer process gets it, and sfdisk accepts the table', () => {
    const dir = mkdtempSync(join(tmpdir(), 'factory-card-'));
    try {
      const path = join(dir, 'update.img');
      writeFileSync(path, image());
      const job = { kind: 'factory-card' as const, device: '/dev/none', expect: null, boardId: 'cm5io', image: path };
      expect(driveJobMinBytes(job)).toBeLessThan(CARD);
      const p = planDriveJob(job, CARD);
      if ('stop' in p) throw new Error(p.stop);
      const disk = join(dir, 'card.img');
      const fd = openSync(disk, 'w');
      ftruncateSync(fd, CARD);
      for (const r of p.regions) writeSync(fd, r.source.read(0, r.source.size), 0, r.source.size, r.lba * 512);
      closeSync(fd);
      p.close();
      const out = spawnSync('sfdisk', ['--verify', disk], { encoding: 'utf8' });
      if (out.error) return; // no sfdisk here
      expect(`${out.stdout}${out.stderr}`).toMatch(/No errors detected/);
      const list = JSON.parse(spawnSync('sfdisk', ['--json', disk], { encoding: 'utf8' }).stdout).partitiontable;
      expect(list.partitions.map((x: { name: string; uuid: string }) => [x.name, x.uuid.toLowerCase()])[3]).toEqual(['userdata', '614e0000-0000-4b53-8000-1d28000054a9']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
