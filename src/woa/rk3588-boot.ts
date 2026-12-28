// The default system in the settings of edk2-rk3588 (the TaishanPi 4M), read
// from its sources at v1.1-tspi4m.3:
//
//   DefaultBootOs, OsPickerTimeout, BootStyle   UINT8, NV+BS+RT, gRK3588DxeFormSetGuid
//     (RK3588Base.dsc.inc, BootSettingsFormSet.h; FEATURES.json lists them)
//   DefaultArmbianDrive                         UINT8, NV+BS, gPlatformWindowsBootVarGuid
//     (DefaultBoot.c): the kind of drive of the Armbian that is the default
//     while DefaultBootOs is 5; 2 is the eMMC. The firmware stores it itself
//     and it is in no list. Without one it takes the Armbian U-Boot finds
//     first, and this board's U-Boot looks at the eMMC first.
//
// The first two are made only when somebody changes them, so a board has none
// of them at first. Every release with the one-shot start has them in this
// form, and the job has found that start in the board's SPL by then.

import { DEFAULT_BOOT_ARMBIAN, DEFAULT_BOOT_OS, DEFAULT_BOOT_WINDOWS, OS_PICKER_TIMEOUT } from './boot-choice';
import { ATTR, findVariable, parseVarStore, setVariables, VarStoreError, type VarChange } from './uefi-vars';
import { RK3588_VARS_LBA, RK3588_VARS_SECTORS } from './rk3588-uefi';
import { TYPE_LINUX_ROOT_ARM64 } from './armbian-hybrid';
import type { GptPartition } from './gpt';
import type { WoaBoard } from './boards';
import { bytesSource } from './pieces';
import type { Region } from './stage-layout';

export const RK3588_FORMSET = '10f41c33-a468-42cd-85ee-7043213f73a3';
export const RK3588_BOOT_VARS = '6b57d6bf-5d25-4798-863a-86b9d464a5ba';
export const ARMBIAN_DRIVE = 'DefaultArmbianDrive';
export const DRIVE_EMMC = 2;
const BOOT_STYLE = 'BootStyle';
const NORMAL = 1;

export const isRk3588 = (b: WoaBoard): boolean => b.otherUefi?.layout === 'rk3588';

const byte = (area: Uint8Array, name: string, guid: string): number | null => {
  const { cur } = findVariable(parseVarStore(area), name, guid);
  return cur && cur.data.length === 1 ? cur.data[0] : null;
};
const write = (area: Uint8Array, changes: VarChange[]) => {
  const names = changes.map((c) => c.name);
  return setVariables(area, changes, (name) => names.includes(name)).bytes;
};

/**
 * The edits as this firmware takes them: with "Boot Style" at Normal it shows no list and does not let its
 * time be set, so a time asked for brings the list back, and no list is what there is already.
 */
export function rk3588Edits(area: Uint8Array, edits: Record<string, number>): Record<string, number> {
  const { [OS_PICKER_TIMEOUT]: secs, ...rest } = edits;
  if (secs === undefined || byte(area, BOOT_STYLE, RK3588_FORMSET) !== NORMAL) return edits;
  return secs > 0 ? { ...edits, [BOOT_STYLE]: 0 } : rest;
}

/** The settings with the eMMC's Armbian as the default one, where they name another drive's from before; null when nothing is to be changed. */
export function armbianOnEmmc(area: Uint8Array): Uint8Array | null {
  const now = byte(area, ARMBIAN_DRIVE, RK3588_BOOT_VARS);
  if (now === null || now === DRIVE_EMMC) return null;
  return write(area, [{ name: ARMBIAN_DRIVE, guid: RK3588_BOOT_VARS, attributes: ATTR.NON_VOLATILE | ATTR.BOOTSERVICE_ACCESS, data: Uint8Array.of(DRIVE_EMMC) }]);
}

/**
 * Windows alone goes over an eMMC that had Armbian too: an Armbian on the eMMC is not the default system any
 * more. Else the firmware would wait at every start for one that is gone. Null: nothing to write.
 */
export async function armbianReplaced(board: WoaBoard, removed: GptPartition[], read: ((lba: number, sectors: number) => Promise<Uint8Array | null>) | undefined,
  log: (line: string) => void): Promise<Region | null> {
  if (!isRk3588(board) || !read || !removed.some((p) => p.type === TYPE_LINUX_ROOT_ARM64)) return null;
  const area = await read(RK3588_VARS_LBA, RK3588_VARS_SECTORS);
  if (!area) return null;
  try {
    const drive = byte(area, ARMBIAN_DRIVE, RK3588_BOOT_VARS);
    if (byte(area, DEFAULT_BOOT_OS, RK3588_FORMSET) !== DEFAULT_BOOT_ARMBIAN || (drive !== null && drive !== DRIVE_EMMC)) return null;
    const cur = findVariable(parseVarStore(area), DEFAULT_BOOT_OS, RK3588_FORMSET).cur!;
    const bytes = write(area, [{ name: DEFAULT_BOOT_OS, guid: RK3588_FORMSET, attributes: cur.attributes, data: Uint8Array.of(DEFAULT_BOOT_WINDOWS) }]);
    log('UEFI settings: Armbian is replaced, so Windows is the default system.');
    return { lba: RK3588_VARS_LBA, source: bytesSource(bytes), label: 'The UEFI settings' };
  } catch (e) {
    if (!(e instanceof VarStoreError)) throw e;
    log(`UEFI settings: the default system stays as it is: ${e.message}`);
    return null;
  }
}
