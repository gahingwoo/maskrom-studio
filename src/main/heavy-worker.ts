// What would keep the app's window waiting, on a thread of its own (heavy.ts): reading a Windows image from a slow
// USB stick, and unpacking and checking the driver package (80 MB, 270 MB unpacked). Bundled into one file; no Electron.
import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { inflateRawSync } from 'node:zlib';
import { checkWholePackage, selectPackage, type PackageSelection, type SelectOptions } from '../woa/driver-package';
import type { BoardId } from '../woa/boards';
import { unzip, type ZipEntry } from '../woa/zip';
import type { Soc } from '../shared/windows-version';
import { inspectWindowsImage, type WindowsImage } from './windows-image';

const open = (zip: string) => unzip(new Uint8Array(readFileSync(zip)), (d) => new Uint8Array(inflateRawSync(d, { maxOutputLength: 1 << 30 })));

export interface Heavy {
  inspect: { in: { path: string; soc: Soc }; out: WindowsImage };
  unzip: { in: { zip: string }; out: ZipEntry[] };
  /** The driver package as it is, looked through. */
  wholePackage: { in: { zip: string; board: BoardId; build?: number }; out: { data: Uint8Array; version: string } };
  drivers: { in: { zip: string; board: BoardId; build?: number; opts: SelectOptions }; out: PackageSelection };
}
const RUN: { [K in keyof Heavy]: (a: Heavy[K]['in']) => Heavy[K]['out'] } = {
  inspect: (a) => inspectWindowsImage(a.path, a.soc),
  unzip: (a) => open(a.zip),
  wholePackage: (a) => ({ version: checkWholePackage(open(a.zip), a.board, a.build), data: new Uint8Array(readFileSync(a.zip)) }),
  drivers: (a) => selectPackage(open(a.zip), a.board, a.build, a.opts),
};

/** The memory of the files, handed over and not copied. */
function buffers(x: unknown, into = new Set<ArrayBuffer>()): Set<ArrayBuffer> {
  if (x instanceof Uint8Array) { if (x.buffer instanceof ArrayBuffer && x.byteLength === x.buffer.byteLength) into.add(x.buffer); } else if (Array.isArray(x)) x.forEach((y) => buffers(y, into));
  else if (x && typeof x === 'object') Object.values(x).forEach((y) => buffers(y, into));
  return into;
}

if (parentPort) {
  const { name, args } = workerData as { name: keyof Heavy; args: never };
  try {
    const out = RUN[name](args);
    parentPort.postMessage({ out }, [...buffers(out)]);
  } catch (e) { parentPort.postMessage({ error: String((e as Error)?.message ?? e) }); }
}
