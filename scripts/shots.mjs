// Screenshots of the app's steps, light and dark, at the default window size
// and at the minimum width. Runs the built app hidden, with made-up releases
// (no network), the Windows image of test/fixtures and, for the "this board"
// pictures, a pretend TaishanPi 3M (a folder laid out like /proc and /sys).
//   node scripts/shots.mjs OUT_DIR
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const out = process.argv[2] ?? 'dev/shots';
mkdirSync(out, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'woa-shots-'));
const iso = join(tmp, 'Win11_23H2_ARM64.iso');
writeFileSync(iso, execFileSync('xz', ['-dc', 'test/fixtures/udf-small.iso.xz']));
const root = join(tmp, 'root');
const put = (p, v) => { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), v); };
put('proc/device-tree/compatible', 'lckfb,tspi-3m-rk3576\0rockchip,rk3576\0');
put('sys/block/mmcblk1/device/type', 'MMC\n');
put('sys/block/mmcblk1/device/name', 'A3A561\n');
put('sys/block/mmcblk1/size', '121110528\n');

const base = {
  ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_TEST_LOCALE: 'en-NZ', WOA_IMAGER_TEST_TZ: 'Pacific/Auckland',
};
delete base.ELECTRON_RUN_AS_NODE;
const errors = [];

// SHOTS_ONLY=uefi: only the sessions whose tag starts with it.
const only = process.env.SHOTS_ONLY;
async function session(tag, w, h, theme, env, steps, lang = 'en') {
  if (only && !tag.startsWith(only)) return;
  const app = await electron.launch({ args: ['.'], env });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(`${tag}-${theme}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${tag}-${theme} console: ${m.text()}`); });
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  await page.evaluate(([t, l]) => { localStorage.setItem('theme', t); localStorage.setItem('lang', l); }, [theme, lang]);
  await page.reload();
  await page.waitForSelector('h2');
  await page.waitForTimeout(800);
  const shot = async (name) => {
    await page.mouse.move(1, 1);
    await page.waitForTimeout(400);
    const b64 = await app.evaluate(async ({ BrowserWindow }) =>
      (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    writeFileSync(`${out}/${name}-${tag}-${theme}${lang === 'en' ? '' : `-${lang}`}.png`, Buffer.from(b64, 'base64'));
  };
  await steps(page, shot);
  await app.close();
}

const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');

const flow = async (page, shot) => {
  await shot('1-board');
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.waitForSelector('#task-windows');
  await page.click('label[for="task-windows"]');
  await shot('2-task');
  await next(page);
  await page.waitForSelector('.drop');
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /Choose a file|选择文件/.test(b.textContent))?.click(); });
  await page.waitForSelector('text=Windows 11 Pro');
  await shot('3-windows');
  // The places to get Windows 11 23H2 ARM64, opened.
  await page.click('.pf-v6-c-expandable-section__toggle button');
  await shot('3-windows-get');
  await page.click('.pf-v6-c-expandable-section__toggle button');
  await next(page);
  await page.waitForSelector('#first-skip');
  await page.click('label[for="first-skip"]');
  await page.fill('#acc-user', 'woa');
  await page.fill('#acc-password', 'example');
  await page.fill('#acc-password2', 'example');
  await shot('4-setup');
  // The keyboard picker open, searched; then the time zone list as it opens.
  await page.locator('#acc-keyboard').scrollIntoViewIfNeeded();
  await page.click('#acc-keyboard');
  await page.fill('#acc-keyboard', 'english');
  await shot('4-setup-keyboard');
  await page.keyboard.press('Escape');
  await page.click('#acc-timeZone');
  await shot('4-setup-timezone');
  await page.keyboard.press('Escape');
  // A chosen disk layout: 40 GB of Windows, an exFAT data partition, 8 GB kept for Linux.
  await page.click('label[for="layout-custom"]');
  await page.fill('#layout-win', '40');
  await page.click('label[for="rest-exfat"]');
  await page.fill('#layout-linux', '8');
  await page.locator('#layout-linux').scrollIntoViewIfNeeded();
  await shot('4-setup-layout');
  await next(page);
  await page.waitForSelector('.pf-v6-c-description-list');
  await shot('5-review');
};

// A small RK3576 update.img (RKFW header, loader, RKAF with parameter.txt and two partitions).
const factory = join(tmp, 'update.img');
{
  const enc = (t) => new TextEncoder().encode(t);
  const param = enc('FIRMWARE_VER: 14.0\nMACHINE_MODEL: TaishanPi3M\nCMDLINE: mtdparts=:0x2000@0x4000(uboot),0x20000@0x6800(boot),-@0x26800(userdata:grow)\n');
  const parts = [['parameter', 'parameter.txt', param], ['uboot', 'Image/uboot.img', new Uint8Array(4 << 20)], ['boot', 'Image/boot.img', new Uint8Array(40 << 20)]];
  let pos = 2048;
  const placed = parts.map(([n, f, d]) => { const at = pos; pos += Math.ceil(d.length / 2048) * 2048; return { n, f, d, at }; });
  const rkaf = new Uint8Array(pos);
  const dv = new DataView(rkaf.buffer);
  rkaf.set(enc('RKAF'), 0); rkaf.set(enc('TaishanPi3M'), 8); rkaf.set(enc('LCKFB'), 72);
  dv.setUint32(136, placed.length, true);
  placed.forEach((p, i) => { const o = 140 + i * 112; rkaf.set(enc(p.n), o); rkaf.set(enc(p.f), o + 32); dv.setUint32(o + 96, p.at, true); dv.setUint32(o + 108, p.d.length, true); rkaf.set(p.d, p.at); });
  const loader = new Uint8Array(4096); loader.set(enc('LDR '), 0); new DataView(loader.buffer).setUint32(0x15, 0x33353736, true);
  const head = new Uint8Array(0x66); const hv = new DataView(head.buffer);
  head.set(enc('RKFW'), 0); hv.setUint32(6, 0x0e000000, true); hv.setUint16(0x0e, 2026, true); head[0x10] = 11; head[0x11] = 2;
  hv.setUint32(0x15, 0x33353736, true); hv.setUint32(0x19, 0x66, true); hv.setUint32(0x1d, 4096, true); hv.setUint32(0x21, 0x66 + 4096, true); hv.setUint32(0x25, rkaf.length, true);
  const out = new Uint8Array(0x66 + 4096 + rkaf.length);
  out.set(head, 0); out.set(loader, 0x66); out.set(rkaf, 0x66 + 4096);
  writeFileSync(factory, out);
}

// About Maskrom Studio, from Settings.
for (const [w, h, tag] of [[1100, 780, 'd'], [720, 640, 'm']]) {
  for (const theme of ['light', 'dark']) {
    await session(tag, w, h, theme, base, async (page, shot) => {
      await page.click('.pf-v6-c-masthead button:has-text("Settings")');
      if (await page.isVisible('.pf-v6-c-tabs__toggle-button button')) await page.click('.pf-v6-c-tabs__toggle-button button');
      await page.click('#pf-tab-about-settings');
      await page.waitForSelector('#about-page');
      await shot('12-about');
    });
  }
}
await session('d', 1100, 780, 'light', base, async (page, shot) => {
  await page.click('.pf-v6-c-masthead button:has-text("设置")');
  if (await page.isVisible('.pf-v6-c-tabs__toggle-button button')) await page.click('.pf-v6-c-tabs__toggle-button button');
  await page.click('#pf-tab-about-settings');
  await page.waitForSelector('#about-page');
  await shot('12-about');
}, 'zh-CN');

// An edk2-rk3576 eMMC image for the upgrade: 32 MiB, a FIT at sector 16384 with edk2 and nvdata, a build stamp.
const firmwareImg = join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img');
{
  const strings = [];
  const strOff = (n) => { let o = 0; for (const x of strings) { if (x === n) return o; o += x.length + 1; } strings.push(n); return o; };
  const words = [];
  const bytes = (b) => { const pad = new Uint8Array(Math.ceil(b.length / 4) * 4); pad.set(b); for (let i = 0; i < pad.length; i += 4) words.push(((pad[i] << 24) | (pad[i + 1] << 16) | (pad[i + 2] << 8) | pad[i + 3]) >>> 0); };
  const node = (name, n) => {
    words.push(1); bytes(new TextEncoder().encode(`${name}\0`));
    for (const [k, v] of Object.entries(n)) {
      if (typeof v === 'object') continue;
      const val = typeof v === 'number' ? Uint8Array.of(v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff) : new TextEncoder().encode(`${v}\0`);
      words.push(3, val.length, strOff(k)); bytes(val);
    }
    for (const [k, v] of Object.entries(n)) if (typeof v === 'object') node(k, v);
    words.push(2);
  };
  node('', { images: { edk2: { 'data-size': 0xd00000, 'data-offset': 0x4f000 }, nvdata: { 'data-size': 0x30000, 'data-offset': 0xd4f000 } },
    configurations: { default: 'conf', conf: { description: 'rk3576-lckfb-tspi-3m' } } });
  words.push(9);
  const fit = new Uint8Array(4096);
  const dv = new DataView(fit.buffer);
  const str = new TextEncoder().encode(strings.map((x) => `${x}\0`).join(''));
  [0xd00dfeed, 4096, 0x38, 0x38 + words.length * 4, 0x28, 17, 16, 0, str.length, words.length * 4].forEach((v, i) => dv.setUint32(i * 4, v));
  words.forEach((w, i) => dv.setUint32(0x38 + i * 4, w));
  fit.set(str, 0x38 + words.length * 4);
  const img = new Uint8Array(32 << 20);
  img.set(fit, 16384 * 512);
  const stamp = 'rk3576-TaishanPi3M-0.4.2';
  const at = 16384 * 512 + 4096 + 0x4f000 + 0x1000;
  for (let i = 0; i < stamp.length; i++) img[at + i * 2] = stamp.charCodeAt(i);
  img.fill(0xff, 16384 * 512 + 4096 + 0xd4f000, 16384 * 512 + 4096 + 0xd4f000 + 0x30000);
  writeFileSync(firmwareImg, img);
}

const upgradeFlow = async (page, shot) => {
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.waitForSelector('#task-upgrade');
  await page.click('label[for="task-upgrade"]');
  await next(page);
  await page.waitForSelector('text=rk3576-lckfb-tspi-3m');
  await shot('10-upgrade');
  await next(page);
  await page.waitForSelector('.pf-v6-c-wizard__footer');
  await shot('11-upgrade-review');
};
for (const [w, h, tag] of [[1100, 780, 'd'], [720, 640, 'm']]) {
  for (const theme of ['light', 'dark']) {
    await session(tag, w, h, theme, { ...base, WOA_IMAGER_TEST_FIRMWARE: firmwareImg }, upgradeFlow);
  }
}
await session('d', 1100, 780, 'light', { ...base, WOA_IMAGER_TEST_FIRMWARE: firmwareImg }, upgradeFlow, 'zh-CN');

// Putting the board back: Armbian (made-up answer), then a factory update.img.
const restoreFlow = async (page, shot) => {
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.waitForSelector('#task-armbian');
  await page.click('label[for="task-armbian"]');
  await shot('7-restore-task');
  await next(page);
  await page.waitForSelector('text=26.11.0-trunk.137');
  await shot('8-restore-armbian');
  await page.click('label[for="restore-to-drive"]');
  await page.waitForSelector('#restore-to-drive:checked');
  await page.waitForTimeout(400);
  await shot('8-restore-armbian-drive');
  await page.click('label[for="restore-to-emmc"]');
  await next(page);
  await page.waitForSelector('.pf-v6-c-wizard__footer');
  await shot('9-restore-review');
  await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
  await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
  await page.waitForSelector('#task-factory');
  await page.click('label[for="task-factory"]');
  await next(page);
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /update\.img/.test(b.textContent))?.click(); });
  await page.waitForSelector('text=TaishanPi3M');
  await shot('8-restore-factory');
};

for (const [w, h, tag] of [[1100, 780, 'd'], [720, 640, 'm']]) {
  for (const theme of ['light', 'dark']) {
    await session(tag, w, h, theme, { ...base, WOA_IMAGER_TEST_FACTORY: factory }, restoreFlow);
  }
}
await session('d', 1100, 780, 'light', { ...base, WOA_IMAGER_TEST_FACTORY: factory }, restoreFlow, 'zh-CN');

for (const [w, h, tag] of [[1100, 780, 'd'], [720, 640, 'm']]) {
  for (const theme of ['light', 'dark']) {
    await session(tag, w, h, theme, base, flow);
    await session(`${tag}-here`, w, h, theme, { ...base, WOA_IMAGER_FAKE_ROOT: root }, async (page, shot) => {
      await page.waitForSelector('#via-here');
      await shot('6-this-board');
    });
  }
}
await session('d', 1100, 780, 'light', base, flow, 'zh-CN');
await session('d-here', 1100, 780, 'light', { ...base, WOA_IMAGER_FAKE_ROOT: root }, async (page, shot) => {
  await page.waitForSelector('#via-here');
  await shot('6-this-board');
}, 'zh-CN');
// Windows 10 and Windows 11 21H2 images (a WIM header and its XML, as test/windows-vetting.test.ts builds them):
// what the Windows step says about each version, the NVMe target Windows 10 cannot use yet, and the confirmation.
function versionWim(name, build, sp) {
  const xml = `<WIM><TOTALBYTES>0</TOTALBYTES><IMAGE INDEX="1"><TOTALBYTES>14000000000</TOTALBYTES><WINDOWS><ARCH>12</ARCH><EDITIONID>Professional</EDITIONID>`
    + '<INSTALLATIONTYPE>Client</INSTALLATIONTYPE><LANGUAGES><LANGUAGE>en-US</LANGUAGE><DEFAULT>en-US</DEFAULT></LANGUAGES>'
    + `<VERSION><MAJOR>10</MAJOR><MINOR>0</MINOR><BUILD>${build}</BUILD><SPBUILD>${sp}</SPBUILD></VERSION></WINDOWS><NAME>${name}</NAME><DISPLAYNAME>${name}</DISPLAYNAME></IMAGE></WIM>`;
  const x = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
  const b = Buffer.alloc(208 + 4096 + x.length);
  b.write('MSWIM\0\0\0', 0, 'latin1');
  b.writeUInt32LE(208, 8); b.writeUInt32LE(0x00010d00, 12); b.writeUInt16LE(1, 40); b.writeUInt16LE(1, 42); b.writeUInt32LE(1, 44);
  b.writeUInt32LE(x.length, 72); b[79] = 0x02; b.writeUInt32LE(208 + 4096, 80); b.writeUInt32LE(x.length, 88);
  x.copy(b, 208 + 4096);
  const p = join(tmp, `install-${build}.wim`);
  writeFileSync(p, b);
  return p;
}
const win10 = versionWim('Windows 10 Pro', 19045, 6456);
const chooseFile = (page) => page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /Choose a file|选择文件/.test(b.textContent))?.click(); });
// ROCK 4D, Windows 10 onto its NVMe drive, with the note on the RK3576 NVMe driver; then the task step.
const rock4dWin10 = async (page, shot) => {
  await page.click('label[for="board-rock4d"]');
  await next(page);
  await page.waitForSelector('#task-windows');
  await page.click('label[for="task-windows"]');
  await next(page);
  await page.waitForSelector('.drop');
  await chooseFile(page);
  await page.locator('#ver-notes').scrollIntoViewIfNeeded();
  await shot('13-win10-rock4d-nvme');
  await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
  await page.waitForSelector('#dest-nvme:not(:disabled)');
  await page.locator('#dest-sd').scrollIntoViewIfNeeded();
  await shot('13-win10-rock4d-task');
};
// CM5-IO, Windows 10 onto the eMMC: the notes, then the review.
const cm5ioVersion = (name) => async (page, shot) => {
  await page.click('label[for="board-cm5io"]');
  await next(page);
  await page.waitForSelector('#task-windows');
  await page.click('label[for="task-windows"]');
  await page.click('label[for="dest-emmc"]');
  await next(page);
  await page.waitForSelector('.drop');
  await chooseFile(page);
  await page.locator('#ver-notes').scrollIntoViewIfNeeded();
  await shot(name);
  if (name !== '13-win10-cm5io') return;
  await next(page);
  await page.waitForSelector('#first-oobe');
  await page.click('label[for="first-oobe"]');
  await next(page);
  await page.waitForSelector('.pf-v6-c-description-list');
  await shot('13-win10-review');
};
// Simple mode, CM5-IO, Windows 10: the chosen file with its version, then the confirmation.
const simpleWin10 = async (page, shot) => {
  await page.click('#s-board-cm5io');
  await next(page);
  await page.waitForSelector('#s-task-windows');
  await page.click('label[for="s-task-windows"]');
  await page.click('#s-win');
  // Windows 10 on the CM5-IO's eMMC has nothing left to note since its Wi-Fi driver is out.
  await page.waitForSelector('#s-win-ok');
  await shot('14-simple-win10-what');
  await next(page);
  await page.waitForTimeout(400);
  await next(page);
  await page.waitForSelector('#s-understand');
  await shot('14-simple-win10-confirm');
};
for (const theme of ['light', 'dark']) {
  for (const [w, h, tag] of [[1100, 780, 'd'], [720, 640, 'm']]) await session(tag, w, h, theme, { ...base, WOA_IMAGER_TEST_PICK: win10 }, rock4dWin10);
  await session('d', 1100, 780, theme, { ...base, WOA_IMAGER_TEST_PICK: win10 }, cm5ioVersion('13-win10-cm5io'));
  await session('d', 1100, 780, theme, { ...base, WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_TEST_PICK: win10 }, simpleWin10);
}
await session('d', 1100, 780, 'light', { ...base, WOA_IMAGER_TEST_PICK: win10 }, rock4dWin10, 'zh-CN');
await session('d', 1100, 780, 'light', { ...base, WOA_IMAGER_TEST_PICK: win10 }, cm5ioVersion('13-win10-cm5io'), 'zh-CN');
await session('d', 1100, 780, 'light', { ...base, WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_TEST_PICK: win10 }, simpleWin10, 'zh-CN');
// The UEFI settings view against a pretend TaishanPi 3M (test/electron/fake-settings-worker.ts): the
// release's settings list and the board's boot order, then the order with Windows put first.
await build({ entryPoints: ['test/electron/fake-settings-worker.ts'], define: { VIA_ROCKUSB: String(process.env.VIA_ROCKUSB === '1') }, bundle: true, format: 'esm', platform: 'browser', target: 'chrome130',
  outfile: 'build/renderer/fake-settings-worker.js', loader: { '.bin': 'binary', '.gz': 'binary' }, logLevel: 'warning' });
const settingsEnv = { ...base, WOA_IMAGER_TEST_WORKER: 'fake-settings-worker.js', WOA_IMAGER_TEST_FEATURES: 'test/fixtures/edk2-features.json' };
const settingsFlow = async (page, shot) => {
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.waitForSelector('#task-settings');
  await page.click('label[for="task-settings"]');
  await next(page);
  await page.waitForSelector('.pf-v6-c-wizard__footer');
  await next(page);
  await page.waitForSelector('#boot-order', { timeout: 120000 });
  await page.locator('#uefi-settings').scrollIntoViewIfNeeded();
  await page.evaluate(() => document.querySelector('#uefi-settings')?.scrollIntoView({ block: 'start' }));
  await shot('13-uefi-settings');
  await page.click('#boot-windows-first');
  await page.focus('#boot-up-6');
  await page.keyboard.press('Enter');
  await page.evaluate(() => document.querySelector('#boot-order')?.scrollIntoView({ block: 'start' }));
  await shot('14-uefi-boot-order');
  await page.click('#uefi-review');
  await page.waitForSelector('#uefi-confirm');
  await shot('15-uefi-boot-confirm');
};
for (const [w, h, tag] of [[1100, 780, 'uefi-d'], [720, 640, 'uefi-m']]) {
  for (const theme of ['light', 'dark']) await session(tag, w, h, theme, settingsEnv, settingsFlow);
}
await session('uefi-d', 1100, 780, 'light', settingsEnv, settingsFlow, 'zh-CN');
rmSync('build/renderer/fake-settings-worker.js', { force: true });

// The Partitions page against a pretend TaishanPi 3M with a factory system (test/electron/fake-partition-worker.ts),
// whose loader reads the first 32 MiB only, as the RK3576's: the table, a write to U-Boot's partition, a backup, an import.
await build({ entryPoints: ['test/electron/fake-partition-worker.ts'], define: { VIA_ROCKUSB: 'false', FILLER_FROM: String(32 << 20) }, bundle: true, format: 'esm', platform: 'browser', target: 'chrome130',
  outfile: 'build/renderer/fake-partition-worker.js', logLevel: 'warning' });
const partsFile = join(tmp, 'boot.img');
writeFileSync(partsFile, Buffer.concat([Buffer.from('ANDROID!'), Buffer.alloc(3 << 20, 7)]));
const partsTable = join(tmp, 'parameter.txt');
writeFileSync(partsTable, 'FIRMWARE_VER: 1.0\nTYPE: GPT\nCMDLINE: mtdparts=:0x00002000@0x00004000(uboot),0x00000800@0x00006000(misc),0x00004000@0x00006800(boot),0x00020000@0x00010000(rootfs),-@0x00030000(userdata:grow)\n');
const partsFlow = async (page, shot) => {
  const top = (sel) => page.evaluate((s) => document.querySelector(s)?.scrollIntoView({ block: 'start' }), sel);
  await page.evaluate(() => { indexedDB.deleteDatabase('pretend-board'); });
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.waitForSelector('#task-partitions');
  await page.click('label[for="task-partitions"]');
  await page.locator('#task-partitions').scrollIntoViewIfNeeded();
  await shot('16-parts-task');
  await next(page);
  await page.waitForSelector('#review-erase');
  await next(page);
  await page.waitForSelector('#parts-table', { timeout: 120000 });
  await page.click('#part-1 input[type="radio"]');
  await shot('17-parts-table');
  await page.click('label[for="parts-action-write"]');
  await page.click('#parts-file');
  await page.waitForSelector('#parts-file-ok, #parts-file-bad');
  await top('#parts-table');
  await shot('18-parts-write');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-confirm', { timeout: 120000 });
  await shot('19-parts-confirm');
  await top('#parts-zones');
  await shot('20-parts-confirm-areas');
  await page.click('#parts-stop');
  await page.waitForSelector('#parts-start');
  await page.click('label[for="parts-action-backup"]');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-result', { timeout: 120000 });
  await top('h2');
  await shot('21-parts-backup-done');
  await page.click('#parts-import');
  await page.waitForSelector('#parts-confirm', { timeout: 120000 });
  await shot('22-parts-import');
};
for (const [w, h, tag] of [[1100, 780, 'parts-d'], [720, 640, 'parts-m']]) {
  for (const theme of ['light', 'dark']) for (const lang of tag === 'parts-d' ? ['en', 'zh-CN'] : ['en']) {
    const saveDir = mkdtempSync(join(tmp, 'saved-'));
    await session(tag, w, h, theme, { ...base, WOA_IMAGER_TEST_WORKER: 'fake-partition-worker.js', WOA_IMAGER_TEST_PARTS: JSON.stringify({ file: partsFile, table: partsTable, saveDir }) }, partsFlow, lang);
  }
}
rmSync('build/renderer/fake-partition-worker.js', { force: true });

// What the catalog switches off and on (src/shared/features.ts): Windows and Armbian on a Windows PC, the repair page, and
// the boards that are not in the list.
const reason = { en: 'Armbian does not start after this install.', 'zh-CN': '这样安装后 Armbian 不能启动。' };
const gate = { WOA_IMAGER_FAKE_GATE: JSON.stringify({ open: {}, closed: [{ function: 'windows-armbian', board: 'tspi3m', fixedIn: '9.0.0', reason }] }), WOA_IMAGER_SHOW_PLATFORM: 'win32' };
const features = { WOA_IMAGER_FAKE_FEATURES: JSON.stringify({ features: [{ feature: 'other-boards', boards: 'all', on: true }, { feature: 'repair-windows', boards: 'all', on: false, maxVersion: '9.0.0', reason: { en: 'It can stop halfway.', 'zh-CN': '可能中途停止。' } }] }) };
for (const theme of ['light', 'dark']) for (const lang of ['en', 'zh-CN']) {
  await session('features-d', 1100, 780, theme, { ...base, ...gate, WOA_IMAGER_UI_MODE: 'simple' }, async (page, shot) => {
    await page.click('#s-board-tspi3m');
    await next(page);
    await page.click('label[for="s-task-windows"]');
    await page.click('#s-win');
    await page.waitForSelector('#s-win-ok');
    await page.click('label[for="s-systems-both"]');
    await page.locator('#s-systems-both').scrollIntoViewIfNeeded();
    await shot('23-off-both');
  }, lang);
  await session('features-d', 1100, 780, theme, { ...base, ...features }, async (page, shot) => {
    await page.locator('#board-other-rk356x').scrollIntoViewIfNeeded();
    await shot('24-other-boards');
    await page.click('label[for="board-other-rk3588"]');
    await next(page);
    await page.waitForSelector('#task-factory');
    await shot('25-other-tasks');
    await page.click('label[for="task-factory"]');
    await next(page);
    await shot('26-other-factory');
    await page.click('#help-toggle');
    await page.click('#help-repair');
    await page.waitForSelector('.maskrom-off');
    await shot('27-repair-off');
    await page.click('#repair-close');
    await page.click('.pf-v6-c-masthead button:has-text("Settings"), .pf-v6-c-masthead button:has-text("设置")');
    await page.waitForSelector('#set-check');
    await shot('28-settings-check');
  }, lang);
}

// The group "More boards", folded and open, in both modes, with the tasks of a board of it and the page for the card.
const more = { WOA_IMAGER_FAKE_FEATURES: JSON.stringify({ features: [{ feature: 'more-boards', boards: 'all', on: true }] }),
  WOA_IMAGER_FAKE_DRIVES: JSON.stringify([{ device: '/dev/sdy', description: 'Generic Card Reader', size: 32e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null }]) };
for (const [w, h, tag] of [[1100, 780, 'more-d'], [720, 640, 'more-m'], [400, 700, 'more-s']]) for (const theme of ['light', 'dark']) for (const lang of ['en', 'zh-CN']) for (const mode of ['simple', 'advanced']) {
  await session(`${tag}-${mode}`, w, h, theme, { ...base, ...more, WOA_IMAGER_UI_MODE: mode }, async (page, shot) => {
    const s = mode === 'simple' ? 's-' : '';
    await page.evaluate(() => localStorage.removeItem('more-boards'));
    await page.reload();
    await page.waitForSelector('#more-boards');
    await page.locator('#more-boards').scrollIntoViewIfNeeded();
    await shot('30-more-folded');
    await page.click('#more-boards');
    await page.evaluate(() => document.querySelector('#more-boards').scrollIntoView());
    await shot('31-more-open');
    await page.click('label[for="board-rock-5b"]');
    await shot('32-more-chosen');
    await next(page);
    await page.waitForSelector(`#${s}task-uefi-sd`);
    await shot('33-more-tasks');
    await page.click(`label[for="${s}task-uefi-sd"]`);
    await next(page);
    await page.waitForSelector('#stick-\\/dev\\/sdy');
    await shot('34-more-card');
  }, lang);
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`screenshots in ${out}`);
