// The page when the release lists do not load, in the real app with a
// pretend GitHub: no network, the 403 of the rate limit, no answer, then
// GitHub back, and a start without network after that.
// "Keep the UEFI firmware" for Armbian must stay possible and chosen all the
// time: a list that is missing says nothing about the firmware.
//   npm run build && node scripts/electron-release-lists-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'lists-e2e-'));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const release = (repo, tag, files) => {
  const sums = Object.entries(files).map(([n, d]) => `${sha(d)}  ${n}`).join('\n');
  const at = `https://github.com/gahingwoo/${repo}/releases/download/${tag}`;
  const all = { ...files, 'SHA256SUMS.txt': sums };
  return { [`https://api.github.com/repos/gahingwoo/${repo}/releases?per_page=50`]: JSON.stringify([{ tag_name: tag, name: tag, draft: false, prerelease: false, html_url: null,
    assets: Object.entries(all).map(([name, d]) => ({ name, size: d.length, browser_download_url: `${at}/${name}` })) }]),
  ...Object.fromEntries(Object.entries(all).map(([n, d]) => [`${at}/${n}`, d])) };
};
// With the "Default Boot Entry: Armbian" setting, which keeping the firmware needs.
const features = JSON.parse(readFileSync('test/fixtures/edk2-features.json', 'utf8'));
features.boards.TaishanPi3M.settings = { schema: 1, options: JSON.parse(readFileSync('test/fixtures/edk2-boot-options.json', 'utf8')).options };
const pages = {
  ...release('edk2-rk3576', '0.6.2', { 'TaishanPi3M-emmc-edk2-0.6.2.img': 'a', 'CM5IO-emmc-edk2-0.6.2.img': 'b', 'ROCK4D-spi-edk2-0.6.2.img': 'c', 'FEATURES.json': JSON.stringify(features) }),
  ...release('woa-rockchip', '0.8.1', { 'woa-rockchip-winpe-0.8.1.img.xz': 'w' }),
};
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.closest('.pf-v6-c-radio')?.textContent ?? document.querySelector(s)?.textContent ?? null, sel);
const start = async (mode) => {
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: mode, WOA_IMAGER_FAKE_UPDATE: 'current', XDG_CONFIG_HOME: join(tmp, 'config') };
  delete env.ELECTRON_RUN_AS_NODE;
  // Nothing listens there: the app starts as on a computer without network.
  const app = await electron.launch({ args: ['.', '--proxy-server=127.0.0.1:9'], env });
  const page = await app.firstWindow();
  await page.evaluate(() => localStorage.setItem('lang', 'en'));
  await page.reload();
  return { app, page };
};
/** From here on GitHub is a pretend one: "limit", "slow" or "ok". */
const github = (app, how) => app.evaluate(({ session }, [state, files]) => {
  globalThis.fakeGithub = state;
  if (globalThis.fakeInstalled) return;
  globalThis.fakeInstalled = true;
  session.defaultSession.protocol.handle('https', (req) => {
    // Kept: a promise nobody holds is collected, and the request then fails at once instead of waiting.
    if (globalThis.fakeGithub === 'slow') return new Promise((r) => { (globalThis.fakeWaiting ??= []).push(r); });
    if (globalThis.fakeGithub === 'limit') return new Response('{}', { status: req.url.startsWith('https://api.github.com/') ? 403 : 502 });
    if (globalThis.fakeMore?.[req.url]) return new Response(globalThis.fakeMore[req.url]);
    return files[req.url] === undefined ? new Response('', { status: 404 }) : new Response(files[req.url]);
  });
}, [how, pages]);
const keep = (page) => page.evaluate(() => {
  const k = document.querySelector('#armbian-boot-keep'), r = document.querySelector('#armbian-boot-replace');
  return { on: !!k && !k.disabled, chosen: k?.checked === true, replace: r?.checked === true };
});
const kept = (x) => x.on && x.chosen && !x.replace;
const retry = async (page, want) => {
  await page.click('#list-retry');
  await page.waitForFunction((w) => new RegExp(w).test(document.querySelector('#list-failed')?.innerText ?? ''), want, { timeout: 60000 });
};

try {
  let { app, page } = await start('simple');
  await page.click('#s-board-tspi3m');
  await next(page);
  await page.click('label[for="s-task-armbian"]');
  await page.waitForSelector('#list-failed', { timeout: 60000 });
  check(/cannot be reached from this computer/.test(await text(page, '#list-failed')), 'no network: the page says that the list is missing, and why');
  check(kept(await keep(page)), 'no network: "keep the UEFI firmware" stays chosen, replacing it is not');
  check(/Not known yet/.test(await text(page, '#armbian-boot-keep')) && !/Not offered/.test(await page.evaluate(() => document.body.innerText)), 'and nothing is called unsupported');
  check(await page.locator('.pf-v6-c-wizard__footer button.pf-m-primary').isDisabled(), 'Next waits for the list');

  await github(app, 'limit');
  await retry(page, 'refuses more requests');
  check(kept(await keep(page)), 'the rate limit (403): said, and the choice stays');
  await github(app, 'slow');
  await retry(page, 'did not answer in time');
  check(kept(await keep(page)), 'no answer in time: said, and the choice stays');

  // Try again while a try is still waiting for its answer (16 s in all): a new one at once, and the page shows it.
  await page.click('#list-retry');
  await page.waitForSelector('#list-trying', { timeout: 2000 });
  check(true, 'a click shows at once that the app tries again');
  await github(app, 'ok');
  const from = Date.now();
  await page.click('#list-retry');
  await page.waitForSelector('#list-failed', { state: 'detached', timeout: 60000 });
  check(Date.now() - from < 6000, `and one during a try starts a new one instead of waiting (${Date.now() - from} ms)`);
  await page.waitForFunction(() => !/Not known yet/.test(document.querySelector('#armbian-boot-keep')?.closest('.pf-v6-c-radio')?.textContent ?? 'Not known yet'), null, { timeout: 20000 });
  check(kept(await keep(page)), 'GitHub is back: the list loads and the choice is still there');
  // Armbian's own list failed meanwhile: asked again without leaving the page.
  await page.waitForSelector('.armbian-again', { timeout: 60000 });
  await app.evaluate((_e, index) => { globalThis.fakeMore = { 'https://github.armbian.com/armbian-images.json': index }; }, readFileSync('test/fixtures/armbian-images.json', 'utf8'));
  await page.click('.armbian-again');
  await page.waitForSelector('[id^="s-armbian-input-"]', { timeout: 20000 });
  check(true, 'Armbian\'s list is asked for again with "Try again"');
  // A firmware image that cannot be used: said with "Try again", and another board starts anew.
  await page.click('label[for="s-task-upgrade"]');
  await page.waitForSelector('#s-upgrade-failed', { timeout: 60000 });
  check(/Try again/.test(await text(page, '#s-upgrade-failed')), 'a firmware image that failed can be asked for again');
  await app.close();

  ({ app, page } = await start('advanced'));
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.waitForSelector('#list-saved', { timeout: 60000 });
  check(/saved list of releases/.test(await text(page, '#list-saved')) && await page.locator('#list-failed').count() === 0, 'started without network after that: the saved list is used, and the page says so');
  check(/0\.6\.2/.test(await text(page, '#fw-features') ?? ''), 'with the release in it');
  await page.click('label[for="task-armbian"]');
  await next(page);
  await page.waitForSelector('#armbian-boot-keep');
  check(kept(await keep(page)) && !/Not known yet/.test(await text(page, '#armbian-boot-keep')), 'and "keep the UEFI firmware" can be used');
  await app.close();
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
