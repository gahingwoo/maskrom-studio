// The layout of the app's pages and dialogs, in English and Chinese, from the smallest window to a large one, at
// 150 % and with larger letters: no text over another, cut or broken letter by letter, no neighbours without a gap,
// no sideways scroll bar, nothing a person cannot scroll to (layout-audit.mjs says how each is found).
// A new page or dialog: one more `look('its name')` below.
//   npm run build && node scripts/electron-layout-e2e.mjs [SCREENSHOT_DIR]     only the faults; ALL=1: every page; SHOW=125: these sizes
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { auditLayout, coveredControls } from './layout-audit.mjs';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'layout-'));
const iso = join(tmp, 'zh-cn_windows_11_business_editions_version_23h2_updated_sep_2024_arm64_dvd.iso');
writeFileSync(iso, execFileSync('xz', ['-dc', 'test/fixtures/udf-small.iso.xz'], { maxBuffer: 1 << 28 }));
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(join(tmp, 'fixture.mjs'));
writeFileSync(join(tmp, 'fw.img'), edk2Image({ version: '0.6.3', boot: true }));
// A board that says what is on it; after "yes" it writes a part and stays there, after "no" it says that nothing was written, with a long reason.
const FOUND = { kind: 'stage', capacity: 62008590336, windowsBytes: 54e9, totalBytes: 6978990080, removed: [{ name: 'Armbian_community_resolute_edge_gnome', bytes: 57.7e9 }, { name: 'Basic data partition', bytes: 2e9 }],
  boot: { variables: ['SdioWifi'], skipped: null }, acpi: { state: 'by-hand', why: 'the settings on the board cannot be read' }, clock: 'custom', firmware: { mode: 'fresh', next: '0.6.3', installed: '0.6.1', settings: 'kept', why: null, bytes: 32 << 20 } };
writeFileSync('build/renderer/fake-layout-worker.js', `self.onmessage = (e) => {
  if (e.data.type === 'woa-start') { self.postMessage({ type: 'stage', stage: 'confirm' }); self.postMessage({ type: 'planned', summary: ${JSON.stringify(FOUND)} }); }
  if (e.data.type === 'woa-confirm' && !e.data.ok) self.postMessage({ type: 'result', result: { ok: false, written: 0, reason: 'Stopped before writing. Nothing was written.', detail: 'rkdeveloptool ended with code 1: ' + '/home/user/a folder with a long name/'.repeat(4) } });
  if (e.data.type === 'woa-confirm' && e.data.ok) { self.postMessage({ type: 'stage', stage: 'write' }); self.postMessage({ type: 'progress', done: 3e9, total: 6978990080 }); }
};`);
// An Armbian image on this computer whose long name says another board.
await build({ entryPoints: ['test/armbian-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'armbian.mjs'), logLevel: 'warning' });
const own = join(tmp, 'Armbian-unofficial_26.11.0-trunk_Lckfb-taishanpi-4m_resolute_vendor_6.1.172_kde-plasma_desktop.img');
writeFileSync(own, (await import(join(tmp, 'armbian.mjs'))).fakeArmbian());
const drives = [
  { device: '/dev/sdy', description: 'Generic Mass-Storage USB 3.2 Gen 2 multi card reader with a very long name', size: 64e9, mountpoints: ['/media/user/a volume with a long name', '/media/user/boot'], kind: 'sd', internal: null, warning: null, disabled: null },
  { device: '\\\\.\\PhysicalDrive11', description: 'SanDisk Extreme', size: 256e9, mountpoints: [], kind: 'usb', internal: null, warning: 'This drive is larger than 128 GB. Make sure it is not a backup drive.', disabled: null },
  { device: '/dev/sdz', description: 'NVMe', size: 4e9, mountpoints: ['/mnt'], kind: 'usb', internal: null, warning: null, disabled: null },
];
const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'newer', WOA_IMAGER_FAKE_DRIVES: JSON.stringify(drives), WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_TEST_PICK_ARMBIAN: own,
  WOA_IMAGER_TEST_FIRMWARE: join(tmp, 'fw.img'), WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz'), WOA_IMAGER_TEST_WORKER: 'fake-layout-worker.js', WOA_IMAGER_SHOW_PLATFORM: 'linux' };
delete env.ELECTRON_RUN_AS_NODE;

const main = readFileSync('src/main/main.ts', 'utf8');
const W = Number(/minWidth: Math\.min\((\d+)/.exec(main)[1]), H = Number(/minHeight: Math\.min\((\d+)/.exec(main)[1]);
/** Name, width, height, letters (16 is the usual size). The frame and the title bar take a little from the smallest window, more on one system than on another. */
const SIZES = [['smallest', W - 16, H - 40], ['small', W, H - 32], ['usual', 1100, 750], ['wide', 1280, 800], ['large', 1900, 1000], ['150%', Math.round(W / 1.5), Math.round(H / 1.5)], ['large letters', 900, 600, 20],
  // What is left on a whole small screen: 1366 x 768 at 125 %, 1920 x 1080 at 200 %; and the usual window zoomed to 200 %.
  ['125% screen', 1093, 540], ['200% screen', 960, 488], ['200%', 550, 375]];
const failures = [];
let app, page, lang, views = 0;

async function start(mode) {
  app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmp, 'data-'))}`], env: { ...env, WOA_IMAGER_UI_MODE: mode, XDG_CONFIG_HOME: join(tmp, 'config') } });
  page = await app.firstWindow();
  page.setDefaultTimeout(30000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setMinimumSize(1, 1));
  await page.evaluate((l) => { localStorage.setItem('lang', l); localStorage.setItem('theme', 'light'); }, lang);
  await page.reload();
  await page.waitForSelector('.update-notice');
}
async function size(w, h, letters) {
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), [w, h]);
  await page.evaluate((x) => { document.documentElement.style.fontSize = x ? `${x}px` : ''; }, letters);
  await page.waitForFunction((w) => innerWidth === w, w);
  await page.waitForTimeout(80);
}
/** The page as it is now, at every size. */
async function look(name) {
  views++;
  await page.waitForTimeout(350);
  const all = new Map();
  for (const [what, w, h, letters] of SIZES) {
    await size(w, h, letters);
    const found = [...await page.evaluate(auditLayout, { loose: w < W - 16 || !!letters }), ...await page.evaluate(coveredControls)];
    for (const f of found) { const k = f.replace(/\d+(\.\d+)?/g, '#'); if (!all.has(k)) all.set(k, `${lang}, ${name}, ${what} (${w}x${h}): ${f}`); }
    if (shots && (found.length || process.env.ALL || (process.env.SHOW && new RegExp(process.env.SHOW).test(what)))) {
      // A picture can fail while the window is being resized.
      const take = () => app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
      const png = await take().catch(() => page.waitForTimeout(500).then(take));
      writeFileSync(join(shots, `${`${name}-${lang}-${what}`.replace(/[^\w.-]+/g, '-')}.png`), Buffer.from(png, 'base64'));
    }
  }
  await size(1100, 750);
  for (const f of all.values()) { failures.push(f); console.log(`FAIL: ${f}`); }
}
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary', BACK = '.pf-v6-c-wizard__footer button.pf-m-secondary';
const next = async () => { await page.waitForFunction((s) => document.querySelector(s)?.disabled === false, NEXT); await page.click(NEXT); };
const bar = (n) => page.click(`.pf-v6-c-masthead .bar-button >> nth=${n}`);
/** A tab of Settings, and something of its page. */
const tab = async (id, has) => { await page.click(`#pf-tab-${id}-settings`); await page.waitForSelector(has); };
const LANGUAGE = 0, SETTINGS = 2;
const close = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('.pf-v6-c-backdrop', { state: 'detached' }); };

async function simple() {
  await start('simple');
  await look('board, with a notice');
  await page.click('.update-notice .pf-v6-c-alert__action button');
  await page.click('#s-board-tspi3m'); await next();
  await page.click('label[for="s-task-windows"]');
  await page.click('#s-win'); await page.waitForSelector('#s-win-ok');
  await page.click('label[for="s-systems-both"]'); await page.waitForSelector('[id^="s-armbian-"]');
  await look('what to do, two systems');
  await page.click('label[for="s-systems-windows"]'); await next();
  await page.waitForSelector('#maskrom-live');
  await look('get ready, cable'); await next();
  await page.waitForSelector('#s-understand');
  await look('confirm');
  await page.click('label[for="s-understand"]'); await next();
  await page.waitForSelector('#confirm-window', { timeout: 120000 });
  await look('confirm window');
  await page.click('.confirm-more button'); await look('confirm window, details');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#save-log', { timeout: 60000 });
  await look('run, not started');
  await page.click('.pf-v6-c-action-list button.pf-m-primary');
  await page.waitForSelector('#confirm-window', { timeout: 120000 });
  await page.click('label[for="confirm-tick"]'); await page.waitForFunction(() => !document.getElementById('confirm-go').disabled); await page.click('#confirm-go');
  await page.waitForSelector('#confirm-window', { state: 'detached' });
  await look('run, writing');
  await page.click('#home'); await page.waitForSelector('#s-boards'); await look('start page, a write goes on'); await page.click('#task-pill'); await page.waitForSelector('.pf-v6-c-progress');

  await page.click('.step > .pf-v6-l-stack__item > button.pf-m-secondary'); await page.waitForSelector('#stop-title'); await look('stop?');
  await page.click('.pf-v6-c-modal-box__footer button.pf-m-danger'); await page.waitForSelector('#save-log'); await look('run, stopped half way');

  await page.reload(); await page.waitForSelector('#s-boards');
  await page.click('#s-board-tspi4m'); await next(); await page.click('label[for="s-task-armbian"]'); await look('what to do, RK3588');
  await page.click(BACK);
  await page.click('#s-board-rock4d'); await next();
  await page.click('label[for="s-task-armbian"]'); await page.waitForSelector('[id^="s-armbian-input-"]'); await next();
  await page.waitForSelector('#s-ready-drives'); await look('get ready, drives');

  await bar(SETTINGS); await page.waitForSelector('#language'); await look('settings');
  await tab('downloads', '#cache-facts'); await look('settings, downloads');
  await tab('updates', '#update-offer'); await page.waitForSelector('#update-lists'); await look('settings, updates');
  await page.click('#update-how button'); await look('settings, updates, how'); await page.click('#update-go'); await page.waitForSelector('#update-progress'); await look('settings, updates, downloading');
  await tab('about', '#about-facts'); await look('settings, about, downloading');
  await page.click('#update-cancel'); await page.waitForSelector('#update-result'); await look('settings, about, cancelled');
  // Narrow, the tabs fold into one line; unfolded.
  await size(720, 640); await page.click('.pf-v6-c-tabs__toggle-button button'); await look('settings, tabs unfolded'); await page.click('#settings-back');
  await bar(LANGUAGE); await page.waitForSelector('#lang-dialog'); await look('language'); await close();
  await page.click('#help-toggle'); await page.click('#help-assistant'); await page.waitForSelector('#ai-clients'); await page.click('label[for="set-ai"]'); await page.waitForSelector('#ai-say');
  await look('AI assistant'); await page.click('#ai-config button'); await page.click('#ai-skill button'); await look('AI assistant, by hand'); await page.click('label[for="set-ai"]'); await page.click('#settings-back');
  await page.click('#help-toggle'); await page.waitForSelector('#help-about'); await look('help menu'); await page.keyboard.press('Escape');
  await page.click('#help-toggle'); await page.click('#help-serial'); await page.waitForSelector('#serial-page'); await look('boot log'); await page.click('#serial-back');
  await page.click('#help-toggle'); await page.click('#help-repair'); await page.waitForTimeout(500); await look('repair Windows');
  await app.close();
}

async function advanced() {
  await start('advanced');
  await page.click('.update-notice .pf-v6-c-alert__action-group button >> nth=0'); await page.waitForSelector('#update-offer'); await look('settings, updates, advanced'); await page.click('#settings-back');
  await page.click('.update-notice .pf-v6-c-alert__action button');
  await look('board, all of it');
  await page.click('label[for="board-tspi3m"]'); await next();
  await page.waitForSelector('#task-windows'); await page.click('label[for="task-windows"]'); await page.click('label[for="dest-sd"]'); await look('what to write'); await next();
  await page.waitForSelector('.drop'); await page.click('.step-part > .pf-v6-l-flex button.pf-m-secondary'); await page.waitForSelector('.pf-v6-c-table');
  await look('Windows image'); await next();
  await page.waitForSelector('#first-skip'); await page.click('label[for="first-skip"]'); await page.fill('#acc-user', 'woa'); await page.fill('#acc-password', 'example'); await page.fill('#acc-password2', 'example');
  await page.click('label[for="layout-custom"]'); await page.fill('#layout-win', '40'); await page.click('label[for="ssh"]');
  await look('Windows setup'); await next();
  await page.waitForSelector('.confirm-body'); await look('review');
  for (let i = 0; i < 3; i++) await page.click(BACK);
  await page.click('label[for="task-armbian"]'); await next(); await page.waitForSelector('#armbian-offers'); await look('Armbian images');
  await page.click('#offer-local'); await page.click('#armbian-local-choose'); await page.waitForSelector('#armbian-local-other'); await look('Armbian from this computer'); await page.click(BACK);
  await page.click('label[for="task-factory"]'); await next(); await page.waitForSelector('#choose-factory'); await look('maker\'s system'); await page.click(BACK);
  await page.click('label[for="task-upgrade"]'); await next(); await page.waitForSelector('text=rk3576-lckfb-tspi-3m'); await look('firmware upgrade');
  await app.close();
}

try {
  for (lang of ['en', 'zh-CN']) { await simple(); await advanced(); }
} catch (e) {
  failures.push(e.message);
  console.log(`FAIL: ${e.stack}`);
  console.log(await page?.evaluate(() => document.body.innerText).catch(() => ''));
  await app?.close().catch(() => {});
} finally {
  rmSync('build/renderer/fake-layout-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures.length ? `${failures.length} fault(s) in the layout` : `PASS: ${views} views at ${SIZES.length} sizes`);
process.exit(failures.length ? 1 : 0);
