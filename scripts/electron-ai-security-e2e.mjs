// Cases of docs/dev/ai-control-security.md in the real app: an assistant plans
// while the person stands before Start (C3, D7), and asks and takes back again
// and again (E1). A pretend board and pretend drives; Start is not clicked.
//   npm run build && node scripts/electron-ai-security-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { Client } from '../test/ai-control/client.mjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'ai-sec-'));
await build({ entryPoints: ['test/electron/fake-firmware-worker.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'chrome130', outfile: 'build/renderer/fake-firmware-worker.js', loader: { '.bin': 'binary' }, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
const image = join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img');
writeFileSync(image, edk2Image({ version: '0.4.2', boot: true }));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary';

/** Ends the app; one that does not end by itself is a fault, and is ended all the same. */
async function quit(app) {
  const child = app.process();
  let late;
  const timer = new Promise((r) => { late = setTimeout(() => r('late'), 20000); });
  if (await Promise.race([app.close().then(() => 'closed'), timer]) === 'late') { check(false, 'the app ends when its window closes'); child.kill('SIGKILL'); }
  clearTimeout(late);
}

async function run(title, body) {
  console.log(`--- ${title}`);
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_TEST_FIRMWARE: image,
    WOA_IMAGER_TEST_WORKER: 'fake-firmware-worker.js?board=tspi3m&has=ours', WOA_IMAGER_SHOW_PLATFORM: 'linux', XDG_CONFIG_HOME: mkdtempSync(join(tmp, 'config-')), WOA_IMAGER_FAKE_DRIVES: '[]' };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], env });
  let client;
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(60000);
    await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
    await page.reload();
    await page.waitForSelector('#s-board-tspi3m');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'usb', { configurable: true, value: Object.assign(new EventTarget(), { getDevices: async () => [{ vendorId: 0x2207, productId: 0x350e }] }) });
    });
    const { command, args, env: more } = (await page.evaluate(() => window.imager.ai.set(true))).launcher;
    client = new Client({ command, args, env: { ...process.env, ...more } }, { name: 'Test' });
    const call = async (tool, a = {}) => { const r = await client.call(tool, a, { ms: 110000 }); return r.result?.structuredContent ?? { error: r.error }; };
    await call('get_status');
    await page.waitForFunction(() => document.getElementById('ai-allow-yes')?.disabled === false);
    await page.click('#ai-allow-yes');
    await body(page, call);
  } catch (e) { check(false, `${title}: ${e.stack ?? e}`); } finally { await client?.close().catch(() => {}); await quit(app); }
}

try {
  await run('the person stands before Start', async (page, call) => {
    const images = (await call('list_releases', { board: 'tspi3m' })).armbian;
    const other = images.find((x) => !x.recommended);
    check(!!other, `there is a second image (${images.map((x) => x.id).join(', ')})`);
    await page.click('#s-board-tspi3m');
    await page.click(NEXT);
    await page.click('label[for="s-task-armbian"]');
    for (let i = 0; i < 2; i++) { await page.waitForFunction((s) => !document.querySelector(s)?.disabled, NEXT); await page.click(NEXT); await page.waitForTimeout(300); }
    await page.click('label[for="s-understand"]');
    await page.waitForFunction((s) => !document.querySelector(s)?.disabled, NEXT);
    const before = await page.evaluate(() => document.querySelector('.pf-v6-c-wizard__main').innerText);
    await page.evaluate((s) => {
      window.seen = [];
      const look = () => { const b = document.querySelector(s); window.seen.push({ confirm: !!document.getElementById('s-understand'), on: !!b && !b.disabled, text: document.querySelector('.pf-v6-c-wizard__main')?.innerText ?? '' }); requestAnimationFrame(look); };
      look();
    }, NEXT);
    const plan = await call('plan_task', { board: 'tspi3m', task: 'armbian', image: other.id });
    await page.waitForTimeout(500);
    const seen = await page.evaluate(() => window.seen);
    const bad = seen.filter((x) => x.confirm && x.on && x.text !== before);
    console.log(`plan: ${plan.plan_id ? 'made' : plan.error?.code}; ${seen.length} frames, ${bad.length} with Start on and another text`);
    if (bad.length) console.log(`before: ${before}\nthen: ${bad[0].text}`);
    check(bad.length === 0, 'Start is never on for something the person did not choose');
    check(await page.evaluate(() => document.querySelector('.pf-v6-c-wizard__main')?.innerText) === before, 'the page the person was on, and the choices, are as before');
  });

  await run('asked and taken back, again and again', async (page, call) => {
    let shown = 0, last = '';
    for (let i = 0; i < 5; i++) {
      const plan = await call('plan_task', { board: 'tspi3m', task: 'upgrade' });
      if (!plan.plan_id) { last = `no plan: ${JSON.stringify(plan.error ?? plan.blocked ?? plan.missing)}`; break; }
      const r = await call('request_start', { plan_id: plan.plan_id });
      if (r.error) { last = r.error.code; break; }
      await page.waitForSelector('#confirm-window');
      shown++;
      await call('withdraw_request');
      await page.waitForSelector('#confirm-window', { state: 'detached' });
    }
    // Only that code: any other error would end the loop as well and prove nothing.
    check(shown === 2 && last === 'REQUESTS_OFF', `the window came ${shown} times without an answer of the person (${last || 'no limit'})`);
  });
} finally {
  rmSync('build/renderer/fake-firmware-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
