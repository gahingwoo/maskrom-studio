// CI only (.github/workflows/memory.yml): "NVMe drive in a USB enclosure" and "NVMe drive in the board, from an SD card"
// for a TaishanPi 4M, as the app does them: the RK3588 installer's image unpacked (main/images.ts goes through the same
// unpack), and the job of the writer with its plan, its check of the drive, the write and the read-back. The drive is a
// loop device under another name, listed as a USB drive. The whole process runs under a memory limit.
//
//   node drive-memory.cjs <installer.img.xz> <install.wim> <work dir>
import { createHash } from 'node:crypto';
import { createReadStream, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { runBoardJob, type BoardJob } from '../src/helper/board-write';
import type { HelperMessage } from '../src/helper/write-helper';
import { packExtras } from '../src/main/extras-store';
import { needSpace } from '../src/main/files';
import { unpack } from '../src/main/image-source';
import { DEFAULT_SETUP } from '../src/woa/setup-files';
import type { WindowsTarget } from '../src/woa/boards';
import { winpeEnd } from '../src/woa/winpe-image';

const [xz, wim, work] = process.argv.slice(2);
const MB = 1e6, peak = () => Number(/VmHWM:\s+(\d+)/.exec(readFileSync('/proc/self/status', 'utf8'))![1]) * 1024;
const check = (ok: boolean, what: string) => { console.log(`${ok ? 'ok' : 'FAIL'}: ${what}`); if (!ok) process.exitCode = 1; };
const sha256 = async (p: string) => { const h = createHash('sha256'); for await (const c of createReadStream(p)) h.update(c as Buffer); return h.digest('hex'); };

async function main() {
  const winpe = join(work, 'rk3588-installer.img');
  const asked: number[] = [], from = Date.now();
  const r = await unpack(xz, winpe, { end: winpeEnd, room: async (n) => { asked.push(n); await needSpace(work, n, 'the unpacked image'); } });
  console.log(`unpacked ${r.size} bytes in ${((Date.now() - from) / 1000).toFixed(0)} s, peak ${(peak() / MB).toFixed(0)} MB`);
  check(r.size === asked[0] && r.size < 1e9, `only what is needed is unpacked and asked for (${(r.size / MB).toFixed(0)} MB)`);
  check(peak() < 700 * MB, 'unpacking stays below 700 MB');
  const extras = await packExtras([{ path: 'rk3576-drivers/dwcsdhc/dwcsdhc.inf', data: new TextEncoder().encode('stands for the drivers') }], join(work, 'extras.bin'));
  const image = { path: wim, extents: null, name: 'install.wim' as const, size: statSync(wim).size, sha256: await sha256(wim), index: 1, edition: 'Windows 11 Pro', build: 26200 };
  for (const [target, bytes] of [['nvme', 128035676160], ['board-nvme', 31914983424]] as Array<[Exclude<WindowsTarget, 'emmc'>, number]>) {
    const file = join(work, `${target}.disk`), device = `/dev/enclosure-${target}`;
    execFileSync('truncate', ['-s', String(bytes), file]);
    const loop = execFileSync('losetup', ['-f', '--show', file], { encoding: 'utf8' }).trim();
    symlinkSync(loop, device);
    writeFileSync('/tmp/drives.json', JSON.stringify([{ device, raw: device, description: 'RTL9210 NVME', size: bytes, mountpoints: [], isReadOnly: false, isSystem: false, isVirtual: false, isRemovable: true, isCard: false, isUSB: true,
      blockSize: 512, logicalBlockSize: 512, busType: 'USB', enumerator: 'test', error: null }]));
    const job: BoardJob = { kind: 'stage-disk', target, device, expect: { size: bytes, model: null, serial: null, instance: null, table: null }, boardId: 'tspi4m', winpe, appVersion: 'ci', setup: { ...DEFAULT_SETUP, ssh: false, charsiuDesktop: false }, extras, image };
    let done: Extract<HelperMessage, { type: 'done' }> | null = null, checked = false;
    await runBoardJob(job, (m) => { if (m.type === 'done') done = m; if (m.type === 'progress' && m.stage === 'verify') checked = true; });
    console.log(JSON.stringify(done), `peak ${(peak() / MB).toFixed(0)} MB`);
    check(!!done && (done as { ok: boolean }).ok && checked, `${target}: written and read back`);
    check(peak() < 700 * MB, `${target}: below 700 MB`);
    const parts = execFileSync('sfdisk', ['-J', loop], { encoding: 'utf8' });
    check(parts.includes('WOA-STAGE-BOOT') && parts.includes('WOA-STAGE-DATA'), `${target}: the two partitions are there`);
    execFileSync('losetup', ['-d', loop]);
    execFileSync('rm', ['-f', device, file]);
  }
  console.log(readdirSync(work).join(' '));
}
main().catch((e: unknown) => { console.error(e); process.exit(1); });
