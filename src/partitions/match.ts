// Which partition a file is for, by its name: boot.img, rk3588_boot.img, tspi4m-boot-20261225-101500.img (a backup of
// this app), boot_a.img. Only a proposal: the person sees it beside the file and can choose another one.

import type { Part } from './table';

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
/** Where `part` stands in `name`, word for word. */
const holds = (name: string[], part: string[]) => part.length > 0 && name.some((_, i) => part.every((w, k) => name[i + k] === w));

/** The number of the partition in the table, or null when the name fits none, or two equally well. */
export function partitionFor(fileName: string, parts: Pick<Part, 'index' | 'name'>[]): number | null {
  const stem = fileName.replace(/\.[^.]*$/, '');
  const exact = parts.filter((p) => p.name && p.name.toLowerCase() === stem.toLowerCase());
  if (exact.length) return exact.length === 1 ? exact[0].index : null;
  const name = words(stem);
  // "vendor_boot.img" is for vendor_boot, not for boot: the name with the most words counts.
  const fits = parts.map((p) => ({ index: p.index, words: words(p.name) })).filter((p) => holds(name, p.words));
  const most = Math.max(0, ...fits.map((p) => p.words.length));
  const best = fits.filter((p) => p.words.length === most);
  return best.length === 1 ? best[0].index : null;
}

/** For all the files at once: a partition two of them would go to is proposed to neither. */
export function matchFiles(names: string[], parts: Pick<Part, 'index' | 'name'>[]): Array<number | null> {
  const found = names.map((n) => partitionFor(n, parts));
  return found.map((x) => (x !== null && found.filter((y) => y === x).length > 1 ? null : x));
}
