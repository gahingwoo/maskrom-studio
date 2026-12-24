// The TaishanPi 1M's UEFI firmware (quartz64_uefi): the sectors of its two
// writes, taken from the image's own table and FIT and checked against the
// board's eMMC (rk356x-uefi.ts, firmware-plan.ts), the copy kept before a
// write, and which release the app takes it from (releases.ts).
import { describe, expect, it } from 'vitest';
import { firmwareTargets, hasUefi, woaBoard, writesUefi } from '../src/woa/boards';
import { firmwareRegions } from '../src/woa/firmware-plan';
import { buildGpt } from '../src/woa/gpt';
import { bytesSource } from '../src/woa/pieces';
import { readPreWriteBackup } from '../src/woa/pre-write-backup';
import { otherUefiRelease, type GithubRelease } from '../src/woa/releases';
import { planRk356xFirmware, readRk356xLayout } from '../src/woa/rk356x-uefi';
import { rk356xImage, rk356xStore, RK356X_IMAGE_BYTES } from './rk356x-fixture';

const SECTOR = 512;
const board = woaBoard('tspi1m')!;
const keep = firmwareTargets(board).find((t) => t.id === 'uefi-keep')!;
const whole = firmwareTargets(board).find((t) => t.id === 'uefi')!;

/** A 32 MiB stand-in for the eMMC: `at0` written from sector 0, read over a pretend MaskROM. */
function emmc(at0: Uint8Array) {
  const disk = new Uint8Array(32 * 1024 * 1024);
  disk.set(at0, 0);
  return {
    disk,
    probe: () => ({
      capacity: 30535680 * SECTOR, head: disk.slice(0, 34 * SECTOR),
      read: async (lba: number, n: number) => disk.slice(lba * SECTOR, (lba + n) * SECTOR),
    }),
  };
}

/** The factory Android table: uboot at 0x4000, then misc, boot and so on. */
function factoryHead(): Uint8Array {
  return buildGpt({ diskSectors: 30535680, diskGuid: '11111111-2222-3333-4444-555555555555', keep: null, parts: [
    { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '21111111-2222-3333-4444-555555555555', firstLba: 0x4000, lastLba: 0x5fff, name: 'uboot' },
    { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '31111111-2222-3333-4444-555555555555', firstLba: 0x6000, lastLba: 0x7fff, name: 'misc' },
    { type: '0fc63daf-8483-4772-8e79-3d69d8477de4', guid: '41111111-2222-3333-4444-555555555555', firstLba: 0x8000, lastLba: 0x40000, name: 'rootfs' },
  ] }).primary;
}

describe('the TaishanPi 1M board', () => {
  it('has the UEFI firmware of quartz64_uefi, and Windows on the eMMC behind it', () => {
    expect(hasUefi(board)).toBe(false);
    expect(writesUefi(board)).toBe(true);
    expect(board.otherUefi).toEqual({ project: 'quartz64_uefi', repo: 'gahingwoo/quartz64_uefi', asset: 'TAISHANPI-1M_EFI.img.gz', layout: 'rk356x' });
    expect(firmwareTargets(board).map((t) => t.id)).toEqual(['uefi', 'uefi-keep']);
    expect(board.windowsTargets).toEqual(['emmc']);
    expect(board.maskrom?.note).toMatch(/Reset to MaskROM/);
  });
});

describe('the TaishanPi 1M UEFI image', () => {
  it('names its firmware sectors in its own table and FIT', async () => {
    const img = rk356xImage();
    const l = await readRk356xLayout((lba, n) => img.slice(lba * SECTOR, (lba + n) * SECTOR));
    expect(l).toEqual({ firstLba: 64, lastLba: 30719, fitLba: 20480, vars: { lba: 26368, sectors: 256 }, store: true });
  });

  it('is refused when the UEFI image has moved in the FIT, or the settings store is missing', async () => {
    const moved = await planRk356xFirmware(board, 'uefi', bytesSource(rk356xImage({ fdPosition: 0x110000 })), emmc(new Uint8Array(0)).probe());
    expect(moved).toEqual({ stop: expect.stringMatching(/^This is not the JLCLab \(LCKFB\) TaishanPi 1M UEFI image: The UEFI settings would be at byte 13565952, not at 13500416/) });
    const none = await planRk356xFirmware(board, 'uefi', bytesSource(rk356xImage({ store: false })), emmc(new Uint8Array(0)).probe());
    expect(none).toEqual({ stop: expect.stringMatching(/no UEFI settings store at sector 26368/) });
    const other = await planRk356xFirmware(board, 'uefi', bytesSource(new Uint8Array(RK356X_IMAGE_BYTES)), emmc(new Uint8Array(0)).probe());
    expect(other).toEqual({ stop: expect.stringMatching(/no GUID partition table/) });
  });
});

describe('writing the TaishanPi 1M UEFI firmware', () => {
  it('"whole image": all 16 MiB from sector 0, dropping the factory partitions', async () => {
    const img = rk356xImage();
    const e = emmc(factoryHead());
    const r = await firmwareRegions(board, whole, bytesSource(img), e.probe());
    if ('stop' in r) throw new Error(r.stop);
    expect(r.regions.map((x) => [x.lba, x.source.size])).toEqual([[0, RK356X_IMAGE_BYTES]]);
    expect(r.summary).toMatchObject({ lba: 0, bytes: RK356X_IMAGE_BYTES, settings: { kept: false } });
    expect(r.summary.dropped.map((p) => p.name)).toEqual(['uboot', 'misc', 'rootfs']);
  });

  it('"keep the partitions" is refused on the factory eMMC, and on an Armbian one', async () => {
    const factory = await firmwareRegions(board, keep, bytesSource(rk356xImage()), emmc(factoryHead()).probe());
    expect(factory).toEqual({ stop: expect.stringMatching(/^This eMMC does not have this firmware's partitions .*Choose "UEFI firmware, whole image". Nothing was written\.$/) });
    const mbr = new Uint8Array(512); mbr[510] = 0x55; mbr[511] = 0xaa;
    const armbian = await firmwareRegions(board, keep, bytesSource(rk356xImage()), emmc(mbr).probe());
    expect(armbian).toEqual({ stop: expect.stringMatching(/does not have this firmware's partitions \(There is no GPT/) });
    const moved = rk356xImage({ parts: [{ name: 'loader', first: 64, last: 16383 }, { name: 'uboot', first: 16384, last: 30719 }] });
    const other = await firmwareRegions(board, keep, bytesSource(rk356xImage()), emmc(moved).probe());
    expect(other).toEqual({ stop: expect.stringMatching(/does not have this firmware's partitions/) });
  });

  it('"keep the partitions" writes sectors 64 to 30719 around the saved settings, and nothing else', async () => {
    const old = rk356xImage({ seed: 1 });
    const saved = rk356xStore(0x42);
    old.set(saved, 26368 * SECTOR);
    const e = emmc(old);
    const img = rk356xImage({ seed: 2 });
    const r = await firmwareRegions(board, keep, bytesSource(img), e.probe());
    if ('stop' in r) throw new Error(r.stop);
    expect(r.summary).toMatchObject({ lba: 64, bytes: (30720 - 64 - 256) * SECTOR, settings: { kept: true, first: 26368, last: 26623 } });
    // The boot loader first, then the FIT; each with its first sector taken away first and written last
    // (safe-regions.ts), never a sector of the settings, nothing outside the two partitions.
    expect(r.regions[0]).toMatchObject({ lba: 64, transient: true });
    const fit = r.regions.filter((x) => x.lba >= 20480);
    expect(fit[0]).toMatchObject({ lba: 20480, transient: true });
    expect(fit[fit.length - 1]).toMatchObject({ lba: 20480, settle: true });
    for (const x of r.regions) {
      const last = x.lba + x.source.size / SECTOR - 1;
      expect(x.lba >= 64 && last <= 30719 && (last < 26368 || x.lba > 26623)).toBe(true);
      if (!x.transient) expect(Buffer.compare(x.source.read(0, x.source.size), img.subarray(x.lba * SECTOR, x.lba * SECTOR + x.source.size))).toBe(0);
    }
    // Written in that order: the new boot loader and FIT, the board's own settings.
    const disk = old.slice();
    for (const x of r.regions) disk.set(x.source.read(0, x.source.size), x.lba * SECTOR);
    expect(Buffer.compare(disk.subarray(64 * SECTOR, 1088 * SECTOR), img.subarray(64 * SECTOR, 1088 * SECTOR))).toBe(0);
    expect(Buffer.compare(disk.subarray(20480 * SECTOR, 26368 * SECTOR), img.subarray(20480 * SECTOR, 26368 * SECTOR))).toBe(0);
    expect(Buffer.compare(disk.subarray(26368 * SECTOR, 26624 * SECTOR), saved)).toBe(0);
  });

  it('"keep the partitions" writes the image\'s empty settings when the board holds none', async () => {
    const old = rk356xImage({ seed: 1 });
    old.fill(0, 26368 * SECTOR, 26624 * SECTOR);
    const img = rk356xImage({ seed: 2 });
    const r = await firmwareRegions(board, keep, bytesSource(img), emmc(old).probe());
    if ('stop' in r) throw new Error(r.stop);
    expect(r.summary).toMatchObject({ settings: { kept: false } });
    const disk = old.slice();
    for (const x of r.regions) disk.set(x.source.read(0, x.source.size), x.lba * SECTOR);
    expect(Buffer.compare(disk.subarray(20480 * SECTOR, 26624 * SECTOR), img.subarray(20480 * SECTOR, 26624 * SECTOR))).toBe(0);
  });

  it('keeps the table and the saved settings on the computer first', async () => {
    const old = rk356xImage();
    const saved = rk356xStore(0x42);
    old.set(saved, 26368 * SECTOR);
    const b = await readPreWriteBackup('tspi1m', emmc(old).probe(), () => {});
    expect(b!.files.map((f) => f.name)).toEqual(['gpt-sectors-0-33.bin', 'nvdata-sector-26368-256.bin']);
    expect(b!.files[1].data).toEqual(saved);
    expect(b!.settings).toBe('kept');
    const log: string[] = [];
    const factory = await readPreWriteBackup('tspi1m', emmc(factoryHead()).probe(), (l) => log.push(l));
    expect(factory!.files.map((f) => f.name)).toEqual(['gpt-sectors-0-33.bin']);
    expect(log.join('\n')).toMatch(/No UEFI firmware found on the eMMC/);
  });
});

describe('the quartz64_uefi release the app takes', () => {
  const asset = (name: string, digest: string | null = `sha256:${'a'.repeat(64)}`) => ({ name, size: 1000, browser_download_url: `https://example.invalid/${name}`, digest });
  const rel = (tag: string, names: string[], o: Partial<GithubRelease> = {}): GithubRelease => ({ tag_name: tag, html_url: `https://example.invalid/${tag}`, assets: names.map((n) => asset(n)), ...o });
  const o = { project: 'quartz64_uefi', asset: 'TAISHANPI-1M_EFI.img.gz' };
  const noSums = async () => new Map<string, string>();

  it('is the newest one with the board\'s image, not a draft', async () => {
    const list = [
      rel('v2.4-tspi1m.1', ['TAISHANPI-1M_EFI.img.gz'], { draft: true }),
      rel('v2.4', ['QUARTZ64_EFI.img.gz']),
      rel('v2.3-tspi1m.1', ['QUARTZ64_EFI.img.gz', 'TAISHANPI-1M_EFI.img.gz']),
      rel('v2.2-tspi1m.1', ['TAISHANPI-1M_EFI.img.gz']),
    ];
    const r = await otherUefiRelease(list, o, noSums);
    expect(r).toEqual({ project: 'quartz64_uefi', tag: 'v2.3-tspi1m.1', url: 'https://example.invalid/v2.3-tspi1m.1',
      asset: { file: 'TAISHANPI-1M_EFI.img.gz', url: 'https://example.invalid/TAISHANPI-1M_EFI.img.gz', size: 1000, sha256: 'a'.repeat(64), sample: false } });
  });

  it('says why when there is none, or it has no SHA-256', async () => {
    expect(await otherUefiRelease([rel('v2.3', ['QUARTZ64_EFI.img.gz'])], o, noSums)).toBe('quartz64_uefi has no release with TAISHANPI-1M_EFI.img.gz');
    const bare = rel('v2.3-tspi1m.1', []);
    bare.assets = [asset('TAISHANPI-1M_EFI.img.gz', null)];
    expect(await otherUefiRelease([bare], o, noSums)).toBe('quartz64_uefi: v2.3-tspi1m.1 gives no SHA-256 for TAISHANPI-1M_EFI.img.gz');
  });
});
