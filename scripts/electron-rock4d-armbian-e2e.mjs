// The ROCK 4D's Armbian task in the real app, made-up releases and drives:
// the task is offered (the factory image is not), Armbian goes onto an SD
// card only, and "How Armbian starts" offers the UEFI firmware kept
// (recommended) or only the Armbian card. Without a settings list that can
// make Armbian the default, the first choice is greyed out and the review
// asks for no MaskROM. With one, the review shows the MaskROM steps and Start
// reads the board's SPI NOR flash first (test/electron/fake-rock4d-worker.ts):
// a release's SPL stops the job, and so does a board whose settings cannot be
// changed; the card is never written. A board that can take it gets Armbian
// as its default and the job goes on to the card. Simple mode offers the task too.
//   node scripts/electron-rock4d-armbian-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

await build({ entryPoints: ['test/electron/fake-rock4d-worker.ts'], define: { VIA_ROCKUSB: String(process.env.VIA_ROCKUSB === '1') }, bundle: true, format: 'esm', platform: 'browser',
  target: 'chrome130', outfile: 'build/renderer/fake-rock4d-worker.js', loader: { '.gz': 'binary' }, logLevel: 'warning' });
const tmp = mkdtempSync(join(tmpdir(), 'rock4d-armbian-'));
// A settings list with "Default Boot Entry" (Armbian among its values), as edk2-rk3576's FEATURES.json will have it.
const settings = join(tmp, 'settings.json');
writeFileSync(settings, JSON.stringify({ schema: 1, options: JSON.parse(readFileSync('test/fixtures/edk2-boot-options.json', 'utf8')).options }));
const drive = (device, description, size, kind) => ({ device, description, size, mountpoints: [], kind, internal: null, warning: null, disabled: null });
const drives = [drive('/dev/sdy', 'SD card reader', 32e9, 'sd')];
const base = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  WOA_IMAGER_FAKE_DRIVES: JSON.stringify(drives), XDG_CONFIG_HOME: join(tmp, 'config') };
delete base.ELECTRON_RUN_AS_NODE;
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log(`ok: ${what}`); };

const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.closest('.pf-v6-c-radio')?.textContent ?? document.querySelector(s)?.textContent ?? null, sel);

/** Board and task, then the system image step; what it shows. */
async function toRestore(page, lang) {
  await page.evaluate((l) => { localStorage.setItem('lang', l); }, lang);
  await page.reload();
  await page.waitForSelector('h2');
  await page.click('label[for="board-rock4d"]');
  await next(page);
  await page.waitForSelector('#task-armbian');
  const task = { armbian: await text(page, '#task-armbian'), factory: await page.$('#task-factory') !== null };
  await page.click('label[for="task-armbian"]');
  await next(page);
  await page.waitForSelector('#armbian-offers');
  await page.waitForSelector('dl[aria-label]');
  return {
    task,
    emmc: await page.$('#restore-to-emmc') !== null,
    card: await page.evaluate(() => document.getElementById('restore-to-drive')?.checked ?? null),
    cardText: await text(page, '#restore-to-drive'),
    keep: await page.evaluate(() => { const k = document.getElementById('armbian-boot-keep'); return k ? { checked: k.checked, disabled: k.disabled } : null; }),
    keepText: await text(page, '#armbian-boot-keep'),
    only: await page.evaluate(() => document.getElementById('armbian-boot-replace')?.checked ?? null),
    windows: await page.evaluate(() => document.getElementById('armbian-keep-windows')?.textContent ?? null),
    onlyText: await text(page, '#armbian-boot-replace'),
  };
}

/** On to the review with the card chosen; what it shows, then Start and the run's end. */
async function review(page, start) {
  await next(page);
  await page.waitForSelector('#review-erase');
  await page.waitForSelector('#stick-\\/dev\\/sdy');
  await page.click('label[for="stick-/dev/sdy"]');
  const r = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('.pf-v6-c-description-list__group')].map((g) => g.textContent),
    maskrom: [...document.querySelectorAll('.pf-v6-c-card__title')].some((c) => /MaskROM/.test(c.textContent)),
    ask: document.querySelector('#review-erase')?.textContent ?? '',
    go: [...document.querySelectorAll('.pf-v6-c-wizard__footer button.pf-m-primary')].map((b) => b.textContent).join(' '),
  }));
  if (!start) return { review: r };
  await page.click('label[for="review-understood"]');
  await next(page);
  await page.waitForSelector('.job-steps', { timeout: 30000 });
  await page.waitForFunction(() => /Try again|再试一次|Back|返回/.test(document.body.textContent) && !!document.querySelector('.pf-v6-c-alert__title'), null, { timeout: 120000 })
    .catch(async (e) => { console.log('RUN STATE', await page.evaluate(() => document.querySelector('main')?.innerText ?? document.body.innerText)); throw e; });
  const run = await page.evaluate(() => ({
    titles: [...document.querySelectorAll('.pf-v6-c-alert__title')].map((x) => x.textContent),
    // The steps, with 100% for the ones that are done.
    progress: [...document.querySelectorAll('.job-steps > li')].map((p) => `${p.textContent}${p.classList.contains('pf-m-success') ? ' 100%' : ''}`),
  }));
  return { review: r, run };
}

try {
  // The release cannot make Armbian the default (no settings list, as edk2 0.6.1's asset): only the card.
  let app = await electron.launch({ args: ['.'], env: base });
  let page = await app.firstWindow();
  const a = await toRestore(page, 'en');
  console.log(JSON.stringify(a, null, 2));
  expect(/SD card/.test(a.task.armbian) && !a.task.factory, 'the ROCK 4D has the Armbian task, onto an SD card, and no factory image');
  expect(!a.emmc && a.card === true && /An SD card in this computer/.test(a.cardText), 'Armbian goes onto an SD card only');
  expect(a.keep?.disabled === true && /cannot start Armbian by default/.test(a.keepText) && a.only === true, 'keeping the firmware is greyed out without the setting; only the card is chosen');
  expect(a.windows === null, 'no Windows warning while only the card is chosen');
  expect(/Only the Armbian card/.test(a.onlyText) && /does not run while the firmware is on the SPI NOR flash/.test(a.onlyText), 'the card-only choice says how the board starts it');
  const ra = await review(page, false);
  console.log(JSON.stringify(ra, null, 2));
  expect(!ra.review.maskrom && /Erase and write/.test(ra.review.go), 'only the card: no MaskROM, the card is erased and written');
  expect(ra.review.rows.some((r) => /Armbian \(U-Boot\)/.test(r)), 'the review says to start it from the boot menu');
  await app.close();

  // A release that can: the firmware kept is the default; a release's SPL stops the job first.
  const keepEnv = { ...base, WOA_IMAGER_FAKE_SETTINGS: settings };
  app = await electron.launch({ args: ['.'], env: { ...keepEnv, WOA_IMAGER_TEST_WORKER: 'fake-rock4d-worker.js' } });
  page = await app.firstWindow();
  const b = await toRestore(page, 'en');
  expect(b.keep?.checked === true && b.keep.disabled === false && /starts Armbian from the card at every boot/.test(b.keepText), 'keeping the firmware is offered and chosen');
  expect(/If Windows is on the NVMe drive/.test(b.windows ?? '') && /Boot Settings/.test(b.windows), 'keeping the firmware warns that Windows no longer starts by default');
  const rb = await review(page, true);
  console.log(JSON.stringify(rb, null, 2));
  expect(rb.review.rows.some((r) => /How Armbian starts/.test(r) && /If Windows is on the NVMe drive/.test(r)), 'and the review repeats it');
  expect(rb.review.maskrom && /Connect and write/.test(rb.review.go), 'the review shows the MaskROM steps');
  expect(rb.review.rows.some((r) => /Starts by default/.test(r) && /SPI NOR/.test(r)) && rb.review.rows.some((r) => /Checked first/.test(r) && /read over MaskROM/.test(r)),
    'the review names the default system and the check');
  expect(/default system/.test(rb.review.ask), 'the confirmation says the board gets Armbian as its default');
  expect(rb.run.titles.some((x) => /cannot start Armbian from the SD card/.test(x)), `a release's SPL stops the job (${rb.run.titles.join(' | ')})`);
  expect(!rb.run.progress.some((x) => /Download, SHA-256/.test(x) && /100%/.test(x)), 'the card was not written');
  await app.close();

  // The SPL with the one-shot, on a board whose settings area cannot be changed: stopped, in Chinese.
  app = await electron.launch({ args: ['.'], env: { ...keepEnv, WOA_IMAGER_TEST_WORKER: 'fake-rock4d-worker.js?spl=once' } });
  page = await app.firstWindow();
  const c = await toRestore(page, 'zh-CN');
  expect(/保留 UEFI 固件/.test(c.keepText) && /只写 Armbian 卡/.test(c.onlyText), 'the choices in Chinese');
  const rc = await review(page, true);
  console.log(JSON.stringify(rc.run, null, 2));
  expect(rc.run.titles.some((x) => /无法在 UEFI 设置里把 Armbian 设为默认系统/.test(x)), `a board that cannot take the default stops the job (${rc.run.titles.join(' | ')})`);
  expect(!rc.run.progress.some((x) => /下载、SHA-256/.test(x) && /100%/.test(x)), 'and the card was not written');
  await app.close();

  // The SPL with the one-shot and a real board's settings: Armbian becomes the default, then the card is written
  // (which fails here: the image is made up).
  app = await electron.launch({ args: ['.'], env: { ...keepEnv, WOA_IMAGER_TEST_WORKER: 'fake-rock4d-worker.js?spl=once&nv=real' } });
  page = await app.firstWindow();
  await toRestore(page, 'en');
  const rd = await review(page, true);
  console.log(JSON.stringify(rd.run, null, 2));
  expect(rd.run.progress.some((x) => /Armbian is its default system/.test(x)), 'the board is checked and Armbian is set as its default');
  expect(!rd.run.titles.some((x) => /cannot start Armbian|could not be made the default/.test(x)), 'and the job goes on to the card');
  await app.close();

  // Simple mode: the task is there on the ROCK 4D, with the same choice.
  app = await electron.launch({ args: ['.'], env: { ...keepEnv, WOA_IMAGER_UI_MODE: 'simple' } });
  page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
  await page.reload();
  await page.waitForSelector('#s-board-rock4d');
  await page.click('#s-board-rock4d');
  await next(page);
  await page.waitForSelector('#s-task-armbian');
  const s = {
    enabled: await page.evaluate(() => document.getElementById('s-task-armbian')?.disabled === false),
    desc: await text(page, '#s-task-armbian'),
  };
  await page.click('label[for="s-task-armbian"]');
  await page.waitForSelector('#armbian-boot-keep');
  s.keep = await page.evaluate(() => document.getElementById('armbian-boot-keep')?.checked ?? null);
  console.log(JSON.stringify(s, null, 2));
  expect(s.enabled && /SD card/.test(s.desc) && s.keep === true, 'Simple mode offers Armbian on an SD card, the firmware kept');
  await app.close();
} finally {
  rmSync('build/renderer/fake-rock4d-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`FAIL:\n${failures.join('\n')}`); process.exit(1); }
console.log('PASS: the ROCK 4D\'s Armbian task writes an SD card, and with the firmware kept checks and sets the board first');
