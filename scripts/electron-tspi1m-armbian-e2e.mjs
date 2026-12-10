// The TaishanPi 1M (RK3566) in the real app: Armbian over its whole eMMC is its
// only task. Advanced mode offers the board with the Armbian task alone (no
// Windows, firmware, UEFI settings or factory image), onto the eMMC only, and
// the review shows its own MaskROM steps (the GND and MSK pads). Simple mode
// has its card with Armbian only. Then the whole-image job runs through the
// WASM rkdeveloptool against a pretend RK3566 (test/electron/fake-tspi1m-worker.ts,
// USB ID 2207:350a) with the rk356x loader: the image lands at sector 0 and
// the factory GPT's backup in the last 33 sectors is cleared.
//   node scripts/electron-tspi1m-armbian-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

await build({ entryPoints: ['test/electron/fake-tspi1m-worker.ts'], bundle: true, format: 'esm', platform: 'browser',
  target: 'chrome130', outfile: 'build/renderer/fake-tspi1m-worker.js', logLevel: 'warning' });
const tmp = mkdtempSync(join(tmpdir(), 'tspi1m-'));
// A stand-in for Armbian's MBR image: 2 MiB, a partition table signature, a pattern.
const image = new Uint8Array(2 << 20).map((_, i) => (i * 7 + 3) & 0xff);
image[510] = 0x55; image[511] = 0xaa;
const imagePath = join(tmp, 'armbian.img');
writeFileSync(imagePath, image);
const base = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  WOA_IMAGER_TEST_SERVE: imagePath, XDG_CONFIG_HOME: join(tmp, 'config') };
delete base.ELECTRON_RUN_AS_NODE;
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log(`ok: ${what}`); };
const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const has = (page, sel) => page.evaluate((s) => document.querySelector(s) !== null, sel);
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.closest('.pf-v6-c-radio')?.textContent ?? document.querySelector(s)?.textContent ?? null, sel);

try {
  // Advanced mode: the board, its one task, the eMMC, the review.
  let app = await electron.launch({ args: ['.'], env: base });
  let page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
  await page.reload();
  await page.waitForSelector('#board-tspi1m');
  const boardText = await text(page, '#board-tspi1m');
  expect(/JLCLab \(LCKFB\) TaishanPi 1M/.test(boardText) && /RK3566/.test(boardText) && /GND and MSK/.test(boardText), `the board is listed with its chip and MaskROM pads (${boardText})`);
  await page.click('label[for="board-tspi1m"]');
  await next(page);
  await page.waitForSelector('#task-armbian');
  const tasks = {
    windows: await has(page, '#task-windows'), stick: await has(page, '#task-stick'), uefi: await has(page, '#task-uefi'),
    upgrade: await has(page, '#task-upgrade'), settings: await has(page, '#task-settings'), factory: await has(page, '#task-factory'),
    note: await text(page, '#task-linux-only'), armbian: await text(page, '#task-armbian'),
  };
  console.log(JSON.stringify(tasks, null, 2));
  expect(!tasks.windows && !tasks.stick && !tasks.uefi && !tasks.upgrade && !tasks.settings && !tasks.factory, 'no Windows, firmware, settings or factory task');
  expect(/no UEFI firmware and no Windows/.test(tasks.note ?? '') && /Onto the eMMC, replacing everything/.test(tasks.armbian ?? ''), 'the page says why, and the Armbian task goes onto the eMMC');
  await page.click('label[for="task-armbian"]');
  await next(page);
  await page.waitForSelector('#armbian-offers');
  await page.waitForSelector('dl[aria-label]');
  const restore = {
    emmc: await page.evaluate(() => document.getElementById('restore-to-emmc')?.checked ?? null),
    emmcText: await text(page, '#restore-to-emmc'),
    drive: await has(page, '#restore-to-drive'),
    keep: await has(page, '#armbian-boot-keep'),
  };
  console.log(JSON.stringify(restore, null, 2));
  expect(restore.emmc === true && /factory system too/.test(restore.emmcText ?? '') && !restore.drive && !restore.keep, 'Armbian goes onto the eMMC only, whole, with nothing to keep');
  await next(page);
  await page.waitForSelector('#review-erase');
  const review = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('.pf-v6-c-description-list__group')].map((g) => g.textContent),
    steps: [...document.querySelectorAll('.pf-v6-c-card ol li')].map((li) => li.textContent),
    live: document.getElementById('maskrom-live')?.textContent ?? null,
  }));
  console.log(JSON.stringify(review, null, 2));
  expect(review.rows.some((r) => /last 33 sectors of the eMMC are zeroed/.test(r)), 'the review says the old backup partition table is cleared');
  expect(review.rows.some((r) => /the factory system or an earlier Armbian/.test(r)), 'the review says the factory system is erased');
  expect(review.steps.some((s) => /GND and MSK/.test(s)) && review.steps.some((s) => /USB-C/.test(s)), 'the review shows the board\'s own MaskROM steps');
  expect(/No board in MaskROM mode yet/.test(review.live ?? ''), 'the live MaskROM line is there');
  await app.close();

  // Simple mode: the board's card, with Armbian only.
  app = await electron.launch({ args: ['.'], env: { ...base, WOA_IMAGER_UI_MODE: 'simple' } });
  page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'zh-CN'); });
  await page.reload();
  await page.waitForSelector('#s-board-tspi1m');
  await page.click('#s-board-tspi1m');
  await next(page);
  await page.waitForSelector('#s-task-armbian');
  const simple = {
    armbian: await page.evaluate(() => document.getElementById('s-task-armbian')?.disabled === false),
    desc: await text(page, '#s-task-armbian'),
    windows: await has(page, '#s-task-windows'), upgrade: await has(page, '#s-task-upgrade'),
  };
  console.log(JSON.stringify(simple, null, 2));
  expect(simple.armbian && /出厂系统/.test(simple.desc ?? '') && !simple.windows && !simple.upgrade, 'Simple mode offers Armbian only, in Chinese');
  await app.close();

  // The job: the whole image over MaskROM to a pretend RK3566 with the rk356x loader.
  app = await electron.launch({ args: ['.'], env: base });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const res = await page.evaluate(async ({ image }) => {
    const loader = await window.imager.getLoader('rk356x_spl_loader.bin');
    if ('error' in loader) return { loaderError: loader.error };
    const w = new Worker('fake-tspi1m-worker.js', { type: 'module' });
    const o = location.origin;
    let planned = null;
    let backup = null;
    const log = [];
    const result = await new Promise((resolve) => {
      w.onerror = (e) => resolve({ workerError: String(e.message ?? e.type) });
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'log') log.push(m.line);
        if (m.type === 'pre-backup') { backup = m.files.map((f) => `${f.name}:${f.data.length}`); w.postMessage({ type: 'woa-backup-saved', path: 'e2e' }); }
        if (m.type === 'planned') { planned = m.summary; w.postMessage({ type: 'woa-confirm', ok: true }); }
        if (m.type === 'result') resolve(m.result);
      };
      w.postMessage({ type: 'woa-start', moduleUrl: `${o}/wasm/rkdeveloptool.js`, wasmUrl: `${o}/wasm/rkdeveloptool.wasm`, loaderUrl: loader.url,
        reconnectTimeout: 8000, job: { kind: 'whole', boardId: 'tspi1m', image: { url: `${o}/file/test`, size: image.length }, label: 'Armbian', resetAfter: true } });
    });
    const dump = await new Promise((resolve) => {
      w.onmessage = (e) => { if (e.data.type === 'dump') resolve(e.data); };
      w.postMessage({ type: 'dump', image });
    });
    return { result, planned, backup, dump, log: log.filter((l) => /rkdeveloptool|loader/i.test(l)) };
  }, { image: Array.from(image) });
  console.log(JSON.stringify(res, null, 2));
  expect(res.result?.ok === true, 'the whole-image job ends well');
  expect(res.planned?.kind === 'whole' && res.planned.capacity === 30535680 * 512 && res.planned.clearsBackupGpt === true, 'planned on the size the board reports, clearing the old backup GPT');
  expect(res.dump?.loaderBytes > 0 && res.dump.resets === 1, 'the rk356x loader was sent and the board reset at the end');
  expect(res.dump?.imageWritten && res.dump.tailZeroed && res.dump.beforeTail, 'the image is at sector 0 and only the last 33 sectors are zeroed');
  expect(Array.isArray(res.backup) && res.backup.includes('gpt-sectors-0-33.bin:17408'), 'the factory partition table is kept on the computer first');
  await app.close();
} finally {
  rmSync('build/renderer/fake-tspi1m-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`FAIL:\n${failures.join('\n')}`); process.exit(1); }
console.log('PASS: the TaishanPi 1M has Armbian on its eMMC only, and the whole image goes to a pretend RK3566 with the rk356x loader');
