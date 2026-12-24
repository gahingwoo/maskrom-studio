// The question before a write at the smallest window the app opens (main.ts minWidth, minHeight), in both languages:
// what is erased, what is installed, how long it takes, the box to tick and the buttons are in sight without
// scrolling, on Simple mode's last page for every board and in the window after the board was read. The board is a
// worker that only says what it "found" and waits.
//   npm run build && node scripts/electron-confirm-e2e.mjs [SCREENSHOT_DIR]
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'confirm-'));
const iso = join(tmp, 'WIN11_23H2_Arm64.iso');
writeFileSync(iso, execFileSync('xz', ['-dc', 'test/fixtures/udf-small.iso.xz'], { maxBuffer: 1 << 28 }));
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(join(tmp, 'fixture.mjs'));
writeFileSync(join(tmp, 'fw.img'), edk2Image({ version: '0.6.3', boot: true }));
// Every row there is, and long names.
const FOUND = {
  stage: { kind: 'stage', capacity: 62008590336, windowsBytes: 54e9, totalBytes: 6978990080, removed: [{ name: 'firmware', bytes: 64 << 20 }, { name: 'Armbian_community_resolute_edge_gnome', bytes: 57.7e9 }, { name: 'Basic data partition', bytes: 2e9 }],
    boot: { variables: ['SdioWifi'], skipped: null }, acpi: { state: 'by-hand', why: 'the settings on the board cannot be read' }, clock: 'custom', firmware: { mode: 'fresh', next: '0.6.3', installed: '0.6.1', settings: 'kept', why: null, bytes: 32 << 20 } },
  upgrade: { kind: 'upgrade', manufacturer: 'SAMSUNG', capacity: 62008590336, installed: '0.6.1', next: '0.6.3', settings: 'kept', backup: '/home/user/.config/Maskrom Studio/nvdata-backups/2026-12-24.bin', nvdataLba: 64, nvdataSectors: 64, lba: 64, bytes: 32 << 20 },
};
writeFileSync('build/renderer/fake-ask-worker.js', `self.onmessage = (e) => { if (e.data.type !== 'woa-start') return;
  self.postMessage({ type: 'stage', stage: 'confirm' }); self.postMessage({ type: 'planned', summary: ${JSON.stringify(FOUND)}[e.data.job.kind] }); };`);

const drives = [{ device: '/dev/sdy', description: 'Generic Mass-Storage SD card reader with a long name', size: 64e9, mountpoints: ['/media/user/a volume with a long name'], kind: 'sd', internal: null, warning: null, disabled: null }];
const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_FAKE_DRIVES: JSON.stringify(drives), WOA_IMAGER_TEST_PICK: iso,
  WOA_IMAGER_TEST_FIRMWARE: join(tmp, 'fw.img'), WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz'), WOA_IMAGER_TEST_WORKER: 'fake-ask-worker.js', WOA_IMAGER_SHOW_PLATFORM: 'linux', XDG_CONFIG_HOME: join(tmp, 'config') };
delete env.ELECTRON_RUN_AS_NODE;
let failures = 0;
const check = (ok, what) => { if (!ok || process.env.ALL) console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';
const main = readFileSync('src/main/main.ts', 'utf8');
const W = Number(/minWidth: Math\.min\((\d+)/.exec(main)[1]), H = Number(/minHeight: Math\.min\((\d+)/.exec(main)[1]);

let app, page;
async function open(lang, theme = 'light') {
  app = await electron.launch({ args: ['.'], env });
  page = await app.firstWindow();
  page.setDefaultTimeout(60000);
  // The title bar takes part of the window on the real desktops.
  await app.evaluate(({ BrowserWindow }, [w, h]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(1, 1); b.setContentSize(w, h - 32); }, [W, H]);
  await page.evaluate(([l, t]) => { localStorage.setItem('lang', l); localStorage.setItem('theme', t); }, [lang, theme]);
  await page.reload();
  await page.waitForSelector('#s-boards');
}
const next = async () => { await page.waitForFunction((s) => document.querySelector(s)?.disabled === false, PRIMARY); await page.click(PRIMARY); };
/** What of these is not wholly in sight, not cut by a scrolling parent and not under something else. */
const hidden = (sels) => page.evaluate((list) => list.flatMap((s) => [...document.querySelectorAll(s)].length ? [...document.querySelectorAll(s)].flatMap((el) => {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.top < 0 || r.left < 0 || r.bottom > innerHeight + 0.5 || r.right > innerWidth + 0.5) return [`${s} (${Math.round(r.top)} to ${Math.round(r.bottom)} of ${innerHeight})`];
  for (const y of [r.top + 2, r.bottom - 2]) { const at = document.elementFromPoint(r.left + r.width / 2, y); if (!at || !(el.contains(at) || at.contains(el))) return [`${s} is covered at ${Math.round(y)}`]; }
  return [];
}) : [`${s} is not there`]), sels);
const names = () => page.evaluate(() => [...document.querySelectorAll('.confirm-body .pf-v6-c-description-list__term')].map((x) => x.textContent.trim()));
const shot = async (name) => {
  if (!shots) return;
  await page.waitForTimeout(400);
  writeFileSync(join(shots, `${name}.png`), Buffer.from(await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')), 'base64'));
};
const FACTS = ['.confirm-erased', '.confirm-facts'];

try {
  for (const lang of ['en', 'zh-CN']) {
    await open(lang);
    const all = await page.evaluate(() => [...document.querySelectorAll('[id^="s-board-input-"]')].map((x) => x.id.replace('s-board-input-', '')));
    check(all.length === 5, 'five boards');
    for (const board of all) {
      for (let n = 0; ; n++) {
        await page.reload();
        await page.waitForSelector('#s-boards');
        await page.click(`#s-board-${board}`);
        await next();
        await page.waitForSelector('#s-tasks');
        const tasks = await page.evaluate((b) => [...document.querySelectorAll('input[name="s-task"]')].filter((x) => !x.disabled && !/factory/.test(x.id)).map((x) => x.id.replace('s-task-', ''))
          // The made-up releases have firmware for the TaishanPi 3M's update, and none for the 4M.
          .filter((x) => (x !== 'upgrade' || b === 'tspi3m') && !(/^uefi/.test(x) && b === 'tspi4m')), board);
        if (n >= tasks.length) break;
        const task = tasks[n], at = `${lang}, ${board}, ${task}`;
        await page.click(`label[for="s-task-${task}"]`);
        if (task === 'windows') { await page.click('#s-win'); await page.waitForSelector('#s-win-ok'); }
        await next();
        await page.waitForSelector('#s-ready-drives, .maskrom-photo, #maskrom-live, .pf-v6-c-card ol');
        if (await page.$('#s-ready-drives')) await page.click('[id="s-drives"] input[type="radio"]');
        await next();
        await page.waitForSelector('#s-confirm-page', { state: 'attached' });
        await page.waitForTimeout(150);
        const box = await page.$('#s-understand') ? ['#s-understand'] : [];
        const bad = await hidden([...FACTS, ...box, PRIMARY, '.pf-v6-c-wizard__footer button.pf-m-secondary']);
        check(bad.length === 0, `${at}: everything is in sight${bad.length ? `: ${bad.join(', ')}` : ''}`);
        const n_ = await names();
        check(new Set(n_).size === n_.length, `${at}: no name twice (${n_.join(', ')})`);
        await shot(`page-${lang}-${board}-${task}`);
        if (bad.length && !shots) console.log(await page.evaluate(() => document.querySelector('.confirm-body')?.innerText));
      }
    }
    // The window, over the run: a Windows install with every row there is, and an update.
    for (const task of ['windows', 'upgrade']) {
      await page.reload();
      await page.waitForSelector('#s-boards');
      await page.click('#s-board-tspi3m');
      await next();
      await page.click(`label[for="s-task-${task}"]`);
      if (task === 'windows') { await page.click('#s-win'); await page.waitForSelector('#s-win-ok'); }
      await next(); await page.waitForSelector('#maskrom-live'); await next();
      if (await page.$('#s-understand')) await page.click('label[for="s-understand"]');
      await next();
      await page.waitForSelector('#confirm-window', { timeout: 120000 });
      await page.waitForTimeout(400);
      const bad = await hidden([...FACTS, '#confirm-tick', '#confirm-go', '#confirm-stop', '#confirm-title']);
      check(bad.length === 0, `${lang}, the window, ${task}: everything is in sight${bad.length ? `: ${bad.join(', ')}` : ''}`);
      const n_ = await names();
      check(new Set(n_).size === n_.length, `${lang}, the window, ${task}: no name twice (${n_.join(', ')})`);
      const f = await page.evaluate(() => ({ focus: document.activeElement?.id, off: document.getElementById('confirm-go').disabled, w: document.getElementById('confirm-window').getBoundingClientRect().width }));
      check(!/^confirm-(go|stop|tick)$/.test(f.focus) && f.off, `the focus is on no button, and Start is off at first (${JSON.stringify(f)})`);
      await shot(`window-${lang}-${task}`);
      await page.click('label[for="confirm-tick"]');
      await page.waitForFunction(() => !document.getElementById('confirm-go').disabled);
      await page.click('.confirm-more button');
      await page.waitForTimeout(300);
      const open_ = await hidden(['#confirm-tick', '#confirm-go', '#confirm-stop']);
      check(open_.length === 0, `${lang}, ${task}: the box and the buttons stay with "Details" open${open_.length ? `: ${open_.join(', ')}` : ''}`);
      await shot(`window-${lang}-${task}-details`);
      await page.keyboard.press('Escape');
      await page.waitForSelector('#confirm-window', { state: 'detached' });
    }
    await app.close();
  }
  if (shots) {
    // The page for an assistant and a question mark's text, light and dark, at the usual size.
    for (const theme of ['light', 'dark']) for (const lang of ['en', 'zh-CN']) {
      await open(lang, theme);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 780));
      await page.click('#s-board-tspi3m'); await next();
      await page.click('label[for="s-task-windows"]');
      await page.click('button[data-help="windowsVersion"]');
      await page.waitForSelector('.help-ai');
      await shot(`popover-${lang}-${theme}`);
      await page.click('.help-ai');
      await page.waitForSelector('#set-ai');
      // The switch is kept from one start to the next.
      if (!await page.isChecked('#set-ai')) await page.click('label[for="set-ai"]');
      await page.waitForSelector('#ai-config');
      await page.waitForSelector('.ai-command');
      await shot(`assistant-${lang}-${theme}`);
      await page.evaluate(() => document.getElementById('ai-commands').scrollIntoView({ block: 'center' }));
      await shot(`assistant-${lang}-${theme}-limits`);
      await app.close();
    }
  }
} catch (e) {
  check(false, e.stack ?? String(e));
  if (page) console.log(await page.evaluate(() => document.body.innerText).catch(() => ''));
  if (shots) await shot('failed').catch(() => {});
  await app?.close().catch(() => {});
} finally {
  rmSync('build/renderer/fake-ask-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
