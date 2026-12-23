// The eMMC sizes the CM5 module and the TaishanPi 3M are sold with (32, 64 and 128 GB): every install
// that writes the eMMC takes each of them, and its layout stays inside the disk, aligned, with the
// backup table at the very end and Armbian's partition where its resize leaves the table alone.
// Only the 32 GB CM5 and the 64 GB TaishanPi have run on a board; the other sizes are tested here only.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emmcSizeProblem, emmcSizesText, woaBoard } from '../src/woa/boards';
import { planStage } from '../src/woa/stage-layout';
import { planArmbianAlone, ALONE_FIRST_LBA } from '../src/woa/armbian-alone';
import { emmcStorageProblem } from '../src/woa/armbian-once';
import { readArmbianImage, resizeLeavesTableAlone, SLOT_LBA } from '../src/woa/armbian-hybrid';
import { FIRMWARE_FIRST_LBA, FIRMWARE_LAST_LBA, parsePrimaryGpt, SECTOR } from '../src/woa/gpt';
import { bytesSource, type ByteSource } from '../src/woa/pieces';
import { setupComplete } from '../src/woa/setup-files';
import { hostBuildFiles } from '../src/woa/host-build';
import { HOST_BUILD } from '../src/woa/stage-scripts';
import { fakeArmbian } from './armbian-fixture';

const has = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args); return r.status !== null && !r.error; };
const tools = has('mkfs.vfat', ['--help']) && has('mcopy', ['--version']) && has('sgdisk', ['--version']);
// The board's eMMC head as edk2-rk3576's eMMC image writes it: its GPT was made for a 62 GB disk, so on a
// 32 GB eMMC it points past the end and on a 128 GB one it stops in the middle. The layouts ignore all but
// the firmware partition's entry.
const head = new Uint8Array(readFileSync(join(__dirname, 'fixtures', 'tspi3m-emmc-head.bin')));
const rand = (() => { let x = 3; return (n: number) => Uint8Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) >>> 0; return x >>> 24; }); })();
const GiB = 1024 ** 3;

/** Sizes as eMMC parts report them: the two seen on boards, and a 128 GB part (KLMDG4UCTA class). */
const SIZES = { '32 GB': 31272730624, '64 GB': 62008590336, '128 GB': 125069950976 } as const;
const BOARDS = ['cm5io', 'tspi3m'] as const;

const image = { source: bytesSource(new Uint8Array(5 << 20).fill(0x5a)), name: 'install.wim' as const, sha256: 'ab'.repeat(32), index: 6, edition: 'Windows 11 Pro', build: 22631 };

/** A WinPE volume the layout accepts, built once from a FAT32 image made with mkfs.vfat and mtools. */
let winpe: ByteSource | null = null;
function fakeWinpe(): ByteSource {
  winpe ??= makeWinpe();
  return winpe;
}
function makeWinpe(): ByteSource {
  const dir = mkdtempSync(join(tmpdir(), 'emmc-sizes-'));
  const fat = join(dir, 'fat.img');
  const run = (c: string, a: string[]) => { const r = spawnSync(c, a, { env: { ...process.env, MTOOLS_SKIP_CHECK: '1' } }); if (r.status !== 0) throw new Error(`${c} ${a.join(' ')}: ${r.stderr}`); };
  run('truncate', ['-s', '40M', fat]);
  run('mkfs.vfat', ['-F', '32', '-n', 'WINPE', fat]);
  for (const d of ['EFI', 'EFI/Boot', 'sources', 'woa-drivers', 'woa-drivers/dwcsdhc', 'woa-debug']) run('mmd', ['-i', fat, `::/${d}`]);
  const put = (path: string, data: string | Buffer) => { const f = join(dir, 'f'); writeFileSync(f, data); run('mcopy', ['-i', fat, f, `::/${path}`]); };
  put('EFI/Boot/bootaa64.efi', Buffer.alloc(4096, 1));
  put('sources/boot.wim', Buffer.alloc(4096, 2));
  put('woa-drivers/dwcsdhc/dwcsdhc.inf', '[Version]\r\n');
  put('woa-debug/collect.cmd', Buffer.alloc(14566, 'r'));
  const vol = new Uint8Array(readFileSync(fat));
  // One partition at sector 2048, as woa-rk3576's winpe.img has.
  const sg = join(dir, 'winpe.img');
  writeFileSync(sg, new Uint8Array(2048 * SECTOR + vol.length + 34 * SECTOR));
  run('sgdisk', ['-o', '-n', `1:2048:${2048 + vol.length / SECTOR - 1}`, '-t', '1:0700', sg]);
  const out = new Uint8Array(readFileSync(sg));
  rmSync(dir, { recursive: true, force: true });
  out.set(vol, 2048 * SECTOR);
  return bytesSource(out);
}

/** Every check a layout has to pass on a disk of `bytes`. */
function checkTable(primary: Uint8Array, backup: { lba: number; size: number }, bytes: number) {
  const sectors = Math.floor(bytes / SECTOR);
  const t = parsePrimaryGpt(primary);
  // The backup header is the last sector, its entries the 32 before it, and nothing is used past them.
  expect(t.backupLba).toBe(sectors - 1);
  expect(t.lastUsable).toBe(sectors - 34);
  expect(backup.lba).toBe(sectors - 33);
  expect(backup.lba + backup.size / SECTOR).toBe(sectors);
  // The firmware partition is kept where the firmware expects it.
  expect(t.partitions[0]).toMatchObject({ name: 'firmware', firstLba: FIRMWARE_FIRST_LBA, lastLba: FIRMWARE_LAST_LBA });
  const sorted = [...t.partitions].sort((a, b) => a.firstLba - b.firstLba);
  for (const [i, p] of sorted.entries()) {
    expect(p.firstLba).toBeGreaterThanOrEqual(t.firstUsable);
    expect(p.lastLba).toBeLessThanOrEqual(t.lastUsable);
    // Everything after the firmware starts on a MiB boundary.
    if (p.firstLba !== FIRMWARE_FIRST_LBA) expect(p.firstLba % 2048).toBe(0);
    if (i > 0) expect(p.firstLba).toBeGreaterThan(sorted[i - 1].lastLba);
  }
  return t;
}

describe('eMMC sizes', () => {
  it('takes every eMMC the boards are sold with, and nothing much smaller or larger', () => {
    for (const id of BOARDS) {
      const b = woaBoard(id)!;
      expect(b.emmc!.sizesGB).toEqual([32, 64, 128]);
      expect(emmcSizesText(b)).toBe('32, 64 or 128 GB');
      for (const bytes of Object.values(SIZES)) {
        expect(emmcSizeProblem(b, bytes)).toBeNull();
        expect(emmcStorageProblem(b, bytes)).toBeNull();
      }
      // The SPI NOR flash, a small eMMC or card, and something bigger than any eMMC sold.
      for (const bytes of [16 * 1024 * 1024, 16e9, 27.9e9, 128.1e9, 256e9]) {
        expect(emmcSizeProblem(b, bytes)).toMatch(/^not the size of the .*'s eMMC \(32, 64 or 128 GB, at least 28 GB\)$/);
      }
    }
    expect(emmcSizeProblem(woaBoard('rock4d')!, 64e9)).toMatch(/has none/);
  });

  for (const id of BOARDS) {
    for (const [name, bytes] of Object.entries(SIZES)) {
      it.skipIf(!tools)(`stages Windows onto a ${name} ${id} eMMC, Windows taking the rest`, () => {
        const plan = planStage({ board: woaBoard(id)!, diskBytes: bytes, head, winpe: fakeWinpe(), image, rand, appVersion: 't' });
        const backup = plan.regions.find((r) => r.label === 'backup partition table')!;
        const primary = plan.regions[plan.regions.length - 1];
        expect(primary.lba).toBe(0);
        const t = checkTable(primary.source.read(0, 34 * SECTOR), { lba: backup.lba, size: backup.source.size }, bytes);
        expect(t.partitions.map((p) => p.name)).toEqual(['firmware', 'WOA-STAGE-BOOT', 'WOA-STAGE-DATA']);
        // The staging volumes sit at the end; Windows gets everything from 64 MiB up to them.
        const stage = t.partitions.find((p) => p.name === 'WOA-STAGE-DATA')!;
        expect(stage.lastLba).toBeGreaterThan(t.lastUsable - 2048);
        expect(plan.windowsBytes).toBeGreaterThan(bytes - 64 * 1024 * 1024 - 200 * 1024 * 1024);
        expect(plan.ini).toContain(`\r\ndisk_bytes=${bytes}\r\n`);
        // Every region lies within the disk.
        for (const r of plan.regions) expect(r.lba * SECTOR + r.source.size).toBeLessThanOrEqual(bytes);
      }, 60000);

      it.skipIf(!tools)(`puts Armbian at the end of a ${name} ${id} eMMC next to Windows`, () => {
        const parts = readArmbianImage(bytesSource(fakeArmbian()));
        const armbianBytes = 12 * GiB;
        if (name === '32 GB') {
          // Windows alone needs 32 GiB: no share of this eMMC is small enough for Armbian.
          for (const partitionBytes of [4 * GiB, armbianBytes, 24 * GiB, 40 * GiB]) {
            expect(() => planStage({ board: woaBoard(id)!, diskBytes: bytes, head, winpe: fakeWinpe(), image, rand, appVersion: 't', armbian: { parts, partitionBytes } }))
              .toThrow('The eMMC on this board has 31.3 GB (31272730624 bytes), which is too small for Windows and Armbian together: Windows alone needs 32 GB. Use a board with 64 GB or more, or install only one of the two. Nothing was written.');
          }
          return;
        }
        const plan = planStage({ board: woaBoard(id)!, diskBytes: bytes, head, winpe: fakeWinpe(), image, rand, appVersion: 't', armbian: { parts, partitionBytes: armbianBytes } });
        const backup = plan.regions.find((r) => r.label === 'backup partition table')!;
        const t = checkTable(plan.regions[plan.regions.length - 1].source.read(0, 34 * SECTOR), { lba: backup.lba, size: backup.source.size }, bytes);
        const a = t.partitions.find((p) => p.name === 'Armbian')!;
        expect((a.lastLba - a.firstLba + 1) * SECTOR).toBe(armbianBytes);
        expect(resizeLeavesTableAlone(a.lastLba, Math.floor(bytes / SECTOR))).toBe(true);
        expect(t.partitions.find((p) => p.name === 'WOA-STAGE-DATA')!.lastLba).toBeLessThan(a.firstLba);
        expect(plan.regions.find((r) => r.label.startsWith('Armbian U-Boot'))!.lba).toBe(SLOT_LBA);
        // Windows grows with the disk.
        expect(plan.windowsBytes).toBeGreaterThan(bytes - armbianBytes - 300 * 1024 * 1024);
      }, 60000);

      it(`puts Armbian alone over all of a ${name} ${id} eMMC after the firmware`, () => {
        const parts = readArmbianImage(bytesSource(fakeArmbian()));
        const plan = planArmbianAlone({ board: woaBoard(id)!, diskBytes: bytes, head, parts, rand });
        const backup = plan.regions.find((r) => r.label === 'backup partition table')!;
        const t = checkTable(plan.regions[plan.regions.length - 1].source.read(0, 34 * SECTOR), { lba: backup.lba, size: backup.source.size }, bytes);
        const a = t.partitions.find((p) => p.name === 'Armbian')!;
        expect(a.firstLba).toBe(ALONE_FIRST_LBA);
        expect(a.lastLba).toBe(Math.floor(bytes / SECTOR) - 34);
        expect(resizeLeavesTableAlone(a.lastLba, Math.floor(bytes / SECTOR))).toBe(true);
        expect(plan.armbian.bytes).toBe((a.lastLba - a.firstLba + 1) * SECTOR);
      });
    }
  }

  it.skipIf(!tools)('refuses a share for Armbian that leaves Windows less than 32 GB, and says how much it can be', () => {
    const parts = readArmbianImage(bytesSource(fakeArmbian()));
    const share = (gb: number) => () => planStage({ board: woaBoard('tspi3m')!, diskBytes: SIZES['64 GB'], head, winpe: fakeWinpe(), image, rand, appVersion: 't', armbian: { parts, partitionBytes: gb * GiB } });
    expect(share(25)).not.toThrow();
    expect(share(26)).toThrow(/leaves at most 25 GB for Armbian, because Windows needs 32 GB\. .*Nothing was written\./);
  }, 60000);

  it('a Windows host build grows Windows over the rest of a bigger eMMC at its first start', () => {
    const grow = setupComplete({ skipSetup: null, ssh: false, sshKey: '', growWindows: true });
    expect(grow).toMatch(/^:step_grow-windows$/m);
    expect(grow).toContain('echo extend noerr>> "%TEMP%\\woa-grow.txt"');
    expect(setupComplete({ skipSetup: null, ssh: false, sshKey: '' })).not.toContain('grow-windows');
  });

  it.skipIf(!tools)('only the virtual disk build (for the eMMC) gets the grow step', () => {
    const base = {
      target: 'emmc' as const, source: { path: 'C:\\w.iso', kind: 'iso' as const, inner: 'sources\\install.wim' }, index: 6, edition: 'Pro', build: 22631,
      winpe: fakeWinpe(), setup: { skipSetup: null, ssh: false, sshKey: '' }, extras: [], appVersion: 't',
    };
    const sc = (files: Array<{ path: string; data: Uint8Array }>) => new TextDecoder().decode(files.find((f) => f.path === 'SetupComplete.cmd')!.data);
    const vhd = hostBuildFiles({ ...base, mode: 'vhd', vhdPath: 'C:\\b\\woa-emmc.vhd', vhdBytes: woaBoard('cm5io')!.emmc!.bytes });
    expect(sc(vhd)).toMatch(/^:step_grow-windows\r$/m);
    const disk = hostBuildFiles({ ...base, target: 'nvme', mode: 'disk', diskNumber: 2, diskBytes: 256e9, drive: { size: 256e9, model: "It's", serial: null, instance: 'USBSTOR\\X&0', table: 'RAW:' } });
    expect(sc(disk)).not.toContain('grow-windows');
    // The disk is cleaned only when it is still the one confirmed.
    const same = new TextDecoder().decode(disk.find((f) => f.path === 'same-drive.ps1')!.data);
    expect(same).toContain("$_.n -eq 2 ");
    expect(same).toContain("$drive[0].model -cne 'It''s'");
    expect(same).toContain("$drive[0].instance -cne 'USBSTOR\\X&0'");
    expect(same).not.toContain('.serial -cne');
    expect(HOST_BUILD.indexOf('same-drive.ps1')).toBeGreaterThan(0);
    expect(HOST_BUILD.indexOf('same-drive.ps1')).toBeLessThan(HOST_BUILD.indexOf('echo select disk %W_disk_number%'));
    expect(vhd.some((f) => f.path === 'same-drive.ps1')).toBe(false);
    expect(() => hostBuildFiles({ ...base, target: 'nvme', mode: 'disk', diskNumber: 2, diskBytes: 256e9 })).toThrow(/No disk was chosen/);
    // What a package or a volume calls a file does not put it outside the build's folder.
    for (const path of ['rk3576-tools/../../x.cmd', 'rk3576-tools/..\\..\\x.cmd', 'rk3576-tools//x.cmd', 'C:/x.cmd']) {
      expect(() => hostBuildFiles({ ...base, target: 'nvme', mode: 'disk', diskNumber: 2, diskBytes: 256e9, drive: { size: 256e9, model: "It's", serial: null, instance: 'USBSTOR\\X&0', table: 'RAW:' }, extras: [{ path, data: new Uint8Array(1) }] }), path).toThrow(/cannot go into the build's folder/);
    }
  }, 60000);
});
