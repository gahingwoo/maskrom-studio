// The flow "Armbian alone on the board's eMMC" (task `armbian`), from the plan
// to the end, in the real app in Simple mode against a pretend TaishanPi 1M
// (RK3566, test/electron/fake-tspi1m-worker.ts, USB ID 2207:350a): started
// once by an AI assistant (MCP) and once by the command line. The person
// only answers the question before the write. Checked each time: the job
// ends well, the whole image is at sector 0, the old backup partition table
// in the last 33 sectors is cleared, the rk356x loader was sent and the
// board reset once.
//   npm run build && node scripts/electron-ai-flow-armbian.mjs
import { build } from 'esbuild';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { harness } from './lib/ai-harness.mjs';

const BOARD = 'tspi1m';
const MASKROM_PID = 0x350a; // maskromPid of the TaishanPi 1M (RK3566) in src/woa/boards.ts
const WORKER = 'build/renderer/fake-tspi1m-worker.js';

await build({ entryPoints: ['test/electron/fake-tspi1m-worker.ts'], define: { VIA_ROCKUSB: String(process.env.VIA_ROCKUSB === '1') }, bundle: true, format: 'esm', platform: 'browser',
  target: 'chrome130', outfile: WORKER, logLevel: 'warning' });
const tmp = mkdtempSync(join(tmpdir(), 'ai-flow-armbian-'));
// A stand-in for Armbian's MBR image: 2 MiB, a partition table signature, a pattern.
const image = new Uint8Array(2 << 20).map((_, i) => (i * 7 + 3) & 0xff);
image[510] = 0x55; image[511] = 0xaa;
const imagePath = join(tmp, 'armbian.img');
writeFileSync(imagePath, image);

const { check, run, assistant, cli, allowCli, done } = harness(tmp);

const env = {
  WOA_IMAGER_TEST_WORKER: 'fake-tspi1m-worker.js',
  // The image in place of the download, and served as /file/test as in electron-tspi1m-armbian-e2e.mjs.
  WOA_IMAGER_TEST_ARMBIAN_IMAGE: imagePath,
  WOA_IMAGER_TEST_SERVE: imagePath,
  // The way to the board is the pretend WebUSB one on every system.
  WOA_IMAGER_SHOW_PLATFORM: 'linux',
};

/** The page keeps its worker (the pretend board lives in it) and sees the board on USB, in MaskROM mode. */
const ready = async (page) => {
  await page.evaluate((pid) => {
    const W = window.Worker;
    window.testWorkers = 0;
    window.Worker = class extends W { constructor(...a) { super(...a); window.testWorker = this; window.testWorkers++; } terminate() {} };
    window.testUsb = [{ vendorId: 0x2207, productId: pid }];
    Object.defineProperty(navigator, 'usb', { configurable: true, value: Object.assign(new EventTarget(), { getDevices: async () => window.testUsb }) });
  }, MASKROM_PID);
};

/** What the pretend board got, compared with the image. */
const board = (person) => person.page.evaluate((bytes) => new Promise((resolve) => {
  if (!window.testWorker) { resolve(null); return; }
  const late = setTimeout(() => resolve(null), 30000);
  window.testWorker.addEventListener('message', (e) => { if (e.data.type === 'dump') { clearTimeout(late); resolve(e.data); } });
  window.testWorker.postMessage({ type: 'dump', image: bytes });
}), Array.from(image));

/** The original script's checks of what was written. */
const written = async (person, by) => {
  const d = await board(person);
  console.log(JSON.stringify(d));
  check(d?.loaderBytes > 0 && d.resets === 1, `${by}: the rk356x loader was sent and the board reset at the end`);
  check(!!d?.imageWritten && d.tailZeroed && d.beforeTail, `${by}: the image is at sector 0 and only the last 33 sectors are zeroed`);
};

/** The question before the write: the person ticks and starts. */
const confirm = async (person) => {
  await person.window();
  await person.tick();
  await person.start();
};

try {
  await run('Armbian alone on the eMMC, by an assistant', { env, first: `#s-board-${BOARD}`, ready }, async (person) => {
    const config = await person.turnOn();
    const a = await assistant(config);
    const rel = await a('list_releases', { board: BOARD });
    const recommended = (rel.armbian ?? []).find((x) => x.recommended) ?? (rel.armbian ?? [])[0];
    check(!!recommended, `the releases have an Armbian image (${JSON.stringify(rel.armbian ?? rel.error ?? null)?.slice(0, 300)})`);
    let plan = await a('plan_task', { board: BOARD, task: 'armbian' });
    if (!plan.plan_id && recommended) plan = await a('plan_task', { board: BOARD, task: 'armbian', image: recommended.id });
    check(!!plan.plan_id, `the plan is ready (missing ${JSON.stringify(plan.missing ?? null)}, blocked ${JSON.stringify(plan.blocked ?? null)}, error ${JSON.stringify(plan.error ?? null)})`);
    if (!plan.plan_id) return;
    const asked = await a('request_start', { plan_id: plan.plan_id });
    check(!asked.error, `the request is taken (${JSON.stringify(asked.error ?? asked.state ?? null)})`);
    await confirm(person);
    const p = await a.until(['succeeded'], 10);
    check(p.state === 'succeeded', `the assistant is told that the job ended well (${p.state}${p.code ? `, ${p.code}` : ''})`);
    await written(person, 'assistant');
  });

  await run('Armbian alone on the eMMC, by the command line', { env, first: `#s-board-${BOARD}`, ready }, async (person) => {
    const config = await person.turnOn();
    await allowCli(config);
    const req = cli(config, ['request', BOARD, 'armbian']);
    await confirm(person);
    const r = await req;
    check(r.rc === 0 && r.json?.data?.state === 'succeeded', `the command line ends with the job done (rc ${r.rc}, ${JSON.stringify(r.json?.data?.state ?? r.json?.error ?? null)})`);
    await written(person, 'command line');
  });
} finally {
  rmSync(WORKER, { force: true });
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(done());
