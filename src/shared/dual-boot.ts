// Windows and Armbian together on the TaishanPi 4M: closed on every system
// until the release catalog opens it, and open in the test build and in
// developers' runs. While it is closed the pages, the assistant and the
// command line do not show it. The catalog's word is "windows-armbian" for
// tspi4m (maskrom-host.ts windowsGate). Everything that asks, asks here.

import type { BoardId } from '../woa/boards';
import type { TestMode, WindowsGate } from './maskrom-host';

/** The boards that wait for the catalog; the others have had both systems for long. */
const WAITS: readonly BoardId[] = ['tspi4m'];

export function dualBootOpen(board: BoardId, at: { test: TestMode; gate: WindowsGate }): boolean {
  return !WAITS.includes(board) || at.test !== null || at.gate.open['windows-armbian'].includes(board);
}

/** What the main process answers when it is asked for a closed one all the same. */
export const DUAL_BOOT_OFF = 'Windows and Armbian together are not open for this board yet.';
