// A card that starts the board maker's system: a factory update.img laid out
// on an SD card in this computer's reader as it would lie on the eMMC, the
// eMMC itself left alone. What Rockchip's "Upgrade Firmware" writes to a
// board, at the card's own size.
//
// The layout is public: Rockchip's U-Boot guide (rkdevelop "SD boot card":
// partition table in sectors 0 to 33, the boot loader block at sector 64,
// every partition where parameter.txt puts it, the table's copy at the end)
// and "Rockchip Introduction Partition" for parameter.txt. The card type mark
// of the guide belongs to the older boot block: RK3566, RK3576 and RK3588 use
// the RKNS block, and Rockchip's U-Boot (arch/arm/mach-rockchip/board.c) says
// that since RK356x an upgrade card is marked in the misc partition instead.
// So a card that only starts a system needs an empty misc, which is made here.
//
// Which boards start such a card: boards.ts factoryCard. Pure: the writer
// process and the main process on macOS run it against a file, the tests
// against bytes.

import { factoryGpt, isSparse, sparseSources } from '../rockusb/factory';
import type { WoaBoard } from './boards';
import { LOADER_LBA, loaderBlock } from './loader-block';
import { bytesSource, sliceSource, type ByteSource } from './pieces';
import { planFactory, SECTOR, type UpdateImage } from './rkfw';
import type { Region } from './stage-layout';

/** The copy of the partition table at the end of the card, and the last sector a partition may use. */
const BACKUP_GPT_SECTORS = 33;
/** Cleared at the start of a partition the package has no image for: an old file system or recovery command there would be taken for this system's. */
const CLEAR_BYTES = 1 << 20;
/** Left for a partition that takes the rest of the card (the system's own data). */
const GROW_ROOM = 256 << 20;

/** Android's own partitions. Its systems are told apart from Linux ones by them. */
export function isAndroid(img: UpdateImage): boolean {
  return img.partitions.some((p) => /^(super|vbmeta|system|vendor)(_[ab])?$/.test(p.name));
}

/** The smallest card the package fits on. */
export function factoryCardMinBytes(img: UpdateImage): number {
  const ends = img.partitions.map((p) => p.lba * SECTOR + (p.sectors ?? 0) * SECTOR + (p.sectors === null || p.grow ? GROW_ROOM : 0));
  const images = img.parts.filter((p) => p.lba !== null && !p.sparse).map((p) => p.lba! * SECTOR + p.size);
  return Math.max(...ends, ...images) + BACKUP_GPT_SECTORS * SECTOR;
}

/** Why this package makes no card for this board, or null. Needs no card yet. */
export function factoryCardProblem(board: WoaBoard, img: UpdateImage): string | null {
  if (!board.factoryCard) return `The ${board.name} does not start a factory system from an SD card. Nothing was written.`;
  const p = planFactory(img, null, board.soc);
  if ('stop' in p) return p.stop;
  if (!/^\s*TYPE\s*:\s*GPT\s*$/im.test(img.parameter)) return 'This update.img has no GPT partition table (its parameter.txt is of the old kind). It cannot be written to an SD card.';
  if (!board.factoryCard.android && isAndroid(img)) return `This update.img holds Android, which does not start from an SD card on the ${board.name}. Choose a Linux image.`;
  return null;
}

/** Whole sectors: the rest of the last one is zeros. */
function padded(src: ByteSource): ByteSource {
  const size = Math.ceil(src.size / SECTOR) * SECTOR;
  if (size === src.size) return src;
  return {
    size,
    read(position, length) {
      const out = new Uint8Array(length);
      const n = Math.min(length, src.size - position);
      if (n > 0) out.set(src.read(position, n));
      return out;
    },
  };
}

/** What goes where on a card of `cardBytes`, in the order it is written: the partition table last. */
export function planFactoryCard(o: { board: WoaBoard; file: ByteSource; img: UpdateImage; cardBytes: number; rand: (n: number) => Uint8Array }):
  { regions: Region[] } | { stop: string } {
  const { board, file, img } = o;
  const stop = factoryCardProblem(board, img);
  if (stop) return { stop };
  const need = factoryCardMinBytes(img);
  if (o.cardBytes < need) return { stop: `The card is ${(o.cardBytes / 1e9).toFixed(1)} GB; this update.img needs at least ${(need / 1e9).toFixed(1)} GB. Nothing was written.` };
  const p = planFactory(img, null, board.soc);
  if ('stop' in p) return p;
  let block: Uint8Array;
  let gpt: ReturnType<typeof factoryGpt>;
  const cardSectors = Math.floor(o.cardBytes / SECTOR);
  try {
    block = loaderBlock(file.read(img.loader!.offset, img.loader!.size));
    gpt = factoryGpt(img.parameter, cardSectors, o.rand);
  } catch (e) {
    return { stop: `${(e as Error).message.replace(/\.$/, '')}. Nothing was written.` };
  }

  const regions: Region[] = [];
  for (const w of p.writes) {
    const label = `the ${w.name} partition`;
    const src = sliceSource(file, w.offset, w.size);
    let pieces: Array<{ sector: number; source: ByteSource }>;
    try { pieces = isSparse(src) ? sparseSources(src) : [{ sector: 0, source: src }]; } catch (e) { return { stop: `${w.name}: ${(e as Error).message}. Nothing was written.` }; }
    for (const x of pieces) regions.push({ lba: w.lba + x.sector, source: padded(x.source), label });
  }
  const written = new Set(p.writes.map((w) => w.name));
  for (const x of img.partitions.filter((q) => !written.has(q.name))) {
    const room = (x.sectors === null || x.grow ? cardSectors - BACKUP_GPT_SECTORS - x.lba : x.sectors) * SECTOR;
    regions.push({ lba: x.lba, source: bytesSource(new Uint8Array(Math.min(CLEAR_BYTES, room))), label: `the empty ${x.name} partition` });
  }

  // Every piece inside its own partition: a sparse image says how large it is only in its chunks.
  const end = (x: { lba: number; sectors: number | null; grow: boolean }) => (x.sectors === null || x.grow ? cardSectors - BACKUP_GPT_SECTORS : x.lba + x.sectors);
  const sorted = [...img.partitions].sort((a, b) => a.lba - b.lba);
  for (const [i, x] of sorted.entries()) {
    if (sorted[i + 1] && end(x) > sorted[i + 1].lba) return { stop: `The partitions ${x.name} and ${sorted[i + 1].name} of this update.img overlap. Nothing was written.` };
  }
  for (const r of regions) {
    const home = sorted.find((x) => r.lba >= x.lba && r.lba < end(x));
    if (!home || r.lba + r.source.size / SECTOR > end(home)) return { stop: `This update.img holds more data for ${r.label} than the partition takes. Nothing was written.` };
  }
  if (LOADER_LBA * SECTOR + block.length > sorted[0].lba * SECTOR) return { stop: 'The boot loader in this package reaches into its first partition. Nothing was written.' };

  regions.push(
    { lba: cardSectors - BACKUP_GPT_SECTORS, source: bytesSource(gpt.backup), label: 'the copy of the partition table' },
    { lba: LOADER_LBA, source: padded(bytesSource(block)), label: 'the boot loader' },
    { lba: 0, source: bytesSource(gpt.primary), label: 'the partition table' },
  );
  return { regions };
}
