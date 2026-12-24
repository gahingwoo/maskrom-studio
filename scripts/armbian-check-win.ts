// CI only, on Windows as administrator: the part of woa-stage.cmd that checks Armbian before the install changes
// anything (src/woa/stage-scripts.ts :checkarmbian), with the real sha256range.exe (woa-rockchip) and a virtual disk
// that holds a U-Boot and an Armbian partition: as they were sent, one bit flipped in each, the partition empty, a
// range that cannot be read, no program (an older WinPE), and a program that does not start.
//   esbuild --bundle --platform=node scripts/armbian-check-win.ts --outfile=ac.cjs && node ac.cjs <sha256range.exe>
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crlf, INSTALL } from '../src/woa/stage-scripts';

const exe = process.argv[2], dir = mkdtempSync(join(tmpdir(), 'armbian-check-')), MiB = 1 << 20;
const cut = (from: string, to: string) => { const a = INSTALL.indexOf(from), b = INSTALL.indexOf(to, a); if (a < 0 || b < 0) throw new Error(`${from}: not in the script`); return INSTALL.slice(a, b); };
const script = `@echo off
setlocal enabledelayedexpansion
set LOG=X:\\woa-stage\\woa-stage.log
echo log > "%LOG%"
for /f "usebackq eol=# tokens=1,* delims==" %%a in ("X:\\woa-stage\\woa-stage.ini") do set "W_%%a=%%b"
set PE=%~1
set DISK=%~2
${cut('rem --- 2b. ', 'rem --- 3. partitions')}
echo THE INSTALL GOES ON, checked=%ARMBIANOK%
exit /b 0
${cut('\n:checkarmbian\n', '\n:faillog\n')}
:fail
echo STOPPED
exit /b 1
`;
const stage = join(dir, 'x', 'woa-stage'), pe = join(dir, 'pe'), old = join(dir, 'old pe'), bad = join(dir, 'bad pe');
for (const d of [stage, join(pe, 'woa-tools'), old, join(bad, 'woa-tools')]) mkdirSync(d, { recursive: true });
copyFileSync(exe, join(pe, 'woa-tools', 'sha256range.exe'));
writeFileSync(join(bad, 'woa-tools', 'sha256range.exe'), 'no program');
writeFileSync(join(stage, 'woa-stage.cmd'), crlf(script));
execFileSync('subst', ['X:', join(dir, 'x')]);
const vhd = join(dir, 'emmc.vhd');
const diskpart = (text: string) => { const f = join(dir, 'dp.txt'); writeFileSync(f, text); return execFileSync('diskpart', ['/s', f], { encoding: 'utf8' }); };

let failed = 0;
const check = (ok: boolean, what: string, out = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) { failed++; console.log(out); } };
diskpart(`create vdisk file="${vhd}" maximum=128 type=fixed\nattach vdisk\n`);
try {
  const number = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-DiskImage '${vhd}').Number`], { encoding: 'utf8' }).trim();
  const put = (at: number, b: Uint8Array) => { const fd = openSync(`\\\\.\\PhysicalDrive${number}`, 'r+'); writeSync(fd, b, 0, b.length, at); fsyncSync(fd); closeSync(fd); };
  const uboot = randomBytes(2 * MiB + 512), root = Buffer.alloc(40 * MiB), UBOOT = 32 * MiB, ROOT = 64 * MiB;
  // As a file system is: something at the start, a hole, something at the end.
  randomBytes(5 * MiB).copy(root, 1024);
  randomBytes(MiB).copy(root, root.length - MiB);
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  const ini = (rootAt = ROOT) => writeFileSync(join(stage, 'woa-stage.ini'), ['# x', `linux_offset=${rootAt}`, `linux_bytes=${root.length}`, `linux_sha256=${sha(root)}`,
    `uboot_offset=${UBOOT}`, `uboot_bytes=${uboot.length}`, `uboot_sha256=${sha(uboot)}`, ''].join('\r\n'));
  const run = (at = pe) => {
    rmSync(join(pe, 'woa-stage-failed.log'), { force: true });
    const r = spawnSync('cmd', ['/d', '/c', 'X:\\woa-stage\\woa-stage.cmd', at, number], { encoding: 'latin1', cwd: dir });
    const log = readFileSync(join(stage, 'woa-stage.log'), 'latin1');
    return { out: `${r.stdout}\n${r.stderr}`, log, code: r.status, kept: existsSync(join(pe, 'woa-stage-failed.log')) };
  };
  const stops = (r: ReturnType<typeof run>, words: RegExp, what: string) => check(r.code === 1 && /STOPPED/.test(r.out) && !/GOES ON/.test(r.out) && words.test(r.out) && /Nothing was changed/.test(r.out) && r.kept, what, r.out);
  const flip = (b: Buffer, at: number) => { const from = at - at % 512, s = Buffer.from(b.subarray(from, from + 512)); s[at % 512] ^= 1; return { from, s, was: b.subarray(from, from + 512) }; };

  put(UBOOT, uboot); put(ROOT, root); ini();
  let r = run();
  check(r.code === 0 && /GOES ON, checked=1/.test(r.out) && (r.log.match(/exit code 0/g) ?? []).length === 2, 'as they were sent: the install goes on, and both are in the log', r.out + r.log);
  console.log(r.out);
  for (const at of [1024, 30 * MiB, root.length - 1]) {
    const f = flip(root, at);
    put(ROOT + f.from, f.s);
    stops(run(), /The Armbian partition on the eMMC is not what the PC sent/, `one bit flipped in byte ${at} of the partition: it stops`);
    put(ROOT + f.from, f.was);
  }
  const u = flip(uboot, uboot.length - 7);
  put(UBOOT + u.from, u.s);
  stops(run(), /Armbian's U-Boot on the eMMC is not what the PC sent/, 'one bit flipped in the U-Boot: it stops');
  put(UBOOT + u.from, u.was);
  put(ROOT, Buffer.alloc(root.length));
  r = run();
  stops(r, /The Armbian partition on the eMMC is not what the PC sent/, 'the partition is empty: it stops');
  check(/empty=1/.test(r.log), 'and the log says that there are only zeros', r.log);
  console.log(r.out);
  put(ROOT, root);
  ini(100 * MiB);
  stops(run(), /The Armbian partition cannot be read from the eMMC/, 'a range past the end of the disk: it stops');
  ini();
  r = run(old);
  check(r.code === 0 && /GOES ON, checked=$/m.test(r.out) && /cannot check Armbian/.test(r.log), 'a WinPE without the program: the install goes on, not checked', r.out + r.log);
  r = run(bad);
  check(r.code === 0 && /GOES ON, checked=$/m.test(r.out) && /could not be checked/.test(r.out), 'a program that does not start: said, and the install goes on, not checked', r.out + r.log);
  writeFileSync(join(stage, 'woa-stage.ini'), 'linux_offset=none\r\n');
  r = run();
  check(r.code === 0 && /GOES ON, checked=$/m.test(r.out) && !/exit code/.test(r.log), 'Windows alone: nothing is checked', r.out);
} finally {
  diskpart(`select vdisk file="${vhd}"\ndetach vdisk\n`);
  spawnSync('subst', ['X:', '/d']);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
