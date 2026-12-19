// The TaishanPi 4M (RK3588) in the real app without an edk2-rk3588 release
// with its image (the made-up releases have none for it, as GitHub had none
// before v1.1-tspi4m.1). Advanced mode lists the board with its chip and MaskROM
// button; offers Windows behind the firmware but keeps it off with the
// reason, the firmware's two writes (whose review says no release was
// found), and Armbian onto the eMMC only; no USB stick, upgrade, settings or
// factory task, and not the TaishanPi 1M's screen limit. Simple mode has the
// same tasks, Windows off with the same reason; its Get ready step shows the
// 4M's own MaskROM steps (OTG, MSK, RST) and the live line for 2207:350b.
//   node scripts/electron-tspi4m-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'tspi4m-'));
const base = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  XDG_CONFIG_HOME: join(tmp, 'config') };
delete base.ELECTRON_RUN_AS_NODE;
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
  expect(/JLCLab \(LCKFB\) TaishanPi 4M/.test(boardText) && /RK3588/.test(boardText) && /edk2-rk3588/.test(boardText) && /MSK/.test(boardText) && /not started/.test(boardText),
    `the board is listed with its chip, firmware, MaskROM button and Windows untried (${boardText})`);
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
  expect(/edk2-rk3588/.test(tasks.note ?? '') && /Onto the eMMC, replacing everything/.test(tasks.armbian ?? ''), 'the eMMC holds UEFI or Armbian; Armbian onto the eMMC');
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
