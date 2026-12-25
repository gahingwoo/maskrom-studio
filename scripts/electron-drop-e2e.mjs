// Files dragged onto the window, through the browser's own input layer (CDP Input.dispatchDragEvent: the system's drag
// as Chromium gets it, not an event made up in the page): Windows in Simple mode, and every other place where a file is
// chosen. What the pointer says over the area and beside it, a wrong kind, two files, a folder, a drop beside the area
// (the page stays), and one while the app is busy.
//   npm run build && node scripts/electron-drop-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import lzma from 'lzma-native';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), '拖放 drop-'));
await build({ stdin: { resolveDir: process.cwd(), loader: 'ts', contents: "export { fakeArmbian } from './test/armbian-fixture'; export { edk2Image } from './test/edk2-fixture';" }, bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'lib.mjs'), logLevel: 'warning' });
const lib = await import(pathToFileURL(join(tmp, 'lib.mjs')).href);
const file = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
const iso = file('Win11 23H2 中文 ARM64.iso', await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));
const text = file('notes.txt', 'nothing');
const armbian = file('my own build.img', lib.fakeArmbian()), twoParts = file('two partitions.img', lib.fakeArmbian({ parts: 2 }));
const firmware = file('TaishanPi3M-emmc-edk2-9.9.9.img', lib.edk2Image({ version: '9.9.9', boot: true }));
const drivers = join(tmp, 'my drivers');
mkdirSync(drivers);
for (const x of ['inf', 'sys', 'cat']) writeFileSync(join(drivers, `mine.${x}`), x === 'inf' ? '[Version]\r\nSignature="$WINDOWS NT$"\r\n' : 'x');

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary';

async function open(mode, body) {
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: mode, WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_SHOW_PLATFORM: 'linux', WOA_IMAGER_FAKE_UPDATE: 'current', XDG_CONFIG_HOME: join(tmp, `config-${mode}`) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmp, 'data-'))}`], env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(20000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 800));
    await page.evaluate(() => localStorage.setItem('lang', 'en'));
    await page.reload();
    await page.waitForSelector('.step');
    await page.evaluate(() => { window.pageIsHere = true; window.effects = []; window.drops = []; window.addEventListener('drop', (e) => window.drops.push([e.target.className, e.dataTransfer.files.length, e.clientX, e.clientY]), true); window.addEventListener('dragover', (e) => window.effects.push(e.dataTransfer.dropEffect)); });
    const cdp = await page.context().newCDPSession(page);
    const drag = async (type, x, y, files) => cdp.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files, dragOperationsMask: 19 } });
    /** Drags the files over the window, first beside the area, and drops them on `sel`, or with `beside` next to it. */
    const drop = async (sel, files, { beside = false } = {}) => {
      await page.locator(sel).scrollIntoViewIfNeeded();
      await page.evaluate(() => { window.effects = []; });
      const side = { x: 60, y: 780 };
      await drag('dragEnter', side.x, side.y, files);
      await drag('dragOver', side.x, side.y, files);
      const seen = await page.evaluate((s) => ({ effect: window.effects.at(-1), marked: document.querySelector(s).classList.contains('pick-file-drag') }), sel);
      const b = await page.locator(sel).boundingBox(), at = beside ? side : { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      // Chromium sends the page a dragover now and then only.
      for (let i = 0; i < 4; i++) { await drag('dragOver', at.x + i, at.y, files); await page.waitForTimeout(60); }
      const on = await page.evaluate(() => window.effects.at(-1));
      await drag('drop', at.x, at.y, files);
      await page.waitForTimeout(150);
      return { beside: seen.effect, marked: seen.marked, on, still: await page.evaluate((s) => !!document.querySelector(s)?.classList.contains('pick-file-drag'), sel) };
    };
    const card = async (id, ok = true) => { await page.waitForSelector(`#${id}-${ok ? 'ok' : 'bad'}, #${id}-error`, { timeout: 6000 }).catch(async (e) => { console.log(await page.innerText(`#${id}-area`), await page.evaluate(() => JSON.stringify(window.drops))); throw e; }); return page.evaluate((i) => document.getElementById(`${i}-area`).innerText.replace(/\s+/g, ' '), id); };
    await body({ page, drop, card });
  } catch (e) { check(false, `${mode}: ${e.stack}`); } finally { await app.close(); }
}

try {
  await open('simple', async ({ page, drop, card }) => {
    await page.click('#s-board-tspi3m'); await page.click(NEXT);
    await page.click('#s-task-windows');
    const r = await drop('#s-win-area', [iso]);
    check(r.beside === 'none' && r.marked && r.on === 'copy' && !r.still, `Simple mode, Windows: the area lights up as soon as the file is over the window, takes it there only (${JSON.stringify(r)})`);
    check(/Win11 23H2 中文 ARM64\.iso/.test(await card('s-win')) && /ready to install/.test(await card('s-win')), `the ISO is read and shown: ${await card('s-win')}`);
    check(await page.locator('#s-win-area svg[data-kind=windows]').count() === 1 && await page.locator('#s-win-remove').count() === 1, 'with its picture and a way to take it away');
    await page.click('#s-win-remove');
    check(await page.locator('#s-win-area.drop').count() === 1, 'taken away: the empty area again');
    await drop('#s-win-area', [text]);
    check(/cannot be used/.test(await card('s-win')), `a wrong kind of file: ${await card('s-win')}`);
    await drop('#s-win-area', [iso, text]);
    check(/one file only/.test(await card('s-win')) && await page.locator('#s-win-card').count() === 0, 'two files: said, and nothing chosen');
    await drop('#s-win-area', [drivers]);
    check(/This is a folder/.test(await card('s-win')), 'a folder: said');
    await drop('#s-win-area', [iso], { beside: true });
    check(await page.evaluate(() => window.pageIsHere === true) && await page.locator('#s-win-card').count() === 0, 'dropped beside the area: nothing chosen, and the page is still there');
    await page.click('#s-task-factory');
    await drop('#choose-factory-area', [text]);
    check(/#|update\.img|Rockchip|not/i.test(await card('choose-factory')), `the maker's system, a wrong file: ${await card('choose-factory')}`);
  });
  await open('advanced', async ({ page, drop, card }) => {
    await page.click('#board-tspi3m'); await page.click(NEXT);
    await page.click('#task-windows'); await page.click(NEXT);
    await drop('#win-file-area', [iso]);
    check(/Win11 23H2/.test(await card('win-file')), `Advanced mode, Windows: ${await card('win-file')}`);
    await page.click(NEXT);
    await drop('#add-drivers-area', [text]);
    check(/This is a file/.test(await card('add-drivers')), 'the driver folder: a file is refused');
    await drop('#add-drivers-area', [drivers]);
    check(/my drivers/.test(await card('add-drivers')) && /1 driver packages, 3 files/.test(await card('add-drivers')), `the driver folder: ${await card('add-drivers')}`);
    await page.click('#hybrid-on');
    check(await page.evaluate(() => { const a = document.querySelector('#armbian-from-list'), b = document.querySelector('[id^="hybrid-"][name="hybrid-image"]'); return a && (!b || !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); }), 'Windows and Armbian: where Armbian comes from is asked first');
    await page.click('#armbian-from-file');
    check(await page.locator('[name="hybrid-image"]').count() === 0, 'the list of downloads belongs to the other choice');
    await drop('#armbian-local-choose-area', [twoParts]);
    check(/more than one partition/.test(await card('armbian-local-choose', false)), 'an image with two partitions: refused with the reason');
    await drop('#armbian-local-choose-area', [armbian]);
    check(/my own build\.img/.test(await card('armbian-local-choose')), `beside Windows: ${await card('armbian-local-choose')}`);
    for (let i = 0; i < 2; i++) await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
    await page.click('#task-armbian'); await page.click(NEXT);
    await page.click('#armbian-from-file');
    await drop('#armbian-local-choose-area', [armbian]);
    check(/my own build\.img/.test(await card('armbian-local-choose')), 'Armbian alone, the same');
    await page.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
    await page.click('#task-upgrade'); await page.click(NEXT);
    await page.waitForTimeout(800);
    await drop('#upgrade-file-area', [text]);
    check(await page.locator('#upgrade-file-error').count() === 1, `firmware, a wrong file: ${await page.innerText('#upgrade-file-error')}`);
    await drop('#upgrade-file-area', [firmware]);
    check(/9\.9\.9/.test(await card('upgrade-file')), `firmware: ${await card('upgrade-file')}`);
    // A File made up by the page has no place on the disk, and a path is no File.
    const made = await page.evaluate(async () => { const out = []; for (const x of [new File(['x'], '/etc/passwd'), { dropped: '/etc/passwd' }, '/etc/passwd']) try { out.push(await window.imager.pickWindows('RK3576', x)); } catch (e) { out.push({ error: String(e) }); } return out; });
    check(made.every((x) => x && 'error' in x && !/passwd/.test(x.error)), `the page cannot name a file: ${JSON.stringify(made)}`);
  });
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
