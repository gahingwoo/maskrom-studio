// What the board said before a write (woa-worker.ts "planned"), by job.
import type { Lost } from '../woa/before-write';
import type { FreshInstallSummary } from '../woa/install-or-update';
import type { AddSummary } from '../woa/add-armbian-job';
import type { DriveSummary } from '../woa/usb-drive-job';
import type { AcpiState, ClockState } from '../woa/system-table';

/** The partitions on the eMMC before the write (before-write.ts); `usb`: written through USB disk mode. */
interface Common { lost?: Lost; usb?: boolean }
type Part = { name: string; bytes: number };
/** The firmware: written first (a fresh install, fresh-firmware.ts), or kept and checked. */
export type FirmwarePart = { mode: 'fresh'; next: string | null; installed: string | null; settings: 'kept' | 'default'; why: string | null; bytes: number } | { mode: 'kept'; installed: string | null };
type BootPart = { variables: string[]; skipped: string | null };

export interface StageRead extends Common { kind: 'stage'; capacity: number; windowsBytes: number; totalBytes: number; removed: Part[];
  layout?: { windowsBytes: number; data: { fs: string; label: string; bytes: number } | null; unallocatedBytes: number }; chosen?: boolean;
  armbian?: { bytes: number; label: string } | null;
  /** The default system set in the board's UEFI settings (boot-choice.ts), or why it was not. */
  boot?: BootPart;
  /** TaishanPi 1M: "System Table Selection" for Windows (system-table.ts). */
  acpi?: AcpiState;
  clock?: ClockState | null;
  firmware?: FirmwarePart }
/** Armbian alone with the UEFI firmware kept (woa-worker.ts armbian-keep). */
export interface KeepRead extends Common { kind: 'armbian-keep'; capacity: number; totalBytes: number; removed: Part[];
  armbian: { bytes: number; firstLba: number; label: string; uuid: string }; boot: BootPart; firmware: FirmwarePart }
export interface WholeRead extends Common { kind: 'whole'; label: string; capacity: number | null; bytes: number; clearsBackupGpt: boolean }
export interface FactoryRead extends Common { kind: 'factory'; capacity: number | null; chip: string; model: string; version: string; partitions: Array<{ name: string; lba: number; bytes: number }>; skipped: string[]; bytes: number }
export interface UpgradeRead extends Common { kind: 'upgrade'; manufacturer: string | null; capacity: number | null; installed: string | null; next: string | null; settings: 'kept' | 'reset' | 'none'; backup: string | null;
  nvdataLba: number; nvdataSectors: number; lba: number; bytes: number; applied?: string[] }
export interface FirmwareRead extends Common { kind: 'firmware'; board: string; target: string; lba: number; bytes: number; capacity: number | null; dropped: Part[]; erases: string;
  spi?: { next: string | null; installed: string | null; settings: 'kept' | 'none' | 'reset' }; applied?: string[];
  /** Another project's firmware (rk356x-uefi.ts): the saved UEFI settings kept (sectors first..last) or reset. */
  settings?: { kept: true; first: number; last: number } | { kept: false };
  /** Simple mode found no firmware to update: what is there, and the version a fresh install writes (install-or-update.ts). */
  fresh?: FreshInstallSummary['fresh'] }
export type AddRead = Common & AddSummary;
export type BoardRead = AddRead | StageRead | KeepRead | WholeRead | FactoryRead | UpgradeRead | FirmwareRead | DriveSummary;
