// Assistant control, the flow "a system onto an SD card of this computer":
// Armbian for the Radxa ROCK 4D onto a pretend card, from the plan to the end,
// asked for once by an assistant (MCP) and once by the command line. The
// person only answers the window that names the card. The image is a file of
// the test (WOA_IMAGER_TEST_ARMBIAN_IMAGE), so nothing is downloaded.
//
// The card: WOA_IMAGER_FAKE_DRIVES lists it; the write itself goes through the
// writer with administrator rights (src/main/main.ts writeImageToDrive), for
// which the app has no test stand-in. FLOW_CARD_DEVICE names a device the
// writer can really open (a loop device, say, in a job that runs as root);
// then what was written is compared with the image. Without it the card is
// /dev/sdb, which is not there, and the checks for "succeeded" fail.
//   npm run build && node scripts/electron-ai-flow-card.mjs
import { harness } from './lib/ai-harness.mjs';
import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'ai-flow-card-'));
const { check, run, assistant, cli, allowCli, done } = harness(tmp);

const BOARD = 'rock4d';
const TASK = 'armbian';
const SIZE = 31914983424;
const NAME = 'Generic SD/MMC';
const real = process.env.FLOW_CARD_DEVICE;
const device = real ?? '/dev/sdb';

// The image: 4 MiB that are not all the same, so that a write of them can be told.
const image = join(tmp, 'armbian.img');
const bytes = randomBytes(4 << 20);
writeFileSync(image, bytes);

const env = {
  WOA_IMAGER_TEST_ARMBIAN_IMAGE: image,
  WOA_IMAGER_FAKE_DRIVES: JSON.stringify([
    { device, description: NAME, size: SIZE, mountpoints: [], kind: 'sd', internal: null, warning: null, disabled: null },
  ]),
};
const first = `#s-board-${BOARD}`;

/** The card has the image at its start; only where the card is a real device. */
function written(who) {
  if (!real) { console.log(`(${who}: no FLOW_CARD_DEVICE, what was written is not compared)`); return; }
  let same = false;
  try {
    const fd = openSync(real, 'r');
    const got = Buffer.alloc(bytes.length);
    const n = readSync(fd, got, 0, got.length, 0);
    closeSync(fd);
    same = n === bytes.length && got.equals(bytes);
  } catch (e) { console.log(String(e)); }
  check(same, `${who}: the card has the image`);
}

/** The window before the write: it names the card; the person ticks and starts. */
async function answer(person, who) {
  await person.window();
  const text = await person.windowText();
  check(text.includes(NAME) && text.includes(device), `${who}: the window names the card and its device (${text.replace(/\s+/g, ' ').slice(0, 200)})`);
  await person.tick();
  await person.start();
}

try {
  await run('an assistant: Armbian onto the card', { env, first }, async (person) => {
    const config = await person.turnOn();
    const a = await assistant(config);
    const { drives } = await a('list_drives');
    check(drives?.length === 1 && drives[0].size_bytes === SIZE, `the card is listed (${JSON.stringify(drives)})`);
    const plan = await a('plan_task', { board: BOARD, task: TASK, drive: drives[0].id });
    check(!!plan.plan_id, `the plan is ready (missing ${JSON.stringify(plan.missing ?? null)}, blocked ${JSON.stringify(plan.blocked ?? null)}, error ${JSON.stringify(plan.error ?? null)})`);
    if (!plan.plan_id) return;
    check(plan.storage?.size_bytes === SIZE && JSON.stringify(plan.erases ?? '').includes(NAME), `the plan names the card (${JSON.stringify(plan.erases ?? null)})`);
    const asked = await a('request_start', { plan_id: plan.plan_id });
    check(!asked.error, `the start is asked for (${JSON.stringify(asked.error ?? asked.state ?? null)})`);
    await answer(person, 'assistant');
    const p = await a.until(['succeeded'], 10);
    check(p.state === 'succeeded', `the write ends well (${JSON.stringify(p)})`);
    if (p.state !== 'succeeded') console.log(await person.text());
    written('assistant');
  });

  await run('the command line: Armbian onto the card', { env, first }, async (person) => {
    const config = await person.turnOn();
    const status = await allowCli(config);
    check(status.rc === 0 && status.json?.v === 1 && status.json.ok === true, `the command line is allowed (${status.out.slice(0, 200)})`);
    const d = await cli(config, ['drives']);
    const id = d.json?.data?.drives?.[0]?.id;
    check(d.rc === 0 && d.json?.ok === true && !!id, `drives lists the card (${d.out.slice(0, 300)})`);
    if (!id) return;
    const req = cli(config, ['request', BOARD, TASK, '--drive', id]);
    await answer(person, 'command line');
    const r = await req;
    check(r.rc === 0 && r.json?.data?.state === 'succeeded', `request ends well (rc ${r.rc}, ${r.out.slice(0, 400)})`);
    if (r.json?.data?.state !== 'succeeded') console.log(await person.text());
    written('command line');
  });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(done());
