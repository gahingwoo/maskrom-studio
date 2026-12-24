// The TaishanPi 1M (RK3566) in the real app: Armbian over its whole eMMC, or
// the UEFI firmware of quartz64_uefi. Advanced mode offers the board with
// those tasks and Windows behind the firmware (no USB stick, UEFI settings, upgrade or factory image), Armbian
// onto the eMMC only, the firmware's known limit, and the review shows its
// own MaskROM steps (the GND and MSK pads). Simple mode has its card with
// the same tasks: Windows, Armbian and the firmware's two writes. Then the jobs run through the WASM rkdeveloptool against a
// pretend RK3566 (test/electron/fake-tspi1m-worker.ts, USB ID 2207:350a) with
// the rk356x loader: Armbian's whole image lands at sector 0 and the factory
// GPT's backup in the last 33 sectors is cleared; "keep the partitions" is
// refused on the factory eMMC; the whole UEFI image lands at sector 0; and
// "keep the partitions" over an older firmware writes its two partitions
// around the saved settings, keeping the table, the settings and the system.
//   node scripts/electron-tspi1m-armbian-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

await build({ entryPoints: ['test/electron/fake-tspi1m-worker.ts'], define: { VIA_ROCKUSB: String(process.env.VIA_ROCKUSB === '1') }, bundle: true, format: 'esm', platform: 'browser',
  target: 'chrome130', outfile: 'build/renderer/fake-tspi1m-worker.js', logLevel: 'warning' });
const tmp = mkdtempSync(join(tmpdir(), 'tspi1m-'));
// The made-up TaishanPi 1M UEFI image (test/rk356x-fixture.ts), served for the firmware runs.
await build({ entryPoints: ['test/rk356x-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { rk356xImage } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
const uefi = rk356xImage({ seed: 3 });
const uefiPath = join(tmp, 'uefi.img');
writeFileSync(uefiPath, uefi);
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
    keep: await has(page, '#task-uefi-keep'), uefiText: await text(page, '#task-uefi'), keepText: await text(page, '#task-uefi-keep'),
    limit: await text(page, '#fw-other-limit'),
    note: await text(page, '#task-other-uefi'), armbian: await text(page, '#task-armbian'),
  };
  console.log(JSON.stringify(tasks, null, 2));
  expect(tasks.windows && !tasks.stick && !tasks.upgrade && !tasks.settings && !tasks.factory, 'Windows, but no USB stick, upgrade, settings or factory task');
  expect(tasks.uefi && tasks.keep && /UEFI firmware, whole image/.test(tasks.uefiText ?? '') && /keep the partitions/.test(tasks.keepText ?? ''), 'the two UEFI firmware writes are offered');
  expect(/3\.1in DSI screen/.test(tasks.limit ?? ''), 'the firmware\'s known limit is said');
  expect(/Windows goes behind the UEFI firmware/.test(tasks.note ?? '') && /quartz64_uefi/.test(tasks.note ?? '') && /sector 64/.test(tasks.note ?? '') && /Onto the eMMC \(replacing everything\), an SD card/.test(tasks.armbian ?? ''),
    'the page says why the eMMC holds UEFI or Armbian, and the Armbian task goes onto the eMMC');
  // Windows: onto the eMMC only, behind the firmware (started on the board), staged over MaskROM.
  await page.click('label[for="task-windows"]');
  await page.waitForSelector('#dest-emmc');
  const win = {
    desc: await text(page, '#task-windows'), sd: await has(page, '#dest-sd'), nvme: await has(page, '#dest-nvme'),
    untried: await page.evaluate(() => [...document.querySelectorAll('.pf-v6-c-alert')].map((a) => a.textContent).join(' | ')),
  };
  console.log(JSON.stringify(win, null, 2));
  expect(/behind the quartz64_uefi firmware/.test(win.desc ?? '') && !win.sd && !win.nvme, 'Windows goes onto the eMMC only, behind the firmware');
  expect(!/not ready|has not started/.test(win.untried), 'the page no longer says Windows has not started on the 1M');
  // The firmware review: quartz64_uefi's release, the two partitions, the MaskROM steps with Reset to MaskROM.
  await page.click('label[for="task-uefi-keep"]');
  await next(page);
  await page.waitForSelector('#review-erase');
  const fwReview = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('.pf-v6-c-description-list__group')].map((g) => g.textContent),
    steps: [...document.querySelectorAll('.pf-v6-c-card ol li, .pf-v6-c-card p')].map((li) => li.textContent),
  }));
  console.log(JSON.stringify(fwReview, null, 2));
  expect(fwReview.rows.some((r) => /quartz64_uefi v2\.3-tspi1m\.1, TAISHANPI-1M_EFI\.img\.gz/.test(r)), 'the review names the quartz64_uefi release and file');
  expect(fwReview.rows.some((r) => /"loader" and "uboot" partitions \(sectors 64 to 30719\)/.test(r)), 'the review says which sectors "keep the partitions" writes');
  expect(fwReview.steps.some((x) => /Reset to MaskROM/.test(x)), 'the MaskROM steps mention Reset to MaskROM');
  await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
  await page.waitForSelector('#task-armbian');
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
  expect(restore.emmc === true && /the factory system or the UEFI firmware too/.test(restore.emmcText ?? '') && restore.drive && !restore.keep, 'Armbian goes onto the eMMC by default, whole, with nothing to keep, or onto a card');
  await next(page);
  await page.waitForSelector('#review-erase');
  // The live line shows up after its first look at the USB devices.
  await page.waitForSelector('#maskrom-live', { timeout: 10000 }).catch(() => {});
  const review = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('.pf-v6-c-description-list__group')].map((g) => g.textContent),
    steps: [...document.querySelectorAll('.pf-v6-c-card ol li')].map((li) => li.textContent),
    live: document.getElementById('maskrom-live')?.textContent ?? null,
  }));
  console.log(JSON.stringify(review, null, 2));
  expect(review.rows.some((r) => /last 33 sectors of the eMMC are zeroed/.test(r)), 'the review says the old backup partition table is cleared');
  expect(review.rows.some((r) => /the factory system, the UEFI firmware or an earlier Armbian/.test(r)), 'the review says the factory system or the firmware is erased');
  expect(review.steps.some((s) => /GND and MSK/.test(s)) && review.steps.some((s) => /USB-C/.test(s)), 'the review shows the board\'s own MaskROM steps');
  expect(/No board in flashing mode yet/.test(review.live ?? ''), 'the live MaskROM line is there');
  await app.close();

  // Simple mode: the board's card, with the same tasks as Advanced mode.
  app = await electron.launch({ args: ['.'], env: { ...base, WOA_IMAGER_UI_MODE: 'simple' } });
  page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'zh-CN'); });
  await page.reload();
  await page.waitForSelector('#s-board-tspi1m');
  await page.click('#s-board-tspi1m');
  await next(page);
  await page.waitForSelector('#s-task-armbian');
  const on = (sel) => page.evaluate((s) => document.querySelector(s)?.disabled === false, sel);
  const simple = {
    armbian: await on('#s-task-armbian'),
    desc: await text(page, '#s-task-armbian'),
    windows: await on('#s-task-windows'), windowsDesc: await text(page, '#s-task-windows'),
    whole: await on('#s-task-uefi'), parts: await on('#s-task-uefi-keep'), upgrade: await has(page, '#s-task-upgrade'),
  };
  console.log(JSON.stringify(simple, null, 2));
  expect(simple.armbian && /出厂系统/.test(simple.desc ?? ''), 'Simple mode offers Armbian, in Chinese');
  expect(simple.windows && /分两次写入.*UEFI 固件/.test(simple.windowsDesc ?? ''), 'Simple mode offers Windows, and says that the firmware goes first');
  expect(simple.whole && simple.parts && !simple.upgrade, 'Simple mode offers the firmware\'s two writes, as Advanced mode');
  await page.click('label[for="s-task-uefi"]');
  await page.waitForSelector('#s-fw-other');
  expect(/quartz64_uefi/.test(await page.evaluate(() => document.getElementById('s-fw-other')?.textContent ?? '')), 'the firmware write names the release');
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

  // The UEFI firmware jobs, each on a fresh pretend board, with the UEFI image served.
  app = await electron.launch({ args: ['.'], env: { ...base, WOA_IMAGER_TEST_SERVE: uefiPath } });
  page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  // 16 MiB is too much to pass into the page as an array: the page reads the served file itself.
  const fw = await page.evaluate(async () => {
    const loader = await window.imager.getLoader('rk356x_spl_loader.bin');
    if ('error' in loader) return { loaderError: loader.error };
    const o = location.origin;
    const image = new Uint8Array(await (await fetch(`${o}/file/test`)).arrayBuffer());
    const run = async (targetId, preset) => {
      const w = new Worker('fake-tspi1m-worker.js', { type: 'module' });
      if (preset) w.postMessage({ type: 'preset-uefi' });
      let planned = null;
      let backup = null;
      const result = await new Promise((resolve) => {
        w.onerror = (e) => resolve({ workerError: String(e.message ?? e.type) });
        w.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'pre-backup') { backup = m.files.map((f) => `${f.name}:${f.data.length}`); w.postMessage({ type: 'woa-backup-saved', path: 'e2e' }); }
          if (m.type === 'planned') { planned = m.summary; w.postMessage({ type: 'woa-confirm', ok: true }); }
          if (m.type === 'result') resolve(m.result);
        };
        w.postMessage({ type: 'woa-start', moduleUrl: `${o}/wasm/rkdeveloptool.js`, wasmUrl: `${o}/wasm/rkdeveloptool.wasm`, loaderUrl: loader.url,
          reconnectTimeout: 8000, job: { kind: 'firmware', boardId: 'tspi1m', targetId, image: { url: `${o}/file/test`, size: image.length }, spotCheck: true, resetAfter: true } });
      });
      const dump = await new Promise((resolve) => {
        w.onmessage = (e) => { if (e.data.type === 'dump-fw') resolve(e.data); };
        w.postMessage({ type: 'dump-fw', image });
      });
      w.terminate();
      return { result, planned, backup, dump };
    };
    return { refused: await run('uefi-keep', false), whole: await run('uefi', false), keep: await run('uefi-keep', true) };
  });
  console.log(JSON.stringify(fw, null, 2));
  expect(fw.refused?.result?.ok === false && /does not have this firmware's partitions/.test(fw.refused.result.reason ?? '') && fw.refused.planned === null,
    '"keep the partitions" is refused on the factory eMMC, before anything is written');
  expect(fw.whole?.result?.ok === true && fw.whole.dump.whole && fw.whole.dump.resets === 1 && fw.whole.dump.loaderBytes > 0,
    'the whole UEFI image lands at sector 0 through the rk356x loader');
  expect(fw.whole?.planned?.lba === 0 && fw.whole.planned.bytes === uefi.length && fw.whole.planned.settings?.kept === false, 'the whole image is planned from sector 0 with the settings reset');
  expect(fw.keep?.result?.ok === true && fw.keep.dump.firmware && fw.keep.dump.settingsKept && fw.keep.dump.systemKept,
    '"keep the partitions" writes the firmware and keeps the saved settings and the system');
  expect(fw.keep?.planned?.settings?.kept === true && fw.keep.planned.settings.first === 26368 && fw.keep.planned.settings.last === 26623 && fw.keep.planned.lba === 64,
    'the plan names the settings sectors it leaves alone');
  expect(Array.isArray(fw.keep?.backup) && fw.keep.backup.includes('nvdata-sector-26368-256.bin:131072'), 'the saved settings are copied to the computer first');
  await app.close();
} finally {
  rmSync('build/renderer/fake-tspi1m-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`FAIL:\n${failures.join('\n')}`); process.exit(1); }
console.log('PASS: the TaishanPi 1M has Armbian or the UEFI firmware on its eMMC, written to a pretend RK3566 with the rk356x loader');
