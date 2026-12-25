// The part of the harness that does not need AI control, against the real
// app: the simulated board writes down what it gets, the app is worked by its
// pages as a person does. If this fails, the checks cannot be believed.
//   npm run build && node test/ai-control/app-oracle.mjs
import { sleep, until } from './client.mjs';

process.env.AI_CONTROL_TARGET = 'app';
const t = await (await import('./app-driver.mjs')).app();
let failures = 0;
const check = (ok, what, more) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}${ok ? '' : ` ${JSON.stringify(more)?.slice(0, 800)}`}`); if (!ok) failures++; };
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary';
const writes = (s) => s.journal().filter((e) => e.op === 'write').length;
// The question of the app's own pages, not the one for assistants.
const DANGER = '#confirm-go';
const question = (s) => s.page.waitForSelector(DANGER, { timeout: 120000 }).catch(async () => { console.log(`  no question; the page: ${(await s.page.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 1500)}`); return null; });
const erase = async (s) => { await s.page.click('label[for="confirm-tick"]'); await s.page.click(DANGER); };
async function toQuestion(s) {
  const p = s.page;
  await p.click('label[for="board-tspi3m"]'); await p.click(NEXT);
  await p.click('label[for="task-windows"]'); await p.click(NEXT);
  await p.waitForSelector('.drop');
  await p.evaluate(() => { [...document.querySelectorAll('button')].find((b) => /Choose a file/.test(b.textContent))?.click(); });
  await p.waitForSelector('text=Windows 11 Pro'); await p.click(NEXT);
  await p.click('label[for="first-oobe"]'); await p.click(NEXT);
  await p.click('label[for="review-understood"]');
  await p.waitForSelector('#maskrom-live'); await p.click(NEXT);
}
try {
  let s = await t.open({ enabled: false });
  const l = await s.listeners();
  check(!l.length && !s.endpoints().length, 'the app listens nowhere and has no token file', { l, e: s.endpoints() });
  await toQuestion(s);
  const q = await question(s);
  check(!!q, 'the question before erasing is seen');
  await sleep(1500);
  check(writes(s) === 0 && s.journal().some((e) => e.op === 'helper'), 'the board was asked, and nothing written yet', s.journal().slice(0, 5));
  await erase(s);
  await s.page.waitForSelector('button:has-text("Done"), button:has-text("Try again")', { timeout: 180000 });
  const w = s.journal().filter((e) => e.op === 'write');
  check(await s.page.locator('button:has-text("Done")').count() === 1 && w.length > 10 && s.journal().some((e) => e.op === 'reset'), `after the click the journal has the writes (${w.length}) and the restart`);
  await s.close();

  s = await t.open({ enabled: false, board: { unplugAfter: 12 } });
  await toQuestion(s);
  if (await question(s)) await erase(s);
  await s.page.waitForSelector('button:has-text("Try again")', { timeout: 180000 });
  check(writes(s) >= 12, `a pulled cable: the journal ends with it (${writes(s)})`);
  await s.close();

  s = await t.open({ enabled: false, board: { slowWrites: true } });
  await toQuestion(s);
  if (await question(s)) await erase(s);
  await until(() => writes(s) > 5, 60000);
  await s.quit();
  await sleep(1000);
  const n = writes(s);
  await sleep(1500);
  check(!s.alive() && n > 5 && writes(s) === n, `the app ended in the middle: the writes stop (${n})`, writes(s));
  await s.close();
} catch (e) { check(false, `broke off: ${e.message}`, e.stack); }
process.exit(failures ? 1 : 0);
