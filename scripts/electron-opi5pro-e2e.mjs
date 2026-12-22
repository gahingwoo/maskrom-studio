// The Orange Pi 5 Pro (RK3588S) in the real app, with no edk2-rk3588 release
// that has its image. Both modes offer Windows behind the firmware, the
// firmware's two writes and Armbian, and take the firmware from a file: the
// .zip of a CI build is chosen in Simple mode, another board's image is
// refused in Advanced mode. Then the chosen file is written over MaskROM to a
// pretend RK3588 (test/electron/fake-opi5pro-worker.ts, 2207:350b) with the
// rk3588 loader: the whole image; "keep the partition table" over an older
// build, with the settings and the system kept; and the same on an eMMC with
// the TaishanPi 4M's firmware, refused with nothing written.
//   node scripts/electron-opi5pro-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { crc32, deflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

await build({ entryPoints: ['test/electron/fake-opi5pro-worker.ts'], bundle: true, format: 'esm', platform: 'browser',
  target: 'chrome130', outfile: 'build/renderer/fake-opi5pro-worker.js', logLevel: 'warning' });
const tmp = mkdtempSync(join(tmpdir(), 'opi5pro-'));
await build({ entryPoints: ['test/rk3588-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { rk3588Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);

/** A .zip with one deflated file, as GitHub makes it for an artifact. */
function zipOf(name, data) {
  const n = Buffer.from(name), z = deflateRawSync(data), h = Buffer.alloc(30), c = Buffer.alloc(46), e = Buffer.alloc(22);
  h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc32(data), 14);
  h.writeUInt32LE(z.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc32(data), 16);
  c.writeUInt32LE(z.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(c.length + n.length, 12); e.writeUInt32LE(h.length + n.length + z.length, 16);
  return Buffer.concat([h, n, z, c, n, e]);
}
const IMG = 'orangepi-5pro_UEFI_Release_test.img';
const image = rk3588Image({ seed: 3, device: 'orangepi-5pro' });
const sha = createHash('sha256').update(image).digest('hex');
const zipPath = join(tmp, 'orangepi-5pro UEFI Release image.zip');
writeFileSync(zipPath, zipOf(IMG, image));
const wrongPath = join(tmp, 'tspi-4m_UEFI_Release_test.img');
writeFileSync(wrongPath, rk3588Image({ seed: 3 }));

const base = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
  XDG_CONFIG_HOME: join(tmp, 'config') };
delete base.ELECTRON_RUN_AS_NODE;
const failures = [];
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log(`ok: ${what}`); };
const next = (page) => page.click('.pf-v6-c-wizard__footer button.pf-m-primary');
const has = (page, sel) => page.evaluate((s) => document.querySelector(s) !== null, sel);
const text = (page, sel) => page.evaluate((s) => document.querySelector(s)?.closest('.pf-v6-c-radio')?.textContent ?? document.querySelector(s)?.textContent ?? null, sel);
const on = (page, sel) => page.evaluate((s) => document.querySelector(s)?.disabled === false, sel);
const open = async (env) => {
  const app = await electron.launch({ args: ['.'], env: { ...base, ...env } });
  const page = await app.firstWindow();
  await page.evaluate(() => { localStorage.setItem('lang', 'en'); });
  await page.reload();
  return { app, page };
};
const body = (page) => page.evaluate(() => ({
  rows: [...document.querySelectorAll('.pf-v6-c-description-list__group')].map((g) => g.textContent),
  steps: [...document.querySelectorAll('.pf-v6-c-card ol li')].map((li) => li.textContent), page: document.body.textContent,
}));

try {
  // Advanced mode: the tasks, another board's image refused, and the review without a file.
  let { app, page } = await open({ WOA_IMAGER_TEST_FIRMWARE: wrongPath });
  await page.waitForSelector('#board-opi5pro');
  const boardText = await text(page, '#board-opi5pro');
  expect(/Orange Pi 5 Pro/.test(boardText) && /RK3588/.test(boardText) && /edk2-rk3588/.test(boardText) && /USB-A to USB-A/.test(boardText), `the board is listed with its firmware and cable (${boardText})`);
  await page.click('label[for="board-opi5pro"]');
  await next(page);
  await page.waitForSelector('#task-armbian');
  expect(await on(page, '#task-windows') && await on(page, '#task-uefi') && await on(page, '#task-uefi-keep') && await on(page, '#task-armbian'),
    'Advanced mode offers Windows, the two firmware writes and Armbian');
  expect(!await has(page, '#task-stick') && !await has(page, '#task-upgrade') && !await has(page, '#task-settings') && !await has(page, '#task-factory') && !await has(page, 'button#fw-file'),
    'no USB stick, upgrade, settings or factory task, and no file chooser before a firmware write is chosen');
  await page.click('label[for="task-uefi"]');
  await page.waitForSelector('button#fw-file');
  await page.click('button#fw-file');
  await page.waitForSelector('#fw-file-error');
  const refused = await text(page, '#fw-file-error');
  expect(/built for "tspi-4m", not for "orangepi-5pro"/.test(refused), `the TaishanPi 4M's image is refused by the board its FIT names (${refused})`);
  await next(page);
  await page.waitForSelector('#review-erase');
  const r = await body(page);
  expect(/Choose the firmware file/.test(r.page), 'the review asks for the firmware file');
  expect(r.steps.some((s) => /USB-A to USB-A/.test(s)) && r.steps.some((s) => /MaskROM button/.test(s)), 'the review shows the board\'s MaskROM steps');
  await app.close();

  // Simple mode: the same tasks; the .zip of a CI build is chosen, and the board connected.
  ({ app, page } = await open({ WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_TEST_FIRMWARE: zipPath }));
  await page.waitForSelector('#s-board-opi5pro');
  await page.click('#s-board-opi5pro');
  await next(page);
  await page.waitForSelector('#s-task-armbian');
  expect(await on(page, '#s-task-windows') && await on(page, '#s-task-uefi') && await on(page, '#s-task-uefi-keep') && await on(page, '#s-task-armbian'),
    'Simple mode offers the same tasks');
  await page.click('label[for="s-task-uefi"]');
  await page.waitForSelector('button#fw-file');
  expect(!await on(page, '.pf-v6-c-wizard__footer button.pf-m-primary'), 'Simple mode does not go on without the file');
  await page.click('button#fw-file');
  await page.waitForSelector('#fw-file-chosen');
  const chosen = await text(page, '#fw-file-chosen');
  expect(chosen.includes(IMG) && chosen.includes(sha), `the image in the .zip is taken, with its SHA-256 (${chosen})`);
  expect(await on(page, '.pf-v6-c-wizard__footer button.pf-m-primary'), 'and Simple mode goes on');

  // The jobs, with the file just chosen, each on a fresh pretend board.
  const jobs = await page.evaluate(async () => {
    const loader = await window.imager.getLoader('rk3588_spl_loader.bin');
    if ('error' in loader) return { error: loader.error };
    const fw = await window.imager.prepareFirmware('opi5pro', true);
    if ('error' in fw) return { error: fw.error };
    const other = await window.imager.prepareFirmware('tspi4m', true);
    const img = new Uint8Array(await (await fetch(fw.url)).arrayBuffer());
    const o = location.origin;
    const run = async (targetId, device) => {
      const w = new Worker('fake-opi5pro-worker.js', { type: 'module' });
      if (device) w.postMessage({ type: 'preset', device });
      let planned = null;
      let backup = null;
      const result = await new Promise((resolve) => {
        w.onerror = (e) => resolve({ workerError: String(e.message ?? e.type) });
        w.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'pre-backup') { backup = m.files.map((f) => `${f.name}:${f.data.length}`); w.postMessage({ type: 'woa-backup-saved', path: 'e2e' }); }
          if (m.type === 'planned') { planned = m.summary; w.postMessage({ type: 'woa-confirm', ok: true }); }
          if (m.type === 'result') resolve(m.result);
        };
        w.postMessage({ type: 'woa-start', moduleUrl: `${o}/wasm/rkdeveloptool.js`, wasmUrl: `${o}/wasm/rkdeveloptool.wasm`, loaderUrl: loader.url,
          reconnectTimeout: 8000, job: { kind: 'firmware', boardId: 'opi5pro', targetId, image: { url: fw.url, size: fw.size }, spotCheck: true, resetAfter: true } });
      });
      const dump = await new Promise((resolve) => {
        w.onmessage = (e) => { if (e.data.type === 'dump') resolve(e.data); };
        w.postMessage({ type: 'dump', image: img, device });
      });
      w.terminate();
      return { result, planned, backup, dump };
    };
    return { size: fw.size, other, whole: await run('uefi', null), keep: await run('uefi-keep', 'orangepi-5pro'), wrong: await run('uefi-keep', 'tspi-4m') };
  });
  console.log(JSON.stringify(jobs, null, 2));
  expect(jobs.size === image.length && 'error' in (jobs.other ?? {}), 'the chosen file is served for this board only');
  expect(jobs.whole?.result?.ok === true && jobs.whole.dump.whole && jobs.whole.dump.resets === 1 && jobs.whole.dump.loaderBytes > 0,
    'the whole image lands at sector 0 through the rk3588 loader');
  expect(jobs.keep?.result?.ok === true && jobs.keep.dump.firmware && jobs.keep.dump.settingsKept && jobs.keep.dump.systemKept,
    '"keep the partition table" writes the firmware and keeps the settings and the system');
  expect(jobs.keep?.backup?.includes('gpt-sectors-0-33.bin:17408') && jobs.keep.backup.includes('nvdata-sector-15872-384.bin:196608'), 'the partition table and the saved settings are copied to the computer first');
  expect(jobs.wrong?.result?.ok === false && /another board's firmware/.test(jobs.wrong.result.reason ?? '') && jobs.wrong.planned === null && jobs.wrong.dump.untouched,
    'an eMMC with the TaishanPi 4M\'s firmware is refused with nothing written');
  await app.close();
} catch (e) {
  failures.push(String(e?.stack ?? e));
} finally {
  rmSync('build/renderer/fake-opi5pro-worker.js', { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
if (failures.length) { console.error(`FAILED:\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log('Orange Pi 5 Pro e2e: all checks passed');
