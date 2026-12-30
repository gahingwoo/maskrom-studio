// The group "More boards" in the real app: not there while the switch is
// closed; open, a board of it has the firmware writes and nothing else; the
// firmware goes onto a pretend SD card byte for byte, and another board's
// image is refused with the card left alone.
//   node scripts/electron-more-boards-e2e.mjs
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'more-boards-'));
await build({ entryPoints: ['test/rk3588-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { rk3588Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
const image = Buffer.from(rk3588Image({ seed: 5, device: 'orangepi-5' })), right = join(tmp, 'right.img'), wrong = join(tmp, 'wrong.img'), card = join(tmp, 'card.img');
writeFileSync(right, image);
writeFileSync(wrong, rk3588Image({ seed: 5, device: 'orangepi-5plus' }));
const drives = [{ device: '/dev/sdy', description: 'Pretend Card Reader', size: 32e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null }];
const base = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_FAKE_DRIVES: JSON.stringify(drives),
  WOA_IMAGER_TEST_CARD: card, XDG_CONFIG_HOME: join(tmp, 'config') };
delete base.ELECTRON_RUN_AS_NODE;
const OPEN = { WOA_IMAGER_FAKE_FEATURES: JSON.stringify({ features: [{ feature: 'more-boards', boards: 'all', on: true }] }) };
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log(`ok: ${what}`); };
const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const open = async (env) => {
  const app = await electron.launch({ args: ['.'], env: { ...base, ...env } });
  const page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); localStorage.removeItem('more-boards'); });
  await page.reload();
  return { app, page };
};
/** The Orange Pi 5, its firmware onto the card; what the run ended with. */
const write = async (page, mode) => {
  const s = mode === 'simple' ? 's-' : '';
  await page.click('#more-boards');
  await page.click('label[for="board-orangepi-5"]');
  await next(page);
  await page.click(`label[for="${s}task-uefi-sd"]`);
  const tasks = await page.evaluate(() => [...document.querySelectorAll('main input[type=radio]')].map((x) => x.id));
  await next(page);
  await page.click('label[for="stick-/dev/sdy"]');
  if (mode === 'simple') await next(page);
  await page.click(`label[for="${mode === 'simple' ? 's-understand' : 'review-understood'}"]`);
  await next(page);
  await page.waitForSelector('.job-steps', { timeout: 30000 });
  await page.waitForFunction(() => !!document.querySelector('.pf-v6-c-alert.pf-m-success, .pf-v6-c-alert.pf-m-danger'), null, { timeout: 60000 });
  return { tasks, end: await page.evaluate(() => document.querySelector('main')?.innerText ?? document.body.innerText) };
};

try {
  let { app, page } = await open({ WOA_IMAGER_UI_MODE: 'advanced' });
  await page.waitForSelector('#board-tspi3m');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.querySelector('#more-boards') === null), 'closed: the group is not there');
  const refused = await page.evaluate(() => window.imager.writeDrive({ kind: 'uefi-sd', board: 'orangepi-5', device: '/dev/sdy', drive: null }));
  expect(refused.ok === false && !existsSync(card), `closed: the main process writes nothing either (${refused.reason})`);
  await app.close();

  for (const mode of ['simple', 'advanced']) {
    ({ app, page } = await open({ ...OPEN, WOA_IMAGER_UI_MODE: mode, WOA_IMAGER_TEST_FIRMWARE: right }));
    await page.waitForSelector('#more-boards');
    const r = await write(page, mode);
    expect(r.tasks.join() === (mode === 'simple' ? 's-task-uefi-sd' : 'task-uefi-sd'), `${mode}: the Orange Pi 5 has the SD card and nothing else (${r.tasks})`);
    expect(existsSync(card) && readFileSync(card).equals(image), `${mode}: the card holds the image`);
    expect(/only while there is no boot loader/.test(r.end), `${mode}: the last page says when the board starts the card`);
    rmSync(card, { force: true });
    await app.close();
  }

  ({ app, page } = await open({ ...OPEN, WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_TEST_FIRMWARE: wrong }));
  await page.waitForSelector('#more-boards');
  const w = await write(page, 'simple');
  expect(/built for "orangepi-5plus", not for "orangepi-5"/.test(w.end) && !existsSync(card), 'another board\'s image is refused, and nothing is written');
  await app.close();
} catch (e) {
  failures.push(String(e?.stack ?? e));
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`FAILED:\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log('More boards e2e: all checks passed');
