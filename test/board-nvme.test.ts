// Windows onto the NVMe drive already in the board, from an SD card (target board-nvme, ROCK 4D):
// the plan for the card, the card as written (real file system tools), and the install script's
// rules for finding the drive on the board.
import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, readSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planStage } from '../src/woa/stage-layout';
import { minDiskBytes, windowsOnNvme, woaBoard } from '../src/woa/boards';
import { parsePrimaryGpt } from '../src/woa/gpt';
import { bytesSource, type ByteSource } from '../src/woa/pieces';
import { INSTALL, LAUNCHER } from '../src/woa/stage-scripts';
import { simpleHybrid, simpleWindowsTarget } from '../src/woa/simple-mode';
import { targetProblem, targetUntested } from '../src/shared/windows-version';

const has = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args); return r.status !== null && !r.error; };
const tools = has('mkfs.vfat', ['--help']) && has('mcopy', ['--version']) && has('sgdisk', ['--version']) && has('sfdisk', ['--version']);
const env = { ...process.env, MTOOLS_SKIP_CHECK: '1' };
const rand = (() => { let x = 7; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); })();
const rock4d = woaBoard('rock4d')!;
const image = { source: bytesSource(new Uint8Array(5 << 20).fill(0x5a)), name: 'install.wim' as const, sha256: 'ab'.repeat(32), index: 6, edition: 'Windows 11 Pro', build: 22631 };
const CARD = 15931539456; // a 16 GB SD card

function fileSource(path: string): ByteSource {
  const fd = openSync(path, 'r');
  const size = Number(execFileSync('stat', ['-c%s', path], { encoding: 'utf8' }).trim());
  return { size, read(p, n) { const b = Buffer.alloc(n); readSync(fd, b, 0, n, p); return new Uint8Array(b.buffer, b.byteOffset, n); } };
}

/** A small stand-in for woa-rockchip's winpe.img (as stage-layout.test.ts makes it). */
function fakeWinpe(dir: string): string {
  const fat = join(dir, 'fat.img');
  execFileSync('truncate', ['-s', '64M', fat]);
  execFileSync('mkfs.vfat', ['-F', '32', '-n', 'WINPE', fat]);
  const put = (path: string, data: string | Buffer) => {
    const f = join(dir, 'tmpfile');
    writeFileSync(f, data);
    execFileSync('mcopy', ['-i', fat, f, `::/${path}`], { env });
  };
  for (const d of ['EFI', 'EFI/Boot', 'sources', 'woa-drivers', 'woa-drivers/dwcsdhc', 'woa-debug']) execFileSync('mmd', ['-i', fat, `::/${d}`], { env });
  put('EFI/Boot/bootaa64.efi', Buffer.alloc(1804232, 1));
  put('sources/boot.wim', Buffer.alloc(3 << 20, 2));
  put('woa-drivers/dwcsdhc/dwcsdhc.inf', '[Version]\r\n');
  put('woa-drivers/dwcsdhc/dwcsdhc.cat', readFileSync(join(__dirname, 'fixtures', 'woa-rk3576-0.1.1-dwcsdhc.cat')));
  put('woa-debug/collect.cmd', Buffer.alloc(14566, 'r'));
  const img = join(dir, 'winpe.img');
  execFileSync('truncate', ['-s', String(66 << 20), img]);
  execFileSync('sgdisk', ['-o', '-n', `1:2048:${2048 + (64 << 11) - 1}`, '-t', '1:0700', '-c', '1:WINPE', img]);
  const fd = openSync(img, 'r+');
  writeSync(fd, readFileSync(fat), 0, 64 << 20, 1 << 20);
  closeSync(fd);
  return img;
}

describe('board-nvme: the target and its choices', () => {
  it('is the ROCK 4D\'s first target, with the M.2 slot\'s PCIe root complex, and no other board has it', () => {
    expect(rock4d.windowsTargets[0]).toBe('board-nvme');
    expect(rock4d.boardNvme?.locationPrefix).toBe('PCIROOT(0)#');
    for (const b of ['tspi3m', 'cm5io', 'tspi1m']) expect(woaBoard(b)!.windowsTargets).not.toContain('board-nvme');
    expect(windowsOnNvme('board-nvme')).toBe(true);
    expect(minDiskBytes('board-nvme')).toBeLessThan(CARD);
    expect(minDiskBytes('sd')).toBe(30e9);
  });

  it('is Simple mode\'s Windows target on the ROCK 4D; with Armbian the enclosure stays, the eMMC boards are unchanged', () => {
    expect(simpleWindowsTarget(rock4d)).toBe('board-nvme');
    expect(simpleWindowsTarget(rock4d, true)).toBe('nvme');
    expect(simpleHybrid(rock4d)).toBe(true);
    expect(simpleWindowsTarget(woaBoard('cm5io')!)).toBe('emmc');
    expect(simpleWindowsTarget(woaBoard('tspi3m')!)).toBe('emmc');
  });

  it('treats Windows 10 as on any NVMe drive: untested, refused unless accepted', () => {
    const w10 = { family: 'win10', tested: 'yes' } as unknown as Parameters<typeof targetUntested>[0];
    expect(targetUntested(w10, 'board-nvme')).toBe('win10-nvme');
    expect(targetProblem(w10, 'board-nvme')).toBe('ver.nvme.blocked');
    expect(targetProblem(w10, 'board-nvme', ['win10-nvme'])).toBeNull();
  });

  it('refuses another layout, a board without the target and a card too small', () => {
    const tiny = { head: new Uint8Array(34 * 512), winpe: bytesSource(new Uint8Array(1)), image, rand, appVersion: 't' };
    expect(() => planStage({ board: woaBoard('cm5io')!, target: 'board-nvme', diskBytes: CARD, ...tiny })).toThrow(/NVMe drive in the board from an SD card on the ArmSoM CM5-IO/);
    expect(() => planStage({ board: rock4d, target: 'board-nvme', diskBytes: 8e9, ...tiny })).toThrow(/SD card is 8\.0 GB; at least 14 GB/);
    expect(() => planStage({ board: rock4d, target: 'board-nvme', diskBytes: CARD, ...tiny,
      layout: { windowsBytes: 40 * 1024 ** 3, rest: 'unallocated', dataLabel: 'Data', linuxReserveBytes: 0 } })).toThrow(/whole NVMe drive/);
  });
});

describe('board-nvme: the SD card as written', () => {
  it.skipIf(!tools)('holds WinPE with the launcher and the image, and tells WinPE to find the NVMe drive', () => {
    const dir = mkdtempSync(join(tmpdir(), 'board-nvme-'));
    const plan = planStage({ board: rock4d, target: 'board-nvme', diskBytes: CARD, head: new Uint8Array(34 * 512), winpe: fileSource(fakeWinpe(dir)), image, rand, appVersion: 't' });
    // What the configure steps see is Windows on NVMe; the staged disk is the card.
    expect(plan.ini).toMatch(/\r\ntarget=nvme\r\nstage_disk=sd\r\nnvme_location=PCIROOT\(0\)#\r\nnvme_location_len=11\r\nfw_offset=none\r\n/);
    expect(plan.ini).toMatch(/\r\nos_setup_pending=1\r\n/);
    expect(plan.armbian).toBeNull();

    const disk = join(dir, 'card.img');
    execFileSync('truncate', ['-s', String(CARD), disk]);
    const fd = openSync(disk, 'r+');
    for (const r of plan.regions) {
      for (let off = 0; off < r.source.size; off += 8 << 20) {
        const n = Math.min(8 << 20, r.source.size - off);
        writeSync(fd, r.source.read(off, n), 0, n, r.lba * 512 + off);
      }
    }
    closeSync(fd);
    const t = parsePrimaryGpt(fileSource(disk).read(0, 34 * 512));
    expect(t.diskGuid).toBe(plan.diskGuid);
    expect(t.partitions.map((p) => p.name)).toEqual(['WOA-STAGE-BOOT', 'WOA-STAGE-DATA']);
    expect(spawnSync('sfdisk', ['--verify', disk], { encoding: 'utf8' }).stdout).not.toMatch(/corrupt|mismatch/i);
    const peAt = `${disk}@@${plan.bootFirst * 512}`;
    expect(execFileSync('mtype', ['-i', peAt, '::/woa-debug/collect.cmd'], { env, encoding: 'latin1' })).toBe(LAUNCHER.replace(/\n/g, '\r\n'));
    expect(spawnSync('mdir', ['-i', peAt, '::/EFI/Boot'], { env, encoding: 'latin1' }).stdout).toMatch(/bootaa64/i);
    // SetupComplete.cmd on the staging volume takes the os-setup-pending marker away again.
    const raw = Buffer.from(fileSource(disk).read(plan.dataFirst * 512, plan.regions.find((r) => r.label === 'Windows image')!.source.size));
    expect(raw.indexOf('stage_disk=sd')).toBeGreaterThan(0);
    expect(raw.indexOf('os-setup-pending')).toBeGreaterThan(0);
    const fsck = ['fsck.exfat'].find((c) => has(c, ['-V']));
    if (fsck) {
      const vol = join(dir, 'data.img');
      writeFileSync(vol, raw);
      const dataPart = t.partitions.find((p) => p.name === 'WOA-STAGE-DATA')!;
      execFileSync('truncate', ['-s', String((dataPart.lastLba - dataPart.firstLba + 1) * 512), vol]);
      expect(spawnSync(fsck, ['-n', vol]).status).toBe(0);
    }
    execFileSync('rm', ['-rf', dir]);
  }, 120000);
});

describe('board-nvme: how WinPE picks the drive (woa-stage.cmd)', () => {
  const sub = (label: string) => {
    const at = INSTALL.indexOf(`\n:${label}\n`);
    expect(at, label).toBeGreaterThan(0);
    const end = INSTALL.indexOf('\n:', at + label.length + 3);
    return INSTALL.slice(at, end < 0 ? undefined : end);
  };

  it('takes only a disk diskpart calls NVMe, behind the slot\'s root complex, never USB, never the staged card', () => {
    const c = sub('nvmecheck');
    expect(c).toMatch(/echo detail disk/);
    expect(c).toMatch(/if \/i "!TYP!"=="NVMe" set HIT=1/);
    expect(c).toMatch(/set "HEAD=!LOC:~0,%W_nvme_location_len%!"\nif \/i not "!HEAD!"=="!W_nvme_location!" set HIT=/);
    expect(c).toMatch(/if not "!LOC:USB=!"=="!LOC!" set HIT=/);
    expect(c).toMatch(/if "%D%"=="%SDDISK%" set HIT=/);
    // The PCIe location holds ( and ): never read with %...% inside a block.
    expect(c).not.toMatch(/%W_nvme_location%|%LOC%/);
  });

  it('stops unless exactly one disk is found', () => {
    expect(sub('findnvme')).toMatch(/if "%NVN%"=="1" exit \/b 0[\s\S]*exit \/b 1/);
  });

  it('shows the drive and asks for ERASE before anything on it is changed, then erases only that disk', () => {
    const conf = sub('confirmnvme');
    expect(conf).toMatch(/!NVMODEL![\s\S]*!NVLOC![\s\S]*set \/p ANS=Type ERASE[\s\S]*if "!ANS!"=="ERASE"/);
    expect(conf).toMatch(/LSS 32/);
    expect(INSTALL.indexOf('call :confirmnvme || goto :end')).toBeLessThan(INSTALL.indexOf('call :partnvme'));
    const part = sub('partnvme');
    expect(part).toMatch(/if "%DISK%"=="%SDDISK%" exit \/b 1\nif not defined NVDISK exit \/b 1\nif not "%DISK%"=="%NVDISK%" exit \/b 1/);
    expect(part.indexOf('if "%DISK%"=="%SDDISK%"')).toBeLessThan(part.indexOf('echo clean'));
    // clean appears only for the NVMe drive: the eMMC path never cleans a disk.
    expect(INSTALL.match(/echo clean/g)).toHaveLength(1);
  });

  it('takes WinPE off the card afterwards and says to take it out; the eMMC path is unchanged', () => {
    const done = sub('sddone');
    expect(done).toMatch(/ren "%PE%\\EFI\\Boot\\bootaa64\.efi"/);
    expect(done).toMatch(/ren "%PE%\\sources\\boot\.wim"/);
    expect(done).toMatch(/ren "%STAGE%\\woa-stage\.ini"/);
    expect(done).toMatch(/TAKE THE SD CARD OUT/);
    expect(INSTALL).toMatch(/if \/i "%W_stage_disk%"=="sd" goto :sddone\nrem --- 5\. remove/);
    expect(INSTALL).toMatch(/delete volume override[\s\S]*extend/);
  });
});
