// The Windows image the user chose: an ISO, an install.wim or an
// install.esd. Read in place (src/woa/udf.ts finds install.wim inside an
// ISO), checked before the board is involved: editions, ARM64 (the XML's
// ARCH, and in an ISO its EFI boot file names too), and a build that is one
// of the releases in shared/windows-version.ts (Windows 10 19041 to 19045,
// Windows 11 22000, 22621, 22631). No Electron here, so the tests use it
// directly.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { basename } from 'node:path';
import { fileSource } from '../helper/board-write';
import { checkFile, differs, FileChanged, markOf, type FileMark } from '../helper/file-mark';
import { changedText } from '../shared/file-changed';
import type { ByteSource } from '../woa/pieces';
import { releaseOfImage, sharesBase, windowsVersion, type Soc, type WindowsVersion } from '../shared/windows-version';
import { UdfVolume, extentSource, type Extent } from '../woa/udf';
import { archName, bootFilesFrom, bootFilesProblem, checkEdition, installable, readWimInfo, releaseName, whyNotWholeImage, type BootFiles, type EditionCheck, type WimImage } from '../woa/wim';
import { wimNames } from '../woa/wim-files';

export interface Edition {
  index: number;
  name: string;
  /** The image's EDITIONID ("Professional"), the same in every language; '' when the image does not say. */
  editionId?: string;
  /** The build it is once installed (shared/windows-version.ts releaseOfImage): 22631 for a 23H2 image whose XML says 22621. */
  build: number | null;
  /** False when the image could be another release of the same base than `build` says. */
  sure: boolean;
  spBuild: number | null;
  arch: number | null;
  archName: string;
  /** "Windows 11 23H2", or null for a preview build. */
  release: string | null;
  /** The release, when it is one this app installs (shared/windows-version.ts); null when refused. */
  version: WindowsVersion | null;
  languages: string[];
  /** Why it cannot be installed on the SoC it was checked for, or null. */
  refuse: string | null;
  check: EditionCheck;
  totalBytes: number;
}

export interface WindowsImage {
  path: string;
  fileName: string;
  container: 'iso' | 'wim' | 'esd';
  /** The name the image gets on the staging volume. */
  imageName: 'install.wim' | 'install.esd';
  imageSize: number;
  /** Where install.wim/esd is inside the ISO; null for a .wim or .esd file. */
  extents: Extent[] | null;
  fileSize: number;
  /** The names found in an ISO's efi\boot folder; null for a .wim or .esd file, or an ISO without one. */
  boot: BootFiles | null;
  /** Why the image as a whole is refused (an x64 ISO), or null. Every edition is then refused too. */
  refuse: string | null;
  editions: Edition[];
  /** The file as it was when it was read (helper/file-mark.ts). */
  mark: FileMark;
  /** The SoC the editions were checked for (24H2 and later only on one with ARMv8.1). */
  soc: Soc;
}

/** The packages of an edition, read only for a build that several releases share; null when they cannot be read. */
function packagesOf(src: ByteSource, i: WimImage): string[] | null {
  if (!sharesBase(i.build)) return null;
  try { return wimNames(src, i.index, ['Windows', 'servicing', 'Packages']); } catch { return null; }
}

export function inspectWindowsImage(path: string, soc: Soc = 'RK3576'): WindowsImage {
  const file = fileSource(path);
  try {
    const mark = markOf(file.fd);
    let container: WindowsImage['container'];
    let extents: Extent[] | null = null;
    let imageName: WindowsImage['imageName'] = 'install.wim';
    let src: ByteSource = file;
    let boot: BootFiles | null = null;
    const magic = new TextDecoder('latin1').decode(file.read(0, Math.min(8, file.size)));
    if (magic === 'MSWIM\0\0\0') {
      container = /\.esd$/i.test(path) ? 'esd' : 'wim';
      imageName = container === 'esd' ? 'install.esd' : 'install.wim';
    } else {
      const udf = new UdfVolume(file);
      const f = udf.find('sources/install.wim') ?? udf.find('sources/install.esd');
      if (!f) {
        if (udf.find('sources/install.swm')) throw new Error('This ISO has a split install image (install.swm). Use an ISO with one install.wim or install.esd.');
        throw new Error('This ISO has no sources\\install.wim or sources\\install.esd. Is it a Windows installation ISO?');
      }
      container = 'iso';
      imageName = /\.esd$/i.test(f.path) ? 'install.esd' : 'install.wim';
      extents = f.extents;
      const names = udf.names('efi/boot');
      boot = names ? bootFilesFrom(names) : null;
      src = extentSource(file, f);
    }
    const info = readWimInfo(src);
    const whole = whyNotWholeImage(info);
    if (whole) throw new Error(whole);
    const found = installable(info);
    if (found.length === 0) throw new Error('The image lists no Windows editions to install.');
    const refuse = bootFilesProblem(boot, found);
    const editions = found.map((i: WimImage): Edition => {
      const { build, sure } = releaseOfImage(i.build, packagesOf(src, i));
      const check = checkEdition({ ...i, build, sure }, soc);
      return {
        index: i.index, name: i.displayName || i.name, editionId: i.editionId, build, sure, spBuild: i.spBuild, arch: i.arch,
        archName: archName(i.arch), release: releaseName(build), version: check.level === 'ok' ? windowsVersion(build, soc) : null, languages: i.languages,
        refuse: refuse ?? (check.level === 'refuse' ? check.text : null),
        check, totalBytes: i.totalBytes,
      };
    });
    if (differs(file.fd, mark)) throw new FileChanged(changedText(basename(path)));
    return { path, fileName: basename(path), container, imageName, imageSize: src.size, extents, fileSize: file.size, boot, refuse, editions, mark, soc };
  } finally {
    file.close();
  }
}

/** SHA-256 of the image's own bytes (inside the ISO, where it is in one). */
export async function hashWindowsImage(img: WindowsImage, onBytes: (done: number) => void, signal?: AbortSignal): Promise<string> {
  checkFile(img.path, img.mark);
  const h = createHash('sha256');
  let done = 0;
  const ranges = img.extents ?? [{ offset: 0, length: img.fileSize }];
  for (const r of ranges) {
    if (r.length === 0) continue;
    for await (const c of createReadStream(img.path, { start: r.offset, end: r.offset + r.length - 1, highWaterMark: 4 << 20, signal })) {
      h.update(c as Buffer);
      done += (c as Buffer).length;
      onBytes(done);
    }
  }
  if (done !== img.imageSize) throw new FileChanged(changedText(img.fileName));
  checkFile(img.path, img.mark);
  return h.digest('hex');
}

