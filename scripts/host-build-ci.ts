// CI only: the folder a host build makes (host-build.ts), for a real driver package and the real WinPE image, so
// that host-build.cmd can run with real DISM on a Windows runner (.github/workflows/ci.yml install-windows). The
// Windows image is WinPE's own boot.wim: an ARM64 image DISM can apply and service.
//
//   esbuild --bundle --platform=node scripts/host-build-ci.ts --outfile=hb.cjs
//   node hb.cjs <board> <build> <packages dir> <release> <winpe.img> <boot.wim path on the runner> <out dir> <vhd path>
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { woaBoard, type BoardId } from '../src/woa/boards';
import { driverStamp, DRIVERS_STAMP, selectPackage } from '../src/woa/driver-package';
import { hostBuildFiles } from '../src/woa/host-build';
import { finishExtras, stagedFirmware, wantedFirmware } from '../src/woa/install-extras';
import { EHCI_NOINTERLOCKED, ehciNeeded, selectEhci } from '../src/woa/third-party-drivers';
import { selfTestScript } from '../src/woa/selftest';
import { unzip } from '../src/woa/zip';

async function main() {
  const [id, buildText, packages, release, winpePath, wim, out, vhdPath] = process.argv.slice(2);
  const board = woaBoard(id)!;
  const build = Number(buildText);
  const inflate = (d: Uint8Array) => new Uint8Array(inflateRawSync(d));
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  const file = readdirSync(join(packages, release)).find((f) => f.endsWith('.zip'))!;
  const zip = new Uint8Array(readFileSync(join(packages, release, file)));
  const selection = selectPackage(unzip(zip, inflate), board.id as BoardId, build);
  const got = [];
  for (const f of wantedFirmware(board.id, selection)) {
    // GitHub's file host refuses a runner now and then; what comes then is not the file.
    let data = new Uint8Array(), said = '';
    for (let n = 0; n < 5 && (sha(data) !== f.sha256 || data.length !== f.size); n++) {
      if (n) await new Promise((r) => setTimeout(r, 10_000 * n));
      const r = await fetch(f.url);
      said = `HTTP ${r.status}`;
      data = new Uint8Array(await r.arrayBuffer());
    }
    if (sha(data) !== f.sha256 || data.length !== f.size) throw new Error(`${f.url}: not the pinned file (${said}, ${data.length} bytes)`);
    got.push({ file: f, data });
  }
  const files = [...selection.files,
    { path: DRIVERS_STAMP, data: new TextEncoder().encode(driverStamp({ release, commit: null, file, sha256: sha(zip), selection, board: board.id, build })) },
    ...stagedFirmware(selection, got)];
  if (ehciNeeded(board, build)) {
    const z = new Uint8Array(readFileSync(join(packages, EHCI_NOINTERLOCKED.file)));
    files.push(...selectEhci(unzip(z, inflate), sha(z)));
  }
  const { files: extras, audit } = finishExtras({ board: board.id, build, target: 'emmc', files, wifiSetting: true });
  const fd = openSync(winpePath, 'r');
  const winpe = { size: fstatSync(fd).size, read: (at: number, n: number) => { const b = new Uint8Array(n); readSync(fd, b, 0, n, at); return b; } };
  const made = hostBuildFiles({
    target: 'emmc', mode: 'vhd', vhdPath, vhdBytes: 20 * 1024 ** 3, source: { path: wim, kind: 'wim', inner: '' }, index: 1, edition: 'WinPE', build,
    winpe, setup: { skipSetup: null, ssh: false, sshKey: '' }, extras, appVersion: 'ci', compact: false,
  });
  closeSync(fd);
  for (const f of made) {
    const p = join(out, ...f.path.split('/'));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.data);
  }
  writeFileSync(join(out, 'audit.json'), JSON.stringify(audit, null, 1));
  writeFileSync(join(out, 'woa-selftest.ps1'), selfTestScript({ appVersion: 'ci' }));
  console.log(JSON.stringify(audit));
}
main().catch((e) => { console.error(e); process.exit(1); });
