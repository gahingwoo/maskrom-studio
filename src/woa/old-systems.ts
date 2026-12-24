// What the systems a job replaces leave behind in the firmware: boot entries
// for partitions that are gone, the remembered default among them, "Armbian
// (U-Boot)" as the default, and Armbian's U-Boot in the firmware's slot. A
// board that kept all of it started that U-Boot after Windows was installed
// over Armbian, and stopped at its prompt (TaishanPi 3M, 2026-12-24).
//
// The firmware cannot tell a drive that is unplugged from a partition that is
// gone, so it keeps such entries on purpose. This job knows: it reads the old
// partition table and writes the new one.
//
// Never a reason to stop: what cannot be read or changed stays, and the log
// says so.

import { bootName, readBootOrder, type LoadOption } from './boot-options';
import { DEFAULT_BOOT_ARMBIAN, DEFAULT_BOOT_OS, DEFAULT_BOOT_WINDOWS } from './boot-choice';
import { SLOT_LBA, SLOT_SECTORS } from './armbian-hybrid';
import { readFirmware, SECTOR } from './edk2-image';
import { FIRMWARE_LAST_LBA, parsePrimaryGpt, type GptPartition } from './gpt';
import type { Probe, RegionJob } from './maskrom-regions';
import { bytesSource, patchedSource } from './pieces';
import { AREA_SECTORS } from './settings-board';
import type { Region } from './stage-layout';
import type { WoaBoard } from './boards';
import { findVariable, GUID, guidAt, isErasedArea, NV_REGION_BYTES, parseVarStore, setVariables, VarStoreError, type VarChange } from './uefi-vars';

/** gRK3576DxeFormSetGuid, and gPlatformWindowsBootVarGuid of the firmware's DefaultBoot.c. */
const FORMSET = '8b4f2e3d-ac5e-4f9b-c2d6-3e7e9f1b4d8c';
const BOOT_VARS = '6b57d6bf-5d25-4798-863a-86b9d464a5ba';
const TARGET = 'DefaultBootTarget';

/** The GUID of the GPT partition a device path names (its HD() node), or null. */
export function partitionOf(nodes: LoadOption['nodes']): string | null {
  const hd = nodes.find((n) => n.type === 0x04 && n.subType === 0x01);
  // Number 4, start 8, size 8, signature 16, partition format 1, signature type 1 (2: GUID).
  return hd && hd.data.length >= 38 && hd.data[37] === 2 ? guidAt(hd.data, 20) : null;
}

/** The first node of a device path, when it is HD(): DefaultBootTarget is kept from there on. */
const targetPartition = (d: Uint8Array): string | null => (d.length >= 42 && d[0] === 0x04 && d[1] === 0x01 && d[41] === 2 ? guidAt(d, 24) : null);

/** The changes that take the partitions in `gone` out of the settings, and Armbian as the default when `noArmbian`. */
export function oldSystemChanges(area: Uint8Array, gone: Set<string>, noArmbian: boolean): VarChange[] {
  const store = parseVarStore(area);
  const out: VarChange[] = [];
  const boot = readBootOrder(store);
  const old = new Set(boot.entries.filter((e) => e.option && gone.has(partitionOf(e.option.nodes) ?? '')).map((e) => e.number));
  if (boot.order && !boot.locked && old.size) {
    const left = boot.order.filter((n) => !old.has(n));
    // An empty variable is a deleted one.
    out.push({ name: 'BootOrder', guid: GUID.globalVariable, attributes: boot.attributes, data: left.length ? Uint8Array.from(left.flatMap((n) => [n & 0xff, n >> 8])) : null });
    for (const n of old) {
      const v = [bootName(n), bootName(n).replace(/[A-F]/g, (c) => c.toLowerCase())].map((name) => findVariable(store, name, GUID.globalVariable).cur).find((x) => x);
      if (v) out.push({ name: v.name, guid: v.guid, attributes: v.attributes, data: null });
    }
  }
  const target = findVariable(store, TARGET, BOOT_VARS).cur;
  if (target && gone.has(targetPartition(target.data) ?? '')) out.push({ name: TARGET, guid: BOOT_VARS, attributes: target.attributes, data: null });
  const def = findVariable(store, DEFAULT_BOOT_OS, FORMSET).cur;
  if (noArmbian && def?.data.length === 1 && def.data[0] === DEFAULT_BOOT_ARMBIAN) {
    out.push({ name: DEFAULT_BOOT_OS, guid: FORMSET, attributes: def.attributes, data: Uint8Array.of(DEFAULT_BOOT_WINDOWS) });
  }
  return out;
}

const endOf = (r: Region) => r.lba + Math.ceil(r.source.size / SECTOR);
const partitionsOf = (head: Uint8Array | null): GptPartition[] | null => {
  if (!head) return null;
  try { return parsePrimaryGpt(head).partitions; } catch { return null; }
};

export interface OldSystems {
  board: WoaBoard;
  /** The job sets the default system itself. */
  setsDefault: boolean;
  /** The settings can be written (not in a session from the board's own menu, where the firmware's place stays as it is). */
  settings: boolean;
}

/** The plan's regions with what is said above; the partition tables stay last. */
export async function dropOldSystems(regions: Region[], p: Probe, o: OldSystems, log: (l: string) => void): Promise<Region[]> {
  if (o.board.firmwareStorage !== 'emmc' || o.board.otherUefi) return regions;
  const table = regions.find((r) => r.lba === 0 && r.source.size >= 34 * SECTOR);
  const now = partitionsOf(table ? table.source.read(0, 34 * SECTOR) : null);
  if (!now) return regions;
  let out = regions;
  const at = () => out.findIndex((r) => r === table || r.lba * SECTOR >= (p.capacity ?? Infinity) - 33 * SECTOR);
  const add = (r: Region) => { const i = at(); out = [...out.slice(0, i), r, ...out.slice(i)]; };

  const overSlot = (first: number, end: number) => first < SLOT_LBA + SLOT_SECTORS && end > SLOT_LBA;
  // The firmware's own partition lies over the slot and says nothing about it.
  const systems = now.filter((x) => !(x.firstLba === 64 && x.lastLba === FIRMWARE_LAST_LBA));
  const before = new Set((partitionsOf(p.head) ?? []).map((x) => x.guid.toLowerCase()));
  const kept = systems.some((x) => before.has(x.guid.toLowerCase()));
  // The U-Boot may belong to a system that stays.
  const armbian = kept || regions.some((r) => r.lba === SLOT_LBA);
  if (o.board.armbianSlot && !kept && !regions.some((r) => overSlot(r.lba, endOf(r))) && !systems.some((x) => overSlot(x.firstLba, x.lastLba + 1))) {
    add({ lba: SLOT_LBA, source: bytesSource(new Uint8Array(8 * SECTOR)), label: 'the U-Boot of an earlier Armbian' });
  }
  if (!o.settings) return out;

  const read = async (lba: number, n: number): Promise<Uint8Array | null> => {
    const r = out.find((x) => x.lba <= lba && endOf(x) >= lba + n && x.source.size >= (lba + n - x.lba) * SECTOR);
    return r ? r.source.read((lba - r.lba) * SECTOR, n * SECTOR) : await p.read?.(lba, n) ?? null;
  };
  try {
    const fw = await readFirmware((off, n) => read(off / SECTOR, Math.ceil(n / SECTOR)));
    if (typeof fw === 'string' || fw.nvdata.sectors !== AREA_SECTORS) return out;
    const lba = fw.nvdata.lba;
    const area = await read(lba, AREA_SECTORS);
    if (!area || area.length !== NV_REGION_BYTES || isErasedArea(area)) return out;
    const stay = new Set(now.map((x) => x.guid.toLowerCase()));
    const gone = new Set([...before].filter((g) => !stay.has(g)));
    const changes = oldSystemChanges(area, gone, !armbian && !o.setsDefault);
    if (!changes.length) return out;
    const allowed = new Set(changes.map((c) => c.name));
    const w = setVariables(area, changes, (name) => allowed.has(name));
    const cover = out.find((r) => r.lba <= lba && endOf(r) >= lba + AREA_SECTORS);
    if (cover) out = out.map((r) => (r === cover ? { ...r, source: patchedSource(r.source, [{ offset: (lba - r.lba) * SECTOR, data: w.bytes }]) } : r));
    else add({ lba, source: bytesSource(w.bytes), label: 'The UEFI settings' });
    log(`UEFI settings: what belonged to the replaced systems goes (${w.changed.join(', ')}).`);
  } catch (e) {
    if (!(e instanceof VarStoreError)) throw e;
    log(`UEFI settings: the entries of the replaced systems stay: ${e.message}`);
  }
  return out;
}

export function withoutOldSystems(job: RegionJob, o: OldSystems, log: (l: string) => void): RegionJob {
  return {
    ...job,
    plan: async (p) => {
      const planned = await job.plan(p);
      return 'stop' in planned ? planned : { ...planned, regions: await dropOldSystems(planned.regions, p, o, log) };
    },
  };
}
