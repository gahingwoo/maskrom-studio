// The Windows way to a board (src/rockusb) in the real app, on any system:
// the app shown as Windows in its test mode, with a simulated USB helper
// process (test/fake-rockusb-process.ts) in place of the real one. Page,
// worker, message port, main process and helper pipe are the real ones.
//   1. a firmware upgrade from MaskROM: written, read back, helper gone;
//   2. an image of 300 MB through the worker, byte for byte, with the speed;
//   3. a factory update.img and the UEFI settings, checked on the storage;
//   4. Stop in the middle of a write, and a helper that crashes;
//   5. the driver line: Rockusb, WinUSB, none;
//   6. a board in Loader mode: written without a loader, sent to MaskROM mode for a
//      factory image, and refused where Loader mode is closed.
// This is not a test on Windows: no driver and no board take part.
//   npm run build && node scripts/electron-rockusb-e2e.mjs
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'rockusb-e2e-'));
const helper = join(tmp, 'helper.mjs');
await build({ entryPoints: ['test/fake-rockusb-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: helper, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image, store } = await import(join(tmp, 'fixture.mjs'));
const firmware = join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img');
writeFileSync(firmware, edk2Image({ version: '0.4.2' }));
const start = Buffer.from(edk2Image({ version: '0.4.1', nvdata: store() }));
readFileSync('test/fixtures/tspi3m-emmc-head.bin').copy(start);
writeFileSync(join(tmp, 'emmc.bin'), start);
const big = join(tmp, 'big.img');
const BIG = 300 * 1000 * 1024;
writeFileSync(big, Buffer.concat(Array(300).fill(randomBytes(BIG / 300))));
await build({ stdin: { contents: "export * from './test/update-fixture'; export { syntheticLoader } from './test/synthetic-loader'; export { TSPI_ENTRIES, withBootEntries } from './test/boot-fixture'; export { settingOptions } from './src/woa/uefi-settings';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'more.mjs'), logLevel: 'warning' });
const { synthUpdateImg, synthSparse, syntheticLoader, TSPI_ENTRIES, withBootEntries, settingOptions } = await import(join(tmp, 'more.mjs'));
const factory = join(tmp, 'update.img');
writeFileSync(factory, synthUpdateImg({ loader: syntheticLoader(), sparse: synthSparse(0xdd) }));
// A board with the firmware of test/fixtures/edk2-features.json and real, sanitised settings.
const settled = Buffer.from(edk2Image({ version: 'eaa3a34', nvdata: withBootEntries(new Uint8Array(gunzipSync(readFileSync('test/fixtures/nvdata-tspi3m.bin.gz'))), TSPI_ENTRIES) }));
readFileSync('test/fixtures/tspi3m-emmc-head.bin').copy(settled);
const withStore = join(tmp, 'emmc-settings.bin');
writeFileSync(withStore, settled);
const pids = join(tmp, 'pids');

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const helpers = () => { try { return readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number); } catch { return []; } };
const allEnded = async () => {
  for (let i = 0; i < 40; i++) { if (helpers().length > 0 && !helpers().some(alive)) return true; await new Promise((r) => setTimeout(r, 100)); }
  return false;
};
async function app(fake, pnp, fn, more = {}) {
  rmSync(pids, { force: true });
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
    WOA_IMAGER_TEST_FIRMWARE: firmware, WOA_IMAGER_TEST_SERVE: big, WOA_IMAGER_SHOW_PLATFORM: 'win32', MASKROM_STUDIO_ROCKUSB_TEST: '1',
    WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, helper]), FAKE_ROCKUSB: JSON.stringify(fake), PID_FILE: pids,
    WOA_IMAGER_FAKE_PNP: JSON.stringify(pnp), XDG_CONFIG_HOME: join(tmp, 'config'), ...more };
  delete env.ELECTRON_RUN_AS_NODE;
  const a = await electron.launch({ args: ['.'], env });
  try {
    const page = await a.firstWindow();
    if (process.env.DEBUG_E2E) page.on('console', (m) => console.log(`page: ${m.text()}`));
    await page.evaluate(() => localStorage.setItem('lang', 'en'));
    await page.reload();
    await page.waitForSelector('h2');
    await fn(page, a);
  } catch (e) { const p = await a.firstWindow(); console.log(await body(p).catch(() => ""), await log(p).catch(() => "")); throw e; } finally { await a.close(); }
}
const PRIMARY = '.pf-v6-c-wizard__footer button.pf-m-primary';
const next = (page) => page.click(PRIMARY);
const body = (page) => page.evaluate(() => document.body.innerText);
const log = async (page) => { await page.click('.log button').catch(() => {}); return page.evaluate(() => document.querySelector('.log')?.textContent ?? ''); };
async function upgrade(page) {
  await page.click('label[for="board-tspi3m"]');
  await next(page);
  await page.click('label[for="task-upgrade"]');
  await next(page);
  await page.waitForSelector('text=rk3576-lckfb-tspi-3m');
  await next(page);
  await page.waitForSelector('#maskrom-live');
}
/** One job in the real worker, port, main process and helper, without the pages in front of it. */
const direct = (page, served, job, settings, asked) => page.evaluate(async ([name, wanted, request, what]) => {
  const { url, loaderMode } = await window.imager.getLoader('rk3576_spl_loader.bin', what ?? undefined);
  const w = new Worker('woa-worker.js', { type: 'module' });
  const { port1, port2 } = new MessageChannel();
  window.postMessage({ type: 'maskrom-rockusb' }, location.origin, [port2]);
  const lines = [];
  const file = `app://local/file/${name}`;
  const size = Number((await fetch(file, { headers: { Range: 'bytes=0-0' } })).headers.get('content-range').split('/')[1]);
  let read = null;
  const result = await new Promise((resolve) => {
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'log') lines.push(m.line);
      else if (m.type === 'pre-backup' || m.type === 'backup') w.postMessage({ type: 'woa-backup-saved', path: '/x' });
      else if (m.type === 'planned') w.postMessage({ type: 'woa-confirm', ok: true });
      else if (m.type === 'settings-read') { read = m.read.sameFirmware; w.postMessage({ type: 'settings-apply', request }); }
      else if (m.type === 'result') resolve(m.result);
    };
    w.postMessage({ type: 'woa-start', loaderUrl: url, loaderMode, moduleUrl: 'none', wasmUrl: 'none', rockusb: { port: port1, blockSectors: 128 }, job: { ...wanted, image: { url: file, size } } }, [port1]);
  });
  w.terminate();
  return { result, lines, size, read };
}, [served, job, settings ?? null, asked ?? null]);
const ROCKUSB = [{ productId: 0x350e, service: 'Rockusb' }];
const board = { image: join(tmp, 'emmc.bin'), awayFor: 2, slowLoader: 1 };

try {
  await app(board, ROCKUSB, async (page, a) => {
    await upgrade(page);
    check(await (await a.browserWindow(page)).evaluate((w) => w.getTitle()) === 'Maskrom Studio TEST', 'the window title says TEST');
    const t = await body(page);
    check(/Found: an RK3576 board in flashing mode/.test(t) && /Test: MaskROM through Rockchip's Rockusb driver/.test(t), 'the review: the board is ready on Rockusb, and this is a test');
    await next(page);
    await page.click('label[for="confirm-tick"]', { timeout: 90000 });
    await page.click('#confirm-go');
    await page.waitForSelector('button:has-text("Done")', { timeout: 120000 });
    const l = await log(page);
    check(/0\.4\.1/.test(l) && /all equal/.test(l), 'the upgrade is written and read back');
    check(/Write: [\d.]+ MB in [\d.]+ s, [\d.]+ MB\/s; blocks of 64 KiB/.test(l), 'the log has the speed');
    check(await page.locator('#save-log').count() === 1, 'the full log can be saved after a good run');
    check(await allEnded(), 'the helper ended with the job');
  });

  await app(board, ROCKUSB, async (page) => {
    const r = await direct(page, 'test', { kind: 'whole', boardId: 'tspi3m', label: 'The image', resetAfter: true });
    if (!r.result.ok || process.env.DEBUG_E2E) console.log(r.lines.join('\n'), r.result);
    check(r.result.ok && r.result.written === BIG + 33 * 512 /* and the old backup partition table cleared */ && r.result.checks.headBytes === 32 * 1024 * 1024 && r.result.checks.matched === r.result.checks.samples, '300 MB through worker, port, main process and helper; what is read back is equal');
    console.log(`  ${r.lines.find((l) => l.startsWith('Write: ') && /307\.2 MB/.test(l))}`);
    check(await allEnded(), 'the helper ended with the worker');
  });

  const saved = join(tmp, 'after.bin');
  await app({ ...board, saveTo: saved }, ROCKUSB, async (page) => {
    const r = await direct(page, 'test', { kind: 'factory', boardId: 'tspi3m', resetAfter: true });
    if (!r.result.ok || process.env.DEBUG_E2E) console.log(r.lines.join('\n'), r.result);
    check(r.result.ok, 'a factory update.img: partition table, boot loader and partitions');
    check(await allEnded(), 'the helper ended');
    const disk = readFileSync(saved);
    const at = (lba, n) => disk.subarray(lba * 512, lba * 512 + n);
    check(at(1, 8).toString() === 'EFI PART' && at(64, 4).toString() === 'RKNS' && at(0x4000, 4096).every((x) => x === 0x55) && at(0x6800, 6000).every((x) => x === 0xbb), 'each at its place');
    check(at(0x26800, 16384).every((x) => x === 0xdd) && at(0x26800 + 96, 4).equals(Buffer.from([1, 2, 3, 4])), 'the sparse partition is unpacked');
  }, { WOA_IMAGER_TEST_SERVE: factory });

  await app({ ...board, image: withStore, saveTo: saved }, ROCKUSB, async (page) => {
    const f = JSON.parse(readFileSync('test/fixtures/edk2-features.json', 'utf8')).boards.TaishanPi3M;
    const r = await direct(page, 'test', { kind: 'settings', boardId: 'tspi3m', options: settingOptions(f.settings), firmwareVersion: f.firmwareVersion, resetAfter: true }, { kind: 'edit', edits: { AcpiFanControl: 3 } });
    if (!r.result.ok || process.env.DEBUG_E2E) console.log(r.lines.join('\n'), r.result);
    check(r.result.ok && r.read === true && r.result.summary.written === true && r.result.summary.variables.join() === 'AcpiFanControl', 'the UEFI settings: read, one changed, written back and compared');
    check(await allEnded(), 'the helper ended');
    const [before, after] = [readFileSync(withStore), readFileSync(saved)].map((d) => d.subarray(43648 * 512, 44032 * 512));
    check(!before.equals(after) && readFileSync(withStore).subarray(0, 43648 * 512).equals(readFileSync(saved).subarray(0, 43648 * 512)), 'only the settings area changed');
  });

  await app({ ...board, stuckAtWrite: 20 }, ROCKUSB, async (page) => {
    await upgrade(page);
    await next(page);
    await page.click('label[for="confirm-tick"]', { timeout: 90000 });
    await page.click('#confirm-go');
    await page.waitForTimeout(2500);
    check(helpers().some(alive), 'a write that hangs keeps its helper');
    await page.click('button:has-text("Cancel")');
    await page.click('.pf-v6-c-modal-box button:has-text("Stop")');
    await page.waitForSelector('text=Cancelled.');
    check(await allEnded(), 'Stop ends the helper');
  });

  await app({ ...board, crashAtWrite: 20 }, ROCKUSB, async (page) => {
    await upgrade(page);
    await next(page);
    await page.click('label[for="confirm-tick"]', { timeout: 90000 });
    await page.click('#confirm-go');
    await page.waitForSelector('button:has-text("Try again")', { timeout: 60000 });
    const t = await body(page);
    check(/only partly written/.test(t), 'and that the eMMC is only partly written');
    check(/The USB helper stopped \(exit code 5\)\. It was busy with: write at sector \d+, 65536 bytes/.test(t) && !/No board in MaskROM/.test(t), 'a helper that crashes is named, with what it did');
    check(await allEnded(), 'and no helper is left');
  });

  const inLoader = { ...board, loaderMode: true };
  await app(inLoader, [{ ...ROCKUSB[0], loader: true }], async (page) => {
    await upgrade(page);
    check(/Found: an RK3576 board in Loader mode/.test(await page.evaluate(() => document.querySelector('#maskrom-live').textContent)), 'the line names Loader mode');
    await next(page);
    await page.click('label[for="confirm-tick"]', { timeout: 90000 });
    await page.click('#confirm-go');
    await page.waitForSelector('button:has-text("Done")', { timeout: 120000 });
    const l = await log(page);
    check(/Loader mode: chip RK3576/.test(l) && /all equal/.test(l) && !/loader request 0x47/.test(l), 'Loader mode: asked, upgraded and read back, no loader sent');
    check(await allEnded(), 'the helper ended');
  });
  await app({ ...inLoader, saveTo: saved }, ROCKUSB, async (page) => {
    const r = await direct(page, 'test', { kind: 'factory', boardId: 'tspi3m', resetAfter: true });
    if (!r.result.ok || process.env.DEBUG_E2E) console.log(r.lines.join('\n'), r.result);
    check(r.result.ok && r.lines.some((x) => /back in MaskROM mode/.test(x)) && r.lines.some((x) => /loader request 0x472/.test(x)), 'a factory image from Loader mode: the board is sent to MaskROM mode first');
    check(await allEnded(), 'the helper ended');
  }, { WOA_IMAGER_TEST_SERVE: factory });
  await app(inLoader, ROCKUSB, async (page) => {
    const r = await direct(page, 'test', { kind: 'whole', boardId: 'tspi3m', label: 'The image', resetAfter: true }, null, { board: 'tspi3m', fn: 'armbian-keep' });
    check(!r.result.ok && /^The board is in Loader mode, which is not available on Windows/.test(r.result.reason) && !r.lines.some((x) => /opened /.test(x)), 'where Loader mode is closed the board is not even opened');
  }, { MASKROM_STUDIO_ROCKUSB_TEST: '' });

  // Two workers at once (main/resources.ts): the second one waits for one that closes, and never stops one that works.
  await app(board, ROCKUSB, async (page) => {
    const r = await page.evaluate(async () => {
      await window.imager.getLoader('rk3576_spl_loader.bin');
      const pause = (ms) => new Promise((f) => { setTimeout(f, ms); });
      const open = (type) => {
        const { port1, port2 } = new MessageChannel();
        const got = [];
        port1.onmessage = (e) => got.push(e.data);
        window.postMessage({ type }, location.origin, [port2]);
        const said = async (f) => { for (let i = 0; i < 100 && !got.some(f); i++) await pause(100); return got.some(f); };
        return { port: port1, got, said, hello: async () => { port1.postMessage(new Uint8Array([0x48])); return said((m) => 'answer' in m); } };
      };
      const held = async () => (await window.imager.resources.list()).map((x) => `${x.kind} ${x.owner} ${x.writing}`).join();
      const seen = [];
      window.imager.resources.onChange((l) => seen.push(l.length));
      const out = {};
      const a = open('maskrom-rockusb');
      out.first = await a.hello();
      out.held = await held();
      const b = open('maskrom-rockusb');
      out.refused = await b.said((m) => /in use by another job/.test(m.gone ?? ''));
      a.got.length = 0;
      out.undisturbed = await a.hello();
      const c = open('maskrom-rockusb');
      await pause(500);
      a.port.close();
      out.next = await c.hello();
      c.port.close();
      const d = open('maskrom-usbdisk');
      while (!/usbdisk/.test(await held())) await pause(50);
      const e = open('maskrom-usbdisk');
      e.port.postMessage({ look: { boardId: 'tspi3m' } });
      out.diskRefused = await e.said((m) => /in use by another job/.test(m.failed?.detail ?? ''));
      d.port.close();
      for (let i = 0; i < 100 && await held(); i++) await pause(100);
      out.free = await held();
      out.told = seen.at(-1) === 0;
      return out;
    });
    check(r.first && r.held === 'rockusb @window true', `the board is held by the window (${r.held})`);
    check(r.refused && r.undisturbed, 'a second worker is told that the board is in use, and the first goes on');
    check(r.next, 'one that waits gets the board when the first closes');
    check(r.diskRefused, 'the same for the storage as a disk');
    check(r.free === '' && r.told, 'nothing is held at the end, and the page was told');
    check(await allEnded(), 'the helpers ended');
  });

  for (const [pnp, words] of [[[{ productId: 0x350e, service: 'WinUSB' }], /on the WinUSB driver, not on Rockchip's Rockusb driver/], [[{ productId: 0x350e, service: '' }], /Windows has no driver for it/], [[], /No board in flashing mode yet/]]) {
    await app(board, pnp, async (page) => {
      await upgrade(page);
      check(words.test(await page.evaluate(() => document.querySelector('#maskrom-live').textContent)), `the driver line with ${JSON.stringify(pnp)}`);
    });
  }
  await app(board, ROCKUSB, async (page) => {
    await page.click('label[for="board-tspi3m"]');
    await next(page);
    await page.click('label[for="task-uefi"]');
    await next(page);
    await page.waitForSelector('#review-understood');
    await page.click('label[for="review-understood"]');
    check(await page.isDisabled(PRIMARY) && await page.locator('#maskrom-live').count() === 0 && helpers().length === 0, 'without the test mode it stays off');
  }, { MASKROM_STUDIO_ROCKUSB_TEST: '' });
} catch (e) {
  console.log(`FAIL: ${e.message}`);
  failures++;
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
