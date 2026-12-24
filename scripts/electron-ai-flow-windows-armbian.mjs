// Windows and Armbian on the one eMMC of a TaishanPi 3M (task
// `windows-armbian`), from plan to done in Simple mode, asked for from outside
// the app: once by an AI assistant (MCP: plan_task with the ISO,
// request_start, get_progress) and once by the command line (request tspi3m
// windows-armbian --iso). A person answers the question in the window. The
// board is a pretend one behind the USB helper process, Armbian's index,
// signature and .img.xz come from a local server, and what was written to the
// eMMC is checked as in scripts/electron-windows-dual-boot-e2e.mjs (its case
// "opened by the catalog: the whole way").
//   npm run build && node scripts/electron-ai-flow-windows-armbian.mjs
// ROOT_MIB: the size of Armbian's root file system (4608).
import { build } from 'esbuild';
import lzma from 'lzma-native';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { harness } from './lib/ai-harness.mjs';
import { keptStorage } from './lib/kept-storage.mjs';

const BOARD = 'tspi3m';
const EMMC_BYTES = 62008590336;
const tmp = mkdtempSync(join(tmpdir(), 'ai win armbian '));
const helper = join(tmp, 'helper.mjs');
await build({ entryPoints: ['test/fake-rockusb-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: helper, logLevel: 'warning' });
await build({ stdin: { resolveDir: process.cwd(), loader: 'ts', contents: `
  export * from './test/edk2-fixture'; export * from './test/armbian-server';` }, bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'lib.mjs'), logLevel: 'warning' });
const lib = await import(pathToFileURL(join(tmp, 'lib.mjs')).href);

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
const ISO_PATH = join(tmp, 'Win11 23H2 ARM64.iso');
writeFileSync(ISO_PATH, await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));

// The pretend Armbian image, its signature, and the server that gives them out.
const image = lib.bigImage(Number(process.env.ROOT_MIB ?? 4608) * (1 << 20));
const xz = join(tmp, 'armbian.img.xz');
await lib.writeXz(image, xz, lzma.createCompressor({ preset: 0 }));
const signature = await lib.signed(xz);
const armbian = await lib.armbianServer(xz, signature);

const { check, run, assistant, cli, allowCli, done } = harness(tmp);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const OPEN = JSON.stringify({ open: { 'windows-armbian': [BOARD] }, closed: [] });

/** A factory eMMC of 64 GB for one run, and what the app needs to reach it and Armbian. */
function board(name) {
  const emmc = join(tmp, `${name}-emmc.bin`);
  writeFileSync(emmc, readFileSync('test/fixtures/tspi3m-emmc-head.bin'));
  const saved = join(tmp, `${name}-after.bin`);
  const pids = join(tmp, `${name}-pids`);
  const env = { WOA_IMAGER_TEST_FIRMWARE: firmware, WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz'), WOA_IMAGER_TEST_PICK: ISO_PATH, WOA_IMAGER_SHOW_PLATFORM: 'win32',
    WOA_IMAGER_TEST_FEATURES: featuresFile, WOA_IMAGER_TEST_ARMBIAN: JSON.stringify({ base: armbian.base, key: signature.key }), WOA_IMAGER_FAKE_GATE: OPEN,
    WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, helper]), PID_FILE: pids,
    FAKE_ROCKUSB: JSON.stringify({ image: emmc, awayFor: 2, slowLoader: 1, savePages: saved, fillerFrom: 32 * 1024 * 1024, storages: { 1: EMMC_BYTES } }),
    WOA_IMAGER_FAKE_PNP: JSON.stringify([{ productId: 0x350e, service: 'Rockusb' }]) };
  return { env, saved, pids };
}

/** What is on the eMMC after the write, as the original script checks it (the sizes are Simple mode's own, so none is fixed here). */
async function written({ saved, pids }, who) {
  const ids = existsSync(pids) ? readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : [];
  for (let i = 0; i < 100 && ids.some(alive); i++) await new Promise((r) => setTimeout(r, 100));
  check(ids.length >= 1 && !ids.some(alive), `${who}: the USB helper ran (${ids.length}) and ended with its job`);
  if (!existsSync(saved)) { check(false, `${who}: the pretend board kept what was written`); return; }
  const { pages, at, parts } = keptStorage(saved);
  const by = Object.fromEntries(parts.map((p) => [p.name, p]));
  const sectors = EMMC_BYTES / 512;
  const named = parts.map((p) => p.name).join() === 'firmware,WOA-STAGE-BOOT,WOA-STAGE-DATA,Armbian';
  check(at(1, 8).toString() === 'EFI PART' && named, `${who}: the partitions: ${parts.map((p) => `${p.name} ${p.first} to ${p.last}`).join(', ')}`);
  if (!named) return;
  const a = by.Armbian;
  check((a.last - a.first + 1) * 512 >= image.rootBytes && a.first % 2048 === 0 && a.last <= sectors - 34 && a.last > sectors - 34 - 2 * 2048 && a.attributes === 4n, `${who}: Armbian is at the end of the 64 GB, on a MiB, marked bootable, with room for its root file system`);
  check(by['WOA-STAGE-DATA'].last < a.first, `${who}: the staging partitions are before Armbian`);
  check(at(sectors - 1, 8).toString() === 'EFI PART', `${who}: the second partition table is in the last sector`);
  check(at(64, 4).toString() === 'RKNS', `${who}: the firmware is written`);
  check(at(65536, image.fit.length).equals(Buffer.from(image.fit)), `${who}: Armbian's U-Boot is in the slot at 32 MiB, whole`);
  // Every byte of the root file system: what the image has where it is filled, zeros everywhere else.
  const root = image.rootLba * 512;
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
  check(filled > 0 && wrong === 0, `${who}: Armbian's root file system is the image's (${image.rootBytes} bytes, ${filled} blocks that are not empty, ${wrong} wrong)`);
  const ini = at(by['WOA-STAGE-DATA'].first, 64 << 20).toString('latin1');
  check(ini.includes(`\r\nlinux_offset=${a.first * 512}\r\n`), `${who}: the install on the board knows Armbian's partition`);
  // The start of the Windows image, as it is in the ISO, on the partition the board installs from.
  const wim = readFileSync(ISO_PATH);
  const start = wim.indexOf('MSWIM\0\0\0');
  check(start > 0 && at(by['WOA-STAGE-DATA'].first, 256 << 20).indexOf(wim.subarray(start, start + 1024)) > 0, `${who}: the Windows image from the ISO is on the second staging partition`);
}

/** The person's part: the question before the write, read, ticked and started. */
async function answer(person, who) {
  await person.window();
  const asked = await person.windowText();
  const ok = /Armbian/.test(asked) && /edk2-rk3576 0\.5\.0/.test(asked);
  check(ok, `${who}: the window asks before it erases, with the firmware and Armbian named`);
  if (!ok || process.env.DEBUG_E2E) console.log(asked);
  await person.tick();
  await person.start();
}

try {
  const mcp = board('mcp');
  await run('an assistant: Windows and Armbian on the eMMC of a TaishanPi 3M', { env: mcp.env }, async (person) => {
    const config = await person.turnOn();
    const a = await assistant(config);
    const plan = await a('plan_task', { board: BOARD, task: 'windows-armbian', iso: ISO_PATH });
    check(typeof plan.plan_id === 'string', `plan_task with the ISO gives a plan (missing: ${JSON.stringify(plan.missing ?? [])}, blocked: ${JSON.stringify(plan.blocked ?? null)}${plan.error ? `, error: ${JSON.stringify(plan.error)}` : ''})`);
    if (!plan.plan_id) { console.log(JSON.stringify(plan, null, 1)); return; }
    const r = await a('request_start', { plan_id: plan.plan_id });
    check(!r.error, `request_start is taken (${r.state ?? JSON.stringify(r.error)})`);
    await answer(person, 'assistant');
    const p = await a.until(['succeeded'], 10);
    check(p.state === 'succeeded', `the assistant sees the end: ${p.state}`);
    if (p.state !== 'succeeded' || process.env.DEBUG_E2E) console.log(JSON.stringify(p, null, 1), await person.text());
    await written(mcp, 'assistant');
  });

  const line = board('cli');
  await run('the command line: Windows and Armbian on the eMMC of a TaishanPi 3M', { env: line.env }, async (person) => {
    const config = await person.turnOn();
    await allowCli(config);
    const req = cli(config, ['request', BOARD, 'windows-armbian', '--iso', ISO_PATH]);
    await answer(person, 'command line');
    const r = await req;
    check(r.rc === 0 && r.json?.v === 1 && r.json?.ok === true && r.json?.data?.state === 'succeeded', `request ends with 0 and succeeded (rc ${r.rc}, ${r.json?.data?.state ?? r.json?.error?.code})`);
    if (r.rc !== 0 || process.env.DEBUG_E2E) console.log(r.out, await person.text());
    await written(line, 'command line');
  });
} finally {
  armbian.server.close();
  armbian.server.closeAllConnections();
}

const result = done();
rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
process.exit(result);
