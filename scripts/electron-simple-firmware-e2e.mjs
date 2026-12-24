// Simple mode's "Install or update the boot firmware", from the first page to
// the end of the run, inside Electron against a pretend TaishanPi 3M and ROCK
// 4D (test/electron/fake-firmware-worker.ts): this board's firmware is there
// (the update, nothing else touched), an empty eMMC, another system, another
// board's firmware (a fresh install that asks on its own page, with a box to
// tick), Cancel there (nothing written), a read that fails (no fresh install
// offered, nothing written).
//   npm run build && node scripts/electron-simple-firmware-e2e.mjs [SCREENSHOT_DIR]
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'simple-fw-'));
await build({ entryPoints: ['test/electron/fake-firmware-worker.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'chrome130',
  outfile: 'build/renderer/fake-firmware-worker.js', loader: { '.bin': 'binary' }, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image, spiImage } = await import(join(tmp, 'fixture.mjs'));
const images = { tspi3m: join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img'), rock4d: join(tmp, 'ROCK4D-spi-edk2-0.4.2.img') };
writeFileSync(images.tspi3m, edk2Image({ version: '0.4.2', boot: true }));
writeFileSync(images.rock4d, spiImage({ version: '0.4.2' }));

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';

/** One run from the first page: `steps(page, dump, shot)` starts at the confirmation or the result. */
async function run(board, has, steps, { lang = 'en', theme = 'light', here = null } = {}) {
  console.log(`--- ${board}, ${has}${lang === 'en' ? '' : `, ${lang}`}${theme === 'light' ? '' : `, ${theme}`}`);
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
    WOA_IMAGER_TEST_FIRMWARE: images[board], WOA_IMAGER_TEST_WORKER: `fake-firmware-worker.js?board=${board}&has=${has}`,
    WOA_IMAGER_SHOW_DATA_DIR: '/home/user/.config/Maskrom Studio', XDG_CONFIG_HOME: join(tmp, 'config') };
  delete env.ELECTRON_RUN_AS_NODE;
  if (here) {
    const root = join(tmp, 'here');
    mkdirSync(join(root, 'proc', 'device-tree'), { recursive: true });
    writeFileSync(join(root, 'proc', 'device-tree', 'compatible'), here);
    env.WOA_IMAGER_FAKE_ROOT = root;
  }
  const app = await electron.launch({ args: ['.'], env });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 780));
    await page.evaluate(([l, t]) => { localStorage.setItem('lang', l); localStorage.setItem('theme', t); }, [lang, theme]);
    await page.reload();
    // The run's worker stays alive after its result, so it can say what the pretend board holds.
    await page.evaluate(() => {
      const W = window.Worker;
      window.Worker = class extends W { constructor(...a) { super(...a); window.testWorker = this; } terminate() {} };
    });
    const dump = () => page.evaluate(() => new Promise((resolve) => {
      window.testWorker.addEventListener('message', (e) => { if (e.data.type === 'dump') resolve(e.data); });
      window.testWorker.postMessage({ type: 'dump' });
    }));
    const shot = async (name) => {
      if (!shots) return;
      await page.mouse.move(1, 1);
      await page.waitForTimeout(400);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
      writeFileSync(join(shots, `${name}-${lang}-${theme}.png`), Buffer.from(png, 'base64'));
    };
    const next = async () => { await page.waitForFunction((s) => !document.querySelector(s)?.disabled, PRIMARY, { timeout: 30000 }); await page.click(PRIMARY); };
    await page.click(`#s-board-${board}`);
    await next();
    const task = board === 'rock4d' ? 'uefi-keep' : 'upgrade';
    await page.click(`label[for="s-task-${task}"]`);
    await page.waitForFunction((s) => !document.querySelector(s)?.disabled, PRIMARY, { timeout: 30000 });
    const before = [await page.evaluate(() => document.body.innerText)];
    await shot(`${board}-what`);
    await next();
    await page.waitForSelector('.pf-v6-c-card ol');
    before.push(await page.evaluate(() => document.body.innerText));
    await shot(`${board}-ready`);
    await next();
    await page.waitForSelector('dl');
    before.push(await page.evaluate(() => document.body.innerText));
    if (await page.$('#s-understand')) await page.click('label[for="s-understand"]');
    await next();
    await steps(page, dump, shot, before, app);
  } catch (e) {
    check(false, `${board}, ${has}: ${e.message}`);
  } finally {
    await app.close();
  }
}
const body = (page) => page.evaluate(() => document.body.innerText);
/** All the question says, its closed "Details" too. */
const asked = (page) => page.evaluate(() => document.getElementById('confirm-window')?.textContent ?? '');
const go = (page) => page.evaluate(() => document.getElementById('confirm-go')?.disabled);
const WAIT = { timeout: 180000 };

try {
  await run('tspi3m', 'ours', async (page, dump, _shot, before, app) => {
    check(/Install or update the boot firmware/.test(before[0]) && !/[Uu]pdate the boot firmware\n/.test(before[0].replace(/Install or update the boot firmware/g, '')), 'one firmware choice, install or update');
    check(before.slice(1).every((x) => /If not: everything on the built-in storage/.test(x)) && !before.some((x) => /Nothing is erased/.test(x)), 'the pages before the start say both outcomes');
    await page.waitForSelector('#confirm-window', WAIT);
    check(/Your files stay: built-in storage \(eMMC\)/.test(await body(page)) && /installed 0\.4\.1, new 0\.4\.2/.test(await asked(page)), 'firmware there: an update that keeps the files, without a fresh install');
    await page.click('label[for="confirm-tick"]');
    await page.click('#confirm-go');
    await page.waitForSelector('text=The firmware is upgraded', WAIT);
    const d = await dump();
    check(d.firmware && d.tableKept && d.settingsKept && d.resets === 1, `updated, the partition table and the settings kept (${JSON.stringify(d)})`);
    // The log of a good run, in an ordinary build.
    const file = join(tmp, 'good.txt');
    await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }); }, file);
    await page.click('#save-log');
    await page.waitForSelector('#log-saved', WAIT);
    const log = readFileSync(file, 'utf8');
    check(/Log saved to /.test(await body(page)), 'after a good run the full log can be saved, and the page says where');
    check(/- Result: The firmware is upgraded/.test(log) && /- Time: \d+ min \d+ s/.test(log) && /## Steps/.test(log) && /all equal/.test(log) && !/Step that failed|- Error:/.test(log),
      'the saved log has the result, the time, the steps and what was read back');
  });

  await run('tspi3m', 'linux', async (page, dump, _shot) => {
    await page.waitForSelector('#confirm-window', WAIT);
    const text = await body(page);
    check(/Erased: built-in storage \(eMMC\), [\d.]+ GB/.test(text) && /rootfs and all files on it/.test(text) && /not on the built-in storage \(eMMC\), so there is nothing to update/.test(text), 'another system: says what is on it and that it is erased');
    check(await go(page) === true, 'the button is off until the box is ticked');
    await page.click('#confirm-stop');
    await page.waitForSelector('text=Nothing was written', WAIT);
    const d = await dump();
    check(d.loader && d.writes === 0 && d.resets === 0, `Cancel there: nothing written (${JSON.stringify(d)})`);
    // Try again asks again, with the box clear.
    await page.click('button:has-text("Try again")');
    await page.waitForSelector('#confirm-window', WAIT);
    check(await go(page) === true, 'Try again asks again, the box clear');
    await page.click('label[for="confirm-tick"]');
    await page.click('#confirm-go');
    await page.waitForSelector('text=The firmware is written.', WAIT);
    const d2 = await dump();
    check(d2.whole && d2.resets === 1, `then the whole image is written (${JSON.stringify(d2)})`);
  });

  await run('tspi3m', 'empty', async (page, dump) => {
    await page.waitForSelector('#confirm-window', WAIT);
    check(/Nothing was found on it/.test(await body(page)), 'an empty eMMC: says nothing was found');
    await page.click('label[for="confirm-tick"]');
    await page.click('#confirm-go');
    await page.waitForSelector('text=The firmware is written.', WAIT);
    const d = await dump();
    check(d.whole && d.resets === 1, `the whole image is written in the same run (${JSON.stringify(d)})`);
  });

  await run('tspi3m', 'cm5io', async (page, dump) => {
    await page.waitForSelector('#confirm-window', WAIT);
    check(/The firmware on the built-in storage \(eMMC\) is for the ArmSoM CM5-IO, not the JLCLab \(LCKFB\) TaishanPi 3M/.test(await body(page)), 'another board\'s firmware is named');
    check((await dump()).writes === 0, 'and nothing is written before the answer');
  });

  for (const board of ['tspi3m', 'rock4d']) {
    await run(board, 'unreadable', async (page, dump) => {
      await page.waitForSelector('text=/Reading the (eMMC|SPI NOR flash) failed|could not be read/', WAIT);
      const d = await dump();
      check(await page.$('#confirm-window') === null && d.writes === 0 && d.resets === 0, `${board}: a failed read stops, without a fresh install (${JSON.stringify(d)})`);
    });
  }

  await run('rock4d', 'ours', async (page, dump) => {
    await page.waitForSelector('#confirm-window', WAIT);
    check(/Your files stay: SPI NOR flash/.test(await body(page)), 'ROCK 4D with the firmware: an update that keeps the files');
    await page.click('label[for="confirm-tick"]');
    await page.click('#confirm-go');
    await page.waitForSelector('text=The firmware is written.', WAIT);
    const d = await dump();
    check(d.firmware && d.settingsKept && !d.whole && d.resets === 1, `ROCK 4D: updated, the settings kept (${JSON.stringify(d)})`);
    // This computer is a ROCK 4D itself: Simple mode still writes the one on the cable.
  }, { here: 'radxa,rock-4d\0rockchip,rk3576\0' });
  await run('rock4d', 'empty', async (page, dump, shot) => {
    await page.waitForSelector('#confirm-window', WAIT);
    check(/Erased: SPI NOR flash/.test(await body(page)) && /Your disks stay/.test(await body(page)), 'ROCK 4D without it: the SPI NOR flash is named, the disks stay');
    await shot('rock4d-fresh');
    await page.click('label[for="confirm-tick"]');
    await page.click('#confirm-go');
    await page.waitForSelector('text=The firmware is written.', WAIT);
    const d = await dump();
    check(d.whole && d.resets === 1, `ROCK 4D: the whole flash is written (${JSON.stringify(d)})`);
  });

  if (shots) {
    for (const lang of ['en', 'zh-CN']) for (const theme of ['light', 'dark']) {
      await run('tspi3m', 'linux', async (page, _dump, shot) => { await page.waitForSelector('#confirm-window', WAIT); await shot('fresh'); }, { lang, theme });
    }
    await run('tspi3m', 'cm5io', async (page, _dump, shot) => { await page.waitForSelector('#confirm-window', WAIT); await page.click('label[for="confirm-tick"]'); await shot('fresh-other'); }, { lang: 'zh-CN' });
  }
} finally {
  rmSync('build/renderer/fake-firmware-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
