// Writing a board through its firmware's USB disk mode, in the real app from
// the page to the helper's pipe, with a pretend board: its MaskROM side is
// test/fake-rockusb-process.ts, its USB disk side test/fake-usb-disk-process.ts.
//   1. the choice is not there while no board has it switched on;
//   2. Armbian over the whole eMMC of a TaishanPi 1M over USB, byte for byte;
//   3. every write over USB fails: the board is sent back to MaskROM and the
//      app writes everything again there, without a question;
//   4. "MaskROM only": no disk helper is started.
// No USB disk, no driver and no board take part.
//   npm run build && node scripts/electron-usb-disk-e2e.mjs
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'usb-disk-e2e-'));
for (const n of ['fake-rockusb-process', 'fake-usb-disk-process']) {
  await build({ entryPoints: [`test/${n}.ts`], bundle: true, platform: 'node', format: 'esm', outfile: join(tmp, `${n}.mjs`), logLevel: 'warning' });
}
await build({ stdin: { contents: "export * from './test/fake-usb-disk';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'kit.mjs'), logLevel: 'warning' });
const { card } = await import(join(tmp, 'kit.mjs'));
const BYTES = 30535680 * 512;
const protect = [{ start: 34 * 512, end: 8192 * 512 }, { start: 20480 * 512, end: 30719 * 512 }];
// The eMMC with a firmware that has the mode: a loader and the card.
const start = Buffer.alloc(11 << 20);
start.write('EFI PART', 512);
start.write('RKNS', 64 * 512);
Buffer.from(card('tspi1m', 20480 * 512, new Uint8Array(4096), protect)).copy(start, 60 * 512);
writeFileSync(join(tmp, 'emmc.bin'), start);
const image = Buffer.alloc((6 << 20) + 512).map((_x, i) => (i * 7 + (i >> 12)) & 255);
image[510] = 0x55; image[511] = 0xaa;
writeFileSync(join(tmp, 'armbian.img'), image);
writeFileSync(join(tmp, 'drives.json'), JSON.stringify([{ device: '/dev/sdz', raw: '/dev/sdz', description: 'Rockchip USB Disk eMMC', size: BYTES, isUSB: true, isSystem: false, isRemovable: true, isReadOnly: false, isCard: false, isVirtual: false, mountpoints: [] }]));
const saved = join(tmp, 'saved.bin');
const report = join(tmp, 'report.json');

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const body = (page) => page.evaluate(() => document.body.innerText);
async function app(more, usb, fn) {
  for (const f of [saved, report, `${report}.starts`]) rmSync(f, { force: true });
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
    WOA_IMAGER_TEST_ARMBIAN_IMAGE: join(tmp, 'armbian.img'), WOA_IMAGER_SHOW_PLATFORM: 'win32', MASKROM_STUDIO_ROCKUSB_TEST: '1',
    WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, join(tmp, 'fake-rockusb-process.mjs')]),
    FAKE_ROCKUSB: JSON.stringify({ pid: 0x350a, storages: { 1: BYTES }, image: join(tmp, 'emmc.bin'), saveTo: saved, saveAtReset: true }),
    WOA_IMAGER_FAKE_USB_DISK: JSON.stringify({ drives: join(tmp, 'drives.json'), helper: [process.execPath, join(tmp, 'fake-usb-disk-process.mjs')] }),
    FAKE_USB_DISK: JSON.stringify({ storage: saved, bytes: BYTES, board: 'tspi1m', report, ...usb }),
    WOA_IMAGER_FAKE_PNP: JSON.stringify([{ productId: 0x350a, service: 'Rockusb' }]), XDG_CONFIG_HOME: join(tmp, `config-${Math.random()}`), ...more };
  delete env.ELECTRON_RUN_AS_NODE;
  const a = await electron.launch({ args: ['.'], env });
  const page = await a.firstWindow();
  try {
    await page.evaluate(() => localStorage.setItem('lang', 'en'));
    await page.reload();
    await page.click('label[for="board-tspi1m"]');
    await next(page);
    await page.click('label[for="task-armbian"]');
    await next(page);
    await page.waitForSelector('dl[aria-label]');
    await next(page);
    await page.waitForSelector('#maskrom-live', { timeout: 15000 });
    await fn(page);
  } catch (e) { console.log(await body(page).catch(() => '')); await page.click('.log button').catch(() => {}); console.log(await page.evaluate(() => document.querySelector('.log')?.textContent ?? '').catch(() => '')); throw e; } finally { await a.close(); }
}
const go = async (page) => {
  await page.click('label[for="review-understood"]');
  await next(page);
  // The page may ask before the job, and does once the board was read.
  await page.click('label[for="confirm-tick"]', { timeout: 90000 });
  await page.click('#confirm-go');
  await page.waitForSelector('button:has-text("Done")', { timeout: 120000 });
};
const ON = { MASKROM_STUDIO_USB_DISK_TEST: '1' };
const starts = () => (existsSync(`${report}.starts`) ? readFileSync(`${report}.starts`, 'utf8').length : 0);
const same = () => readFileSync(saved).subarray(0, image.length).equals(image);

try {
  await app({}, {}, async (page) => { check(await page.locator('#write-way').count() === 0, 'no choice while the board is not switched on'); });

  await app(ON, {}, async (page) => {
    check(await page.locator('#way-auto').isChecked(), 'automatic is the default');
    check(await page.locator('#way-shown').count() === 0, 'an image that replaces the firmware cannot start from the board\'s menu');
    await go(page);
    const r = JSON.parse(readFileSync(report, 'utf8'));
    check(r.end === 1 && r.far === image.length && r.sha256 === createHash('sha256').update(image).digest('hex'), 'the image is on the disk byte for byte, and the board restarts');
    check(/written over USB/.test(await body(page)) && /Everything that was written was read back/.test(await body(page)), 'the page says so, and that all of it was checked');
    check(starts() === 1, 'one helper, one question for the rights');
  });

  await app(ON, { badWrites: true }, async (page) => {
    await go(page);
    const r = JSON.parse(readFileSync(report, 'utf8'));
    check(r.end === 2 && r.writes === 2, 'after two tries the board is sent to MaskROM');
    check(same(), 'then everything is written over MaskROM');
    check(!/written over USB/.test(await body(page)), 'and the page does not claim USB');
    check(starts() === 1, 'the rights were asked for once');
  });

  // The check after the write: what lies behind the first 32 MiB may be skipped, and the board restarts all the same.
  const big = Buffer.alloc(44 << 20);
  for (let i = 0; i < big.length; i += 4096) big.fill((i >> 12) & 255, i, i + 4096);
  big[510] = 0x55; big[511] = 0xaa;
  writeFileSync(join(tmp, 'big.img'), big);
  const large = { ...ON, WOA_IMAGER_TEST_ARMBIAN_IMAGE: join(tmp, 'big.img') }, HEAD = 32 << 20;
  const begin = async (page) => {
    await page.click('label[for="review-understood"]');
    await next(page);
    await page.click('label[for="confirm-tick"]', { timeout: 90000 });
    await page.click('#confirm-go');
  };
  await app(large, { slow: { from: HEAD, ms: 1500 } }, async (page) => {
    // From the first moment on: the button is never there while less than 32 MiB have been read back.
    await page.evaluate(() => { window.early = 0; new MutationObserver(() => { const b = document.querySelector('#skip-check'), n = /([\d.]+) MiB \/|([\d.]+) MiB of/.exec(document.querySelector('#stage-check .job-note')?.textContent ?? ''); if (b && n && Number(n[1] ?? n[2]) < 32) window.early++; }).observe(document.body, { subtree: true, childList: true, characterData: true }); });
    await begin(page);
    await page.waitForSelector('#skip-check', { timeout: 120000 });
    check(await page.evaluate(() => window.early) === 0, 'Skip appears only after the first 32 MiB');
    if (process.env.EVIDENCE) { mkdirSync(process.env.EVIDENCE, { recursive: true }); await page.screenshot({ path: join(process.env.EVIDENCE, 'skip-button.png') }); }
    await page.click('#skip-check');
    await page.waitForSelector('button:has-text("Done")', { timeout: 120000 });
    const r = JSON.parse(readFileSync(report, 'utf8'));
    check(r.end === 1 && r.far === big.length && r.sha256 === createHash('sha256').update(big).digest('hex'), 'after Skip the image is on the disk and the board restarts');
    check(/Check skipped: only the first 32 MiB were checked/.test(await body(page)) && /write it once more/.test(await body(page)), 'the page says so, and what to do if it does not start');
    if (process.env.EVIDENCE) await page.screenshot({ path: join(process.env.EVIDENCE, 'skip-result.png') });
  });
  await app({ ...large, XDG_CONFIG_HOME: join(tmp, 'config-nocheck') }, { badRead: 5 << 20 }, async (page) => {
    await page.evaluate(() => window.imager.setSettings({ checkWrites: false }));
    await page.reload();
    await page.click('label[for="board-tspi1m"]'); await next(page);
    await page.click('label[for="task-armbian"]'); await next(page);
    await page.waitForSelector('dl[aria-label]'); await next(page);
    await page.waitForSelector('#maskrom-live', { timeout: 15000 });
    await begin(page);
    await page.waitForSelector('button:has-text("Done")', { timeout: 120000 });
    check(JSON.parse(readFileSync(report, 'utf8')).end === 2, 'with the check switched off an error in the first 32 MiB is still found');
  });

  // The same settings for three starts: a choice for one emergency does not become the way of every later write.
  const kept = { ...ON, XDG_CONFIG_HOME: join(tmp, 'config-kept') };
  let settings = '';
  await app(kept, {}, async (page) => {
    await page.click('label[for="way-maskrom"]');
    settings = join(await page.evaluate(() => window.imager.dataDir), 'settings.json');
    await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
    await page.waitForSelector('#armbian-offers');
    await next(page);
    check(await page.locator('#way-maskrom').isChecked(), 'the choice stays while the app is open');
    await go(page);
    check(starts() === 0 && same(), '"MaskROM only" starts no disk helper');
  });
  check(!existsSync(settings) || !/writeWay/.test(readFileSync(settings, 'utf8')), 'it is not kept in the settings');
  // As 0.5.0's test versions left it.
  mkdirSync(dirname(settings), { recursive: true });
  writeFileSync(settings, JSON.stringify({ ...(existsSync(settings) ? JSON.parse(readFileSync(settings, 'utf8')) : {}), uiMode: 'advanced', writeWay: 'maskrom' }));
  await app(kept, {}, async (page) => {
    check(await page.locator('#way-auto').isChecked(), 'the next start begins with Automatic, also when an older version had kept "MaskROM only"');
    await page.evaluate(() => window.imager.setSettings({ resetAfterMaskrom: true }));
  });
  check(!/writeWay/.test(readFileSync(settings, 'utf8')), 'the old value is gone from the file');
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
