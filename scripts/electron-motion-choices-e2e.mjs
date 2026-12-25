// Every choice of every page, there and back, with movement on: at the first moment everything that stays still stands
// where it stood, what goes is still there, and at the last moment everything stands where it stays (src/renderer/
// motion.ts). So a part that is there or gone at once, or a neighbour that jumps, fails here without anybody having
// written a test for it: the controls are looked for on the page. Then frame by frame: the choice between Windows alone and Windows
// with Armbian. SHOTS=folder keeps the frames of that one.
// The two boards have every kind of page between them; BOARDS=tspi3m,rock4d,cm5io,tspi1m,tspi4m for more.
//   npm run build && node scripts/electron-motion-choices-e2e.mjs
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import lzma from 'lzma-native';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'choices-')), shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const iso = join(tmp, 'Win11_23H2_ARM64.iso');
writeFileSync(iso, await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));
await build({ entryPoints: ['test/armbian-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'armbian.mjs'), logLevel: 'warning' });
const own = join(tmp, 'my own build.img');
writeFileSync(own, (await import(pathToFileURL(join(tmp, 'armbian.mjs')).href)).fakeArmbian());
let failures = 0, moved = 0;
const check = (ok, what) => { if (!ok || !what.startsWith('  ')) console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary';
/** Its movement waits for the network or for time, or it opens a window of the system. */
const drives = [{ device: '/dev/sdy', description: 'SD card reader', size: 64e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null }, { device: '/dev/sdz', description: 'SanDisk', size: 256e9, mountpoints: [], kind: 'usb', internal: null, warning: 'This drive is larger than 128 GB. Make sure it is not a backup drive.', disabled: null }];

/** In the page: does `act`, and compares the places of all that stays before it, at its first moment and at its last. */
const step = async (page, sel) => page.evaluate(async (sel) => {
  const target = document.querySelector(sel);
  if (!target || target.disabled) return null;
  // A page that still comes in moves as a whole, and its parts wait for it (motion.ts): on a busy computer the first page may do so seconds after the start.
  const comes = () => document.getAnimations().some((a) => ['room', 'enter', 'leave'].includes(a.id));
  for (let i = 0, quiet = 0; i < 100 && quiet < 6; i++) { await new Promise((r) => { setTimeout(r, 60); }); quiet = comes() ? 0 : quiet + 1; }
  const parts = () => [...document.querySelectorAll('.pf-v6-c-page__main *, .pf-v6-c-wizard__footer *, .pf-v6-c-masthead *')].filter((x) => x instanceof HTMLElement && !x.closest('[data-leaving], .pf-v6-c-slider, .pf-v6-c-toggle-group__button, .pf-v6-c-expandable-section__content') && !x.closest('.pf-v6-c-toggle-group, .pf-v6-c-menu-toggle') && !/button__(text|icon)/.test(x.className) && x.getClientRects().length);
  const place = (x) => { const r = x.getBoundingClientRect(); return [r.top, r.left]; };
  const name = (x) => `${x.tagName.toLowerCase()}${x.id ? `#${x.id}` : `.${String(x.className).split(' ')[0]}`} "${x.textContent.slice(0, 30)}"`;
  const frame = () => new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); });
  const before = new Map(parts().map((x) => [x, place(x)])), texts = new Map([...before.keys()].map((x) => [x, x.textContent]));
  target.click();
  await frame();
  const all = document.getAnimations().filter((a) => ['room', 'enter', 'leave'].includes(a.id) || (a.transitionProperty && !/color/.test(a.transitionProperty)));
  all.forEach((a) => { a.pause(); a.currentTime = 0; });
  const lost = [...before].filter(([x]) => !x.isConnected && x.getBoundingClientRect), jumps = [];
  for (const [x, [t, l]] of before) if (x.isConnected && !x.closest('[data-leaving]')) { const [a, b] = place(x); if (Math.abs(a - t) > 2.5 || (Math.abs(b - l) > 2.5 && x.textContent === texts.get(x))) jumps.push(`${name(x)} starts ${Math.round(a - t)}, ${Math.round(b - l)} px away`); }
  // Blocks that are gone and were seen at all: there must be a picture of them.
  const vanished = lost.map(([x]) => x).filter((x) => /^(DIV|SECTION|P|UL|OL|TABLE|FORM|FIELDSET)$/.test(x.tagName) && x.textContent.trim());
  all.forEach((a) => { const d = Number(a.effect.getComputedTiming().endTime); a.currentTime = Math.max(0, d - 0.01); });
  const stay = parts().map((x) => [x, place(x)]);
  // A list that came from the network meanwhile is another movement.
  const had = new Map(stay.map(([x]) => [x, x.textContent])), was = [...had];
  all.forEach((a) => a.play());
  await new Promise((r) => { setTimeout(r, 450); });
  // A busy computer takes longer.
  for (let i = 0; i < 50 && document.querySelector('[data-leaving]'); i++) await new Promise((r) => { setTimeout(r, 60); });
  const later = parts().some((x) => !had.has(x)) || was.some(([x, t]) => x.isConnected && !x.closest('[data-leaving]') && !x.querySelector('[data-leaving]') && x.childElementCount === 0 && x.textContent !== t);
  const ends = later ? [] : stay.filter(([x]) => x.isConnected && x.getClientRects().length && !x.closest('[data-leaving]')).flatMap(([x, [t, l]]) => { const [a, b] = place(x); return Math.abs(a - t) > 2.5 || Math.abs(b - l) > 2.5 ? [`${name(x)} ends ${Math.round(a - t)}, ${Math.round(b - l)} px away`] : []; });
  return { jumps, ends, vanished: vanished.map(name), rooms: all.filter((a) => a.id === 'room').length, left: document.querySelectorAll('[data-leaving]').length };
}, sel);
async function go(page, name, sel) {
  const r = await step(page, sel);
  if (!r) return;
  if (r.rooms) moved++;
  const bad = [r.jumps.length && `${r.jumps.length} jump: ${r.jumps[0]}`, r.ends.length && `${r.ends.length} not at rest: ${r.ends[0]}`, r.vanished.length && `gone at once: ${r.vanished[0]}`, r.left && 'something that goes is still there'].filter(Boolean);
  check(!bad.length, `  ${name}, ${sel}: ${bad.join('; ')}`);
}
/** Each control of the page, and back. */
async function choices(page, name) {
  const list = await page.evaluate(() => [...document.querySelectorAll('.step input[type=radio], .step input[type=checkbox], .step .pf-v6-c-expandable-section__toggle button, .settings-panel input[type=checkbox], .settings-panel .pf-v6-c-expandable-section__toggle button, .settings-panel .pf-v6-c-toggle-group__button')].filter((x) => !x.disabled && x.getClientRects().length && !/^s-board-|^board-/.test(x.id)).map((x, i) => {
    if (!x.id) x.id = `found-${i}`;
    const was = x.type === 'radio' ? [...document.getElementsByName(x.name)].find((y) => y.checked) : x.classList.contains('pf-v6-c-toggle-group__button') ? x.closest('.pf-v6-c-toggle-group').querySelector('.pf-m-selected') : x;
    if (was && !was.id) was.id = `found-was-${i}`;
    return { sel: `#${CSS.escape(x.id)}`, back: was && !(was === x && x.type === 'radio') ? `#${CSS.escape(was.id)}` : null };
  }));
  for (const { sel, back } of list) if (back !== sel || !sel.startsWith('#s-task')) { await go(page, name, sel); if (back) await go(page, `${name}, back`, back); }
  return list.length;
}

async function open(mode, body, theme = 'light') {
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_MOTION: '1', WOA_IMAGER_UI_MODE: mode, WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'newer', WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_TEST_PICK_ARMBIAN: own, WOA_IMAGER_SHOW_PLATFORM: 'linux', WOA_IMAGER_FAKE_DRIVES: JSON.stringify(drives),
    WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz'), WOA_IMAGER_TEST_WORKER: 'fake-layout-worker.js', XDG_CONFIG_HOME: join(tmp, `config-${mode}`) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmp, 'data-'))}`], env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(30000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 750));
    await page.evaluate((t) => { localStorage.setItem('lang', 'en'); localStorage.setItem('theme', t); }, theme);
    await page.reload();
    await page.waitForSelector('.update-notice');
    await page.waitForTimeout(1500);
    await body(page, app);
  } catch (e) { check(false, e.stack); } finally { await app.close(); }
}
const pick = async (page) => { await page.evaluate(() => { [...document.querySelectorAll('.step button')].find((b) => /Choose a file/.test(b.textContent))?.click(); }); await page.waitForTimeout(900); };

try {
  for (const b of (process.env.BOARDS ?? 'tspi3m,tspi1m').split(',')) {
    await open('simple', async (page) => {
      await go(page, `${b}, the board`, `#s-board-${b} input`);
      await page.click(NEXT); await page.waitForTimeout(700);
      for (const task of ['windows', 'armbian', 'upgrade', 'factory', 'usb-drive', 'windows']) {
        await go(page, `${b}, task`, `#s-task-${task}`);
        await page.waitForTimeout(500);
        if (task === 'windows' && await page.locator('#s-win-ok').count() === 0) await pick(page);
        await choices(page, `${b}, simple, ${task}`);
      }
      for (let i = 0; i < 2 && await page.locator(`${NEXT}:not([disabled])`).count(); i++) { await page.click(NEXT); await page.waitForTimeout(700); await choices(page, `${b}, simple, page ${i + 3}`); }
    });
    await open('advanced', async (page) => {
      await page.click(`#board-${b}`);
      await page.click(NEXT); await page.waitForTimeout(700);
      const tasks = await page.evaluate(() => [...document.querySelectorAll('input[name=task]:not([disabled])')].map((x) => x.id));
      for (const id of tasks) { await go(page, `${b}, task`, `#${id}`); await page.waitForTimeout(100); }
      for (const task of ['windows', 'armbian', 'upgrade']) {
        if (!tasks.includes(`task-${task}`)) continue;
        await page.click(`#task-${task}`); await page.waitForTimeout(400);
        await choices(page, `${b}, advanced, task page`);
        await page.click(`#task-${task}`); await page.waitForTimeout(400);
        let pages = 0;
        while (await page.locator(`${NEXT}:not([disabled])`).count() && pages < 4) {
          await page.click(NEXT); pages++; await page.waitForTimeout(700);
          if (task === 'windows' && pages === 1) await pick(page);
          await choices(page, `${b}, advanced, ${task}, page ${pages}`);
          if (await page.locator('#hybrid-on').count()) { await go(page, `${b}, both`, '#hybrid-on'); await choices(page, `${b}, advanced, both`); await go(page, `${b}, both, back`, '#hybrid-on'); }
        }
        for (; pages; pages--) { await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary'); await page.waitForTimeout(400); }
      }
    });
  }
  await open('advanced', async (page) => {
    await page.click('.pf-v6-c-masthead__content .pf-v6-c-toolbar__item:last-child .bar-button');
    await page.waitForTimeout(500);
    for (const tab of ['general', 'downloads', 'ai', 'updates', 'about']) { if (await page.locator(`#pf-tab-${tab}-settings`).count()) { await page.click(`#pf-tab-${tab}-settings`); await page.waitForTimeout(500); await choices(page, `Settings, ${tab}`); } }
  });
  check(moved > 60, `every choice of every page, there and back: ${moved} of them moved something, and nothing jumped`);

  // Frame by frame: Windows alone, with Armbian, and back. No frame goes further than the time that has passed allows.
  for (const theme of ['light', 'dark']) await open('simple', async (page) => {
    await page.click('#s-board-tspi3m'); await page.click(NEXT); await page.waitForTimeout(700);
    await page.click('#s-task-windows'); await page.waitForTimeout(900);
    // The list and its pictures are there from now on.
    await page.click('#s-systems-both'); await page.waitForTimeout(1500); await page.click('#s-systems-windows'); await page.waitForTimeout(600);
    for (const [way, sel] of [['to both', '#s-systems-both'], ['back to Windows alone', '#s-systems-windows']]) {
      const r = await page.evaluate(async (sel) => {
        const below = document.querySelector('#s-trim').closest('.pf-v6-c-form__group'), y = () => below.getBoundingClientRect().top;
        const from = y(); document.querySelector(sel).click();
        await new Promise((x) => { requestAnimationFrame(() => setTimeout(x)); });
        const all = document.getAnimations().filter((a) => a.id === 'room'), at = [];
        all.forEach((a) => a.pause());
        for (let t = 0; t <= 200; t += 16) { all.forEach((a) => { a.currentTime = Math.min(t, 199.9); }); at.push(y()); }
        all.forEach((a) => a.play());
        await new Promise((x) => { setTimeout(x, 400); });
        return { from, at, to: y() };
      }, sel);
      const all = [r.from, ...r.at, r.to], whole = Math.abs(r.to - r.from), most = Math.max(...all.slice(1).map((v, i) => Math.abs(v - all[i])));
      const oneWay = all.slice(1).every((v, i) => (v - all[i]) * Math.sign(r.to - r.from) >= -1);
      check(whole > 100 && most < whole * 0.3 && oneWay && Math.abs(r.at[0] - r.from) < 2 && Math.abs(r.at.at(-1) - r.to) < 3, `${theme}, ${way}: what lies below goes ${Math.round(whole)} px in ${r.at.length} frames, ${Math.round(most)} px at most in one`);
    }
  }, theme);
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
