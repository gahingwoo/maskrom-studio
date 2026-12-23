// Makes the WinPE image as the app does, for CI and by hand:
//   winpe-local-ci.cjs <Windows ISO> <kit.zip or folder> <RK3566|RK3576|RK3588> <out.img> [file=path below X:\ ...]
// Built with: npx esbuild scripts/winpe-local-ci.ts --bundle --platform=node --outfile=winpe-local-ci.cjs
import { fstatSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { writeLocalWinpe } from '../src/main/winpe-file';
import type { Soc } from '../src/shared/windows-version';
import { FatVolume } from '../src/woa/fat32';
import { winpeVolume } from '../src/woa/stage-layout';
import { readKit } from '../src/woa/winpe-local';
import { unzip } from '../src/woa/zip';

const [isoPath, kitPath, soc, out, ...more] = process.argv.slice(2);
const walk = (d: string, p = ''): Array<{ path: string; data: Uint8Array }> => readdirSync(join(d, p)).sort().flatMap((n) => (statSync(join(d, p, n)).isDirectory() ? walk(d, `${p}${n}/`) : [{ path: p + n, data: new Uint8Array(readFileSync(join(d, p, n))) }]));
const kit = readKit(statSync(kitPath).isDirectory() ? walk(kitPath) : unzip(new Uint8Array(readFileSync(kitPath)), (d) => new Uint8Array(inflateRawSync(d))));
const inside = more.map((x) => { const i = x.indexOf('='); return { path: x.slice(i + 1), data: new Uint8Array(readFileSync(x.slice(0, i))) }; });
const fd = openSync(isoPath, 'r');
const iso = { size: fstatSync(fd).size, read: (p: number, n: number) => { const b = new Uint8Array(n); if (readSync(fd, b, 0, n, p) !== n) throw new Error('the ISO ended early'); return b; } };
const t = Date.now();
writeLocalWinpe({ iso, kit, soc: soc as Soc, inside, out }).then((r) => {
  // CI looks into its boot.wim with DISM.
  if (process.env.KEEP_WIM) {
    const f = openSync(out, 'r');
    const img = { size: r.size, read: (p: number, n: number) => { const b = new Uint8Array(n); readSync(f, b, 0, n, p); return b; } };
    writeFileSync(process.env.KEEP_WIM, new FatVolume(winpeVolume(img)).readFile('sources/boot.wim'));
  }
  console.log(JSON.stringify({ build: `${r.build}.${r.spBuild}`, offline: r.offline, size: r.size, sha256: r.sha256, seconds: (Date.now() - t) / 1000 }));
}, (e) => { console.error(e); process.exit(1); });
