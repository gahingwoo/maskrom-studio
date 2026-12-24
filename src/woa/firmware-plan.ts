// Writing edk2-rk3576 firmware: the regions for one of edk2-webflash's
// choices ("UEFI firmware, whole image" or "keep the partitions"), cut by
// edk2-webflash's own prepare() so the sectors are exactly the ones
// flash.gahingwoo.com writes. Added: "keep the partitions" is refused on an
// eMMC whose partition table is not the edk2-rk3576 layout, where writing
// only the firmware part would leave a board that does not start. On an SPI
// NOR board (ROCK 4D): the image must be this board's SPI image, the storage
// the loader selected must be the SPI NOR flash (not a UFS module), and
// "keep the settings" needs edk2-rk3576 firmware and a variable store (or an
// empty one) already on the flash.

import { checkSettingsSlot, prepare } from '../web/webflash/flash';
import type { WebflashTarget } from '../web/webflash/boards';
import type { WoaBoard } from './boards';
import { findFirmwarePartition, parsePrimaryGpt, type GptPartition } from './gpt';
import { sliceSource, type ByteSource } from './pieces';
import type { Region } from './stage-layout';
import { FIT_LBA } from './edk2-image';
import { IDB_LBA, safeFirmwareRegions } from './safe-regions';
import { checkSpiImage, readSpiBoard, spiKeepProblem, spiStorageProblem } from './spi-image';
import { planOtherUefiFirmware } from './other-uefi';

export interface FirmwareSummary {
  board: string;
  target: string;
  lba: number;
  bytes: number;
  capacity: number | null;
  /** Partitions the whole image drops from the table (the data on them stays where it was, unreachable). */
  dropped: Array<{ name: string; bytes: number }>;
  erases: string;
  /** SPI NOR: the firmware the image holds, what was on the board, and whether the board's settings stay. */
  spi?: { next: string | null; installed: string | null; settings: 'kept' | 'none' | 'reset' };
  /** Another project's firmware (other-uefi.ts): the saved UEFI settings kept (sectors first..last, not written), or reset. */
  settings?: { kept: true; first: number; last: number } | { kept: false };
}

/** edk2-webflash's prepare() over a ByteSource: it only needs size and slice(). */
function blobLike(src: ByteSource): { size: number; slice(a: number, b: number): { size: number; src: ByteSource; arrayBuffer(): Promise<ArrayBuffer> } } {
  return {
    size: src.size,
    slice: (a, b) => {
      const end = Math.min(b, src.size), start = Math.min(a, end);
      return {
        size: end - start,
        src: sliceSource(src, start, end - start),
        arrayBuffer: async () => { const u = src.read(start, end - start); return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer; },
      };
    },
  };
}

export async function firmwareRegions(board: WoaBoard, target: WebflashTarget, image: ByteSource,
  probe: { capacity: number | null; head: Uint8Array | null; read?: (lba: number, sectors: number) => Promise<Uint8Array | null> }): Promise<{ regions: Region[]; summary: FirmwareSummary } | { stop: string }> {
  // UEFI firmware from another project (TaishanPi 1M quartz64_uefi, 4M edk2-rk3588): its sectors come from the image and the board.
  if (board.otherUefi) {
    const r = await planOtherUefiFirmware(board, target.id, image, probe);
    if ('stop' in r) return r;
    return {
      regions: r.regions,
      summary: { board: board.name, target: target.label, lba: r.ranges[0][0], bytes: r.bytes, capacity: probe.capacity, dropped: r.dropped, erases: target.erases,
        settings: r.settings },
    };
  }
  if (!board.webflash) return { stop: `There is no UEFI firmware for the ${board.name}. Nothing was written.` };
  const webflash = board.webflash;
  let part: { size: number; src?: ByteSource };
  try {
    part = prepare(webflash, target, blobLike(image));
    // As edk2-webflash's runFlash() does: a write that keeps the saved UEFI
    // settings must stop exactly where the image's nvdata slot starts.
    if (target.keepsSettings) await checkSettingsSlot(blobLike(image), target, target.keepsSettings);
  } catch (e) {
    return { stop: String((e as Error).message) };
  }
  const src = part.src ?? image;
  let dropped: FirmwareSummary['dropped'] = [];
  let spi: FirmwareSummary['spi'];
  if (board.spi) {
    const next = await checkSpiImage(image, board);
    if (typeof next === 'string') return { stop: `${next} Nothing was written.` };
    const where = spiStorageProblem(board, probe.capacity);
    if (where) return { stop: where };
    let installed: string | null = null;
    let settings: NonNullable<FirmwareSummary['spi']>['settings'] = 'reset';
    if (target.id === 'uefi-keep') {
      if (!probe.read) return { stop: 'The SPI NOR flash cannot be read, so "keep the settings" cannot be checked. Nothing was written.' };
      const state = await readSpiBoard(probe.read, board);
      if (typeof state === 'string') return { stop: state };
      const why = spiKeepProblem(state, board);
      if (why) return { stop: why };
      installed = typeof state.installed === 'string' ? null : state.installed.dt;
      settings = state.settings === 'store' ? 'kept' : 'none';
    }
    spi = { next: next.version, installed, settings };
  }
  if (board.firmwareStorage === 'emmc') {
    let existing: GptPartition[] | null = null;
    let fwOk = false;
    if (probe.head) {
      try {
        const t = parsePrimaryGpt(probe.head);
        existing = t.partitions;
        fwOk = typeof findFirmwarePartition(t) !== 'string';
      } catch { existing = null; }
    }
    if (target.id === 'uefi-keep') {
      if (!probe.head) return { stop: 'The partition table could not be read, so "keep the partitions" cannot be checked. Nothing was written.' };
      if (!fwOk) {
        return { stop: 'This eMMC does not have the edk2-rk3576 partition layout, so writing only the firmware part would leave the board unable to start. Choose "UEFI firmware, whole image". Nothing was written.' };
      }
    } else if (existing) {
      dropped = existing.filter((p) => p.firstLba !== 64).map((p) => ({ name: p.name || '(no name)', bytes: (p.lastLba - p.firstLba + 1) * 512 }));
    }
  }
  if (probe.capacity !== null && target.lba * 512 + src.size > probe.capacity) {
    return { stop: `The image does not fit the ${webflash.storage} (${probe.capacity} bytes). Nothing was written.` };
  }
  let regions: Region[] = [{ lba: target.lba, source: src, label: target.label }];
  if (target.id === 'uefi-keep' && probe.read) {
    // The same sectors in the order of safe-regions.ts: the boot loader (on the eMMC at sector 1088
    // first, then at 64; the ROCK 4D's flash has the one place), then the FIT with its first unit
    // last, only what differs. The write ends where the settings start, so they are never written.
    const end = target.lba + src.size / 512;
    const fitLba = board.spi ? board.spi.fitLba : FIT_LBA;
    regions = [];
    if (target.lba < IDB_LBA) {
      const n = IDB_LBA - target.lba;
      const want = image.read(target.lba * 512, n * 512);
      const got = await probe.read(target.lba, n);
      if (!got || got.length !== want.length || got.some((x, i) => x !== want[i])) {
        regions.push({ lba: target.lba, source: sliceSource(image, target.lba * 512, n * 512), label: `${target.label}, the partition table`, settle: true });
      }
    }
    regions.push(...await safeFirmwareRegions({
      image, read: probe.read, trustedSectors: 65536, unit: board.spi ? 8 : 1, fit: { lba: fitLba, endLba: end },
      secondIdblock: !board.spi, ...(board.spi ? {} : { staleFitLba: 0x3000 }),
      labels: { loader: `${target.label}, boot loader`, firmware: target.label },
    }));
  }
  return {
    regions,
    summary: { board: board.name, target: target.label, lba: target.lba, bytes: src.size, capacity: probe.capacity, dropped, erases: target.erases, ...(spi ? { spi } : {}) },
  };
}
