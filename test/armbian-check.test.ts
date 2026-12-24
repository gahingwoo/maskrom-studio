// Armbian beside Windows over MaskROM: the computer cannot read it back, the board's WinPE checks it before it
// changes anything. Here: the SHA-256 values are those of what is written, they are given only to a WinPE that has
// the program, and nothing is said that is not so. The script itself runs in CI on Windows (scripts/armbian-check-win.ts).
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error no types
import lzma from 'lzma-native';
import { expect, it } from 'vitest';
import { armbianSums } from '../src/main/armbian-sums';
import { MESSAGES } from '../src/renderer/messages';
import { readArmbianImage, SLOT_LBA } from '../src/woa/armbian-hybrid';
import { woaBoard } from '../src/woa/boards';
import { bytesSource } from '../src/woa/pieces';
import { planStage, RANGE_CHECKER } from '../src/woa/stage-layout';
import { INSTALL } from '../src/woa/stage-scripts';
import { fakeArmbian } from './armbian-fixture';
import { tempDir } from './temp';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const image = { source: bytesSource(new Uint8Array(1 << 20).fill(0x5a)), name: 'install.wim' as const, sha256: 'ab'.repeat(32), index: 6, edition: 'Windows 11 Pro', build: 22631 };
const winpe = async (name: string) => bytesSource(new Uint8Array(await lzma.decompress(readFileSync(join(__dirname, 'fixtures', name)))));
const plan = async (pe: string, sums: { root: string; fit: string } | null) => planStage({
  board: woaBoard('tspi3m')!, diskBytes: 62008590336, head: new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'tspi3m-emmc-head.bin')).subarray(0, 34 * 512)),
  winpe: await winpe(pe), image, rand: (n) => new Uint8Array(n).fill(9), appVersion: 't', armbian: { parts: readArmbianImage(bytesSource(new Uint8Array(fakeArmbian()))), partitionBytes: 24 * 1024 ** 3, sums } });

it('the SHA-256 values are those of the regions written, and the settings name their places', async () => {
  const dir = tempDir('armbian-sums-'), path = join(dir, 'armbian.img');
  writeFileSync(path, fakeArmbian());
  const seen: number[] = [];
  const sums = (await armbianSums(path, (done, total) => seen.push(done / total)))!;
  expect(seen.at(-1)).toBe(1);
  const p = await plan('winpe-small-checks.img.xz', sums);
  expect(p.armbian!.boardChecks).toBe(true);
  const ini = Object.fromEntries(p.ini.split('\r\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  for (const [key, lba] of [['linux', p.armbian!.firstLba], ['uboot', SLOT_LBA]] as const) {
    const r = p.regions.find((x) => x.lba === lba)!;
    expect(ini[`${key}_offset`]).toBe(String(lba * 512));
    expect(ini[`${key}_bytes`]).toBe(String(r.source.size));
    expect(ini[`${key}_sha256`]).toBe(sha(r.source.read(0, r.source.size)));
  }
  writeFileSync(path, new Uint8Array(1 << 20));
  expect(await armbianSums(path, () => {})).toBeNull();
  rmSync(dir, { recursive: true });
});

it('an older WinPE, or no values: nothing is asked of the board', async () => {
  const some = { root: 'a'.repeat(64), fit: 'b'.repeat(64) };
  for (const [pe, sums] of [['winpe-small.img.xz', some], ['winpe-small-checks.img.xz', null]] as const) {
    const p = await plan(pe, sums);
    expect(p.armbian!.boardChecks).toBe(false);
    expect(p.ini).not.toMatch(/(linux|uboot)_sha256/);
    expect(p.ini).toMatch(/\r\nlinux_offset=\d+\r\n/);
  }
  await expect(plan('winpe-small-checks.img.xz', { root: 'x', fit: 'y' })).rejects.toThrow(/SHA-256/);
});

it('the check comes after the image and before anything is changed, and a difference stops', () => {
  const at = (s: string) => { expect(INSTALL.split(s)).toHaveLength(2); return INSTALL.indexOf(s); };
  const check = at('if defined W_linux_sha256 call :checkarmbian || goto :badarmbian');
  expect(check).toBeGreaterThan(at('certutil -hashfile'));
  for (const s of ['echo delete partition override', 'echo create partition efi size=260 offset=', 'dism /English /Apply-Image']) expect(check, s).toBeLessThan(at(s));
  expect(INSTALL).toContain(`%PE%\\${RANGE_CHECKER.replace('/', '\\')}`);
});

it('the page says that the board checks Armbian only where it does', () => {
  expect(MESSAGES['result.few.armbian.board'].en).toMatch(/before it installs Windows/);
  expect(MESSAGES['result.few.armbian'].en).toMatch(/the board does not check it/);
  const run = readFileSync(join(__dirname, '..', 'src', 'renderer', 'use-run.ts'), 'utf8');
  expect(run).toMatch(/boardChecks \? 'result\.few\.armbian\.board' : 'result\.few\.armbian'/);
});
