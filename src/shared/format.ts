// Sizes for people: binary units, one decimal.
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '?';
  const units = ['bytes', 'KiB', 'MiB', 'GiB', 'TiB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return i === 0 ? `${n} bytes` : `${v.toFixed(1)} ${units[i]}`;
}

/** Sizes as printed on cards and drives, and as the storage of a board is given: 1 GB is 1000 MB. */
export const sizeWords = (n: number): string => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);

/** The name of an image file once decompressed: the .img that a .img.xz, .img.gz or .img.bz2 holds. */
export function uncompressedName(name: string): string {
  return name.replace(/\.(xz|gz|bz2)$/i, '') || name;
}
