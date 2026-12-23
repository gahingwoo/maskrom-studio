// The TaishanPi 4M (RK3588) in the real app without an edk2-rk3588 release
// with its image (the made-up releases have none for it, as GitHub had none
// before v1.1-tspi4m.1). Advanced mode lists the board with its chip and MaskROM
// button; offers Windows behind the firmware but keeps it off with the
// reason, the firmware's two writes (whose review says no release was
// found), Armbian onto the eMMC or a card, and the factory system on an SD
// card from a made-up update.img, up to the last click (two pretend drives, the
// small one off); no USB stick, upgrade, settings or factory restore, and not the TaishanPi 1M's screen limit. Simple mode has the
// same tasks, Windows off with the same reason; its Get ready step shows the
// 4M's own MaskROM steps (OTG, MSK, RST) and the live line for 2207:350b.
//   node scripts/electron-tspi4m-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'tspi4m-'));
const base = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  XDG_CONFIG_HOME: join(tmp, 'config') };
delete base.ELECTRON_RUN_AS_NODE;
// A made-up RK3588 package (test/update-fixture.ts).
await build({ entryPoints: ['test/update-fixture.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { synthUpdateImg } = await import(join(tmp, 'fixture.mjs'));
const PARAMETER = 'TYPE: GPT\nCMDLINE: mtdparts=:0x00002000@0x00004000(uboot),0x00000800@0x00006000(misc),0x00020000@0x00006800(boot),-@0x00026800(userdata:grow)\n';
const packages = { good: join(tmp, 'update.img'), other: join(tmp, 'other.img') };
writeFileSync(packages.other, synthUpdateImg({ parameter: PARAMETER }));
const drive = (device, description, size) => ({ device, description, size, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null });
// A 1 GiB boot partition: the 1 GB card is large enough for the page's list, but not for the package.
const BIG_BOOT = 'TYPE: GPT\nCMDLINE: mtdparts=:0x00002000@0x00004000(uboot),0x00000800@0x00006000(misc),0x00200000@0x00006800(boot),-@0x00206800(userdata:grow)\n';
writeFileSync(packages.good, synthUpdateImg({ chip: 0x33353838, loaderChip: 0x33353838, parameter: BIG_BOOT }));
const DRIVES = JSON.stringify([drive('/dev/pretend-small', 'Small Card', 1e9), drive('/dev/pretend-card', 'Pretend Card', 32e9)]);
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log(`ok: ${what}`); };
const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const has = (page, sel) => page.evaluate((s) => document.querySelector(s) !== null, sel);
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.closest('.pf-v6-c-radio')?.textContent ?? document.querySelector(s)?.textContent ?? null, sel);
const on = (page, sel) => page.evaluate((s) => document.querySelector(s)?.disabled === false, sel);

try {
  let app = await electron.launch({ args: ['.'], env: base });
  let page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
  await page.reload();
  await page.waitForSelector('#board-tspi4m');
  const boardText = await text(page, '#board-tspi4m');
  expect(/JLCLab \(LCKFB\) TaishanPi 4M/.test(boardText) && /RK3588/.test(boardText) && /edk2-rk3588/.test(boardText) && /MSK/.test(boardText) && !/not started/.test(boardText),
    `the board is listed with its chip, firmware and MaskROM button (${boardText})`);
  await page.click('label[for="board-tspi4m"]');
  await next(page);
  await page.waitForSelector('#task-armbian');
  const tasks = {
    windows: await has(page, '#task-windows'), windowsOn: await on(page, '#task-windows'), windowsText: await text(page, '#task-windows'),
    stick: await has(page, '#task-stick'), upgrade: await has(page, '#task-upgrade'), settings: await has(page, '#task-settings'), factory: await has(page, '#task-factory'),
    uefi: await on(page, '#task-uefi'), keep: await on(page, '#task-uefi-keep'), keepText: await text(page, '#task-uefi-keep'),
    limit: await has(page, '#fw-other-limit'), note: await text(page, '#task-other-uefi'), armbian: await text(page, '#task-armbian'),
  };
  console.log(JSON.stringify(tasks, null, 2));
  expect(tasks.windows && !tasks.windowsOn && /no edk2-rk3588 release has the JLCLab \(LCKFB\) TaishanPi 4M firmware/.test(tasks.windowsText ?? ''),
    'Windows is offered but off until edk2-rk3588 has a release, and says so');
  expect(!tasks.stick && !tasks.upgrade && !tasks.settings && !tasks.factory, 'no USB stick, upgrade, settings or factory task');
  expect(tasks.uefi && tasks.keep && /keep the partition table/.test(tasks.keepText ?? ''),
    'the two UEFI firmware writes are offered');
  expect(!tasks.limit, 'the TaishanPi 1M\'s screen limit is not said here');
  expect(/edk2-rk3588/.test(tasks.note ?? '') && /Onto the eMMC \(replacing everything\), an SD card/.test(tasks.armbian ?? ''), 'the eMMC holds UEFI or Armbian; Armbian onto the eMMC or a card');
  // The firmware review: no release, so it cannot go on.
  await page.click('label[for="task-uefi-keep"]');
  await next(page);
  await page.waitForSelector('#review-erase');
  const fwReview = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('.pf-v6-c-description-list__group')].map((g) => g.textContent),
    page: document.body.textContent,
    steps: [...document.querySelectorAll('.pf-v6-c-card ol li')].map((li) => li.textContent),
  }));
  console.log(JSON.stringify({ rows: fwReview.rows, steps: fwReview.steps }, null, 2));
  expect(/No edk2-rk3588 release with this board's firmware was found/.test(fwReview.page), 'the review says no edk2-rk3588 release was found');
  expect(fwReview.rows.some((r) => /from sector 34 to the end of the image/.test(r)), 'the review says "keep the partition table" writes from sector 34');
  expect(fwReview.steps.some((s) => /OTG/.test(s)) && fwReview.steps.some((s) => /MSK/.test(s) && /RST/.test(s)), 'the review shows the 4M\'s MaskROM steps');
  await app.close();

  // Simple mode: the same tasks; Windows off with the same reason.
  app = await electron.launch({ args: ['.'], env: { ...base, WOA_IMAGER_UI_MODE: 'simple' } });
  page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
  await page.reload();
  await page.waitForSelector('#s-board-tspi4m');
  await page.click('#s-board-tspi4m');
  await next(page);
  await page.waitForSelector('#s-task-armbian');
  const simple = {
    windows: await has(page, '#s-task-windows'), windowsOn: await on(page, '#s-task-windows'), why: await text(page, '#s-windows-nofw'),
    armbian: await on(page, '#s-task-armbian'), whole: await has(page, '#s-task-uefi'), parts: await has(page, '#s-task-uefi-keep'), upgrade: await has(page, '#s-task-upgrade'),
  };
  console.log(JSON.stringify(simple, null, 2));
  expect(simple.windows && !simple.windowsOn && /edk2-rk3588/.test(simple.why ?? ''), 'Simple mode lists Windows, off, with the reason');
  expect(simple.armbian && simple.whole && simple.parts && !simple.upgrade, 'Simple mode offers Armbian and the firmware\'s two writes');
  await app.close();

  // The factory system on an SD card: a package for another chip is refused, the right one goes on, in both modes.
  const primary = '.pf-v6-c-wizard__footer button.pf-m-primary';
  app = await electron.launch({ args: ['.'], env: { ...base, WOA_IMAGER_TEST_FACTORY: packages.other, WOA_IMAGER_FAKE_DRIVES: DRIVES } });
  page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
  await page.reload();
  await page.waitForSelector('#board-tspi4m');
  await page.click('label[for="board-tspi4m"]');
  await next(page);
  await page.waitForSelector('#task-factory-card');
  await page.click('label[for="task-factory-card"]');
  await next(page);
  await page.waitForSelector('#factory-card-boot');
  expect(/only when the eMMC holds no boot loader/.test(await text(page, '#factory-card-boot') ?? ''), 'the page says when the board starts the card');
  await page.click('button:has-text("Choose update.img")');
  await page.waitForFunction(() => /for RK3576, not RK3588/.test(document.body.textContent));
  expect(!(await on(page, primary)), 'a package for another chip does not go on');
  await app.close();
  for (const ui of ['advanced', 'simple']) {
    const s = ui === 'simple' ? 's-' : '';
    app = await electron.launch({ args: ['.'], env: { ...base, WOA_IMAGER_UI_MODE: ui, WOA_IMAGER_TEST_FACTORY: packages.good, WOA_IMAGER_FAKE_DRIVES: DRIVES } });
    page = await app.firstWindow();
    await page.evaluate(() => { localStorage.setItem('lang', 'zh-CN'); });
    await page.reload();
    await page.waitForSelector(`#${s}board-tspi4m`);
    await page.click(ui === 'simple' ? '#s-board-tspi4m' : 'label[for="board-tspi4m"]');
    await next(page);
    await page.waitForSelector(`#${s}task-factory-card`);
    await page.click(`label[for="${s}task-factory-card"]`);
    if (ui === 'advanced') await next(page);
    await page.click('button:has-text("选择 update.img")');
    await page.waitForFunction(() => /至少 /.test(document.body.textContent));
    await next(page);
    if (ui === 'simple') await page.waitForSelector('#s-ready-drives');
    await page.waitForSelector('[id="stick-/dev/pretend-card"]');
    expect(!(await on(page, '[id="stick-/dev/pretend-small"]')), `${ui}: a card that is too small cannot be chosen`);
    expect(!(await on(page, primary)), `${ui}: nothing starts before a card is chosen and the box ticked`);
    await page.click('label[for="stick-/dev/pretend-card"]');
    if (ui === 'simple') await next(page);
    await page.click(`label[for="${ui === 'simple' ? 's-understand' : 'review-understood'}"]`);
    expect(await on(page, primary), `${ui}: the write can start`);
    await app.close();
  }
} catch (e) {
  failures.push(String(e?.stack ?? e));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) {
  console.error(`FAILED:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('TaishanPi 4M e2e: all checks passed');
