// A short look at a file a program named (iso-path.ts), before the person is asked anything about it: whether it can
// be a Windows ISO or an Armbian image at all. Its name and place by the rules for such a path, then its size and its
// first bytes. The whole check comes later, when the file is chosen; this one only spares a question about /etc/passwd.
import { open } from 'node:fs/promises';
import { ARMBIAN_RULE, isoFile, type PathDeps } from './iso-path';

export type NamedKind = 'iso' | 'armbian';
/** No Windows ISO and no Armbian image is smaller; the tests' own are not much larger. */
const LEAST: Record<NamedKind, number> = { iso: 256 << 10, armbian: 1 << 10 };

const reads = (b: Buffer, at: number, text: string) => b.toString('latin1', at, at + text.length) === text;

export async function canBe(kind: NamedKind, path: string, platform: string = process.platform, deps?: PathDeps): Promise<boolean> {
  try {
    const file = await isoFile(path, platform, deps, ...(kind === 'armbian' ? [ARMBIAN_RULE] : []));
    const f = await open(file, 'r');
    try {
      const s = await f.stat();
      if (!s.isFile() || s.size < LEAST[kind]) return false;
      const head = Buffer.alloc(kind === 'iso' ? 16 * 2048 + 8 * 2048 : 512);
      const { bytesRead } = await f.read(head, 0, head.length, 0);
      if (bytesRead < head.length) return false;
      if (kind === 'armbian') return head.subarray(0, 6).equals(Buffer.from([0xfd, 0x37, 0x7a, 0x58, 0x5a, 0])) || (head[510] === 0x55 && head[511] === 0xaa);
      // The volume descriptors of ISO 9660 and UDF, from the 17th sector on.
      return Array.from({ length: 8 }, (_x, i) => (16 + i) * 2048 + 1).some((at) => ['CD001', 'BEA01', 'NSR02', 'NSR03'].some((x) => reads(head, at, x)));
    } finally { await f.close(); }
  } catch { return false; }
}
