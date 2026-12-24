// Windows onto the eMMC of a TaishanPi 3M, from plan to done, asked for from
// outside the app: once by an AI assistant (MCP: plan_task with the ISO,
// request_start, get_progress) and once by the command line (request tspi3m
// windows --iso). In both a person answers the question in the window; the
// board is a pretend one behind the USB helper process, and what was written
// to its eMMC is checked as in scripts/electron-windows-emmc-e2e.mjs.
//   npm run build && node scripts/electron-ai-flow-windows-emmc.mjs
import { build } from 'esbuild';
import lzma from 'lzma-native';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { harness } from './lib/ai-harness.mjs';
import { keptStorage } from './lib/kept-storage.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'ai win emmc '));
const helper = join(tmp, 'helper.mjs');
await build({ entryPoints: ['test/fake-rockusb-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: helper, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
const firmware = join(tmp, 'TaishanPi3M-emmc-edk2-0.5.0.img');
writeFileSync(firmware, edk2Image({ version: '0.5.0', boot: true }));
const ISO_PATH = join(tmp, 'Win11 23H2 ARM64.iso');
writeFileSync(ISO_PATH, await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));

const { check, run, assistant, cli, allowCli, done } = harness(tmp);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A factory eMMC (a partition table and no UEFI firmware) for one run, and what the app needs to reach it. */
function board(name) {
  const emmc = join(tmp, `${name}-emmc.bin`);
  writeFileSync(emmc, readFileSync('test/fixtures/tspi3m-emmc-head.bin'));
  const saved = join(tmp, `${name}-after.bin`);
  const pids = join(tmp, `${name}-pids`);
  const env = { WOA_IMAGER_TEST_FIRMWARE: firmware, WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz'), WOA_IMAGER_TEST_PICK: ISO_PATH, WOA_IMAGER_SHOW_PLATFORM: 'win32',
    WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, helper]), PID_FILE: pids,
    FAKE_ROCKUSB: JSON.stringify({ image: emmc, awayFor: 2, slowLoader: 1, savePages: saved, fillerFrom: 32 * 1024 * 1024 }),
    WOA_IMAGER_FAKE_PNP: JSON.stringify([{ productId: 0x350e, service: 'Rockusb' }]) };
  return { env, saved, pids };
}

/** What is on the eMMC after the write, as the original script checks it. */
async function written({ saved, pids }, who) {
  const ids = existsSync(pids) ? readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number) : [];
  for (let i = 0; i < 100 && ids.some(alive); i++) await new Promise((r) => setTimeout(r, 100));
  check(ids.length >= 1 && !ids.some(alive), `${who}: the USB helper ran (${ids.length}) and ended with its job`);
  if (!existsSync(saved)) { check(false, `${who}: the pretend board kept what was written`); return; }
  const { pages, at, parts } = keptStorage(saved);
  check(at(1, 8).toString() === 'EFI PART' && parts.map((p) => p.name).join() === 'firmware,WOA-STAGE-BOOT,WOA-STAGE-DATA', `${who}: the partitions on the eMMC: ${parts.map((p) => `${p.name} at ${p.first}`).join(', ')}`);
  check(at(64, 4).toString() === 'RKNS' && at(64, 1 << 20).equals(readFileSync(firmware).subarray(64 * 512, 64 * 512 + (1 << 20))), `${who}: the firmware is written`);
  check(at(parts[1].first, 512)[510] === 0x55 && at(parts[2].first, 11).subarray(3).toString() === 'EXFAT   ', `${who}: both staging partitions have their file system`);
  // The start of the Windows image, as it is in the ISO, on the partition the board installs from.
  const wim = readFileSync(ISO_PATH);
  const start = wim.indexOf('MSWIM\0\0\0');
  const data = at(parts[2].first, 256 << 20);
  check(start > 0 && data.indexOf(wim.subarray(start, start + 1024)) > 0, `${who}: the Windows image from the ISO is on the second one`);
  const last = Math.max(...pages.keys());
  check(at((last * 65536 + 65536) / 512 - 1, 8).toString() === 'EFI PART', `${who}: the second partition table is at the end`);
}

/** The person's part: the question before the write, read, ticked and started. */
async function answer(person, who) {
  await person.window();
  const asked = await person.windowText();
  check(/edk2-rk3576 0\.5\.0/.test(asked), `${who}: the window asks before it erases, the firmware included`);
  if (!/edk2-rk3576 0\.5\.0/.test(asked) || process.env.DEBUG_E2E) console.log(asked);
  await person.tick();
  await person.start();
}

const mcp = board('mcp');
await run('an assistant: Windows onto the eMMC of a TaishanPi 3M', { env: mcp.env }, async (person) => {
  const config = await person.turnOn();
  const a = await assistant(config);
  const plan = await a('plan_task', { board: 'tspi3m', task: 'windows', iso: ISO_PATH });
  check(typeof plan.plan_id === 'string' && !plan.missing?.length, 'plan_task with the ISO gives a plan with nothing missing');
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
await run('the command line: Windows onto the eMMC of a TaishanPi 3M', { env: line.env }, async (person) => {
  const config = await person.turnOn();
  await allowCli(config);
  const req = cli(config, ['request', 'tspi3m', 'windows', '--iso', ISO_PATH]);
  await answer(person, 'command line');
  const r = await req;
  check(r.rc === 0 && r.json?.v === 1 && r.json?.ok === true && r.json?.data?.state === 'succeeded', `request ends with 0 and succeeded (rc ${r.rc}, ${r.json?.data?.state ?? r.json?.error?.code})`);
  if (r.rc !== 0 || process.env.DEBUG_E2E) console.log(r.out, await person.text());
  await written(line, 'command line');
});

const result = done();
rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
process.exit(result);
