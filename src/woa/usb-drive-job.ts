// The MaskROM part of "Open the board's storage as a USB drive"
// (usbdisk/drive.ts): the request, written last. Only when the firmware on
// the board does not take it, the release's firmware goes first, as an
// update that keeps the partitions, the systems and the settings
// (upgrade-plan.ts).

import { PERSON_REQUEST, personRequestBlock, PLACE_LBA, readCard, SECTOR } from '../usbdisk/contract';
import { emmcStorageProblem } from './armbian-once';
import type { WoaBoard } from './boards';
import type { Probe } from './maskrom-regions';
import { bytesSource, type ByteSource } from './pieces';
import type { Region } from './stage-layout';
import { planUpgrade, type UpgradeInput } from './upgrade-plan';

export interface DriveSummary {
  kind: 'usb-drive';
  capacity: number | null;
  changes: boolean;
  /** The firmware written first; null: the one on the board takes the request. */
  firmware: { installed: string | null; next: string | null; backup: string | null } | null;
}

export async function planDrive(o: { board: WoaBoard; probe: Probe; changes: boolean; token: Uint8Array; image: ByteSource | null; log(line: string): void; saveBackup: UpgradeInput['saveBackup'] }):
  Promise<{ regions: Region[]; summary: DriveSummary } | { stop: string }> {
  const { board, probe, image } = o;
  const where = emmcStorageProblem(board, probe.capacity);
  if (where) return { stop: where };
  if (!probe.read) return { stop: 'The eMMC cannot be read over MaskROM. Nothing was written.' };
  const request = (card: Uint8Array): Region => ({ lba: PLACE_LBA, source: bytesSource(personRequestBlock({ token: o.token, storage: 'emmc', write: o.changes }, card)), label: 'The request for the USB drive' });
  const base = { kind: 'usb-drive' as const, capacity: probe.capacity, changes: o.changes };

  const there = await readCard(probe.read, board.id);
  if (there && there.info.takes >= PERSON_REQUEST) {
    o.log(`USB drive: the firmware on the board has it (${there.info.firmware || 'no version'}); only the request is written, ${o.changes ? 'changes allowed' : 'read only'}.`);
    return { regions: [request(there.sectors)], summary: { ...base, firmware: null } };
  }
  if (!image) return { stop: 'The firmware on the board cannot show the storage as a USB drive, and the newer firmware could not be downloaded. Nothing was written.' };
  const card = await readCard(async (lba, n) => (image.size >= (lba + n) * SECTOR ? image.read(lba * SECTOR, n * SECTOR) : null), board.id);
  if (!card || card.info.takes < PERSON_REQUEST) return { stop: 'Neither the firmware on the board nor the released one can show the storage as a USB drive. Nothing was written.' };
  const up = await planUpgrade({ boardId: board.id, image, probe, keepSettings: true, log: o.log, saveBackup: o.saveBackup });
  if ('stop' in up) return up;
  o.log('USB drive: the firmware on the board does not have it, so the new firmware goes first. Partitions, systems and settings stay.');
  const { installed, next, backup } = up.summary;
  return { regions: [...up.regions, request(card.sectors)], summary: { ...base, firmware: { installed, next, backup } } };
}
