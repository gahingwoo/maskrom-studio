// The movement of the pages (src/renderer/motion.ts, app.css): that there is some, with PatternFly's times; that it
// holds up no click, no key and no focus, and moves nothing sideways; and that there is none at all with "reduce
// motion", which every other test runs with.
//   npm run build && node scripts/electron-motion-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'motion-'));
const iso = join(tmp, 'Win11_23H2_ARM64.iso');
writeFileSync(iso, execFileSync('xz', ['-dc', 'test/fixtures/udf-small.iso.xz'], { maxBuffer: 1 << 28 }));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };

/** `how`: 'moves'; 'asked': the system asks for no motion; 'still': as in the other tests. */
async function open(how, body) {
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_MOTION: how === 'still' ? '' : '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'newer', WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_SHOW_PLATFORM: 'linux', XDG_CONFIG_HOME: join(tmp, `config-${how}`) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmp, 'data-'))}`], env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 750));
    await page.evaluate(() => { localStorage.setItem('lang', 'en'); localStorage.setItem('theme', 'light'); });
    if (how === 'asked') await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await page.waitForSelector('.update-notice');
    await page.waitForTimeout(600);
    /** Clicks, and says what moves right after it: its kind, how long; and how high the page is then and at rest. */
    const click = (sel) => page.evaluate(async (sel) => {
      const menu = !!document.querySelector('.pf-v6-c-menu');
      document.querySelector(sel).click();
      await Promise.resolve();
      await new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); });
      // PatternFly puts a menu in its place first and shows it then.
      if (/toggle$/.test(sel)) for (let i = 0; i < 10 && !document.getAnimations().some((a) => (menu ? a.id === 'leave' : a.transitionProperty === 'opacity')); i++) await new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); });
      const moving = document.getAnimations().filter((a) => a.playState === 'running' && Number(a.effect.getComputedTiming().iterations) === 1);
      const what = moving.map((a) => a.id || a.transitionProperty || a.animationName), ms = moving.map((a) => a.effect.getComputedTiming().activeDuration).filter((x) => x > 5);
      return { what: [...new Set(what.filter((_x, i) => moving[i].effect.getComputedTiming().activeDuration > 5))], longest: Math.max(0, ...ms) };
    }, sel);
    await body({ page, click, app });
  } catch (e) { check(false, e.stack); } finally { await app.close(); }
}
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary', SETTINGS = '.pf-v6-c-masthead__content .pf-v6-c-toolbar__item:last-child .bar-button';
const PLACES = [['a notice goes', '.update-notice .pf-v6-c-alert__action button', 'room'], ['the next step', NEXT, 'enter'], ['options appear', '#s-task-windows', 'room'], ['options go', '#s-task-armbian', 'room'],
  ['Settings open', SETTINGS, 'enter'], ['another tab', '#pf-tab-updates-settings', 'enter'], ['a section opens', '#update-how button', 'room'], ['it closes', '#update-how button', 'room'], ['back to the step', '#settings-back', 'enter'], ['a menu opens', '#lang-toggle', 'opacity'], ['it goes', '#lang-toggle', 'leave']];

try {
  await open('moves', async ({ page, click }) => {
    await page.click('#s-board-tspi3m');
    for (const [name, sel, kind] of PLACES) {
      const r = await click(sel);
      check(r.what.includes(kind) && r.longest <= 400, `${name}: ${r.what.join(', ')}, ${r.longest} ms at most`);
      if (name === 'another tab') check(r.what.includes('translate'), 'the bar beside the tabs goes along');
      await page.waitForTimeout(500);
      const rest = await page.evaluate(() => document.getAnimations().filter((a) => a.id === 'room' || a.id === 'enter').length);
      if (rest) check(false, `${name}: something still moves`);
    }
    check(await page.evaluate(() => !document.querySelector('#lang-en')), 'the menu is gone');
    // Nothing waits for it: two steps in one go, and the focus where it belongs.
    await click(SETTINGS);
    const quick = await page.evaluate(async () => {
      document.getElementById('pf-tab-updates-settings').click(); document.getElementById('pf-tab-about-settings').click(); document.getElementById('pf-tab-general-settings').click();
      await new Promise((r) => { requestAnimationFrame(r); });
      const x = document.querySelector('#language button'); x.focus(); x.click();
      await new Promise((r) => { setTimeout(r, 400); });
      return [document.activeElement === x, !!document.getElementById('language')];
    });
    check(quick.every(Boolean), 'clicks and the focus are taken while it moves');
    // A page with a scroll bar and one without: nothing stands somewhere else.
    const at = async (id) => { await page.click(`#pf-tab-${id}-settings`); await page.waitForTimeout(400); return page.evaluate(() => [document.querySelector('#settings-back').getBoundingClientRect().right, document.querySelector('.settings-panel').getBoundingClientRect().width, (() => { const m = document.querySelector('.pf-v6-c-page__main'); return m.scrollHeight > m.clientHeight; })()]); };
    const long = await at('about'), short = await at('general');
    check(long[2] && !short[2] && long[0] === short[0] && long[1] === short[1], `the scroll bar moves nothing (${long} and ${short})`);
  });
  for (const how of ['asked', 'still']) await open(how, async ({ page, click }) => {
    check(await page.evaluate(() => document.documentElement.classList.contains('pf-v6-m-no-motion')), `${how}: PatternFly's switch is on`);
    await page.click('#s-board-tspi3m');
    const found = [];
    for (const [name, sel] of PLACES) { const r = await click(sel); if (r.what.length) found.push(`${name}: ${r.what}`); await page.waitForTimeout(60); }
    check(!found.length, `${how}: nothing moves${found.length ? ` (${found.join('; ')})` : ''}`);
  });
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
