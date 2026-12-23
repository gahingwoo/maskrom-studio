// A made-up factory system on a pretend board's eMMC, for the Partitions
// page: a GPT with its copy at the end, an idblock, U-Boot as a FIT, misc,
// boot, and three file systems, one of them past the first 32 MiB. No Node
// APIs: the pretend board's worker uses it too.
import { buildGpt, type NewPartition } from '../src/woa/gpt';

const enc = (t: string) => new TextEncoder().encode(t);
const LINUX = '0fc63daf-8483-4772-8e79-3d69d8477de4';
const guid = (n: number) => `aaaaaaaa-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** name, first sector, sectors (null: to the end). */
export const FACTORY: Array<[string, number, number | null]> = [
  ['uboot', 0x4000, 0x2000], ['misc', 0x6000, 0x800], ['boot', 0x6800, 0x2000], ['oem', 0x8800, 0x1000], ['rootfs', 0x10000, 0x20000], ['userdata', 0x30000, null],
];

export function ext4(label: string): Uint8Array {
  const b = new Uint8Array(4096).fill(0x21);
  b.fill(0, 0, 1024);
  b.set([0x53, 0xef], 0x438);
  b.fill(0, 0x478, 0x488);
  b.set(enc(label), 0x478);
  return b;
}

export function factoryTable(sectors: number, list = FACTORY) {
  const parts: NewPartition[] = list.map(([name, firstLba, n], i) => ({ type: LINUX, guid: guid(i + 1), firstLba, lastLba: n === null ? sectors - 34 : firstLba + n - 1, name }));
  return buildGpt({ diskSectors: sectors, diskGuid: guid(0xd15c), keep: null, parts });
}

/** What to write where, in bytes from the start. `copy`: with the backup table at the end. */
export function factorySystem(sectors: number, copy = true): Array<{ at: number; data: Uint8Array }> {
  const g = factoryTable(sectors);
  const at = (name: string) => FACTORY.find((x) => x[0] === name)![1] * 512;
  const pattern = (n: number, seed: number) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff);
  const fit = pattern(64 * 1024, 5); fit.set([0xd0, 0x0d, 0xfe, 0xed]);
  const idb = pattern(4096, 9); idb.set(enc('RKNS'));
  const boot = pattern(3 << 20, 3); boot.set(enc('ANDROID!'));
  const misc = new Uint8Array(4096); misc.set(enc('boot-recovery'));
  return [
    { at: 0, data: g.primary }, ...(copy ? [{ at: g.backupStart * 512, data: g.backup }] : []),
    { at: 64 * 512, data: idb }, { at: at('uboot'), data: fit }, { at: at('misc'), data: misc }, { at: at('boot'), data: boot },
    { at: at('oem'), data: ext4('oem') }, { at: at('rootfs'), data: ext4('rootfs') }, { at: at('userdata'), data: ext4('userdata') },
  ];
}
