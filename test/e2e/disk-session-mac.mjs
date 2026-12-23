// The board's storage as a USB disk, on macOS, for CI (sudo for the setup
// only): the app's side (src/main/disk-helper.ts) with the real
// maskrom-studio-rawdisk --session and Apple's authopen against a RAM disk
// that holds what the firmware would answer. How the right is granted
// without a dialog: sd-ramdisk-mac.mjs.
//   npm run writer && node test/e2e/disk-session-mac.mjs
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'disk-session-'));
// Inside the checkout, so that etcher-sdk is found.
await build({ stdin: { contents: "export * from './test/fake-usb-disk'; export * from './src/usbdisk/contract'; export * from './src/usbdisk/frames'; export * from './src/rockusb/frames'; export { macDiskHelper } from './src/main/disk-helper';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'cjs', platform: 'node', outfile: resolve('build/e2e/kit.cjs'), external: ['drivelist', 'etcher-sdk', '@balena/sudo-prompt'], logLevel: 'warning' });
const kit = createRequire(import.meta.url)(resolve('build/e2e/kit.cjs'));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const sh = (c, a) => execFileSync(c, a, { maxBuffer: 1 << 28 }).toString().trim();
const why = async (p) => { try { kit.answerData(await p); return null; } catch (e) { return e.message; } };
const BYTES = 64 << 20;
const disk = sh('hdiutil', ['attach', '-nomount', `ram://${BYTES / 512}`]).split(/\s+/)[0];
const rdisk = disk.replace('/dev/disk', '/dev/rdisk');
const right = `sys.openfile.readwrite.${rdisk}`;
try {
  const info = join(tmp, 'info.bin');
  writeFileSync(info, kit.infoBlock({ board: 'tspi4m', bytes: BYTES, token: kit.TOKEN, link: 5000, flags: 11 }));
  sh('sudo', ['dd', `if=${info}`, `of=${rdisk}`, 'bs=4096', 'seek=7']);
  sh('sudo', ['chown', 'root:operator', disk, rdisk]);
  sh('sudo', ['chmod', '640', disk, rdisk]);
  sh('sudo', ['security', 'authorizationdb', 'write', right, 'allow']);
  const h = await kit.macDiskHelper({ path: resolve('build-res/writer/maskrom-studio-rawdisk'), device: disk, bytes: BYTES, description: 'test' });
  const open = (over = {}) => h.ask(kit.encodeOpen({ device: disk, bytes: BYTES, board: kit.BOARD_IDS.tspi4m, token: kit.TOKEN, wholeDisk: false, ...over }));
  const d = kit.diskOver(h.ask);
  const w = (at, b) => d.write(at, b).then(() => Uint8Array.of(0));
  check(/no disk is open/.test(await why(w(20 << 20, new Uint8Array(512))) ?? ''), 'no write before the disk has proved itself');
  for (const [what, over] of [['token', { token: new Uint8Array(16).fill(3) }], ['board', { board: kit.BOARD_IDS.tspi3m }], ['size', { bytes: BYTES - 512 }], ['session (whole disk)', { wholeDisk: true }]]) {
    check(/not the disk of this session/.test(await why(open(over)) ?? ''), `another ${what} is refused`);
  }
  check(/another disk/.test(await why(open({ device: '/dev/disk0' })) ?? ''), 'another disk than the one authorized is refused');
  check(kit.openedInfo(await open({ look: true })).running && /no disk is open/.test(await why(w(20 << 20, new Uint8Array(512))) ?? ''), 'a look opens nothing');
  check(kit.openedInfo(await open()).protect.length === 2, 'opened: the answer has the protected regions');
  const data = new Uint8Array(1 << 20).map((_x, i) => (i * 13) & 255);
  await d.write(20 << 20, data);
  await d.write((20 << 20) + data.length, data.subarray(0, 1536));
  await d.flush();
  check(Buffer.from(await d.read(20 << 20, 1 << 20)).equals(Buffer.from(data)), 'written and read back');
  check(/protects/.test(await why(w(kit.PLACE, new Uint8Array(4096))) ?? ''), 'a protected region is refused');
  check(/past the end/.test(await why(w(BYTES - 512, new Uint8Array(1024))) ?? ''), 'past the end is refused');
  await d.end('restart');
  check(Buffer.from(await d.read(kit.PLACE, 4096)).equals(Buffer.from(kit.commandBlock('restart', kit.TOKEN))), 'the command to end the session is the one of the contract');
  h.close();
} finally {
  try { sh('sudo', ['security', 'authorizationdb', 'remove', right]); } catch { /* not there */ }
  try { sh('hdiutil', ['detach', disk]); } catch (e) { console.log(String(e.message)); }
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
