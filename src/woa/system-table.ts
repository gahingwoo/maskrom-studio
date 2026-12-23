// "System Table Selection" of the TaishanPi 1M's firmware (quartz64_uefi, RK356x Platform Configuration):
// ACPI, ACPI + Devicetree or Devicetree. The board comes with Devicetree, and then the firmware installs no
// ACPI tables (PlatformAcpiDxe.c), without which neither WinPE nor Windows starts. A Windows install on the
// eMMC therefore sets ACPI + Devicetree in the settings the firmware keeps there, unless ACPI is on already.
//
// The variable (Rk356x/Include/ConfigVars.h, ConfigDxeHii.vfr, ConfigDxeFormSetGuid.h; the same in every
// release since v2.3-tspi1m.1): SystemTableMode, UINT32, 0 ACPI, 1 ACPI + Devicetree, 2 Devicetree,
// non-volatile with boot service and runtime access. ConfigDxe makes it with the default at a start that
// does not find it, so a board that has not started since the firmware was written has none yet.

import type { WoaBoard } from './boards';
import { bytesSource } from './pieces';
import { readRk356xLayout, RK356X_VARS_LBA, RK356X_VARS_SECTORS } from './rk356x-uefi';
import type { Region } from './stage-layout';
import { ATTR, findVariable, parseVarStore, setVariables, VarStoreError } from './uefi-vars';

export const SYSTEM_TABLE = { name: 'SystemTableMode', guid: 'cd7cc258-31db-22e6-9f22-63b0b8eed6b5', acpi: 0, both: 1, devicetree: 2 } as const;
const ATTRIBUTES = ATTR.NON_VOLATILE | ATTR.BOOTSERVICE_ACCESS | ATTR.RUNTIME_ACCESS;

/** set: written with this install; there: ACPI was on already; by-hand: it could not be written, and why. */
export type AcpiState = { state: 'set' | 'there' } | { state: 'by-hand'; why: string };

/** The settings area with ACPI on; null when it is on already. Throws VarStoreError for a store that is not written to. */
export function withAcpi(area: Uint8Array): Uint8Array | null {
  const { cur } = findVariable(parseVarStore(area), SYSTEM_TABLE.name, SYSTEM_TABLE.guid);
  if (cur && cur.data.length === 4) {
    const mode = new DataView(cur.data.buffer, cur.data.byteOffset, 4).getUint32(0, true);
    if (mode === SYSTEM_TABLE.acpi || mode === SYSTEM_TABLE.both) return null;
  }
  return setVariables(area, [{ name: SYSTEM_TABLE.name, guid: SYSTEM_TABLE.guid, attributes: ATTRIBUTES, data: Uint8Array.of(SYSTEM_TABLE.both, 0, 0, 0) }],
    (name, guid) => name === SYSTEM_TABLE.name && guid === SYSTEM_TABLE.guid).bytes;
}

/**
 * For a job that writes Windows to the eMMC: the settings with ACPI on as one more region. Null on a board
 * whose firmware has no such option. It never stops the job: what cannot be written the user sets by hand.
 */
export async function acpiForWindows(board: WoaBoard, read: ((lba: number, sectors: number) => Promise<Uint8Array | null>) | undefined,
  log: (line: string) => void): Promise<{ region: Region | null; acpi: AcpiState } | null> {
  if (board.otherUefi?.layout !== 'rk356x') return null;
  const byHand = (why: string) => {
    log(`System Table Selection was not set: ${why} Set it to ACPI + Devicetree in the firmware's menu before Windows starts.`);
    return { region: null, acpi: { state: 'by-hand' as const, why } };
  };
  if (!read) return byHand('The eMMC cannot be read over MaskROM.');
  const l = await readRk356xLayout(read);
  if (typeof l === 'string') return byHand(l);
  const area = await read(RK356X_VARS_LBA, RK356X_VARS_SECTORS);
  if (!area) return byHand(`The UEFI settings could not be read (sector ${RK356X_VARS_LBA}).`);
  try {
    const bytes = withAcpi(area);
    log(bytes ? 'UEFI settings: System Table Selection is set to ACPI + Devicetree; Windows does not start without ACPI.' : 'UEFI settings: System Table Selection has ACPI already.');
    return { region: bytes && { lba: l.vars.lba, source: bytesSource(bytes), label: 'The UEFI settings' }, acpi: { state: bytes ? 'set' : 'there' } };
  } catch (e) {
    if (e instanceof VarStoreError) return byHand(e.message);
    throw e;
  }
}
