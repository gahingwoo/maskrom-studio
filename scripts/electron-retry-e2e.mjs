// A job whose board goes away, inside Electron: the firmware upgrade against
// a pretend TaishanPi 3M that takes the loader and never comes back
// (test/electron/fake-gone-worker.ts). Checks that the run page:
//   1. names it "The board was disconnected" and shows how to get the board
//      back into MaskROM mode, with the live MaskROM line;
//   2. offers Try again, Back to the steps, Report a problem, Save full log;
//   3. Try again runs the same job again (the same task, nothing chosen anew)
//      and ends on the same page, never stuck.
//   4. a board that is listed but cannot be read is not called "no board":
//      the page says to reconnect it (test/electron/fake-silent-worker.ts), and
//      with the driver of another program the Zadig steps are shown (the
//      worker's result posted by a one-line worker).
//   npm run build && node scripts/electron-retry-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'retry-e2e-'));
for (const w of ['fake-gone-worker', 'fake-silent-worker']) await build({ entryPoints: [`test/electron/${w}.ts`], bundle: true, format: 'esm', platform: 'browser', target: 'chrome130',
  outfile: `build/renderer/${w}.js`, loader: { '.bin': 'binary' }, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
writeFileSync('build/renderer/fake-driver-worker.js', `postMessage({ type: 'result', result: { ok: false, written: 0,
  reason: 'The board is connected, but Windows uses the rockusb driver for it. The app needs WinUSB. Nothing was written.' } });`);
const { edk2Image } = await import(join(tmp, 'fixture.mjs'));
const firmware = join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img');
writeFileSync(firmware, edk2Image({ version: '0.4.2' }));

const env = {
  ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  WOA_IMAGER_TEST_FIRMWARE: firmware, WOA_IMAGER_TEST_WORKER: 'fake-gone-worker.js', XDG_CONFIG_HOME: join(tmp, 'config'),
};
delete env.ELECTRON_RUN_AS_NODE;
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };

/** Starts the firmware upgrade with the given pretend worker. */
async function start(worker) {
  const app = await electron.launch({ args: ['.'], env: { ...env, WOA_IMAGER_TEST_WORKER: worker } });
  const page = await app.firstWindow();
  await page.evaluate(() => localStorage.setItem('lang', 'en'));
  await page.reload();
  await page.waitForSelector('h2');
  const next = () => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
  await page.click('label[for="board-tspi3m"]');
  await next();
  await page.click('label[for="task-upgrade"]');
  await next();
  await page.waitForSelector('text=rk3576-lckfb-tspi-3m');
  await next();
  await page.click('.pf-v6-c-wizard__footer button:has-text("Connect and write")');
  return { app, page };
}

let app;
try {
  let page;
  ({ app, page } = await start('fake-gone-worker.js'));
  for (const round of [1, 2]) {
    await page.waitForSelector('text=The board was disconnected', { timeout: 90000 });
    const text = await page.evaluate(() => document.body.innerText);
    if (process.env.DEBUG_E2E) console.log(text);
    check(/Put it back into MaskROM mode/.test(text) && /pads marked MSK/.test(text), `round ${round}: says how to get the board back into MaskROM mode`);
    check(await page.locator('#maskrom-live').count() === 1, `round ${round}: the live MaskROM line is shown`);
    for (const b of ['Try again', 'Back to the steps', 'Report a problem', 'Save full log']) {
      check(await page.locator(`button:has-text("${b}")`).count() > 0, `round ${round}: "${b}" is offered`);
    }
    if (round === 1) {
      await page.click('button:has-text("Try again")');
      await page.waitForSelector('text=Upgrading the firmware', { timeout: 10000 }).catch(() => {});
      check(await page.locator('text=The board was disconnected').count() === 0, 'Try again starts the same job again at once');
    }
  }
  await app.close();
  ({ app, page } = await start('fake-silent-worker.js'));
  await page.waitForSelector('text=Reconnect the board', { timeout: 90000 });
  let text = await page.evaluate(() => document.body.innerText);
  check(/could not read from it\. Nothing was written/.test(text) && !/No board in MaskROM mode was found/.test(text), 'a board that cannot be read is named as that');
  check(/power for 10 seconds/.test(text) && /pads marked MSK/.test(text), 'it says to power-cycle the board and how to enter MaskROM mode');
  await app.close();
  ({ app, page } = await start('fake-driver-worker.js'));
  await page.waitForSelector('text=Switch the driver, then try again', { timeout: 90000 });
  text = await page.evaluate(() => document.body.innerText);
  check(/uses the rockusb driver/.test(text) && /2207 350E/.test(text) && /Replace Driver/.test(text), 'another driver: the Zadig steps with the USB ID');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
} catch (e) {
  console.log(`FAIL: ${e.message}`);
  failures++;
} finally {
  await app?.close().catch(() => {});
  for (const w of ['gone', 'silent', 'driver']) rmSync(`build/renderer/fake-${w}-worker.js`, { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
