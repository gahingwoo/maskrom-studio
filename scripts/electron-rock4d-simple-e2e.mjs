// The ROCK 4D in Simple mode, in the real app with made-up releases and
// drives: Windows 11 alone goes to the NVMe drive in the board through an SD
// card of this computer (no MaskROM, no USB enclosure on the Get ready step),
// the card is picked by name on Confirm, which also says the board's NVMe
// drive is erased, and Start stays off until then; Windows 10 goes there as untested; "Windows and Armbian" offers the
// vendor or edge kernel, needs the default system, asks for MaskROM (the
// firmware is read first) and for an SD card that is not the NVMe drive; the
// firmware update is the SPI image keeping the settings. Nothing is started.
//   node scripts/electron-rock4d-simple-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'rock4d-simple-'));
const iso = join(tmp, 'Win11_23H2_ARM64.iso');
writeFileSync(iso, execFileSync('xz', ['-dc', 'test/fixtures/udf-small.iso.xz']));
// A WIM whose XML says Windows 10 22H2 (as scripts/shots.mjs makes it).
function win10Wim() {
  const xml = '<WIM><TOTALBYTES>0</TOTALBYTES><IMAGE INDEX="1"><TOTALBYTES>14000000000</TOTALBYTES><WINDOWS><ARCH>12</ARCH><EDITIONID>Professional</EDITIONID>'
    + '<INSTALLATIONTYPE>Client</INSTALLATIONTYPE><LANGUAGES><LANGUAGE>en-US</LANGUAGE><DEFAULT>en-US</DEFAULT></LANGUAGES>'
    + '<VERSION><MAJOR>10</MAJOR><MINOR>0</MINOR><BUILD>19045</BUILD><SPBUILD>6456</SPBUILD></VERSION></WINDOWS><NAME>Windows 10 Pro</NAME><DISPLAYNAME>Windows 10 Pro</DISPLAYNAME></IMAGE></WIM>';
  const x = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
  const b = Buffer.alloc(208 + 4096 + x.length);
  b.write('MSWIM\0\0\0', 0, 'latin1');
  b.writeUInt32LE(208, 8); b.writeUInt32LE(0x00010d00, 12); b.writeUInt16LE(1, 40); b.writeUInt16LE(1, 42); b.writeUInt32LE(1, 44);
  b.writeUInt32LE(x.length, 72); b[79] = 0x02; b.writeUInt32LE(208 + 4096, 80); b.writeUInt32LE(x.length, 88);
  x.copy(b, 208 + 4096);
  const p = join(tmp, 'install-19045.wim');
  writeFileSync(p, b);
  return p;
}
const drive = (device, description, size, kind) => ({ device, description, size, mountpoints: [], kind, internal: null, warning: null, disabled: null });
const drives = [drive('/dev/sdx', 'USB NVMe enclosure', 256e9, 'usb'), drive('/dev/sdy', 'SD card reader', 32e9, 'sd')];
const base = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  WOA_IMAGER_FAKE_DRIVES: JSON.stringify(drives) };
delete base.ELECTRON_RUN_AS_NODE;
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log(`ok: ${what}`); };

const primary = '.pf-v6-c-wizard__footer button.pf-m-primary';
const next = (page) => page.click(primary);
const disabled = (page) => page.evaluate((s) => [...document.querySelectorAll(s)].pop()?.disabled ?? null, primary);
const has = (page, sel) => page.evaluate((s) => document.querySelector(s) !== null, sel);
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
const body = (page) => page.evaluate(() => document.body.textContent);

/** Simple mode, the ROCK 4D chosen, on the What step. */
async function toWhat(pick) {
  const app = await electron.launch({ args: ['.'], env: { ...base, WOA_IMAGER_TEST_PICK: pick } });
  const page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
  await page.reload();
  await page.waitForSelector('#s-board-rock4d');
  await page.click('#s-board-rock4d');
  await next(page);
  await page.waitForSelector('#s-task-windows');
  return { app, page };
}

try {
  // Windows 11 alone onto the NVMe drive.
  let { app, page } = await toWhat(iso);
  expect(await page.evaluate(() => document.getElementById('s-task-armbian')?.disabled) === false
    && /SD card/.test(await page.evaluate(() => document.getElementById('s-task-armbian')?.closest('.pf-v6-c-radio')?.textContent ?? '')), 'Armbian alone is offered, onto an SD card');
  expect(await page.$('#s-task-uefi-keep') !== null, 'the firmware update is the SPI image keeping the settings');
  await page.click('label[for="s-task-windows"]');
  const winDesc = await page.evaluate(() => document.getElementById('s-task-windows')?.closest('.pf-v6-c-radio')?.textContent ?? '');
  expect(/NVMe drive in the Radxa ROCK 4D/.test(winDesc) && /No USB enclosure/.test(winDesc), 'Install Windows says the NVMe drive in the board, no USB enclosure');
  await page.click('#s-win');
  await page.waitForSelector('#s-win-ok');
  expect(await page.$('#s-systems-both') !== null && /New:/.test(await text(page, '#s-hybrid-new')), 'Windows and Armbian is offered, marked new');
  await next(page);
  await page.waitForSelector('#s-ready-drives');
  expect(!/Flashing mode/.test(await body(page)), 'Get ready asks for no MaskROM: the board is not connected');
  expect(/SD card of at least 16 GB/.test(await text(page, '#s-ready-drives')) && !/USB enclosure/.test(await text(page, '#s-ready-drives')), 'Get ready asks for an SD card, not an enclosure');
  await next(page);
  await page.waitForSelector('#disk-\\/dev\\/sdy');
  expect(await page.$('#sd-drive') === null, 'no second (Armbian) card asked for with Windows only');
  expect(await disabled(page) === true && /Choose the drive below/.test(await body(page)), 'Start is off until a card is chosen, and says so');
  expect(await page.evaluate(() => [...document.querySelectorAll('input[name="disk"]')].every((x) => !x.checked)), 'no drive is preselected');
  await page.click('label[for="disk-/dev/sdy"]');
  expect(/Everything on SD card reader: it becomes the installer card/.test(await body(page)), 'Confirm names the chosen card as erased');
  expect(/everything on the NVMe drive is erased too/.test(await body(page)) && /type ERASE/.test(await body(page)), 'Confirm says the board\'s NVMe drive is erased, after ERASE on the board');
  expect(await disabled(page) === true, 'Start is still off until the box is ticked');
  await page.click('label[for="s-understand"]');
  expect(await disabled(page) === false, 'then Start is on');
  await app.close();

  // Windows 10: onto the NVMe drive as untested, with Advanced mode's warning, and listed on Confirm.
  ({ app, page } = await toWhat(win10Wim()));
  await page.click('label[for="s-task-windows"]');
  await page.click('#s-win');
  await page.waitForSelector('#ver-untested');
  expect(/has not been tested on a board yet/.test(await text(page, '#ver-untested')) && !(await has(page, '#s-ver-blocked')), 'Windows 10 is offered with the untested warning');
  expect(!(await has(page, '#ver-use-other')), 'without Advanced mode\'s other target');
  await page.waitForFunction((s) => !document.querySelector(s)?.disabled, primary, { timeout: 30000 });
  expect(true, 'and Next is on');
  await app.close();

  // Windows and Armbian: the kernel branch, the default system, MaskROM, both drives.
  ({ app, page } = await toWhat(iso));
  await page.click('label[for="s-task-windows"]');
  await page.click('#s-win');
  await page.waitForSelector('#s-win-ok');
  await page.click('label[for="s-systems-both"]');
  await page.waitForSelector('#s-branch-edge');
  await page.waitForFunction(() => !!document.querySelector('[id^="s-armbian-"].pf-m-selected, [id^="s-armbian-"] input:checked'));
  const picked = () => page.evaluate(() => [...document.querySelectorAll('input[name="s-armbian"]')].find((x) => x.checked)?.id ?? '');
  expect(/_vendor_/.test(await picked()), `the board maker's kernel is preselected (${await picked()})`);
  await page.click('label[for="s-branch-edge"]');
  await page.waitForFunction(() => [...document.querySelectorAll('input[name="s-armbian"]')].some((x) => x.checked && /_edge_/.test(x.id)));
  expect(true, 'edge switches the cards to the newest mainline');
  expect(await disabled(page) === true, 'Next is off until the default system is chosen');
  await page.click('label[for="hybrid-default-windows"]');
  await page.waitForFunction((s) => !document.querySelector(s)?.disabled, primary, { timeout: 30000 });
  await next(page);
  await page.waitForSelector('#s-ready-drives');
  expect(/Flashing mode/.test(await body(page)) && /SD card for Armbian/.test(await text(page, '#s-ready-drives')), 'Get ready asks for MaskROM and the SD card too');
  await next(page);
  await page.waitForSelector('#sd-\\/dev\\/sdy');
  await page.click('label[for="disk-/dev/sdx"]');
  expect(await page.evaluate(() => document.getElementById('sd-/dev/sdx')?.disabled) === true, 'the NVMe drive cannot also be the Armbian card');
  await page.click('label[for="s-understand"]');
  expect(await disabled(page) === true, 'Start is off until the SD card is chosen');
  await page.click('label[for="sd-/dev/sdy"]');
  // A new drive choice clears the box: ticked again for what is now named.
  if (await page.evaluate(() => !document.getElementById('s-understand')?.checked)) await page.click('label[for="s-understand"]');
  expect(/Everything on SD card reader: it gets Armbian/.test(await body(page)), 'Confirm names the card as erased');
  expect(await disabled(page) === false, 'then Start is on');
  await app.close();

  // The firmware update.
  ({ app, page } = await toWhat(iso));
  await page.click('label[for="s-task-uefi-keep"]');
  await page.waitForSelector('text=It goes onto the SPI flash');
  expect(/the saved UEFI settings and your disks stay/.test(await body(page)), 'the update says the settings stay');
  expect(await disabled(page) === false, 'and can go on');
  await app.close();
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`FAIL:\n${failures.join('\n')}`); process.exit(1); }
console.log('PASS: the ROCK 4D in Simple mode');
