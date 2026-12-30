// CI only (.github/workflows/winpe-start.yml): the drive of a TaishanPi 4M as the app writes it for "NVMe drive in a USB
// enclosure", with the RK3588 installer's own WinPE, as a sparse file; and the scripts of it as files.
//
//   node winpe-start.cjs <installer.img> <install.wim> <driver package folder or -> <out folder>
import { closeSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { woaBoard } from '../src/woa/boards';
import { SECTOR } from '../src/woa/gpt';
import type { ByteSource } from '../src/woa/pieces';
import { DEFAULT_SETUP } from '../src/woa/setup-files';
import { planStage } from '../src/woa/stage-layout';
import { crlf, INSTALL, LAUNCHER } from '../src/woa/stage-scripts';

const [pe, wim, drivers, out] = process.argv.slice(2);
const file = (path: string): ByteSource => { const fd = openSync(path, 'r'), size = statSync(path).size; return { size, read: (at: number, n: number) => { const b = new Uint8Array(n); readSync(fd, b, 0, n, at); return b; } } as ByteSource; };
const all = (dir: string, at = ''): Array<{ path: string; data: Uint8Array }> => readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(dir, `${at}${e.name}/`)
  : [{ path: `rk3576-drivers/${at}${e.name}`, data: new Uint8Array(readFileSync(join(dir, at, e.name))) }]));
const bytes = 128035676160;
const plan = planStage({ board: woaBoard('tspi4m')!, target: 'nvme', diskBytes: bytes, head: new Uint8Array(34 * SECTOR), winpe: file(pe), rand: (n) => new Uint8Array(randomBytes(n)), appVersion: 'ci',
  extras: drivers === '-' ? [{ path: 'rk3576-drivers/dwcsdhc/dwcsdhc.inf', data: new TextEncoder().encode('x') }] : all(drivers),
  image: { source: file(wim), name: 'install.wim', sha256: null, index: 1, edition: 'Windows 11 IoT Enterprise', build: 26300 }, setup: { ...DEFAULT_SETUP, ssh: false, charsiuDesktop: false } });
mkdirSync(join(out, 'scripts'), { recursive: true });
for (const [name, data] of [['woa-stage.cmd', crlf(INSTALL)], ['deploy-rk3588.cmd', crlf(LAUNCHER)], ['woa-stage.ini', new TextEncoder().encode(plan.ini)]] as const) writeFileSync(join(out, 'scripts', name), data);
if (process.env.SCRIPTS_ONLY !== '1') {
  const fd = openSync(join(out, 'nvme.img'), 'w');
  ftruncateSync(fd, bytes);
  for (const r of plan.regions) for (let at = 0; at < r.source.size; at += 4 << 20) {
    const b = r.source.read(at, Math.min(4 << 20, r.source.size - at));
    if (b.some((x) => x !== 0)) writeSync(fd, b, 0, b.length, r.lba * SECTOR + at);
  }
  closeSync(fd);
}
console.log(plan.ini);
