// Check a packaged app: the design icon is there, and no firmware blob is:
// no Rockchip loader or rkbin file (the app downloads the loader,
// src/maskrom/loaders.ts) and none of the Raspberry Pi or BeagleBone USB boot
// blobs etcher-sdk depends on (not used; left out by package.json and
// scripts/build-writer.mjs). The writer is one pkg binary, so it is searched
// for the paths those files would have inside it.
// With an architecture it also checks that every native addon (.node) and
// the writer (on macOS maskrom-studio-rawdisk, which must be there) are built
// for that CPU, and the boot log's reader, which must be there everywhere.
//   node scripts/check-package.mjs <unpacked app dir or .app/Contents/Resources dir> [x64|arm64]
import { listPackage } from '@electron/asar';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { machines } from './lib/machine.mjs';

const [root, arch] = process.argv.slice(2);
if (!root) { console.error('usage: check-package.mjs DIR'); process.exit(2); }
const files = [];
const walk = (d) => {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    const s = statSync(p);
    if (s.isDirectory()) walk(p);
    else {
      files.push(relative(root, p));
      if (n === 'app.asar') for (const f of listPackage(p, { isPack: false })) files.push(`${relative(root, p)}${f}`);
    }
  }
};
walk(root);
const blob = files.filter((f) => /spl_loader|_loader_v\d|usbplug|rk3\d{3}_|rv1\d{3}_|px30_|rkbin|node-raspberrypi-usbboot|node-beaglebone-usbboot|node_modules[\\/]usb[\\/]/i.test(f));
for (const f of files.filter((x) => /maskrom-studio-writer(\.exe)?$/.test(x))) {
  const data = readFileSync(join(root, f));
  for (const needle of ['node-raspberrypi-usbboot/blobs', 'node-beaglebone-usbboot/blobs', 'node_modules/usb/']) {
    if (data.includes(needle)) blob.push(`${f} (contains ${needle})`);
  }
  // A loader bundled as a file shows up as a path ending in it. The bare
  // name (e.g. rk3576_spl_loader.bin in the board table) is only a label:
  // the app builds the loader from rkbin at run time.
  const path = data.toString('latin1').match(/[\\/][\w.-]*spl_loader[\w.-]*/);
  if (path) blob.push(`${f} (contains ${path[0]})`);
  console.log(`  writer: ${f}, ${data.length} bytes, searched for blob paths`);
}
const icon = files.filter((f) => /resources[\\/]icons[\\/]png[\\/]maskrom-studio-256\.png$/.test(f));
console.log(`${files.length} files in ${root}`);
for (const f of files.filter((x) => /icon|\.icns$|\.ico$/i.test(x))) console.log(`  icon file: ${f}`);
if (arch) {
  const native = files.filter((f) => !f.includes('app.asar/') && (/\.node$/.test(f) || /maskrom-studio-(writer|rawdisk|serial)(\.exe)?$/.test(f)));
  const wrong = [];
  for (const f of native) {
    const m = machines(join(root, f));
    if (!m.includes(arch)) wrong.push(`${f} (${m.join('+') || 'not a native binary'})`);
  }
  console.log(`  ${native.length} native binaries checked for ${arch}`);
  if (process.platform === 'darwin' && !native.some((f) => /maskrom-studio-rawdisk$/.test(f))) {
    console.log('FAIL: writer/maskrom-studio-rawdisk is missing (scripts/build-writer.mjs)'); process.exit(1);
  }
  if (process.platform === 'win32' && !native.some((f) => /maskrom-studio-rawdisk\.exe$/.test(f))) {
    console.log('FAIL: writer/maskrom-studio-rawdisk.exe is missing (scripts/build-writer.mjs)'); process.exit(1);
  }
  if (!native.some((f) => /maskrom-studio-serial(\.exe)?$/.test(f))) {
    console.log('FAIL: serial/maskrom-studio-serial is missing (scripts/build-serial.mjs)'); process.exit(1);
  }
  if (wrong.length) { console.log(`FAIL: not built for ${arch}:\n  ${wrong.join('\n  ')}`); process.exit(1); }
}
if (blob.length) { console.log(`FAIL: firmware blobs in the package:\n  ${blob.join('\n  ')}`); process.exit(1); }
if (!icon.length) { console.log('FAIL: the window icon (resources/icons/png/maskrom-studio-256.png) is missing'); process.exit(1); }
console.log('OK: no Rockchip loader, rkbin file or USB boot blob; window icon present');
