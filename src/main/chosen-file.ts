// Where a file or folder the person chose is: from the system's dialog, or dropped on the window. The page never names
// a path: a dropped one comes from the preload script, which asks Electron where the File of the drop event is
// (webUtils.getPathForFile). A File the page made itself has no place, and that is refused here. No Electron here.

import { statSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export type Dropped = { dropped: string };
const NOT_A_FILE = 'That is not a file on this computer.';

/** What the preload script hands over instead of opening the dialog, or null for a normal choice. */
export const droppedOf = (x: unknown): Dropped | null => (x && typeof x === 'object' && 'dropped' in x ? { dropped: String((x as { dropped: unknown }).dropped ?? '') } : null);

/** The dropped path when it is one file (or, for `folder`, one folder) of this computer; else why not. */
export function droppedPath({ dropped: path }: Dropped, folder = false): string | { error: string } {
  // eslint-disable-next-line no-control-regex
  if (!path || !isAbsolute(path) || /[\x00-\x1f]/.test(path)) return { error: NOT_A_FILE };
  try {
    const s = statSync(path);
    if (folder) return s.isDirectory() ? path : { error: 'drop.folder' };
    if (s.isDirectory()) return { error: 'drop.file' };
    // No device, no pipe: only what the dialog could have given.
    return s.isFile() ? path : { error: NOT_A_FILE };
  } catch { return { error: NOT_A_FILE }; }
}
