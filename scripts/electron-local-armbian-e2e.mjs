// Armbian from a file on this computer, in the real app with no network at
// all: Armbian's list does not come, and its last row still works. Files that
// must be refused (cut short, no disk image, not what the .sha beside it
// says), an image whose name says another board, a file that is gone when it
// is to be written, and then a packed and an unpacked image over the whole
// eMMC of a pretend TaishanPi 1M (test/electron/fake-tspi1m-worker.ts), which
// must hold every byte of it. Back in Simple mode the file is not used.
//   npm run build && node scripts/electron-local-armbian-e2e.mjs [SCREENSHOT_DIR]
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), '本地 armbian '));
await build({ entryPoints: ['test/electron/fake-tspi1m-worker.ts'], define: { VIA_ROCKUSB: 'false' }, bundle: true, format: 'esm', platform: 'browser', target: 'chrome130', outfile: 'build/renderer/fake-tspi1m-worker.js', logLevel: 'warning' });
await build({ entryPoints: ['test/armbian-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { fakeArmbian } = await import(join(tmp, 'fixture.mjs'));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const put = (name, bytes) => { const p = join(tmp, name); writeFileSync(p, bytes); return p; };

// Different everywhere, so that a piece at the wrong place shows.
const image = Buffer.from(fakeArmbian());
for (let at = 40 << 9; at < 16384 << 9; at += 4096) image.writeUInt32LE(at, at);
for (let at = (32768 + 64) << 9; at < image.length - (40 << 9); at += 512) image.writeUInt32LE(at ^ 0x5a5a5a5a, at);
const NAME = 'Armbian_community_26.11.0-trunk.137_Lckfb-taishanpi_trixie_vendor_6.1.172_minimal.img';
const plain = put(NAME, image);
execFileSync('xz', ['-1', '-k', plain]);
const packed = `${plain}.xz`, xz = readFileSync(packed);
writeFileSync(`${packed}.sha`, `${sha(xz)} *${NAME}.xz\n`);
const files = {
  packed, plain,
  short: put('Armbian_26.11.0_Lckfb-taishanpi_trixie_vendor_6.1.172_minimal.img.xz', xz.subarray(0, xz.length >> 1)),
  text: put('notes.img', Buffer.alloc(200000, 'no image. ')),
  half: put('half.img', image.subarray(0, 1 << 20)),
  other: put('Armbian_community_26.11.0-trunk.137_Lckfb-taishanpi-4m_trixie_vendor_6.1.172_minimal.img', image),
  wrongSum: put('wrong.img', image),
  gone: put('my own build.img', image),
};
writeFileSync(`${files.wrongSum}.sha`, `${'1'.repeat(64)}  wrong.img\n`);

const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  // Nobody answers at this port: as without a network.
  WOA_IMAGER_TEST_ARMBIAN: JSON.stringify({ base: 'http://127.0.0.1:47113', key: { fingerprint: '', packet: '' } }), WOA_IMAGER_TEST_WORKER: 'fake-tspi1m-worker.js', XDG_CONFIG_HOME: join(tmp, 'config') };
delete env.ELECTRON_RUN_AS_NODE;
const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok' : 'FAIL'}: ${what}`); if (!ok) failures.push(what); };
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';
let app, page;
const body = () => page.evaluate(() => document.body.innerText);
const next = async () => { await page.waitForFunction((s) => document.querySelector(s)?.disabled === false, PRIMARY, { timeout: 30000 }); await page.click(PRIMARY); };
const off = () => page.evaluate((s) => document.querySelector(s)?.disabled, PRIMARY);
async function start(lang) {
  app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmp, 'data-'))}`], env });
  page = await app.firstWindow();
  page.setDefaultTimeout(60000);
  await page.evaluate((l) => { localStorage.setItem('lang', l); localStorage.setItem('theme', 'light'); }, lang);
  await page.reload();
  await page.evaluate(() => {
    const W = window.Worker;
    window.Worker = class extends W { constructor(...a) { super(...a); window.testWorker = this; } terminate() {} };
  });
  await page.click('label[for="board-tspi1m"]');
  await next();
  await page.click('label[for="task-armbian"]');
  await next();
  await page.waitForSelector('#armbian-from-file');
}
/** Picks the file as the dialog would give it; the text of the page afterwards. */
async function pick(path) {
  await app.evaluate((_e, p) => { process.env.WOA_IMAGER_TEST_PICK_ARMBIAN = p; }, path);
  await page.click('#armbian-local-choose');
  await page.waitForTimeout(200);
  await page.waitForFunction(() => document.getElementById('armbian-local-choose')?.disabled === false, null, { timeout: 60000 });
  return body();
}
async function shot(name) {
  if (!shots) return;
  for (const [zoom, w, h] of [['100', 1100, 750], ['150', 733, 500]]) {
    // At 150 % the window shows fewer of the page's pixels, each larger: the picture is the page at that size.
    await app.evaluate(({ BrowserWindow }, [w, h, z]) => { const b = BrowserWindow.getAllWindows()[0]; b.setMinimumSize(1, 1); b.setContentSize(Math.round(w * z), Math.round(h * z)); b.webContents.setZoomFactor(z); }, [w, h, Number(zoom) / 100]);
    await page.waitForTimeout(500);
    await page.evaluate(() => (document.querySelector('#armbian-local-choose') ?? document.querySelector('#s-armbian-local'))?.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(200);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
    writeFileSync(join(shots, `${name}-${zoom}.png`), Buffer.from(png, 'base64'));
  }
  await app.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]; b.webContents.setZoomFactor(1); b.setContentSize(1100, 750); });
}
/** From the file page over the review to the end of the run. */
async function write(end) {
  await next();
  await page.waitForSelector('#review-understood');
  // All of it, the closed "Details" too.
  const review = await page.evaluate(() => document.querySelector('.confirm-body').textContent);
  await page.click('label[for="review-understood"]');
  await next();
  const ask = page.locator('#confirm-go'), over = page.locator('#save-log');
  await ask.or(over).first().waitFor({ timeout: 180000 });
  let asked = '';
  if (await ask.count()) {
    asked = await page.evaluate(() => document.getElementById('confirm-window').textContent);
    if (end) end();
    await page.click('label[for="confirm-tick"]');
    await page.waitForFunction(() => !document.getElementById('confirm-go').disabled);
    await ask.click();
  }
  await over.waitFor({ timeout: 300000 });
  return { review, asked, text: await body() };
}
const onBoard = () => page.evaluate((bytes) => new Promise((resolve) => {
  window.testWorker.addEventListener('message', (e) => { if (e.data.type === 'sum') resolve(e.data); });
  window.testWorker.postMessage({ type: 'sum', bytes });
}), image.length);

try {
  await start('zh-CN');
  await page.waitForSelector('.armbian-again');
  check(await page.$('#armbian-offers') === null && await page.isEnabled('#armbian-from-file'), 'no list without a network, and a file of this computer can be chosen');
  await page.click('#armbian-from-file');
  check(await off() === true, 'the row alone is no image: Next stays off');
  await shot('1-没有网络');

  let t = await pick(files.short);
  check(/已损坏或不完整/.test(t) && await off(), 'an .img.xz that was cut short is refused');
  await shot('2-文件损坏');
  t = await pick(files.text);
  check(/不是磁盘映像/.test(t) && await off(), 'a file without a partition table is refused');
  t = await pick(files.half);
  check(/比它的分区表所说的短/.test(t) && await off(), 'an image that was cut short is refused');
  t = await pick(files.wrongSum);
  check(/与旁边的“wrong\.img\.sha”对不上/.test(t) && await off(), 'an image that is not the one of the .sha beside it is refused');

  t = await pick(files.other);
  check(/它是给另一块板/.test(t) && /4M/.test(t) && await off() === true, 'an image for another board: a warning, and Next stays off');
  check(/无法核对这个映像的来源/.test(t), 'without a .sha or .asc the page says that the source cannot be checked');
  await shot('3-别的板的映像');
  await page.click('label[for="armbian-local-other-ok"]');
  check(await off() === false, 'the person says it is for this board, and can go on');

  t = await pick(files.packed);
  check(t.includes(`${NAME}.xz`) && /6\.1\.172/.test(t) && /Debian 13/.test(t) && /与旁边的 \.sha 一致/.test(t) && !/另一块板/.test(t), 'the packed image: name, release, kernel, and the .sha matches');
  await shot('4-选好的映像');

  // Back in Simple mode the file does not count any more, and nothing uses it in silence.
  await page.click('#mode-toggle');
  await page.click('#mode-simple');
  // It begins at the board, which stays chosen.
  await page.waitForSelector('#s-boards');
  await next();
  await page.waitForSelector('#s-armbian-local');
  t = await body();
  check(!t.includes(NAME) && /可以切换到高级模式/.test(t) && await off() === true, 'in Simple mode the file is not chosen any more, and the page names Advanced mode');
  await shot('5-简单模式');
  await app.close();

  await start('zh-CN');
  await page.click('#armbian-from-file');
  await pick(files.packed);
  let r = await write();
  check(r.review.includes(NAME) && /与旁边的 \.sha 一致/.test(r.review), 'the last page names the file and how it was checked');
  check(/完成/.test(r.text) && r.asked.includes(NAME), 'the packed image is written');
  let there = await onBoard();
  check(there.sha256 === sha(image) && there.tailZeroed && there.resets === 1, `every byte of it is on the eMMC (${JSON.stringify(there)})`);
  await app.close();

  await start('en');
  await page.click('#armbian-from-file');
  t = await pick(files.plain);
  check(/cannot be checked/.test(t), 'the unpacked image beside no .sha of its own: said');
  r = await write();
  there = await onBoard();
  check(there.sha256 === sha(image), 'the unpacked image: every byte of it is on the eMMC');
  await app.close();

  await start('en');
  await page.click('#armbian-from-file');
  t = await pick(files.gone);
  check(t.includes('my own build.img') && await off() === false, 'a name of one\'s own is no error');
  rmSync(files.gone);
  r = await write();
  check(/"my own build\.img" is not there any more/.test(r.text) && !r.asked, 'the file is gone when it is to be written: said, before the board is touched');
  await app.close();
} catch (e) {
  failures.push(e.message);
  console.log(`FAIL: ${e.stack}\n${await body().catch(() => '')}`);
  await app?.close().catch(() => {});
} finally {
  rmSync('build/renderer/fake-tspi1m-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`FAIL:\n${failures.join('\n')}`); process.exit(1); }
console.log('PASS: Armbian from a file on this computer, without a network');
