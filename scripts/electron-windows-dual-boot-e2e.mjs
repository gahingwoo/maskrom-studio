// Windows and Armbian on the one eMMC of a TaishanPi 3M, from a Windows PC:
// opened by the release catalog as it would be for a released app (no test
// mode). The pages, the ISO, Armbian's index, signature and .img.xz from a
// local server that breaks the first download off, the unpacking (more than
// 4 GiB), the layout for 64 GB, the U-Boot in the slot at 32 MiB, the default
// system in the UEFI settings, the read-back and the restart; every byte of
// it is then looked at on the simulated board. Then what must be refused: an
// eMMC of 32 GB, and kept firmware that cannot start Armbian. Then the same with
// Armbian images of this computer in place of the list: packed and with a name
// of one's own on the 3M's eMMC, one with two partitions refused when it is
// chosen, and packed onto the CM5-IO's SD card (a file stands for it). CI runs it on
// Linux, shown as Windows, and on Windows itself. The folders have spaces and
// Chinese characters in their names. No Rockusb driver and no board take part.
//   npm run build && node scripts/electron-windows-dual-boot-e2e.mjs
// ROOT_MIB: the size of Armbian's root file system (4608).
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import lzma from 'lzma-native';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { boardGone, boardLog, keptStorage, rangeMap } from './lib/kept-storage.mjs';

const GiB = 1024 ** 3;
const ARMBIAN_GB = 24;
const tmp = mkdtempSync(join(tmpdir(), '双系统 e2e '));
const helper = join(tmp, 'helper.mjs');
await build({ entryPoints: ['test/fake-rockusb-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: helper, logLevel: 'warning' });
await build({ stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
  export * from './test/edk2-fixture'; export * from './test/armbian-server'; export { fakeArmbian } from './test/armbian-fixture';
  export { parseVarStore } from './src/woa/uefi-vars';` }, bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'lib.mjs'), logLevel: 'warning' });
const lib = await import(pathToFileURL(join(tmp, 'lib.mjs')).href);

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const began = Date.now();
const note = (what) => console.log(`[${((Date.now() - began) / 1000).toFixed(0)} s] ${what}`);

// The firmware of the release: its SPL can start Armbian from the slot, its settings list has the default system.
const fw = lib.edk2Image({ version: '0.5.0', boot: true });
fw.set(new TextEncoder().encode('ArmbianOnce/1\0'), 64 * 512 + 0x2f0a0);
const firmware = join(tmp, 'TaishanPi3M-emmc-edk2-0.5.0.img');
writeFileSync(firmware, fw);
const features = JSON.parse(readFileSync('test/fixtures/edk2-features.json', 'utf8'));
const tspi = features.boards.TaishanPi3M;
tspi.firmwareVersion = 'rk3576-TaishanPi3M-0.5.0';
tspi.settings.options.push(...JSON.parse(readFileSync('test/fixtures/edk2-boot-options.json', 'utf8')).options);
const featuresFile = join(tmp, 'features.json');
writeFileSync(featuresFile, JSON.stringify(features));
const iso = join(tmp, 'Win11 23H2 中文 ARM64.iso');
writeFileSync(iso, await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));

const image = lib.bigImage(Number(process.env.ROOT_MIB ?? 4608) * (1 << 20));
const xz = join(tmp, 'armbian.img.xz');
await lib.writeXz(image, xz, lzma.createCompressor({ preset: 0 }));
const signature = await lib.signed(xz);
const armbian = await lib.armbianServer(xz, signature);
note(`Armbian's image: ${image.size} bytes, ${statSync(xz).size} as .xz`);

const factoryEmmc = join(tmp, 'emmc.bin');
writeFileSync(factoryEmmc, readFileSync('test/fixtures/tspi3m-emmc-head.bin'));
// A board that has this app's firmware from before the Armbian start (no tag in its SPL).
const oldFirmwareEmmc = join(tmp, 'emmc-old.bin');
writeFileSync(oldFirmwareEmmc, lib.edk2Image({ version: '0.4.1', boot: true }));

// Images of this computer: smaller, everything in them known.
const own = lib.bigImage(64 << 20);
const ownBytes = Buffer.alloc(own.size);
for (const f of own.filled) ownBytes.set(f.data, f.at);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const ownXz = (slug) => join(tmp, `Armbian_community_26.11.0-trunk.999_${slug}_trixie_vendor_6.1.172_minimal.img.xz`);
for (const slug of ['Lckfb-taishanpi-3m', 'Armsom-cm5-io']) await lib.writeXz(own, ownXz(slug), lzma.createCompressor({ preset: 0 }));
writeFileSync(`${ownXz('Armsom-cm5-io')}.sha`, `${sha(readFileSync(ownXz('Armsom-cm5-io')))}  x.img.xz\n`);
const ownNamed = join(tmp, '自己编译 my build.img');
writeFileSync(ownNamed, ownBytes);
const twoParts = join(tmp, 'two partitions.img');
writeFileSync(twoParts, lib.fakeArmbian({ parts: 2 }));
// The CM5-IO's firmware, and a file for its SD card.
const fwCm5 = lib.edk2Image({ dt: 'rk3576-armsom-cm5-io', version: '0.5.0', boot: true });
fwCm5.set(new TextEncoder().encode('ArmbianOnce/1\0'), 64 * 512 + 0x2f0a0);
const firmwareCm5 = join(tmp, 'CM5IO-emmc-edk2-0.5.0.img');
writeFileSync(firmwareCm5, fwCm5);
const card = join(tmp, 'card.bin');
const reader = { device: '/dev/sdy', description: 'SD card reader', size: 32e9, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null };

const OPEN = JSON.stringify({ open: { 'windows-armbian': ['tspi3m', 'cm5io'], 'windows-emmc': ['cm5io'] }, closed: [] });
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';
const body = (page) => page.evaluate(() => document.body.innerText);
const userData = join(tmp, '用户 data');
// EVIDENCE: a folder that gets, for every session, what the board took, how it ended, a map of its storage and the app's log.
const evidence = process.env.EVIDENCE ? resolve(process.env.EVIDENCE) : null;
if (evidence) mkdirSync(evidence, { recursive: true });
let sessions = 0, appLog = '';

async function session(o, run) {
  const saved = join(tmp, 'after.bin'), log = join(tmp, 'board.jsonl'), n = ++sessions;
  for (const f of [saved, log]) rmSync(f, { force: true });
  appLog = '';
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
    WOA_IMAGER_TEST_FIRMWARE: o.firmware ?? firmware, WOA_IMAGER_TEST_WINPE: resolve(`test/fixtures/winpe-small${o.oldWinpe ? '' : '-checks'}.img.xz`), WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_SHOW_PLATFORM: 'win32',
    WOA_IMAGER_TEST_FEATURES: featuresFile, WOA_IMAGER_TEST_ARMBIAN: JSON.stringify({ base: armbian.base, key: signature.key }), WOA_IMAGER_FAKE_GATE: o.gate,
    ...(o.own ? { WOA_IMAGER_TEST_PICK_ARMBIAN: o.own } : {}), ...(o.card ? { WOA_IMAGER_TEST_CARD: card, WOA_IMAGER_FAKE_DRIVES: JSON.stringify([reader]) } : {}),
    WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, helper]),
    FAKE_ROCKUSB: JSON.stringify({ image: o.emmc ?? factoryEmmc, awayFor: 2, slowLoader: 1, savePages: saved, log, fillerFrom: 32 * 1024 * 1024, storages: { 1: o.bytes ?? 62008590336 } }),
    WOA_IMAGER_FAKE_PNP: JSON.stringify([{ productId: 0x350e, service: 'Rockusb' }]), XDG_CONFIG_HOME: join(tmp, 'config') };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env });
  const page = await app.firstWindow();
  try {
    await page.evaluate((l) => localStorage.setItem('lang', l), o.lang ?? 'en');
    await page.reload();
    await page.waitForSelector('h2');
    await run(page);
  } catch (e) {
    console.log(await body(page).catch(() => ''));
    throw e;
  } finally {
    // The board ends with its job. Waited for before the app is closed: Windows kills what still runs of it then.
    const g = await boardGone(log, saved);
    await app.close();
    note(`board ${n}: ${g.pid === null ? 'none was started' : `exit code ${g.code}, ${g.size} bytes saved, last: ${JSON.stringify(g.last)}`}`);
    if (g.pid !== null) check(g.code === 0 && g.whole, `board ${n}: it ended by itself before the app was closed, its storage saved whole after the last write`);
    if (evidence) {
      if (existsSync(log)) copyFileSync(log, join(evidence, `board-${n}.jsonl`));
      writeFileSync(join(evidence, `map-${n}.txt`), `${JSON.stringify(g)}\n${rangeMap(log, saved)}\n`);
      writeFileSync(join(evidence, `app-${n}.log`), appLog);
    }
  }
  return saved;
}

/** The pages up to the review, Armbian chosen beside Windows. */
async function toReview(page, o = {}) {
  await page.click(`label[for="board-${o.board ?? 'tspi3m'}"]`);
  await page.click(PRIMARY);
  await page.click('label[for="task-windows"]');
  await page.click(PRIMARY);
  await page.waitForSelector('.drop');
  await page.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /Choose a file|选择文件/.test(b.textContent))?.click(); });
  await page.waitForSelector('text=Windows 11 Pro');
  await page.click(PRIMARY);
  await page.click('label[for="first-oobe"]');
  if (o.keepFirmware) await page.click('label[for="fresh-on"]');
  await page.click('label[for="hybrid-on"]');
  if (o.own) {
    await page.click('label[for="hybrid-local"]');
    await page.click('#armbian-local-choose');
    await page.waitForFunction(() => document.querySelector('dl[aria-label="Armbian image"], dl[aria-label="Armbian 映像"]') || document.querySelector('#armbian-local-error'), null, { timeout: 60000 });
    if (o.stopAtImage) return;
  } else {
    await page.click('label[for="hybrid-Trixie_vendor_minimal"]');
    await page.waitForFunction(() => /minimal\.img, /.test(document.body.textContent) || /minimal\.img\.xz/.test(document.body.textContent));
  }
  if (!o.card) { await page.waitForSelector('#hybrid-size'); await page.fill('#hybrid-size', String(ARMBIAN_GB)); }
  await page.click(`label[for="hybrid-default-${o.card ? 'windows' : 'armbian'}"]`);
  if (!o.card) await page.fill('#hybrid-timeout', '7');
  await page.click(PRIMARY);
  for (let i = 0; i < 4 && !(await page.$('#review-understood')); i++) { await page.click(PRIMARY); await page.waitForTimeout(300); }
  await page.waitForSelector('#review-understood');
  if (o.card) await page.click('label[for="sd-/dev/sdy"]');
  await page.click('label[for="review-understood"]');
}

/** Start, the question before erasing when it comes, and the end of the run. */
async function runIt(page, end) {
  await page.waitForSelector('#maskrom-live');
  await page.click(PRIMARY);
  const erase = page.locator('#confirm-go');
  await erase.or(page.locator('button:has-text("Try again"), button:has-text("重试")')).first().waitFor({ timeout: 600000 });
  let asked = '';
  if (await erase.count() === 1) { asked = await page.evaluate(() => document.getElementById('confirm-window').textContent); note('the board answered'); await page.click('label[for="confirm-tick"]'); await erase.click(); }
  await page.waitForSelector('button:has-text("Done"), button:has-text("完成"), button:has-text("Try again"), button:has-text("重试")', { timeout: end });
  note('the run ended');
  await page.click('.log button').catch(() => {});
  const log = appLog = await page.evaluate(() => document.querySelector('.log')?.textContent ?? '');
  return { asked, log, text: await body(page), done: await page.locator('button:has-text("Done"), button:has-text("完成")').count() === 1 };
}
const downloads = () => armbian.asked.filter((x) => x.startsWith('GET https://dl.armbian.com/lckfb-taishanpi-3m/Trixie_vendor_minimal') && !/\.(sha|asc)$/.test(x) && !/ bytes=\d+-\d+$/.test(x));

/** One of the parts that do not need each other: what breaks off in it does not hide the next. */
const part = async (what, run) => { try { await run(); } catch (e) { check(false, `${what}: broke off: ${e.stack ?? e.message}`); } };
/** Every byte of the root file system: what the image has where it is filled, zeros everywhere else. */
function rootOnBoard(saved, image) {
  const { pages, at, parts } = keptStorage(saved), a = parts.find((p) => p.name === 'Armbian'), root = image.rootLba * 512;
  let wrong = 0, filled = 0;
  const expected = (from, n) => {
    const out = Buffer.alloc(n);
    for (const f of image.filled) {
      const x = Math.max(from, f.at), y = Math.min(from + n, f.at + f.data.length);
      if (x < y) out.set(f.data.subarray(x - f.at, y - f.at), x - from);
    }
    return out;
  };
  for (const [page, data] of pages) {
    const from = page * 65536 - a.first * 512;
    if (from < 0 || from >= image.rootBytes) continue;
    filled++;
    if (!data.equals(expected(root + from, 65536))) wrong++;
  }
  for (const f of image.filled) for (let o = 0; f.at >= root && f.at < root + image.rootBytes && o < f.data.length; o += 65536) {
    const n = Math.min(65536, f.data.length - o);
    if (!at(a.first + Math.floor((f.at - root + o) / 512), n).equals(Buffer.from(f.data.subarray(o, o + n)))) wrong++;
  }
  check(filled > (image.rootBytes > 256 << 20 ? 90 : 60) && wrong === 0, `Armbian's root file system is the image's, also past 4 GiB (${image.rootBytes} bytes, ${filled} blocks that are not empty, ${wrong} wrong)`);
}

try {
  // Closed, as in the release now: said on the page, and nothing is downloaded.
  await session({ gate: JSON.stringify({ open: {}, closed: [] }) }, async (page) => {
    await toReview(page);
    check(await page.isDisabled(PRIMARY) && await page.locator('#maskrom-live').count() === 0, 'closed in the catalog: it cannot be started');
    const loader = await page.evaluate(() => window.imager.getLoader('rk3576_spl_loader.bin', { board: 'tspi3m', fn: 'windows-armbian' }));
    check(!!loader.error && downloads().length === 0, 'the main process gives out no loader, and nothing was downloaded');
  });

  // Opened by the catalog: the whole way.
  const saved = await session({ gate: OPEN }, async (page) => {
    await toReview(page);
    check(!/Test: MaskROM/.test(await body(page)), 'opened by the catalog: nothing says test');
    const r = await runIt(page, 1500000);
    check(/Armbian/.test(r.asked) && /edk2-rk3576 0\.5\.0 written first/.test(r.asked), 'the page asks before it erases, with the firmware and Armbian named');
    check(r.done, 'Windows and Armbian are on the eMMC');
    if (!r.done || process.env.DEBUG_E2E) console.log(r.text, r.log);
    check(/ArmbianOnce\/1 found in the SPL of the firmware written/.test(r.log), 'the firmware written can start Armbian from the slot');
    check(/UEFI settings set with the firmware: [^\n]*DefaultBootOs, OsPickerTimeout/.test(r.log), 'the default system goes in with the firmware');
    check(/Read back and compared \d+ bytes within the first 32 MiB: all equal/.test(r.log), 'the first 32 MiB read back and compared');
    check(/Reset Device OK/.test(r.log), 'the board is restarted');
    check(/The board compares all of it with what was sent before it installs Windows/.test(r.text) && !/the board does not check it/.test(r.text), 'the page says that the board checks the Armbian part');
    for (const l of r.log.match(/Write: [\d.]+ MB in [\d.]+ s, [\d.]+ MB\/s/g) ?? []) console.log(`  ${l}`);
  });
  const d = downloads();
  check(d.length === 2 && / bytes=[1-9]\d*-$/.test(d[1]), `the download that broke off went on where it stopped (${d.map((x) => x.replace(/^\S+ \S+ ?/, '') || 'whole').join(', ')})`);

  // What the app says it wrote, and what the board took.
  const took = boardLog(join(tmp, 'board.jsonl')).filter((x) => x.wrote).map((x) => x.wrote), said = [...appLog.matchAll(/Write: ([\d.]+) MB in/g)].reduce((s, m) => s + Number(m[1]), 0), bytes = took.reduce((s, w) => s + w.bytes, 0);
  check(Math.abs(bytes / 1e6 - said) < 1, `the board took what the app sent (${bytes} bytes in ${took.reduce((s, w) => s + w.commands, 0)} commands; the app says ${said.toFixed(1)} MB)`);

  const { at, parts } = keptStorage(saved);
  const by = Object.fromEntries(parts.map((p) => [p.name, p]));
  const sectors = 62008590336 / 512;
  check(at(1, 8).toString() === 'EFI PART' && parts.map((p) => p.name).join() === 'firmware,WOA-STAGE-BOOT,WOA-STAGE-DATA,Armbian', `the partitions: ${parts.map((p) => `${p.name} ${p.first} to ${p.last}`).join(', ')}`);
  const a = by.Armbian;
  check((a.last - a.first + 1) * 512 === ARMBIAN_GB * GiB && a.first % 2048 === 0 && a.last <= sectors - 34 && a.last > sectors - 34 - 2 * 2048 && a.attributes === 4n, 'Armbian has its 24 GB at the end of the 64 GB, on a MiB, marked bootable');
  check(by['WOA-STAGE-DATA'].last < a.first && (by['WOA-STAGE-BOOT'].first - 131072) * 512 >= 32 * GiB, 'Windows has more than 32 GB before the staging partitions');
  check(at(sectors - 1, 8).toString() === 'EFI PART', 'the second partition table is in the last sector');
  check(at(65536, image.fit.length).equals(Buffer.from(image.fit)), 'Armbian\'s U-Boot is in the slot at 32 MiB, whole');
  rootOnBoard(saved, image);
  const vars = Object.fromEntries(lib.parseVarStore(new Uint8Array(at(43648, 0x30000))).live.map((v) => [v.name, v.data[0]]));
  check(vars.DefaultBootOs === 5 && vars.OsPickerTimeout === 7, `the UEFI settings: ${JSON.stringify(vars)}`);
  const ini = at(by['WOA-STAGE-DATA'].first, 64 << 20).toString('latin1');
  check(ini.includes(`\r\nlinux_offset=${a.first * 512}\r\n`) && ini.includes('\r\nos_setup_pending=auto\r\n'), 'the install on the board knows Armbian\'s partition, and holds Armbian back until Windows is set up');
  // What the board will compare: these values against what is really on its storage.
  for (const k of ['linux', 'uboot']) {
    const of = (x) => new RegExp(`\\r\\n${k}_${x}=(\\S+)\\r\\n`).exec(ini)?.[1], from = Number(of('offset')), n = Number(of('bytes')), h = createHash('sha256');
    for (let o = 0; o < n; o += 1 << 20) h.update(at((from + o) / 512, Math.min(1 << 20, n - o)));
    check(n > 0 && h.digest('hex') === of('sha256'), `the SHA-256 the board gets for ${k} is that of the ${n} bytes at ${from} on its storage`);
  }

  // A board with 32 GB: refused with the reason, in both languages, nothing written.
  for (const [lang, words] of [['en', /The eMMC on this board has 31\.3 GB .*too small for Windows and Armbian together.*64 GB or more.*Nothing was written/s], ['zh-CN', /eMMC 只有 31\.3 GB.*装不下 Windows 加 Armbian.*64 GB.*没有写入任何内容/s]]) {
    const small = await session({ gate: OPEN, bytes: 31272730624, lang }, async (page) => {
      await toReview(page);
      const r = await runIt(page, 60000);
      check(!r.done && r.asked === '' && words.test(r.text), `32 GB, ${lang}: refused before the question, with the reason`);
      if (!words.test(r.text)) console.log(r.text, r.log);
    });
    const before = readFileSync(factoryEmmc);
    const s = keptStorage(small);
    check([...s.pages].every(([p, x]) => { const w = Buffer.alloc(65536); before.copy(w, 0, p * 65536, (p + 1) * 65536); return x.equals(w); }), `32 GB, ${lang}: nothing was written`);
  }
  check(downloads().length === 2, 'and the image is not downloaded again');
  const cached = readdirSync(join(userData, 'images', 'armbian'));
  check(cached.length === 2, `one unpacked image in the cache, nothing left over (${cached.join(', ')})`);

  // Firmware kept that is too old to start Armbian: said before anything is written.
  await session({ gate: OPEN, emmc: oldFirmwareEmmc }, async (page) => {
    await toReview(page, { keepFirmware: true });
    const r = await runIt(page, 60000);
    check(!r.done && r.asked === '' && /cannot start Armbian from the eMMC/.test(r.text), 'firmware kept that cannot start Armbian: refused before the question');
    if (!/cannot start Armbian from the eMMC/.test(r.text)) console.log(r.text, r.log);
  });
  // Images of this computer beside Windows on the 3M's eMMC: packed, and unpacked with a name of one's own.
  // The second one with an older WinPE, which cannot check Armbian: nothing is said that is not so.
  for (const [what, file] of [['packed', ownXz('Lckfb-taishanpi-3m')], ['a name of one\'s own', ownNamed]]) await part(what, async () => {
    // The unpacked WinPE is kept by the release's SHA-256, which stays the same here.
    if (file === ownNamed) rmSync(join(userData, 'images', 'winpe'), { recursive: true, force: true });
    const kept = await session({ gate: OPEN, own: file, oldWinpe: file === ownNamed }, async (page) => {
      await toReview(page, { own: file });
      const r = await runIt(page, 1500000);
      check(r.done && r.asked.includes(file.split(/[\\/]/).pop().replace(/\.xz$/, '')), `this computer's image, ${what}: Windows and Armbian are on the eMMC, and the question names the file`);
      if (!r.done) console.log(r.text, r.log);
      const checks = /The board compares all of it with what was sent/.test(r.text), not = /the board does not check it/.test(r.text);
      check(file === ownNamed ? not && !checks : checks && !not, `${what}: the page says whether the board checks Armbian`);
    });
    const s = keptStorage(kept);
    check(s.parts.map((p) => p.name).join() === 'firmware,WOA-STAGE-BOOT,WOA-STAGE-DATA,Armbian', `${what}: the partitions of Windows and Armbian`);
    check(s.at(65536, own.fit.length).equals(Buffer.from(own.fit)), `${what}: its U-Boot is in the firmware's slot, whole`);
    rootOnBoard(kept, own);
  });

  // One with a separate boot partition: said when it is chosen, with what to do.
  await part('two partitions', () => session({ gate: OPEN, own: twoParts, lang: 'zh-CN' }, async (page) => {
    await toReview(page, { own: twoParts, stopAtImage: true });
    await page.waitForSelector('#armbian-parts');
    const t = await body(page);
    check(/有多个分区/.test(t) && /BOOTSIZE=0/.test(t) && await page.isDisabled(PRIMARY), 'two partitions: refused when it is chosen, with the reason and how to build it');
  }));

  // The CM5-IO: Windows on the eMMC, this computer's image on the SD card, whole.
  await part('CM5-IO', async () => {
  const cm5 = await session({ gate: OPEN, own: ownXz('Armsom-cm5-io'), firmware: firmwareCm5, card: true }, async (page) => {
    await toReview(page, { board: 'cm5io', own: ownXz('Armsom-cm5-io'), card: true });
    check(/matches the \.sha beside it/.test(await page.evaluate(() => document.querySelector('.confirm-body').textContent)), 'CM5-IO: the last page says how the image was checked');
    const r = await runIt(page, 1500000);
    check(r.done, 'CM5-IO: Windows on the eMMC, Armbian on the card');
    if (!r.done) console.log(r.text, r.log);
  });
  check(readFileSync(card).equals(ownBytes), `CM5-IO: the card holds every byte of the image (${ownBytes.length})`);
  check(keptStorage(cm5).parts.map((p) => p.name).join() === 'firmware,WOA-STAGE-BOOT,WOA-STAGE-DATA', 'CM5-IO: only Windows is on the eMMC');
  });
} catch (e) {
  console.log(`FAIL: ${e.stack ?? e.message}`);
  failures++;
} finally {
  armbian.server.close();
  armbian.server.closeAllConnections();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
note('end');
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
