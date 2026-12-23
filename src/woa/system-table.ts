// "System Table Selection" of the TaishanPi 1M's firmware (quartz64_uefi, RK356x Platform Configuration):
// ACPI, ACPI + Devicetree or Devicetree. The board comes with Devicetree, and then the firmware installs no
// ACPI tables (PlatformAcpiDxe.c), without which neither WinPE nor Windows starts. A Windows install on the
// eMMC therefore sets ACPI + Devicetree in the settings the firmware keeps there, unless ACPI is on already.
//
// The variable (Rk356x/Include/ConfigVars.h, ConfigDxeHii.vfr, ConfigDxeFormSetGuid.h; the same in every
// release since v2.3-tspi1m.1): SystemTableMode, UINT32, 0 ACPI, 1 ACPI + Devicetree, 2 Devicetree,
// non-volatile with boot service and runtime access. ConfigDxe makes it with the default at a start that
// does not find it, so a board that has not started since the firmware was written has none yet.
//
// The same write lowers the CPU clock to 1416 MHz when it is at the firmware's default, "Max": Windows keeps the
// clock the firmware set, also when the CPU gets hot, and without a fan or heatsink "Max" is too much. A firmware
// with "Limit for Max (MHz)" (CpuClockLimit, 0 no limit; branch cpu-max-clock) gets that limit, an older one the
// clock "Custom" (CpuClock 3) at CustomCpuClock 1416. Which of the two it is shows in the settings: ConfigDxe makes
// all its variables at the first start. Before that start "Custom" is written, which both know.

import type { WoaBoard } from './boards';
import { bytesSource } from './pieces';
import { readRk356xLayout, RK356X_VARS_LBA, RK356X_VARS_SECTORS } from './rk356x-uefi';
import type { Region } from './stage-layout';
import { ATTR, findVariable, parseVarStore, setVariables, VarStoreError } from './uefi-vars';

export const SYSTEM_TABLE = { name: 'SystemTableMode', guid: 'cd7cc258-31db-22e6-9f22-63b0b8eed6b5', acpi: 0, both: 1, devicetree: 2 } as const;
/** CpuClock 2 is "Max", 3 "Custom" (at CustomCpuClock); CpuClockLimit holds for "Max" only. */
const MAX = 2;
const CUSTOM = 3;
export const CPU_MHZ = 1416;
const ATTRIBUTES = ATTR.NON_VOLATILE | ATTR.BOOTSERVICE_ACCESS | ATTR.RUNTIME_ACCESS;

/** set: written with this install; there: ACPI was on already; by-hand: it could not be written, and why. */
export type AcpiState = { state: 'set' | 'there' } | { state: 'by-hand'; why: string };

/** limit, custom: how the clock was lowered; kept: somebody chose a clock, which stays. */
export type ClockState = 'limit' | 'custom' | 'kept';

const u32 = (n: number) => Uint8Array.of(n & 0xff, (n >> 8) & 0xff, 0, 0);
const change = (name: string, n: number) => ({ name, guid: SYSTEM_TABLE.guid, attributes: ATTRIBUTES, data: u32(n) });
const value = (area: Uint8Array, name: string): number | null => {
  const { cur } = findVariable(parseVarStore(area), name, SYSTEM_TABLE.guid);
  return cur && cur.data.length === 4 ? new DataView(cur.data.buffer, cur.data.byteOffset, 4).getUint32(0, true) : null;
};

/** The settings area with the CPU clock lowered where it is at the firmware's default. Throws VarStoreError as withAcpi does. */
export function withClock(area: Uint8Array): { bytes: Uint8Array | null; clock: ClockState } {
  const limit = value(area, 'CpuClockLimit');
  if ((value(area, 'CpuClock') ?? MAX) !== MAX || limit) return { bytes: null, clock: 'kept' };
  const names = limit === null ? ['CustomCpuClock', 'CpuClock'] : ['CpuClockLimit'];
  const changes = limit === null ? [change('CustomCpuClock', CPU_MHZ), change('CpuClock', CUSTOM)] : [change('CpuClockLimit', CPU_MHZ)];
  return { bytes: setVariables(area, changes, (name, guid) => names.includes(name) && guid === SYSTEM_TABLE.guid).bytes, clock: limit === null ? 'custom' : 'limit' };
}

/** The settings area with ACPI on; null when it is on already. Throws VarStoreError for a store that is not written to. */
export function withAcpi(area: Uint8Array): Uint8Array | null {
  const mode = value(area, SYSTEM_TABLE.name);
  if (mode === SYSTEM_TABLE.acpi || mode === SYSTEM_TABLE.both) return null;
  return setVariables(area, [change(SYSTEM_TABLE.name, SYSTEM_TABLE.both)],
    (name, guid) => name === SYSTEM_TABLE.name && guid === SYSTEM_TABLE.guid).bytes;
}

/**
 * For a job that writes Windows to the eMMC: the settings with ACPI on and the clock lowered as one more region. Null on a board
 * whose firmware has no such option. It never stops the job: what cannot be written the user sets by hand.
 */
export async function acpiForWindows(board: WoaBoard, read: ((lba: number, sectors: number) => Promise<Uint8Array | null>) | undefined,
  log: (line: string) => void): Promise<{ region: Region | null; acpi: AcpiState; clock: ClockState | null } | null> {
  if (board.otherUefi?.layout !== 'rk356x') return null;
  const byHand = (why: string) => {
    log(`System Table Selection was not set: ${why} Set it to ACPI + Devicetree in the firmware's menu before Windows starts.`);
    return { region: null, acpi: { state: 'by-hand' as const, why }, clock: null };
  };
  if (!read) return byHand('The eMMC cannot be read over MaskROM.');
  const l = await readRk356xLayout(read);
  if (typeof l === 'string') return byHand(l);
  const area = await read(RK356X_VARS_LBA, RK356X_VARS_SECTORS);
  if (!area) return byHand(`The UEFI settings could not be read (sector ${RK356X_VARS_LBA}).`);
  try {
    const bytes = withAcpi(area);
    log(bytes ? 'UEFI settings: System Table Selection is set to ACPI + Devicetree; Windows does not start without ACPI.' : 'UEFI settings: System Table Selection has ACPI already.');
    let out = bytes;
    let clock: ClockState | null = null;
    try {
      const c = withClock(bytes ?? area);
      clock = c.clock;
      out = c.bytes ?? bytes;
      log(clock === 'kept' ? 'UEFI settings: the CPU clock chosen on the board stays.' : `UEFI settings: the CPU clock is set to ${CPU_MHZ} MHz (${clock === 'limit' ? 'the limit for Max' : 'Custom'}).`);
    } catch (e) {
      // Windows starts without it.
      if (!(e instanceof VarStoreError)) throw e;
      log(`UEFI settings: the CPU clock was not set: ${e.message}`);
    }
    return { region: out && { lba: l.vars.lba, source: bytesSource(out), label: 'The UEFI settings' }, acpi: { state: bytes ? 'set' : 'there' }, clock };
  } catch (e) {
    if (e instanceof VarStoreError) return byHand(e.message);
    throw e;
  }
}
