// The mark at the top left leads to the first step from everywhere, and a write that is left that way goes on: the
// label in the bar says how far it is, leads back, and tells the end. The firmware upgrade against a pretend board
// whose writes are slow (test/electron/fake-firmware-worker.ts); at the end its bytes are compared.
//   npm run build && node scripts/electron-home-e2e.mjs [SCREENSHOT_DIR]
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'home-e2e-'));
await build({ entryPoints: ['test/electron/fake-firmware-worker.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'chrome130', outfile: 'build/renderer/fake-firmware-worker.js', loader: { '.bin': 'binary' }, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
const image = join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img');
writeFileSync(image, edk2Image({ version: '0.4.2', boot: true }));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary', WAIT = { timeout: 120000 };

async function run(title, { slow = 0, pull = 0, theme = 'light', lang = 'en' }, body) {
  console.log(`--- ${title}`);
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'newer', WOA_IMAGER_TEST_FIRMWARE: image, WOA_IMAGER_SHOW_PLATFORM: 'linux',
    WOA_IMAGER_TEST_WORKER: `fake-firmware-worker.js?board=tspi3m&has=ours&slow=${slow}${pull ? `&pull=${pull}` : ''}`, XDG_CONFIG_HOME: mkdtempSync(join(tmp, 'config-')) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmp, 'data-'))}`], env });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setMinimumSize(1, 1); BrowserWindow.getAllWindows()[0].setContentSize(1100, 750); });
    await page.evaluate(([l, t]) => { localStorage.setItem('lang', l); localStorage.setItem('theme', t); }, [lang, theme]);
    await page.reload();
    await page.waitForSelector('.update-notice');
    await page.evaluate(() => { const W = window.Worker; window.testWorkers = 0; window.Worker = class extends W { constructor(...a) { super(...a); window.testWorker = this; window.testWorkers++; } terminate() {} }; });
    const next = async () => { await page.waitForFunction((s) => document.querySelector(s)?.disabled === false, PRIMARY, WAIT); await page.click(PRIMARY); };
    const shot = async (name, w = 1100, h = 750) => {
      if (!shots) return;
      await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]); await page.waitForFunction((x) => innerWidth === x, w); await page.mouse.move(1, h - 1); await page.waitForTimeout(400);
      writeFileSync(join(shots, `${name}-${lang}-${theme}.png`), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')), 'base64'));
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 750)); await page.waitForFunction(() => innerWidth === 1100);
    };
    const start = async () => {
      await page.click('#s-board-tspi3m'); await next();
      await page.click('label[for="s-task-upgrade"]'); await next();
      await page.waitForSelector('.pf-v6-c-card ol'); await next();
      await page.waitForSelector('dl'); if (await page.$('#s-understand')) await page.click('label[for="s-understand"]'); await next();
    };
    const yes = async () => { await page.click('label[for="confirm-tick"]', WAIT); await page.waitForFunction(() => document.getElementById('confirm-go')?.disabled === false); await page.click('#confirm-go'); };
    const pill = () => page.evaluate(() => document.getElementById('task-pill')?.textContent ?? null);
    const dump = () => page.evaluate(() => new Promise((resolve) => { window.testWorker.addEventListener('message', (e) => { if (e.data.type === 'dump') resolve(e.data); }); window.testWorker.postMessage({ type: 'dump' }); }));
    await body({ page, app, next, shot, start, yes, pill, dump });
  } catch (e) {
    check(false, `${title}: ${e.stack}`);
    console.log(await app.windows()[0]?.evaluate(() => document.body.innerText).catch(() => ''));
  } finally { await app.close(); }
}

const percent = (s) => Number(/(\d+)%/.exec(s ?? '')?.[1] ?? NaN);
const left = async ({ page, next, shot, start, yes, pill, dump }) => {
  await start();
  await page.waitForSelector('#confirm-window', WAIT);
  await page.evaluate(() => document.getElementById('home').click());
  check(await page.$('#confirm-window') && !(await page.$('#s-boards')), 'under the question before the write the mark does nothing');
  await yes();
  await page.waitForFunction(() => [...document.querySelectorAll('.pf-v6-c-progress__bar')].some((x) => { const n = Number(x.getAttribute('aria-valuenow')); return n > 3 && n < 60; }), null, WAIT);
  check(await pill() === null, 'no label while the page of the write is in front');
  await page.click('#home');
  await page.waitForSelector('#s-boards');
  const first = await pill();
  check(/\d+%/.test(first ?? ''), `in the middle of the write: the first step, and the label in the bar (${first})`);
  await shot('home-writing'); await shot('home-writing-small', 720, 640);
  check(await page.$eval('#s-board-input-tspi3m', (x) => x.checked), 'the board is still chosen');
  // The next job can be chosen, not started.
  await page.click('#s-board-rock4d'); await next(); await page.click('label[for="s-task-uefi-keep"]').catch(() => {});
  const seen = [percent(first)];
  for (let i = 0; i < 5; i++) { await page.waitForTimeout(250); const n = percent(await pill()); if (!Number.isNaN(n)) seen.push(n); }
  check(seen.length > 2 && seen.every((x, i) => !i || x >= seen[i - 1]) && seen.at(-1) > seen[0], `it goes on, never back (${seen.join(' ')})`);
  await page.click('#home'); await page.waitForSelector('#s-boards');
  const at = percent(await pill());
  await page.click('#task-pill');
  await page.waitForSelector('.pf-v6-c-progress');
  const bars = await page.evaluate(() => [...document.querySelectorAll('.pf-v6-c-progress__bar')].map((x) => Number(x.getAttribute('aria-valuenow'))));
  check(bars.some((x) => x >= at && x <= 100) && await page.evaluate(() => !document.querySelector('#s-boards')) && await pill() === null, `the label leads back to the same write (${at}, ${bars.join(' ')})`);
  await page.click('.pf-v6-c-masthead button:has-text("Settings"), .pf-v6-c-masthead button:has-text("设置")');
  check(await pill() !== null, 'the label stands beside Settings too');
  await page.click('#home'); await page.waitForSelector('#s-boards');
  await page.waitForFunction(() => /^(Done|已完成)$/.test(document.getElementById('task-pill')?.textContent ?? ''), null, WAIT);
  await shot('home-done');
  check(/Done|已完成/.test(await page.textContent('#task-said')), 'a screen reader is told the end');
  await page.click('#task-pill');
  await page.waitForSelector('#save-log');
  const d = await dump();
  check(d.firmware && d.tableKept && d.settingsKept && d.resets === 1 && await page.evaluate(() => window.testWorkers) === 1, `one write, byte for byte (${JSON.stringify(d)})`);
  await page.click('#home'); await page.waitForSelector('#s-boards');
  check(await pill() === null, 'seen: the label is gone');
};

try {
  await run('a write that is left', { slow: 60 }, left);
  await run('the same, dark, in Chinese', { slow: 60, theme: 'dark', lang: 'zh-CN' }, left);

  await run('the person is needed, then it fails', { slow: 40, pull: 12 << 20 }, async ({ page, shot, start, yes, pill }) => {
    await start();
    await page.click('#home');
    await page.waitForSelector('#s-boards');
    await page.waitForFunction(() => document.getElementById('task-pill')?.textContent === 'Needs you', null, WAIT);
    check(!(await page.$('#confirm-window')), 'the question before the write waits on its page; the label says that the person is needed');
    await shot('home-needs');
    await page.click('#task-pill'); await page.waitForSelector('#confirm-window'); await yes();
    await page.waitForFunction(() => [...document.querySelectorAll('.pf-v6-c-progress__bar')].some((x) => { const n = Number(x.getAttribute('aria-valuenow')); return n > 0 && n < 100; }), null, WAIT);
    await page.click('#home');
    await page.waitForFunction(() => /^Failed/.test(document.getElementById('task-pill')?.textContent ?? ''), null, WAIT);
    await shot('home-failed');
    // Another job is chosen while the end was not looked at: "Try again" is about the one that failed.
    await page.click('#s-board-cm5io');
    await page.click('#task-pill');
    await page.waitForSelector('button:has-text("Try again")');
    await page.click('button:has-text("Try again")');
    await page.waitForFunction(() => /TaishanPi 3M/.test(document.querySelector('.pf-v6-c-page__main')?.textContent ?? '') || !document.querySelector('#save-log'), null, WAIT);
    check(await page.evaluate(() => window.testWorkers) === 2 && await pill() === null, 'Try again starts the same job once more');
  });

  await run('two at once', { slow: 40 }, async ({ page, shot, start, yes, pill }) => {
    await page.click('.update-notice .pf-v6-c-alert__action-group button >> nth=0'); await page.click('#update-go'); await page.waitForSelector('#update-progress');
    await page.click('#home'); await page.waitForSelector('#s-boards');
    check(/Downloading 37%/.test((await pill()).replace(/(\D)(\d)/, '$1 $2').replace(/ +/g, ' ')), `the update of the app has the label too (${await pill()})`);
    await page.click('#s-board-tspi3m');
    await page.click(PRIMARY); await page.click('label[for="s-task-upgrade"]');
    await page.waitForFunction((s) => document.querySelector(s)?.disabled === false, PRIMARY, WAIT); await page.click(PRIMARY); await page.waitForSelector('.pf-v6-c-card ol'); await page.click(PRIMARY); await page.waitForSelector('dl');
    check(/The app is being updated/.test(await page.textContent('#start-wait')) && await page.$eval(PRIMARY, (x) => x.disabled), 'nothing is written while the app is being replaced, and the page says why');
    await shot('home-update');
  });
} finally { rmSync('build/renderer/fake-firmware-worker.js', { force: true }); rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
