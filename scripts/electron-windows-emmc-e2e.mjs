// Windows onto the eMMC of a TaishanPi 3M from a Windows PC, as a released
// app does it (no test mode): the pages, the ISO read in place, the WinPE
// image unpacked, the staged layout with the firmware first, worker, message
// port, main process, and a USB helper process with a simulated board behind
// it. CI runs it on Linux,
// shown as Windows, and on Windows itself, with its paths, files and pipes.
// No Rockusb driver and no board take part.
//   npm run build && node scripts/electron-windows-emmc-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import lzma from 'lzma-native';
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keptStorage } from './lib/kept-storage.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'win emmc '));
const helper = join(tmp, 'helper.mjs');
await build({ entryPoints: ['test/fake-rockusb-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: helper, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
const firmware = join(tmp, 'TaishanPi3M-emmc-edk2-0.5.0.img');
writeFileSync(firmware, edk2Image({ version: '0.5.0', boot: true }));
const iso = join(tmp, 'Win11 23H2 ARM64.iso');
writeFileSync(iso, await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));
// A factory eMMC: a partition table and no UEFI firmware.
const emmc = join(tmp, 'emmc.bin');
writeFileSync(emmc, readFileSync('test/fixtures/tspi3m-emmc-head.bin'));
const saved = join(tmp, 'after.bin');
const pids = join(tmp, 'pids');

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';
const body = (page) => page.evaluate(() => document.body.innerText);

const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  WOA_IMAGER_TEST_FIRMWARE: firmware, WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz'), WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_SHOW_PLATFORM: 'win32',
  WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, helper]), PID_FILE: pids,
  FAKE_ROCKUSB: JSON.stringify({ image: emmc, awayFor: 2, slowLoader: 1, savePages: saved, fillerFrom: 32 * 1024 * 1024 }),
  WOA_IMAGER_FAKE_PNP: JSON.stringify([{ productId: 0x350e, service: 'Rockusb' }]), XDG_CONFIG_HOME: join(tmp, 'config') };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.', `--user-data-dir=${join(tmp, 'user data')}`], env });
const page = await app.firstWindow();
try {
  /** From the first page to the question before the write. */
  const toQuestion = async () => {
    await page.evaluate(() => localStorage.setItem('lang', 'en'));
    await page.reload();
    await page.waitForSelector('h2');
    await page.click('label[for="board-tspi3m"]');
    await page.click(PRIMARY);
    await page.click('label[for="task-windows"]');
    await page.click(PRIMARY);
    await page.waitForSelector('.drop');
    await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /Choose a file/.test(b.textContent))?.click(); });
    await page.waitForSelector('text=Windows 11 Pro');
    check(true, 'the ISO is read in place and lists Windows 11 Pro');
    await page.click(PRIMARY);
    await page.click('label[for="first-oobe"]');
    await page.click(PRIMARY);
    await page.waitForSelector('#review-understood');
    await page.click('label[for="review-understood"]');
    await page.waitForSelector('#maskrom-live');
    const review = await body(page);
    check(/Found: an RK3576 board in flashing mode/.test(review) && !/Test: MaskROM/.test(review), 'the review: the board is ready, and nothing says test');
    await page.click(PRIMARY);
    // The run asks before it writes; or it failed before that.
    const erase = page.locator('#confirm-go');
    await erase.or(page.locator('button:has-text("Try again")')).first().waitFor({ timeout: 120000 });
    return erase;
  };
  // The ISO is changed while the question is open: nothing may be erased.
  const first = await toQuestion();
  if (await first.count() === 1) {
    utimesSync(iso, new Date(), new Date(Date.now() + 5000));
    await page.click('label[for="confirm-tick"]');
    await first.click();
  }
  await page.waitForSelector('button:has-text("Try again")', { timeout: 60000 });
  await page.click('.log button').catch(() => {});
  const refusedLog = await page.evaluate(() => document.querySelector('.log')?.textContent ?? '');
  check(/was replaced or changed after it was checked\. Choose it again\. Nothing was written\./.test(await body(page)) && !/Write: /.test(refusedLog), 'an ISO changed while the question is open: refused, nothing written');
  // Chosen again, it goes through.
  const erase = await toQuestion();
  if (await erase.count() === 1) {
    check(/edk2-rk3576 0\.5\.0 written first/.test(await page.evaluate(() => document.getElementById('confirm-window').textContent)), 'the board answered, and the page asks before it erases, the firmware included');
    await page.click('label[for="confirm-tick"]');
    await erase.click();
  }
  await page.waitForSelector('button:has-text("Done"), button:has-text("Try again")', { timeout: 180000 });
  await page.click('.log button').catch(() => {});
  const log = await page.evaluate(() => document.querySelector('.log')?.textContent ?? '');
  const done = await page.locator('button:has-text("Done")').count() === 1;
  check(done, 'Windows is staged onto the eMMC');
  if (!done || process.env.DEBUG_E2E) console.log(await body(page), log);
  check(/Write: [\d.]+ MB in .*blocks of 64 KiB/.test(log) && /all equal/.test(log), 'through the Rockusb way, the first 32 MiB compared');
  check(/Reset Device OK/.test(log), 'and the board is restarted');
  const ids = readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number);
  for (let i = 0; i < 100 && ids.some(alive); i++) await new Promise((r) => setTimeout(r, 100));
  check(ids.length === 2 && !ids.some(alive), 'one helper for each job, and it ended with it');

  const { pages, at, parts } = keptStorage(saved);
  check(at(1, 8).toString() === 'EFI PART' && parts.map((p) => p.name).join() === 'firmware,WOA-STAGE-BOOT,WOA-STAGE-DATA', `the partitions on the eMMC: ${parts.map((p) => `${p.name} at ${p.first}`).join(', ')}`);
  check(at(64, 4).toString() === 'RKNS' && at(64, 1 << 20).equals(readFileSync(firmware).subarray(64 * 512, 64 * 512 + (1 << 20))), 'the firmware is written');
  check(at(parts[1].first, 512)[510] === 0x55 && at(parts[2].first, 11).subarray(3).toString() === 'EXFAT   ', 'both staging partitions have their file system');
  // The start of the Windows image, as it is in the ISO, on the partition the board installs from.
  const wim = readFileSync(iso);
  const start = wim.indexOf('MSWIM\0\0\0');
  const data = at(parts[2].first, 256 << 20);
  check(start > 0 && data.indexOf(wim.subarray(start, start + 1024)) > 0, 'and the Windows image from the ISO is on the second one');
  const last = Math.max(...pages.keys());
  check(at((last * 65536 + 65536) / 512 - 1, 8).toString() === 'EFI PART', 'the second partition table is at the end');
} catch (e) {
  console.log(`FAIL: ${e.message}`, await body(page).catch(() => ''));
  failures++;
} finally {
  await app.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
