// The Windows disk helper (src/helper/windows/rawdisk.cpp) without a board,
// as administrator:
//   - the program the app ships refuses the disk Windows runs from, a disk
//     that is not there and one that is not on USB;
//   - the same source built with RAWDISK_TEST_ANY_BUS writes to a virtual
//     disk that answers like the firmware (stored bytes), with a mounted NTFS
//     volume on it: locked first, protected regions refused, read back.
// It also checks that the disk of this Windows is refused when it is said to
// be the board. No USB disk and no board take part.
//   node scripts/rawdisk-win-check.mjs
import { build } from 'esbuild';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync, writeSync, fsyncSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildRawdisk } from './lib/rawdisk-win.mjs';

const shipped = resolve('build-res/writer/maskrom-studio-rawdisk.exe');
const tmp = mkdtempSync(join(tmpdir(), 'rawdisk-'));
const testExe = join(tmp, 'rawdisk-any-bus.exe');
buildRawdisk(testExe, ['RAWDISK_TEST_ANY_BUS']);
// Inside the checkout, so that etcher-sdk is found.
await build({ stdin: { contents: "export * from './test/fake-usb-disk'; export * from './src/usbdisk/contract'; export * from './src/usbdisk/frames'; export * from './src/rockusb/frames'; export { overStream } from './src/main/disk-helper';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'cjs', platform: 'node', outfile: resolve('build/e2e/kit.cjs'), external: ['drivelist', 'etcher-sdk', '@balena/sudo-prompt'], logLevel: 'warning' });
const kit = createRequire(import.meta.url)(resolve('build/e2e/kit.cjs'));

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const ps = (c) => execFileSync('powershell', ['-NoProfile', '-Command', `$ErrorActionPreference='Stop'; ${c}`], { encoding: 'utf8' }).trim();
const diskpart = (lines) => { const f = join(tmp, 'dp.txt'); writeFileSync(f, `${lines.join('\r\n')}\r\n`); return execFileSync('diskpart', ['/s', f], { encoding: 'utf8' }); };

function start(exe) {
  const child = spawn(exe, ['--session'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const s = kit.overStream(child.stdin, child.stdout);
  const ended = new Promise((r) => { child.on('close', (code) => { s.end('ended'); r(code); }); });
  return { ask: s.ask, disk: kit.diskOver(s.ask), ended, stop: async () => { child.stdin.end(); return ended; } };
}
const board = kit.BOARD_IDS.tspi4m;
const open = (n, bytes, over = {}) => kit.encodeOpen({ device: `\\\\.\\PhysicalDrive${n}`, bytes, board, token: kit.TOKEN, wholeDisk: false, ...over });
const why = async (p) => { try { kit.answerData(await p); return null; } catch (e) { return e.message; } };

const none = spawnSync(shipped, [], { encoding: 'utf8' });
check(none.status === 2, 'started by hand it says what it is and ends');

const sys = JSON.parse(ps("Get-Partition -DriveLetter $env:SystemDrive[0] | Get-Disk | Select-Object Number,Size | ConvertTo-Json"));
for (const [exe, name] of [[shipped, 'shipped'], [testExe, 'test']]) {
  const h = start(exe);
  const said = await why(h.ask(open(sys.Number, sys.Size)));
  check(said !== null && said.startsWith(kit.SYSTEM_DISK), `${name}: the disk Windows runs from is refused (${said})`);
  check(/open the disk/.test(await why(h.ask(open(97, 1 << 30))) ?? ''), `${name}: a disk that is not there`);
  check(/not a whole disk/.test(await why(h.ask(open(0, 1 << 30, { device: 'C:\\pagefile.sys' }))) ?? ''), `${name}: a file is refused`);
  check(/no disk is open/.test(await why(h.disk.write(1 << 20, new Uint8Array(512)).then(() => Uint8Array.of(0))) ?? ''), `${name}: no write before a disk is open`);
  check(await h.stop() === 0, `${name}: it ends with its input`);
}

const vhd = join(tmp, 'disk.vhd');
diskpart([`create vdisk file="${vhd}" maximum=96 type=fixed`, `select vdisk file="${vhd}"`, 'attach vdisk', 'create partition primary offset=20480', 'format fs=ntfs quick label=BOARD', 'assign letter=R']);
try {
  const d = JSON.parse(ps("Get-Partition -DriveLetter R | Get-Disk | Select-Object Number,Size | ConvertTo-Json"));
  console.log(`virtual disk ${d.Number}, ${d.Size} bytes`);
  const path = `\\\\.\\PhysicalDrive${d.Number}`;
  const raw = (at, data) => { const f = openSync(path, 'r+'); try { writeSync(f, data, 0, data.length, at); fsyncSync(f); } finally { closeSync(f); } };
  const look = (at, n) => { const f = openSync(path, 'r'); try { const b = Buffer.alloc(n); readSync(f, b, 0, n, at); return b; } finally { closeSync(f); } };
  raw(kit.PLACE, kit.infoBlock({ board: 'tspi4m', bytes: d.Size, token: kit.TOKEN, link: 5000, flags: 11 }));

  let h = start(shipped);
  check((await why(h.ask(open(d.Number, d.Size))) ?? '').startsWith(kit.NOT_THIS_DISK), 'shipped: a disk that is not on USB is refused although it proves itself');
  await h.stop();

  h = start(testExe);
  for (const [what, over] of [['token', { token: new Uint8Array(16).fill(3) }], ['board', { board: kit.BOARD_IDS.tspi3m }], ['size', { bytes: d.Size + 512 }]]) {
    check((await why(h.ask(open(d.Number, over.bytes ?? d.Size, over))) ?? '').startsWith(kit.NOT_THIS_DISK), `another ${what} is refused`);
  }
  // A program that uses the volume: nothing is written.
  writeFileSync('R:\\used.txt', 'x');
  const holder = openSync('R:\\used.txt', 'r');
  const before = look(40 << 20, 4096);
  check(/program uses it/.test(await why(h.ask(open(d.Number, d.Size))) ?? ''), 'a volume in use cannot be locked, and the disk is not opened');
  check(/no disk is open/.test(await why(h.ask(Uint8Array.of(0x46))) ?? ''), 'nothing can be written then');
  check(before.equals(look(40 << 20, 4096)), 'and nothing was');
  closeSync(holder);

  const info = kit.openedInfo(await h.ask(open(d.Number, d.Size)));
  check(info.protect.length === 2, 'opened: the answer has the protected regions');
  let seen = true;
  try { closeSync(openSync('R:\\used.txt', 'r')); } catch { seen = false; }
  check(!seen, 'the volume is locked while the disk is open');
  const data = new Uint8Array(1 << 20).map((_x, i) => (i * 13) & 255);
  await h.disk.write(24 << 20, data);
  await h.disk.write((24 << 20) + data.length, data.subarray(0, 1536));
  await h.disk.flush();
  check(Buffer.from(await h.disk.read(24 << 20, 1 << 20)).equals(Buffer.from(data)), 'written into the volume and read back');
  check(/protects/.test(await why(h.disk.write(kit.PLACE, new Uint8Array(4096)).then(() => Uint8Array.of(0))) ?? ''), 'a protected region is refused');
  check(/past the end/.test(await why(h.disk.write(d.Size - 512, new Uint8Array(1024)).then(() => Uint8Array.of(0))) ?? ''), 'past the end is refused');
  await h.disk.end('maskrom');
  check(look(kit.PLACE, 4096).equals(Buffer.from(kit.commandBlock('maskrom', kit.TOKEN))), 'the command to end the session is the one of the contract');
  check(await h.stop() === 0, 'the helper ends');
} finally {
  try { diskpart([`select vdisk file="${vhd}"`, 'detach vdisk']); } catch (e) { console.log(String(e.message)); }
  // Windows may hold the file of the virtual disk a little longer; the runner is thrown away.
  try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.log(String(e.message)); }
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
