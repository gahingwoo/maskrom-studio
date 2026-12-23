// What the start of a partition or of a file is, from the marks its format
// has at fixed places. Only for what the page shows and warns about: nothing
// is refused on the board because of it, but some files are (fileProblem).

/** Enough for every mark below; btrfs has the last one, at 64 KiB. */
export const LOOK_SECTORS = 136;

export type ContentKind =
  | 'ext' | 'btrfs' | 'f2fs' | 'erofs' | 'squashfs' | 'swap' | 'luks' | 'lvm'
  | 'fat' | 'exfat' | 'ntfs' | 'bitlocker'
  | 'android' | 'vbmeta' | 'fit' | 'idblock' | 'uboot' | 'trust' | 'resource' | 'kernel' | 'misc' | 'parameter' | 'settings'
  | 'disk' | 'sparse' | 'ubi' | 'update' | 'packed'
  | 'zero' | 'erased' | 'unknown'
  /** The loader does not read this far. */
  | 'unreadable';

export interface Content { kind: ContentKind; /** The file system's own name for itself. */ label?: string }

const latin = (b: Uint8Array, at: number, n: number) => new TextDecoder('latin1').decode(b.subarray(at, at + n));
const starts = (b: Uint8Array, at: number, hex: number[]) => b.length >= at + hex.length && hex.every((x, i) => b[at + i] === x);
const label = (b: Uint8Array, at: number, n: number): { label?: string } => {
  const raw = b.subarray(at, at + n);
  const end = raw.indexOf(0);
  // eslint-disable-next-line no-control-regex
  const s = new TextDecoder().decode(end < 0 ? raw : raw.subarray(0, end)).replace(/[\u0000-\u001f\ufffd]/g, '').trim();
  return s && s !== 'NO NAME' ? { label: s } : {};
};

export function recognise(b: Uint8Array): Content {
  if (b.length === 0) return { kind: 'unknown' };
  if (b.every((x) => x === 0)) return { kind: 'zero' };
  if (b.every((x) => x === 0xff)) return { kind: 'erased' };
  const m4 = latin(b, 0, 4);
  if (m4 === 'RKNS' || m4 === 'RKSS' || starts(b, 0, [0x3b, 0x8c, 0xdc, 0xfc])) return { kind: 'idblock' };
  if (m4 === 'RKFW' || m4 === 'RKAF') return { kind: 'update' };
  if (starts(b, 0, [0x3a, 0xff, 0x26, 0xed])) return { kind: 'sparse' };
  if (m4 === 'UBI#') return { kind: 'ubi' };
  if (starts(b, 0, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0]) || starts(b, 0, [0x1f, 0x8b]) || starts(b, 0, [0x42, 0x5a, 0x68])
    || starts(b, 0, [0x28, 0xb5, 0x2f, 0xfd]) || starts(b, 0, [0x50, 0x4b, 3, 4]) || starts(b, 0, [0x37, 0x7a, 0xbc, 0xaf])) return { kind: 'packed' };
  if (latin(b, 512, 8) === 'EFI PART') return { kind: 'disk' };
  if (starts(b, 0, [0xd0, 0x0d, 0xfe, 0xed])) return { kind: 'fit' };
  if (latin(b, 0, 8) === 'ANDROID!' || latin(b, 0, 8) === 'VNDRBOOT') return { kind: 'android' };
  if (m4 === 'AVB0') return { kind: 'vbmeta' };
  if (latin(b, 0, 8) === 'LOADER  ') return { kind: 'uboot' };
  if (m4 === 'BL3X' || latin(b, 0, 8) === 'TOS     ') return { kind: 'trust' };
  if (m4 === 'RSCE') return { kind: 'resource' };
  if (m4 === 'KRNL' || latin(b, 0x38, 4) === 'ARM\x64') return { kind: 'kernel' };
  if (m4 === 'PARM') return { kind: 'parameter' };
  if (latin(b, 0x28, 4) === '_FVH') return { kind: 'settings' };
  if (latin(b, 0, 5) === 'boot-' || latin(b, 0x4000, 5) === 'boot-') return { kind: 'misc' };
  if (latin(b, 3, 8) === '-FVE-FS-') return { kind: 'bitlocker' };
  if (latin(b, 3, 8) === 'NTFS    ') return { kind: 'ntfs' };
  if (latin(b, 3, 8) === 'EXFAT   ') return { kind: 'exfat' };
  if (latin(b, 82, 5) === 'FAT32') return { kind: 'fat', ...label(b, 71, 11) };
  if (latin(b, 54, 5) === 'FAT12' || latin(b, 54, 5) === 'FAT16') return { kind: 'fat', ...label(b, 43, 11) };
  if (starts(b, 0, [0x4c, 0x55, 0x4b, 0x53, 0xba, 0xbe])) return { kind: 'luks' };
  if (latin(b, 512, 8) === 'LABELONE') return { kind: 'lvm' };
  if (m4 === 'hsqs') return { kind: 'squashfs' };
  if (starts(b, 1024, [0xe2, 0xe1, 0xf5, 0xe0])) return { kind: 'erofs', ...label(b, 1024 + 64, 16) };
  if (starts(b, 1024, [0x10, 0x20, 0xf5, 0xf2])) return { kind: 'f2fs' };
  if (starts(b, 0x438, [0x53, 0xef])) return { kind: 'ext', ...label(b, 0x478, 16) };
  if (latin(b, 0x10040, 8) === '_BHRfS_M') return { kind: 'btrfs', ...label(b, 0x1012b, 256) };
  if (latin(b, 4086, 10) === 'SWAPSPACE2') return { kind: 'swap' };
  return { kind: 'unknown' };
}

/** Something worth comparing: "a file system goes where the boot loader is". */
const TELLING = new Set<ContentKind>(['ext', 'btrfs', 'f2fs', 'erofs', 'squashfs', 'swap', 'luks', 'lvm', 'fat', 'exfat', 'ntfs', 'bitlocker',
  'android', 'vbmeta', 'fit', 'idblock', 'uboot', 'trust', 'resource', 'kernel', 'disk']);
export const differs = (now: ContentKind, next: ContentKind): boolean => TELLING.has(now) && TELLING.has(next) && now !== next;

export type FileProblem = 'empty' | 'packed' | 'update' | 'ubi' | 'large';
export type FileWarning = 'disk' | 'content' | 'name';

/** Why a file must not go into an area of `room` bytes, or null. `bytes`: its size once a sparse image is unpacked. */
export function fileProblem(f: { kind: ContentKind; size: number; bytes: number }, room: number): FileProblem | null {
  if (f.size === 0) return 'empty';
  if (f.kind === 'packed' || f.kind === 'update' || f.kind === 'ubi') return f.kind;
  return f.bytes > room ? 'large' : null;
}

/** What looks wrong but may be meant. `others`: the names of the other partitions. */
export function fileWarnings(f: { kind: ContentKind; name: string }, now: ContentKind | null, part: string | null, others: string[]): FileWarning[] {
  const plain = (s: string) => s.toLowerCase().replace(/_[ab]$/, '');
  const stem = plain(f.name.replace(/\.[^.]*$/, ''));
  const out: FileWarning[] = [];
  if (f.kind === 'disk' && part !== null) out.push('disk');
  else if (now !== null && differs(now, f.kind)) out.push('content');
  if (part !== null && stem !== plain(part) && others.some((o) => o && plain(o) === stem)) out.push('name');
  return out;
}
