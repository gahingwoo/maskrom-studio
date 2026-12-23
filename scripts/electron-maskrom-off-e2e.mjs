// Most MaskROM writes are off on Windows (src/shared/maskrom-host.ts): the real app
// shown as a Windows, Linux and macOS computer, made-up releases and drives.
//   Windows, TaishanPi 3M: Windows onto the eMMC has the MaskROM steps and can
//   be started, in both modes. Every other MaskROM task here says that it is
//   off on the task step and on the review,
//   Start is greyed out, no live line and no worker, and the main process
//   gives out no loader; Armbian onto an SD card can still be started.
//   Windows with a catalog that opens one more job and closes one: the page
//   and the main process follow it, and the reason is shown as plain text.
//   Linux and macOS: the same reviews show the MaskROM steps and the live line.
// Only the platform name is changed; this is not a test on Windows.
//   npm run build && node scripts/electron-maskrom-off-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'maskrom-off-'));
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(join(tmp, 'fixture.mjs'));
const firmware = join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img');
writeFileSync(firmware, edk2Image({ version: '0.4.2' }));
const iso = join(tmp, 'Win11_23H2_ARM64.iso');
writeFileSync(iso, execFileSync('xz', ['-dc', 'test/fixtures/udf-small.iso.xz']));
const drives = [{ device: '/dev/sdy', description: 'SD card reader', size: 32e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null }];
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const EN = 'On Windows this is not available for the JLCLab (LCKFB) TaishanPi 3M yet. Use Linux or macOS.';
const ZH = '在 Windows 上，JLCLab (LCKFB) 泰山派 3M (TaishanPi 3M) 暂时不能使用这项功能，请用 Linux 或 macOS。';
const MAIN = 'This is not available over MaskROM on Windows for this board yet. Use Linux or macOS.';

async function session(platform, lang, mode, fn, more = {}) {
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: mode, WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
    WOA_IMAGER_FAKE_DRIVES: JSON.stringify(drives), WOA_IMAGER_TEST_FIRMWARE: firmware, WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_SHOW_PLATFORM: platform, XDG_CONFIG_HOME: join(tmp, `config-${platform}-${lang}-${mode}`), ...more };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], env });
  try {
    const page = await app.firstWindow();
    await page.addInitScript(() => { window.workers = 0; const W = window.Worker; window.Worker = class extends W { constructor(...a) { super(...a); window.workers++; } }; });
    await page.evaluate((l) => localStorage.setItem('lang', l), lang);
    await page.reload();
    await page.waitForSelector('h2');
    await fn(page);
  } finally { await app.close(); }
}
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';
const next = (page) => page.click(PRIMARY);
const body = (page) => page.evaluate(() => document.body.innerText);

/** From the start to the review of one Advanced mode task; what the review shows. */
async function review(page, task, card = false) {
  await page.reload();
  await page.waitForSelector('h2');
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.click(`label[for="task-${task}"]`);
  const onTask = await body(page);
  await next(page);
  if (task === 'windows') {
    await page.waitForSelector('.drop');
    await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /Choose a file|选择文件/.test(b.textContent))?.click(); });
    await page.waitForSelector('text=Windows 11 Pro');
    await next(page);
    await page.click('label[for="first-oobe"]');
    await next(page);
  }
  if (task === 'upgrade') { await page.waitForSelector('text=rk3576-lckfb-tspi-3m'); await next(page); }
  if (task === 'armbian') {
    await page.waitForSelector('#armbian-offers');
    if (card) await page.click('label[for="restore-to-drive"]');
    await page.waitForFunction((s) => !document.querySelector(s)?.disabled, PRIMARY);
    await next(page);
  }
  if (card) { await page.click('label[for="stick-/dev/sdy"]'); }
  // The review's own alert; "settings" erases nothing and has no box.
  await page.waitForSelector('#review-erase');
  if (await page.$('#review-understood')) await page.click('label[for="review-understood"]');
  await page.waitForTimeout(1200);
  return { onTask, text: await body(page), disabled: await page.isDisabled(PRIMARY), live: await page.locator('#maskrom-live').count() > 0, workers: await page.evaluate(() => window.workers) };
}

const TASKS = ['windows', 'uefi', 'uefi-keep', 'upgrade', 'settings', 'armbian'];
try {
  for (const [lang, words] of [['en', EN], ['zh-CN', ZH]]) {
    await session('win32', lang, 'advanced', async (page) => {
      const open = await review(page, 'windows');
      check(!open.onTask.includes(words) && !open.text.includes(words) && open.live && !open.disabled, `Windows, ${lang}, windows: the MaskROM steps with the live line, Start enabled`);
      await page.reload();
      await page.waitForSelector('h2');
      await page.click('label[for="board-tspi3m"]');
      await next(page);
      await page.click('label[for="task-windows"]');
      await page.click('label[for="method-host"]');
      check((await body(page)).includes(lang === 'en' ? 'Building Windows on this PC is not available for the eMMC' : '暂时不能在这台电脑上生成 Windows'), `Windows, ${lang}: built on this PC for the eMMC is off, and the page names the other way`);
      for (const task of TASKS.filter((x) => x !== 'windows')) {
        const r = await review(page, task);
        check(r.onTask.includes(words) && r.text.includes(words), `Windows, ${lang}, ${task}: said on the task step and on the review`);
        check(r.disabled && !r.live && r.workers === 0, `Windows, ${lang}, ${task}: Start greyed out, no live line, no worker`);
        check(!/zadig|winusb/i.test(r.text), `Windows, ${lang}, ${task}: nothing about WinUSB`);
      }
      const card = await review(page, 'armbian', true);
      check(!card.disabled && !card.text.includes(words), `Windows, ${lang}: Armbian onto an SD card can be started`);
      for (const [name, job] of [['rk356x_spl_loader.bin', { board: 'tspi1m', fn: 'windows-emmc' }], ['rk3576_spl_loader.bin', { board: 'cm5io', fn: 'windows-emmc' }],
        ['rk3576_spl_loader.bin', { board: 'tspi3m', fn: 'firmware' }], ['rk356x_spl_loader.bin', { board: 'tspi3m', fn: 'windows-emmc' }], ['rk3576_spl_loader.bin', undefined]]) {
        const loader = await page.evaluate(([n, j]) => window.imager.getLoader(n, j), [name, job]);
        check(loader.error === MAIN, `Windows, ${lang}: the main process gives out no loader for ${JSON.stringify(job)}`);
      }
    });
    await session('win32', lang, 'simple', async (page) => {
      await page.click('#s-board-tspi3m');
      await next(page);
      await page.click('label[for="s-task-windows"]');
      await page.click('#s-win');
      await page.waitForSelector('#s-win-ok');
      check(!(await body(page)).includes(words), `Windows, ${lang}, Simple mode: Windows onto the eMMC is offered`);
      await next(page);
      await page.waitForSelector('#maskrom-live');
      await next(page);
      await page.click('label[for="s-understand"]');
      check(!(await page.isDisabled(PRIMARY)) && !(await body(page)).includes(words), `Windows, ${lang}, Simple mode: and it can be started`);
      await page.reload();
      await page.waitForSelector('h2');
      await page.click('#s-board-tspi3m');
      await next(page);
      await page.click('label[for="s-task-upgrade"]');
      await page.waitForFunction((s) => !document.querySelector(s)?.disabled, PRIMARY);
      check((await body(page)).includes(words), `Windows, ${lang}, Simple mode: said on the first task page`);
      await next(page);
      const ready = await body(page);
      check(ready.includes(words) && await page.locator('#maskrom-live').count() === 0 && !/zadig/i.test(ready), `Windows, ${lang}, Simple mode: Get ready says so, no live line`);
      if (process.env.SHOT && lang === 'zh-CN') await page.screenshot({ path: process.env.SHOT });
      await next(page);
      if (await page.$('#s-understand')) await page.click('label[for="s-understand"]');
      check(await page.isDisabled(PRIMARY) && (await body(page)).includes(words), `Windows, ${lang}, Simple mode: Start greyed out`);
    });
  }
  const gate = { open: { firmware: ['tspi3m', 'tspi99'], erase: ['tspi3m'] }, closed: [{ function: 'windows-emmc', board: 'tspi3m', reason: { en: 'It stops <b>early</b>.', 'zh-CN': '写入<b>提前</b>停止。' } }] };
  for (const [lang, words, reason] of [['en', 'On Windows this is switched off for the JLCLab (LCKFB) TaishanPi 3M for now.', 'It stops <b>early</b>.'], ['zh-CN', 'JLCLab (LCKFB) 泰山派 3M (TaishanPi 3M) 的这项功能暂时停用', '写入<b>提前</b>停止。']]) {
    await session('win32', lang, 'advanced', async (page) => {
      const w = await review(page, 'windows');
      check([w.onTask, w.text].every((x) => x.includes(words) && x.includes(reason)) && w.disabled && !w.live, `the catalog closes Windows onto the eMMC, ${lang}: said with the reason, as plain text, and Start is off`);
      const loader = await page.evaluate(() => window.imager.getLoader('rk3576_spl_loader.bin', { board: 'tspi3m', fn: 'windows-emmc' }));
      check(loader.error === MAIN, `${lang}: and the main process gives out no loader for it`);
      const f = await review(page, 'uefi');
      check(!f.disabled && f.live, `the catalog opens the firmware, ${lang}: Start enabled`);
      const k = await review(page, 'uefi-keep');
      check(k.disabled && !k.text.includes(words), `${lang}: the rest stays as built in`);
    }, { WOA_IMAGER_FAKE_GATE: JSON.stringify(gate) });
  }
  for (const platform of ['linux', 'darwin']) {
    await session(platform, 'en', 'advanced', async (page) => {
      for (const task of TASKS) {
        const r = await review(page, task);
        check(!r.onTask.includes(EN) && !r.text.includes(EN) && r.live && !r.disabled, `${platform}, ${task}: the MaskROM steps with the live line, Start enabled`);
      }
    });
  }
} catch (e) {
  console.log(`FAIL: ${e.message}`);
  failures++;
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
