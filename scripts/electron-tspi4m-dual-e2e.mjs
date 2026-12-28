// Windows and Armbian on the one eMMC of a TaishanPi 4M (RK3588), whose
// firmware is another project's (edk2-rk3588) and is on the board already.
// First closed, as the app has it: neither mode shows it, and the main process
// gives out no loader for it. Then opened as the catalog opens it, on a
// simulated board behind the Rockusb driver: the whole way in Simple mode in
// Chinese and in Advanced mode, with pictures of the pages, and every byte
// that matters looked at afterwards: the firmware's partition made longer over
// the place for Armbian's U-Boot, the U-Boot in it, the firmware and its place
// for a request untouched, the default system at sector 15872, Windows before
// Armbian. Then what must be refused: 32 GB, and a firmware without the
// one-shot start. No driver and no board take part.
//   npm run build && node scripts/electron-tspi4m-dual-e2e.mjs
// EVIDENCE: a folder for the pictures.
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import lzma from 'lzma-native';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { boardGone, keptStorage } from './lib/kept-storage.mjs';

const GiB = 1024 ** 3, SECTOR = 512, EMMC = 62008590336;
const tmp = mkdtempSync(join(tmpdir(), 'tspi4m dual '));
const helper = join(tmp, 'helper.mjs');
await build({ entryPoints: ['test/fake-rockusb-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: helper, logLevel: 'warning' });
await build({ stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
  export * from './test/rk3588-fixture'; export * from './test/armbian-server';
  export { freshVarStore, parseVarStore } from './src/woa/uefi-vars';` }, bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'lib.mjs'), logLevel: 'warning' });
const lib = await import(pathToFileURL(join(tmp, 'lib.mjs')).href);

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const shots = process.env.EVIDENCE ? resolve(process.env.EVIDENCE) : null;
if (shots) mkdirSync(shots, { recursive: true });

/** The start of the eMMC: the firmware with its table for this eMMC and the settings of a board that has started. */
function board(tag) {
  const img = Buffer.alloc(16 << 20);
  img.set(lib.rk3588Image());
  img.set(lib.rk3588Gpt(undefined, EMMC / SECTOR).primary);
  if (tag) img.set(new TextEncoder().encode('ArmbianOnce/1\0'), 64 * SECTOR + 0x2f0a0);
  img.fill(0, 2047 * SECTOR, 2048 * SECTOR); // the sector for a request
  img.set(lib.freshVarStore(), 15872 * SECTOR);
  return img;
}
const withStart = board(true), without = board(false);
const emmc = join(tmp, 'emmc.bin'), oldEmmc = join(tmp, 'emmc-old.bin');
writeFileSync(emmc, withStart);
writeFileSync(oldEmmc, without);
const iso = join(tmp, 'Win11_23H2_ARM64.iso');
writeFileSync(iso, await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));
const image = lib.bigImage(512 << 20), xz = join(tmp, 'armbian.img.xz');
await lib.writeXz(image, xz, lzma.createCompressor({ preset: 0 }));
const signature = await lib.signed(xz);
const armbian = await lib.armbianServer(xz, signature, 'tspi4m');

// Windows alone is open on a Windows PC, as published; both only with an entry in catalog/features.json.
const GATE = JSON.stringify({ open: { 'windows-emmc': ['tspi4m'] }, closed: [] });
const OPEN = JSON.stringify({ features: [{ feature: 'windows-armbian', boards: ['tspi4m'], on: true }] }), CLOSED = JSON.stringify({ features: [] });
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';
const body = (page) => page.evaluate(() => document.body.innerText);
let sessions = 0;

async function session(o, run) {
  const saved = join(tmp, 'after.bin'), log = join(tmp, 'board.jsonl'), n = ++sessions;
  for (const f of [saved, log]) rmSync(f, { force: true });
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: o.mode ?? 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_SHOW_PLATFORM: 'win32',
    WOA_IMAGER_FAKE_RK3588: resolve('test/fixtures/edk2-rk3588-features.json'), WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz'), WOA_IMAGER_TEST_PICK: iso,
    WOA_IMAGER_TEST_ARMBIAN: JSON.stringify({ base: armbian.base, key: signature.key }), WOA_IMAGER_FAKE_GATE: GATE, WOA_IMAGER_FAKE_FEATURES: o.features ?? OPEN,
    WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, helper]),
    FAKE_ROCKUSB: JSON.stringify({ pid: 0x350b, image: o.emmc ?? emmc, awayFor: 2, slowLoader: 1, savePages: saved, log, fillerFrom: 32 * 1024 * 1024, storages: { 1: o.bytes ?? EMMC } }),
    WOA_IMAGER_FAKE_PNP: JSON.stringify([{ productId: 0x350b, service: 'Rockusb' }]), XDG_CONFIG_HOME: join(tmp, 'config') };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${join(tmp, 'user')}`], env });
  const page = await app.firstWindow();
  // Tall enough for a whole page on one picture.
  if (shots) await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 1700));
  try {
    await page.evaluate((l) => localStorage.setItem('lang', l), o.lang ?? 'en');
    await page.reload();
    await page.waitForSelector('h2');
    await run(page);
  } catch (e) {
    console.log(await body(page).catch(() => ''));
    if (shots) await page.screenshot({ path: join(shots, `tspi4m-dual-broke-off-${n}.png`), fullPage: true }).catch(() => {});
    throw e;
  } finally {
    const g = await boardGone(log, saved);
    await app.close();
    if (g.pid !== null) check(g.code === 0 && g.whole, `board ${n}: it ended by itself, its storage saved whole`);
  }
  return saved;
}
const picture = async (page, name) => { if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: join(shots, `tspi4m-dual-${name}.png`), fullPage: true }); } };

/** Advanced mode up to its setup page. */
async function toSetup(page) {
  await page.click('label[for="board-tspi4m"]');
  await page.click(PRIMARY);
  await page.click('label[for="task-windows"]');
  await page.click(PRIMARY);
  await page.waitForSelector('.drop');
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /Choose a file|选择文件/.test(b.textContent))?.click(); });
  await page.waitForSelector('text=Windows 11 Pro');
  await page.click(PRIMARY);
  await page.click('label[for="first-oobe"]');
}
async function toReview(page) {
  await toSetup(page);
  await page.click('label[for="hybrid-on"]');
  await page.click('label[for="hybrid-Trixie_vendor_minimal"]');
  await page.waitForSelector('#hybrid-size');
  await page.waitForFunction(() => /minimal\.img\.xz/.test(document.body.textContent));
  await page.fill('#hybrid-size', '20');
  await page.click('label[for="hybrid-default-windows"]');
  await page.fill('#hybrid-timeout', '9');
  await picture(page, 'advanced-options');
  await page.click(PRIMARY);
  for (let i = 0; i < 4 && !(await page.$('#review-understood')); i++) { await page.click(PRIMARY); await page.waitForTimeout(300); }
  await page.waitForSelector('#review-understood');
  await picture(page, 'advanced-review');
  await page.click('label[for="review-understood"]');
}

/** Start, the question before erasing when it comes, and the end of the run. */
async function runIt(page, name) {
  // Simple mode looked for the board on the page before.
  if (name !== 'simple') await page.waitForSelector('#maskrom-live');
  await page.click(PRIMARY);
  const erase = page.locator('#confirm-go');
  await erase.or(page.locator('button:has-text("Try again"), button:has-text("重试")')).first().waitFor({ timeout: 300000 });
  let asked = '';
  if (await erase.count() === 1) {
    asked = await page.evaluate(() => document.getElementById('confirm-window').textContent);
    if (name) await picture(page, `${name}-question`);
    await page.click('label[for="confirm-tick"]');
    await erase.click();
  }
  await page.waitForSelector('button:has-text("Done"), button:has-text("完成"), button:has-text("Try again"), button:has-text("重试")', { timeout: 600000 });
  await picture(page, `${name ?? 'refused'}-end`);
  await page.click('.log button').catch(() => {});
  const log = await page.evaluate(() => document.querySelector('.log')?.textContent ?? '');
  return { asked, log, text: await body(page), done: await page.locator('button:has-text("Done"), button:has-text("完成")').count() === 1 };
}

/** What is on the eMMC after both were written: Armbian's share in GB, the default system and the time of the list. */
function onBoard(what, saved, gb, system, secs) {
  const { at, parts } = keptStorage(saved), by = Object.fromEntries(parts.map((p) => [p.name, p])), last = EMMC / SECTOR - 34;
  check(parts.map((p) => p.name).join() === 'uboot,WOA-STAGE-BOOT,WOA-STAGE-DATA,Armbian', `${what}: the partitions: ${parts.map((p) => `${p.name} ${p.first} to ${p.last}`).join(', ')}`);
  check(by.uboot.first === 2048 && by.uboot.last === 131071, `${what}: the firmware's partition holds the place for a U-Boot, sectors 65536 to 98303`);
  const a = by.Armbian;
  check((a.last - a.first + 1) * SECTOR === gb * GiB && a.first % 2048 === 0 && a.last <= last && a.last > last - 2 * 2048 && a.attributes === 4n, `${what}: Armbian has its ${gb} GB at the end, on a MiB, marked bootable`);
  check(by['WOA-STAGE-DATA'].last < a.first && (by['WOA-STAGE-BOOT'].first - 131072) * SECTOR >= 20 * GiB, `${what}: Windows has more than 20 GiB from sector 131072 on while it is staged`);
  check(at(65536, image.fit.length).equals(Buffer.from(image.fit)), `${what}: Armbian's U-Boot is in its place, whole`);
  check(at(34, (15872 - 34) * SECTOR).equals(withStart.subarray(34 * SECTOR, 15872 * SECTOR)), `${what}: the firmware and the sector for a request are as they were`);
  check(at(a.first, 4096).equals(Buffer.concat([Buffer.alloc(1024), Buffer.from(image.filled.find((f) => f.at === image.rootLba * SECTOR + 1024).data), Buffer.alloc(2048)])), `${what}: Armbian's root file system starts where its partition does`);
  const vars = Object.fromEntries(lib.parseVarStore(new Uint8Array(at(15872, 0x30000))).live.map((v) => [v.name, v.data[0]]));
  check(vars.DefaultBootOs === system && vars.OsPickerTimeout === secs, `${what}: the UEFI settings at sector 15872: ${JSON.stringify(vars)}`);
  const ini = at(by['WOA-STAGE-DATA'].first, 64 << 20).toString('latin1');
  for (const l of ['board=tspi4m', `fw_offset=${2048 * SECTOR}`, `fw_size=${(131071 - 2048 + 1) * SECTOR}`, 'windows_offset_kb=65536', `linux_offset=${a.first * SECTOR}`, 'compact=0', 'os_setup_pending=auto']) check(ini.includes(`\r\n${l}\r\n`), `${what}: the install on the board reads ${l}`);
}

try {
  await session({ features: CLOSED }, async (page) => {
    await toSetup(page);
    check(await page.$('#hybrid-on') === null && !/Armbian/.test(await page.evaluate(() => document.querySelector('.pf-v6-c-wizard__main').textContent)), 'closed: Advanced mode does not mention it');
    const loader = await page.evaluate(() => window.imager.getLoader('rk3588_spl_loader.bin', { board: 'tspi4m', fn: 'windows-armbian' }));
    check(!!loader.error, 'closed: the main process gives out no loader for it');
    await picture(page, 'closed-advanced');
  });
  await session({ features: CLOSED, mode: 'simple' }, async (page) => {
    await page.click('#s-board-tspi4m');
    await page.click(PRIMARY);
    await page.click('#s-task-windows');
    check(await page.$('#s-systems-both') === null, 'closed: nor does Simple mode');
  });

  // Simple mode, in Chinese: everything the app recommends, Armbian as the default.
  const simple = await session({ mode: 'simple', lang: 'zh-CN' }, async (page) => {
    await page.click('#s-board-tspi4m');
    await page.click(PRIMARY);
    await page.click('#s-task-windows');
    await page.click('#s-win');
    await page.waitForSelector('#s-win-ok');
    await page.click('label[for="s-systems-both"]');
    await page.waitForSelector('#hybrid-size');
    await page.waitForSelector('#hybrid-default-armbian:not([disabled])');
    await picture(page, 'simple-options-nothing-chosen');
    await page.click('label[for="hybrid-default-armbian"]');
    await picture(page, 'simple-options');
    check(/启动设置 > 默认系统/.test(await body(page)), 'Simple mode names the place in this firmware\'s menu');
    for (let i = 0; i < 4 && !(await page.$('#s-understand')); i++) { await page.click(PRIMARY); await page.waitForTimeout(400); }
    await page.waitForSelector('#s-understand');
    await picture(page, 'simple-confirm');
    await page.click('label[for="s-understand"]');
    const r = await runIt(page, 'simple');
    check(r.done && /Armbian/.test(r.asked), 'Simple mode: Windows and Armbian are on the eMMC');
    if (!r.done) console.log(r.text, r.log);
    check(/ArmbianOnce\/1 found in the SPL on the eMMC/.test(r.log), 'the firmware on the board was looked at first');
  });
  onBoard('Simple mode', simple, 24, 5, 5);

  const advanced = await session({}, async (page) => {
    await toReview(page);
    const r = await runIt(page, 'advanced');
    check(r.done, 'Advanced mode: Windows and Armbian are on the eMMC');
    if (!r.done) console.log(r.text, r.log);
  });
  onBoard('Advanced mode', advanced, 20, 0, 9);

  for (const [what, o, words] of [
    ['32 GB', { bytes: 31272730624, lang: 'zh-CN' }, /eMMC 只有 31\.3 GB.*装不下 Windows 加 Armbian.*64 GB.*没有写入任何内容/s],
    ['a firmware without the one-shot start', { emmc: oldEmmc, lang: 'zh-CN' }, /启动固件太旧，不能在 Windows 旁边启动 Armbian.*保留分区表.*没有写入任何内容/s],
  ]) {
    const saved = await session(o, async (page) => {
      await toReview(page);
      const r = await runIt(page);
      check(!r.done && r.asked === '' && words.test(r.text), `${what}: refused before the question, with the reason`);
      if (!words.test(r.text)) console.log(r.text, r.log);
    });
    const before = o.emmc ? without : withStart;
    check([...keptStorage(saved).pages].every(([p, x]) => { const w = Buffer.alloc(65536); before.copy(w, 0, p * 65536, (p + 1) * 65536); return x.equals(w); }), `${what}: nothing was written`);
  }
} catch (e) {
  console.log(`FAIL: ${e.stack ?? e.message}`);
  failures++;
} finally {
  armbian.server.close();
  armbian.server.closeAllConnections();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
