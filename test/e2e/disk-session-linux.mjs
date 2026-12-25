// The packed writer as the disk helper on Linux (--disk-session), for CI:
// started as the app starts it, only without the password (src/main/
// disk-helper.ts), it answers over its socket, refuses every disk that is
// not a USB disk (there is none on a runner), and ends with the app. What it
// does with a disk that proves itself is in test/usb-disk.test.ts.
//   npm run writer && node test/e2e/disk-session-linux.mjs
import { build } from 'esbuild';
import { exec, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

await build({ stdin: { contents: "export * from './test/fake-usb-disk'; export * from './src/usbdisk/contract'; export * from './src/usbdisk/frames'; export * from './src/rockusb/frames'; export { sudoPromptElevate } from './src/main/elevate'; export { elevatedDiskHelper } from './src/main/disk-helper'; export { NoRights } from './src/main/usb-disk';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'cjs', platform: 'node', outfile: resolve('build/e2e/kit.cjs'), external: ['drivelist', 'etcher-sdk', '@balena/sudo-prompt'], logLevel: 'warning' });
const kit = createRequire(import.meta.url)(resolve('build/e2e/kit.cjs'));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const why = async (p) => { try { kit.answerData(await p); return null; } catch (e) { return e.message; } };
const launch = () => ({ exec: resolve('build-res/writer/maskrom-studio-writer'), env: {} });
let ended = false;
// REAL_ELEVATE: sudo-prompt and pkexec as in the app, with a polkit rule that says yes (ci.yml).
const elevate = process.env.REAL_ELEVATE ? (cmd, env) => kit.sudoPromptElevate(cmd, env).finally(() => { ended = true; }) : (cmd, env) => new Promise((r, no) => { exec(cmd, { env: { PATH: process.env.PATH, HOME: process.env.HOME } }, (e, _out, err) => { ended = true; if (err) console.log(`helper: ${err.trim()}`); if (e) no(e); else r(); }); });

const h = await kit.elevatedDiskHelper({ launch, elevate });
const disks = execFileSync('lsblk', ['-dnpo', 'NAME'], { encoding: 'utf8' }).split('\n').filter(Boolean);
for (const device of [...disks, '/dev/sdzz', '/etc/passwd']) {
  const said = await why(h.ask(kit.encodeOpen({ device, bytes: 1 << 30, board: kit.BOARD_IDS.tspi4m, token: kit.TOKEN, wholeDisk: false })));
  check(said !== null && said.startsWith(kit.SYSTEM_DISK), `${device}: ${said}`);
}
check(/no disk is open/.test(await why(h.ask(Uint8Array.of(0x46))) ?? ''), 'nothing is open');
h.close();
for (let i = 0; i < 50 && !ended; i++) await new Promise((r) => setTimeout(r, 100));
check(ended, 'the helper ends with the app');
const no = await kit.elevatedDiskHelper({ launch, elevate: async () => { throw new Error('User did not grant permission.'); } }).catch((e) => e);
check(no instanceof kit.NoRights, 'a refused password is told apart from a failure');
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
