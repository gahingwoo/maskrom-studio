// "Add Armbian beside Windows" in the real app, from the page to the pipe of the disk helper, with a pretend
// TaishanPi 3M that shows its eMMC from the firmware's menu (test/fake-usb-disk-process.ts, test/windows-emmc-fixture.ts):
//   1. with free space at the end: the table keeps every entry and gets one more, both copies of it, Armbian and its
//      U-Boot are in their places, Windows is as it was;
//   2. without free space: nothing is written, and the page says how to make room in Windows;
//   3. as on Windows: closed, with the reason.
// No USB disk, no rights and no board take part.
//   npm run build && node scripts/electron-add-armbian-e2e.mjs
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'add-armbian-e2e-'));
await build({ entryPoints: ['test/fake-usb-disk-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(tmp, 'fake-usb-disk-process.mjs'), logLevel: 'warning' });
await build({ stdin: { contents: "export * from './test/windows-emmc-fixture'; export { fakeArmbian } from './test/armbian-fixture'; export { parsePrimaryGpt } from './src/woa/gpt';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'kit.mjs'), logLevel: 'warning' });
const { DISK, ESP, FW, GIB, MSR, WIN_FIRST, win, windowsEmmc, ntfsVolume, fakeArmbian, parsePrimaryGpt } = await import(join(tmp, 'kit.mjs'));
const volume = ntfsVolume('test/fixtures/ntfs/windows.ntfs.gz');
const BYTES = DISK * 512, FREE = WIN_FIRST + 40 * GIB;
const onDisk = (name, parts) => windowsEmmc(volume, { parts }).map((w, i) => { const file = join(tmp, `${name}-${i}.bin`); writeFileSync(file, w.data); return { lba: w.lba, file }; });
const roomy = onDisk('roomy', [FW, ESP, MSR, win(FREE - 1)]), full = onDisk('full', [FW, ESP, MSR, win(DISK - 34)]);
const image = Buffer.from(fakeArmbian());
writeFileSync(join(tmp, 'armbian.img'), image);
writeFileSync(join(tmp, 'drives.json'), JSON.stringify([{ device: '/dev/sdz', raw: '/dev/sdz', description: 'Rockchip USB Disk eMMC', size: BYTES, isUSB: true, isSystem: false, isRemovable: true, isReadOnly: false, isCard: false, isVirtual: false, mountpoints: [], busType: 'USB' }]));
const report = join(tmp, 'report.json');
const DUMP = [[0, 34], [DISK - 33, 33], [FREE, 64], [65536, 16], [WIN_FIRST, 2048]];

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const body = (page) => page.evaluate(() => document.body.innerText);
async function app(shown, more, fn) {
  for (const f of [report, `${report}.starts`, ...DUMP.map((_x, i) => `${report}.${i}`)]) rmSync(f, { force: true });
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_SHOW_PLATFORM: 'linux',
    WOA_IMAGER_TEST_ARMBIAN_IMAGE: join(tmp, 'armbian.img'), WOA_IMAGER_FAKE_USB_DISK: JSON.stringify({ drives: join(tmp, 'drives.json'), helper: [process.execPath, join(tmp, 'fake-usb-disk-process.mjs')] }),
    FAKE_USB_DISK: JSON.stringify({ shown, dump: DUMP, bytes: BYTES, board: 'tspi3m', report }), XDG_CONFIG_HOME: join(tmp, `config-${Math.random()}`), ...more };
  delete env.ELECTRON_RUN_AS_NODE;
  const a = await electron.launch({ args: ['.'], env });
  const page = await a.firstWindow();
  try {
    await page.evaluate(() => localStorage.setItem('lang', 'en'));
    await page.reload();
    await page.click('label[for="board-tspi3m"]');
    await next(page);
    await page.click('label[for="task-add-armbian"]');
    await next(page);
    await page.waitForSelector('dl[aria-label]');
    await next(page);
    await fn(page);
  } catch (e) { console.log(await body(page).catch(() => '')); console.log(await page.evaluate(() => document.querySelector('.log')?.textContent ?? '').catch(() => '')); throw e; } finally { await a.close(); }
}

try {
  await app(roomy, { WOA_IMAGER_FAKE_ARMBIAN_VERSION: '26.11.0-trunk.181' }, async (page) => {
    await page.waitForSelector('#add-connect');
    const text = await body(page);
    check(/Connect this board's disks to a computer \(USB\)/.test(text) && /press F3/i.test(text) && /hold Shift/.test(text) && !/MaskROM button|MSK/.test(await page.evaluate(() => document.querySelector('#add-connect').innerText)), 'the last page says how the board shows its storage, not how it gets into MaskROM mode');
    check(/never makes a Windows partition smaller/.test(text) && /Nothing is erased/.test(text), 'and that nothing is erased and no partition is made smaller');
    await next(page);
    await page.waitForSelector('#usb-code', { timeout: 60000 });
    check(/123456/.test(await body(page)) && /sure that it is the right board/.test(await body(page)) && !/is erased/.test(await page.evaluate(() => document.querySelector('#usb-code').innerText)), 'the number on the board\'s screen is compared first, and nothing is said to be erased');
    await page.click('#usb-code button.pf-m-primary');
    await page.waitForSelector('#confirm-window', { timeout: 60000 });
    const ask = await page.evaluate(() => document.querySelector('#confirm-window').innerText);
    check(/Nothing is erased/.test(ask) && !existsSync(report), 'the question says that Windows stays, and nothing is written yet');
    await page.click('label[for="confirm-tick"]');
    await page.click('#confirm-go');
    await page.waitForSelector('button:has-text("Done")', { timeout: 120000 });
    check(/Armbian is on the board, beside Windows/.test(await body(page)), 'the page says that it is done');
    check(/Another kernel \(vendor or mainline\) can be chosen[^\n]*\s+(?:\d+\.\s+)?In Armbian, do not run armbian-install/.test(await body(page)), 'and that another kernel can be chosen, with the warning about the boot loader right after it');
    const at = (i) => readFileSync(`${report}.${i}`);
    const before = parsePrimaryGpt(new Uint8Array(readFileSync(roomy.find((x) => x.lba === 0).file))).partitions, after = parsePrimaryGpt(new Uint8Array(at(0))).partitions;
    check(after.length === before.length + 1 && before.every((p) => Buffer.from(after.find((x) => x.index === p.index).raw).equals(Buffer.from(p.raw))), 'every old entry is as it was, and there is one more');
    check(after.at(-1).name === 'Armbian' && after.at(-1).firstLba === FREE && at(1).subarray(0, 32 * 512).equals(at(0).subarray(2 * 512)), 'Armbian has the free space at the end, and both copies of the table are the same');
    const root = parsePrimaryGpt(new Uint8Array(image)).partitions[0].firstLba * 512;
    check(at(2).equals(image.subarray(root, root + 64 * 512)) && at(3).equals(image.subarray(16384 * 512, 16400 * 512)), 'its file system and its U-Boot are in their places');
    check(at(4).equals(Buffer.from(volume.subarray(0, 2048 * 512))), 'Windows is as it was');
    check(JSON.parse(readFileSync(report, 'utf8')).end === 1, 'the board restarts');
  });
  await app(full, {}, async (page) => {
    await next(page);
    await page.waitForSelector('#usb-code', { timeout: 60000 });
    await page.click('#usb-code button.pf-m-primary');
    await page.waitForSelector('button:has-text("Shrink"), li:has-text("Shrink Volume")', { timeout: 60000 });
    const text = await body(page);
    check(/GB are missing/.test(text) && /Disk Management/.test(text), 'without room it says how much is missing and how to make it in Windows');
    const r = JSON.parse(readFileSync(report, 'utf8'));
    check(r.writes === 0 && r.end === 1, 'nothing was written, and the board starts Windows again');
  });
  await app(roomy, { WOA_IMAGER_SHOW_PLATFORM: 'win32' }, async (page) => {
    check(await page.isDisabled('.pf-v6-c-wizard__footer button.pf-m-primary') && /not available for the/.test(await page.evaluate(() => document.querySelector('.maskrom-off')?.innerText ?? '')), 'as on Windows: closed, with the reason');
  });
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
