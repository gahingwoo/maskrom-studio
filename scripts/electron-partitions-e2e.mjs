// The Partitions page in the real app against a pretend TaishanPi 3M with a
// factory system (test/electron/fake-partition-worker.ts): page, worker, main
// process and files are the real ones. After each step the whole pretend eMMC
// is compared with what it held before: only the chosen sectors may differ.
//   1. the table with what is in each partition;
//   2. a backup with its checksum file;
//   3. a file to one partition, the old content saved first;
//   4. U-Boot's partition: named, and written only once it is ticked;
//   5. an erase, and a confirmation that is refused;
//   6. the partition table as a target: refused;
//   7. the table saved as GPT and parameter.txt, a changed one imported;
//   8. several files at once, each to the partition with its name, and the same files offered again at the next start;
//   9. as on Windows: closed, with the reason.
// VIA_ROCKUSB=1: the same through the Windows way (src/rockusb), simulated.
//   npm run build && node scripts/electron-partitions-e2e.mjs
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const WORKER = 'fake-partition-worker.js';
await build({ entryPoints: ['test/electron/fake-partition-worker.ts'], define: { VIA_ROCKUSB: String(process.env.VIA_ROCKUSB === '1'), FILLER_FROM: '0' }, bundle: true, format: 'esm', platform: 'browser',
  target: 'chrome130', outfile: `build/renderer/${WORKER}`, logLevel: 'warning' });
const tmp = mkdtempSync(join(tmpdir(), 'parts-e2e-'));
const saved = join(tmp, 'saved');
mkdirSync(saved);
const file = join(tmp, 'oem.img');
const table = join(tmp, 'table');
const many = ['boot.img', 'rk3576-oem.img', 'notes.bin'].map((f) => join(tmp, 'many', f));
mkdirSync(join(tmp, 'many'));
const MiB = 1 << 20;
const sha = (b) => createHash('sha256').update(b).digest('hex');

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const env = (more = {}) => {
  const e = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_TEST_WORKER: WORKER,
    WOA_IMAGER_TEST_PARTS: JSON.stringify({ file, files: many, table, saveDir: saved }), XDG_CONFIG_HOME: join(tmp, 'config'), ...more };
  delete e.ELECTRON_RUN_AS_NODE;
  return e;
};
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary';
async function open(more = {}) {
  const app = await electron.launch({ args: ['.'], env: env(more) });
  const page = await app.firstWindow();
  page.on('pageerror', (e) => { console.log(`page error: ${e.message}`); failures++; });
  await page.evaluate(() => localStorage.setItem('lang', 'en'));
  await page.reload();
  await page.waitForSelector('h2');
  await page.click('label[for="board-tspi3m"]');
  await page.click(NEXT);
  await page.click('label[for="task-partitions"]');
  await page.click(NEXT);
  return { app, page };
}
/** The pretend eMMC, 1 MiB blocks by number. */
const blocks = async (page) => new Map((await page.evaluate(async () => {
  const db = await new Promise((r) => { const o = indexedDB.open('pretend-board', 1); o.onsuccess = () => r(o.result); });
  const out = await new Promise((r) => {
    const a = [];
    const c = db.transaction('blocks').objectStore('blocks').openCursor();
    c.onsuccess = () => { if (!c.result) { r(a); return; } let s = ''; const v = c.result.value; for (let i = 0; i < v.length; i += 32768) s += String.fromCharCode(...v.subarray(i, i + 32768)); a.push([Number(c.result.key), btoa(s)]); c.result.continue(); };
  });
  db.close();
  return out;
})).map(([k, v]) => [k, Buffer.from(v, 'base64')]));
/** Whether `now` is `before` with these writes in it and nothing else. */
function only(before, now, writes) {
  const want = new Map([...before].map(([k, v]) => [k, Buffer.from(v)]));
  for (const { at, data } of writes) {
    for (let done = 0; done < data.length;) {
      const k = Math.floor((at + done) / MiB), off = (at + done) % MiB, n = Math.min(MiB - off, data.length - done);
      if (!want.has(k)) want.set(k, Buffer.alloc(MiB));
      data.copy(want.get(k), off, done, done + n);
      done += n;
    }
  }
  const zero = Buffer.alloc(MiB);
  return [...new Set([...want.keys(), ...now.keys()])].every((k) => (want.get(k) ?? zero).equals(now.get(k) ?? zero));
}
const text = (page, sel = 'body') => page.evaluate((s) => document.querySelector(s)?.innerText ?? '', sel);
const idle = async (page) => { await page.waitForSelector('#parts-result', { timeout: 60000 }); await page.waitForSelector('#parts-start', { timeout: 60000 }); };
const choose = async (page, row, action) => { await page.click(`#part-${row} input[type="radio"]`); await page.click(`label[for="parts-action-${action}"]`); };
const newest = (re) => readdirSync(saved).filter((f) => re.test(f)).sort().at(-1);

const { app, page } = await open();
try {
  await page.click(NEXT);
  await page.waitForSelector('#parts-table', { timeout: 60000 });
  const rows = await page.evaluate(() => [...document.querySelectorAll('#parts-table tbody tr')].map((r) => [...r.querySelectorAll('td')].slice(1).map((c) => c.innerText.trim())));
  check(rows.length === 6 && rows[0][0] === 'uboot' && rows[0][1] === '0x00004000' && /4\.0 MiB|4 MiB/.test(rows[0][2]) && /FIT/.test(rows[0][3]) && /rootfs/.test(rows[4][3]), `the table: ${JSON.stringify(rows)}`);
  let before = await blocks(page);

  await choose(page, 3, 'backup');
  await page.click('#parts-start');
  await idle(page);
  const boot = newest(/^tspi3m-boot-.*\.img$/);
  const want = Buffer.concat([13, 14, 15, 16].map((k) => before.get(k) ?? Buffer.alloc(MiB)));
  check(!!boot && readFileSync(join(saved, boot)).equals(want), `a backup of boot, byte for byte (${boot})`);
  check(readFileSync(join(saved, `${boot}.sha256`), 'utf8') === `${sha(want)}  ${boot}\n`, 'with its checksum file');
  check(only(before, await blocks(page), []), 'the backup wrote nothing to the board');

  const oem = Buffer.from(randomBytes(MiB + 1000));
  writeFileSync(file, oem);
  await choose(page, 4, 'write');
  check(await page.isDisabled('#parts-start'), 'no write without a file');
  await page.click('#parts-file');
  await page.waitForSelector('#parts-file-ok, #parts-file-bad');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-confirm', { timeout: 60000 });
  check(/TaishanPi 3M/.test(await text(page, '#parts-confirm')) && /sectors 34816 to 38911/.test(await text(page, '#parts-confirm')), 'the confirmation names the board and the sectors');
  check(await page.isChecked('#parts-backup-first'), 'the backup is offered');
  check((await page.$('#parts-zones')) === null, 'an ordinary partition needs no other tick');
  await page.click('#parts-go');
  await idle(page);
  const whole = Buffer.concat([oem, Buffer.alloc(24)]);
  let now = await blocks(page);
  check(/all equal/.test(await text(page, '#parts-result')) && only(before, now, [{ at: 0x8800 * 512, data: whole }]), 'oem is written and read back, nothing else changed');
  const old = newest(/^tspi3m-oem-.*\.img$/);
  check(!!old && readFileSync(join(saved, old)).equals(before.get(17).subarray(0, MiB).length === MiB ? Buffer.concat([before.get(17), before.get(18) ?? Buffer.alloc(MiB)]).subarray(0, whole.length) : Buffer.alloc(0)), 'what was there is saved first');
  before = now;

  await choose(page, 1, 'write');
  check(/uboot/.test(await text(page, '#parts-zones-here')), 'U-Boot\'s partition is named on the page');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-confirm', { timeout: 60000 });
  check(await page.isDisabled('#parts-go'), 'and must be ticked first');
  check(/another partition/.test(await text(page, '#parts-warnings')), 'a file named after another partition is pointed out');
  await page.click('#parts-stop');
  await page.waitForSelector('#parts-start');
  check(only(before, await blocks(page), []), 'refused: nothing written');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-confirm', { timeout: 60000 });
  await page.click('#parts-zones input[type="checkbox"]');
  await page.uncheck('#parts-backup-first');
  await page.click('#parts-go');
  await idle(page);
  now = await blocks(page);
  check(only(before, now, [{ at: 0x4000 * 512, data: whole }]), 'ticked: written there and nowhere else');
  before = now;

  await choose(page, 2, 'erase');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-confirm', { timeout: 60000 });
  await page.uncheck('#parts-backup-first');
  await page.click('#parts-go');
  await idle(page);
  now = await blocks(page);
  check(only(before, now, [{ at: 0x6000 * 512, data: Buffer.alloc(MiB) }]) && /Empty/.test(await text(page, '#part-2')), 'misc is erased, and the page shows it');
  before = now;

  const kernel = Buffer.from(randomBytes(2 * MiB)), oem2 = Buffer.from(randomBytes(4096));
  writeFileSync(many[0], kernel); writeFileSync(many[1], oem2); writeFileSync(many[2], 'not for the board');
  await page.click('label[for="parts-several"]');
  check(await page.isDisabled('#parts-start') && (await page.$('#parts-files-last')) === null, 'several files: nothing to write yet, and none offered from before');
  await page.click('#parts-files-add');
  await page.waitForSelector('#parts-files-table');
  const goes = () => page.evaluate(() => [...document.querySelectorAll('#parts-files-table select')].map((x) => x.value));
  check((await goes()).join() === '3,4,', `each file is put beside the partition its name has, and the other one is left open (${await goes()})`);
  check(await page.isDisabled('#parts-start') && /Choose the partition/.test(await text(page, '#parts-files-bad-2')), 'a file without a partition keeps the button off');
  await page.selectOption('#parts-files-to-2', '3');
  check(/Another file goes to boot too/.test(await text(page, '#parts-files-table')) && await page.isDisabled('#parts-start'), 'and so do two files for one partition');
  await page.click('#parts-files-remove-2');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-planned', { timeout: 60000 });
  check(/boot\.img[^]*boot[^]*rk3576-oem\.img[^]*oem/.test(await text(page, '#parts-planned')) && (await page.$('#parts-backup-first')) === null && /not saved to a file/.test(await text(page, '#parts-no-backup')), 'one question names every file and its partition, and says that nothing is saved first');
  await page.click('#parts-go');
  await idle(page);
  now = await blocks(page);
  check(/all equal/.test(await text(page, '#parts-result')) && only(before, now, [{ at: 0x6800 * 512, data: kernel }, { at: 0x8800 * 512, data: oem2 }]), 'both are written and read back, nothing else changed');
  before = now;
  await page.waitForSelector('#parts-files-last');
  const kernel2 = Buffer.from(randomBytes(MiB));
  writeFileSync(many[0], kernel2);
  await page.click('#parts-files-again');
  await page.waitForSelector('#parts-files-table');
  check((await goes()).join() === '3,4', 'the same files again, with their partitions');
  await page.click('#parts-start');
  await page.waitForSelector('#parts-planned', { timeout: 60000 });
  await page.click('#parts-go');
  await idle(page);
  now = await blocks(page);
  check(only(before, now, [{ at: 0x6800 * 512, data: kernel2 }]), 'a file built again since is read anew');
  before = now;
  rmSync(many[1]);

  await page.click('label[for="parts-range"]');
  await page.fill('#parts-first', '0');
  await page.fill('#parts-count', '0x800');
  await page.click('label[for="parts-action-erase"]');
  check(await page.isDisabled('#parts-start') && /partition table/.test(await text(page, '#parts-why')), 'a range over the partition table is refused');

  await page.click('#parts-save-gpt');
  await page.waitForSelector('#parts-result');
  const gpt = readFileSync(join(saved, newest(/^tspi3m-gpt-.*\.bin$/)));
  check(gpt.equals(before.get(0).subarray(0, 34 * 512)), 'the table saved as GPT');
  await page.click('#parts-save-parameter');
  for (let i = 0; i < 50 && !newest(/parameter-.*\.txt$/); i++) await new Promise((r) => setTimeout(r, 100));
  const parameter = readFileSync(join(saved, newest(/^tspi3m-parameter-.*\.txt$/)), 'utf8');
  check(/TYPE: GPT/.test(parameter) && /0x00002000@0x00004000\(uboot\)/.test(parameter), 'and as parameter.txt');
  // userdata goes, rootfs takes its place.
  writeFileSync(table, parameter.replace(/0x00020000@0x00010000\(rootfs\),-@0x00030000\(userdata:grow\)/, '-@0x00010000(rootfs:grow)'));
  await page.click('#parts-import');
  await page.waitForSelector('#parts-confirm', { timeout: 60000 });
  check(/userdata: removed/.test(await text(page, '#parts-confirm')) && await page.isDisabled('#parts-go'), 'the import lists what changes, and the table must be ticked');
  await page.click('#parts-zones input[type="checkbox"]');
  await page.click('#parts-go');
  await idle(page);
  now = await blocks(page);
  const last = Math.floor(62008590336 / MiB) - (62008590336 % MiB ? 0 : 1);
  check(only(before, now, [{ at: 0, data: now.get(0).subarray(0, 34 * 512) }, { at: 62008590336 - 33 * 512, data: Buffer.from(now.get(last)).subarray((62008590336 - 33 * 512) % MiB, (62008590336 - 33 * 512) % MiB + 33 * 512) }])
    && !now.get(0).equals(before.get(0)), 'both copies of the table are written and nothing else');
  check((await page.$$('#parts-table tbody tr')).length === 5, 'the page shows the new table');

  await page.click('#parts-restart');
  await page.waitForSelector('.pf-v6-c-wizard__footer', { timeout: 60000 });
  check(/Review/.test(await text(page, 'h2')), 'restarting the board leads back to the steps');
} catch (e) {
  console.log(await text(page).catch(() => ''));
  console.log(e);
  failures++;
} finally { await app.close(); }

{
  const { app: next, page: p } = await open();
  try {
    await p.click(NEXT);
    await p.waitForSelector('#parts-table', { timeout: 60000 });
    await p.click('label[for="parts-several"]');
    await p.waitForSelector('#parts-files-last');
    check(/boot\.img to boot[^]*rk3576-oem\.img to oem: no longer where it was/.test(await text(p, '#parts-files-last')), 'at the next start the files are offered again, and a missing one is named');
    check((await p.$('#parts-files-table')) === null && await p.isDisabled('#parts-start'), 'offered only: none of them is chosen');
    await p.click('#parts-files-again');
    await p.waitForSelector('#parts-files-table');
    check(/no longer where it was/.test(await text(p, '#parts-files-bad-1')) && await p.isDisabled('#parts-start'), 'the missing one has to be removed first');
    await p.click('#parts-files-remove-1');
    check(await p.isEnabled('#parts-start'), 'and the rest can be written');
    await p.click('#parts-files-remove-0');
    await p.click('#parts-files-forget');
    check((await p.$('#parts-files-last')) === null, 'they can be forgotten');
  } finally { await next.close(); }
}
{
  const { app: win, page: p } = await open({ WOA_IMAGER_SHOW_PLATFORM: 'win32' });
  try { check(await p.isDisabled(NEXT) && /not available for the/.test(await text(p, '.maskrom-off')), 'as on Windows: closed for this board, with the reason'); } finally { await win.close(); }
}
rmSync(tmp, { recursive: true, force: true });
rmSync(`build/renderer/${WORKER}`, { force: true });
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
