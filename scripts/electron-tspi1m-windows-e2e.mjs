// Windows staged onto the TaishanPi 1M (RK3566) inside the real Electron app,
// against a pretend RK3566 (test/electron/fake-tspi1m-worker.ts, USB ID
// 2207:350a, the rk356x loader). The eMMC already holds quartz64_uefi's
// firmware with saved settings: the job keeps its "loader" and "uboot"
// partitions as entries 1 and 2, every firmware sector and the settings, saves
// the table and settings first, and puts the staging partitions behind 16 MiB.
// On the factory eMMC (no firmware) the same job stops before writing.
//   node scripts/electron-tspi1m-windows-e2e.mjs   (needs mkfs.vfat, mtools, sgdisk, xz)
import { _electron as electron } from 'playwright-core';
import { build } from 'esbuild';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

await build({ entryPoints: ['test/electron/fake-tspi1m-worker.ts'], define: { VIA_ROCKUSB: String(process.env.VIA_ROCKUSB === '1') }, bundle: true, format: 'esm', platform: 'browser',
  target: 'chrome130', outfile: 'build/renderer/fake-tspi1m-worker.js', logLevel: 'warning' });
const dir = mkdtempSync(join(tmpdir(), 'tspi1m-win-'));
// A small stand-in for a woa-rk3576 WinPE whose eMMC driver binds the RK3566 controller (RKCP6D40).
const env0 = { ...process.env, MTOOLS_SKIP_CHECK: '1' };
const fat = join(dir, 'fat.img');
execFileSync('truncate', ['-s', '64M', fat]);
execFileSync('mkfs.vfat', ['-F', '32', '-n', 'WINPE', fat]);
for (const d of ['EFI', 'EFI/Boot', 'sources', 'woa-drivers', 'woa-drivers/dwcsdhc', 'woa-debug']) execFileSync('mmd', ['-i', fat, `::/${d}`], { env: env0 });
const put = (p, data) => { const f = join(dir, 'f'); writeFileSync(f, data); execFileSync('mcopy', ['-i', fat, f, `::/${p}`], { env: env0 }); };
put('EFI/Boot/bootaa64.efi', Buffer.alloc(100000, 1));
put('sources/boot.wim', Buffer.alloc(2 << 20, 2));
put('woa-drivers/dwcsdhc/dwcsdhc.inf', '[Models]\r\n%D% = Install, ACPI\\RKCP0D40\r\n%D% = Install, ACPI\\RKCP6D40\r\n');
put('woa-debug/collect.cmd', Buffer.alloc(14566, 'r'));
const winpe = join(dir, 'winpe.img');
execFileSync('truncate', ['-s', String(66 << 20), winpe]);
execFileSync('sgdisk', ['-o', '-n', `1:2048:${2048 + (64 << 11) - 1}`, '-t', '1:0700', '-c', '1:WINPE', winpe]);
const fd = openSync(winpe, 'r+');
writeSync(fd, readFileSync(fat), 0, 64 << 20, 1 << 20);
closeSync(fd);
const iso = join(dir, 'w.iso');
writeFileSync(iso, execFileSync('xz', ['-dc', 'test/fixtures/udf-small.iso.xz']));

const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_TEST_SERVE: winpe, WOA_IMAGER_TEST_SERVE_XZ: iso, WOA_IMAGER_TEST_PICK: iso, XDG_CONFIG_HOME: join(dir, 'config') };
delete env.ELECTRON_RUN_AS_NODE;
const failures = [];
let app = null;
const expect = (ok, what) => { if (!ok) failures.push(what); else console.log(`ok: ${what}`); };
// One app per run: a page drives one MaskROM job (as electron-tspi1m-armbian-e2e.mjs does).
const run = async (preset, store = false) => {
  app = await electron.launch({ args: ['.'], env });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  const win = await page.evaluate(() => window.imager.pickWindows('RK3566'));
  expect(win.soc === 'RK3566', 'the image is checked for the RK3566');
  const out = await page.evaluate(async ({ win, winpeSize, preset, store }) => {
    const loader = await window.imager.getLoader('rk356x_spl_loader.bin');
    if ('error' in loader) return { loaderError: loader.error };
    const w = new Worker('fake-tspi1m-worker.js', { type: 'module' });
    if (preset) w.postMessage({ type: 'preset-uefi' });
    if (store) w.postMessage({ type: 'preset-store' });
    const stages = [];
    const log = [];
    let planned = null;
    let backup = null;
    const o = location.origin;
    const result = await new Promise((resolve) => {
      w.onerror = (e) => resolve({ workerError: String(e.message ?? e.type) });
      // A job that never ends is a failure with what it said so far, not a hang.
      setTimeout(() => resolve({ timeout: true, stages: [...stages], log: [...log] }), 240000);
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'stage') stages.push(m.stage);
        if (m.type === 'log') log.push(m.line);
        if (m.type === 'log' && /stop|Nothing was written|error/i.test(m.line)) console.log(m.line);
        if (m.type === 'pre-backup') { backup = { files: m.files.map((f) => `${f.name}:${f.data.length}`), notes: m.notes }; w.postMessage({ type: 'woa-backup-saved', path: 'e2e' }); }
        if (m.type === 'planned') { planned = m.summary; w.postMessage({ type: 'woa-confirm', ok: true }); }
        if (m.type === 'result') resolve(m.result);
      };
      w.postMessage({ type: 'woa-start', moduleUrl: `${o}/wasm/rkdeveloptool.js`, wasmUrl: `${o}/wasm/rkdeveloptool.wasm`, loaderUrl: loader.url,
        reconnectTimeout: 8000,
        job: { kind: 'stage', boardId: 'tspi1m', appVersion: 'e2e', spotCheck: true, resetAfter: true, setup: { skipSetup: null, ssh: false, sshKey: '' }, extras: [],
          winpe: { url: `${o}/file/test`, size: winpeSize },
          image: { url: `${o}/file/xz`, size: win.fileSize, extents: win.extents, name: win.imageName, imageSize: win.imageSize,
            sha256: null, index: 1, edition: 'Windows 11 Pro', build: 26100 } } });
    });
    const dump = await new Promise((resolve) => {
      setTimeout(() => resolve(null), 30000);
      w.onmessage = (e) => { if (e.data.type === 'dump-stage') resolve(e.data); };
      w.postMessage({ type: 'dump-stage' });
    });
    w.terminate();
    return { result, stages, planned, backup, dump, log: log.filter((l) => /Firmware kept|quartz64/.test(l)), tail: log.slice(-8) };
  }, { win, winpeSize: 66 << 20, preset, store });
  await app.close();
  app = null;
  return out;
};
try {

  const ok = process.env.E2E_ONLY_REFUSED ? { log: [] } : await run(true, true);
  console.log(JSON.stringify(ok, null, 2));
  const parts = ok.dump?.parts ?? [];
  expect(ok.result?.ok === true, 'the staged install is written to the pretend 1M with its firmware');
  expect(parts.map((p) => p.name).join(',') === 'loader,uboot,WOA-STAGE-BOOT,WOA-STAGE-DATA'
    && parts[0].first === 64 && parts[0].last === 20479 && parts[1].first === 20480 && parts[1].last === 30719, 'the table keeps "loader" and "uboot" as entries 1 and 2, then the staging partitions');
  expect(parts.slice(2).every((p) => p.first >= 32768), 'the staging partitions lie behind 16 MiB');
  expect(ok.dump?.firmwareKept === true, 'the firmware sectors are not written');
  expect(ok.dump?.settings?.join() === 'CpuClock=3,CustomCpuClock=1416,SystemTableMode=1' && ok.planned?.acpi?.state === 'set' && ok.planned?.clock === 'custom',
    `System Table Selection is ACPI + Devicetree, the CPU clock 1416 MHz (${ok.dump?.settings})`);
  expect(ok.dump?.backupSig === 'EFI PART', 'the backup table is at the end of the eMMC');
  expect(ok.backup?.notes?.includes('board: tspi1m') && ok.backup.files.length >= 1, 'the table and settings are saved on the computer first');
  expect(ok.log.some((l) => /Firmware kept on the eMMC: quartz64_uefi, sectors 64 to 30719, UEFI settings present/.test(l)), 'the log says the firmware was found and kept');
  expect(ok.planned?.firmware?.mode === 'kept', 'the review says the firmware is kept');

  // Settings the app does not understand: Windows is written, the step by hand is asked for.
  const damaged = await run(true);
  expect(damaged.result?.ok === true && damaged.dump?.settingsKept === true && damaged.planned?.acpi?.state === 'by-hand', 'damaged settings are not written, the review asks for the step by hand');

  const refused = await run(false);
  console.log(JSON.stringify({ result: refused.result, stages: refused.stages, tail: refused.tail }, null, 2));
  expect(refused.result?.ok === false && /UEFI firmware, whole image/.test(refused.result?.reason ?? '') && !refused.stages.includes('write'),
    'the factory eMMC (no firmware) stops before anything is written');
} finally {
  if (app) await app.close();
  rmSync('build/renderer/fake-tspi1m-worker.js', { force: true });
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures.length ? `FAIL:\n- ${failures.join('\n- ')}` : 'PASS: Windows staged onto the pretend TaishanPi 1M behind its firmware, refused without it');
process.exit(failures.length ? 1 : 0);
