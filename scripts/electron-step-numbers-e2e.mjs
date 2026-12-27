// The numbers beside the wizard's steps, as they are drawn: 1, 2, 3 ... without a gap, for every task of Advanced mode,
// after changing the task back and forth, and for Simple mode's pages. Choosing a task puts pages between "What to
// write" and "Review". They are read from what the browser laid out, not from the style sheet or the page's own list.
//   npm run build && node scripts/electron-step-numbers-e2e.mjs
import { electron } from './lib/electron.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'step-numbers-e2e-'));
let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary';

/** Each step as [number drawn before it, name], from the texts the browser laid out. */
async function drawn(cdp) {
  const { documents: [{ nodes, layout }], strings } = await cdp.send('DOMSnapshot.captureSnapshot', { computedStyles: [] });
  const attr = (n, name) => { const a = nodes.attributes[n] ?? []; for (let i = 0; i < a.length; i += 2) if (strings[a[i]] === name) return strings[a[i + 1]]; return ''; };
  const texts = new Map(layout.nodeIndex.map((n, i) => [n, layout.text[i] < 0 ? '' : strings[layout.text[i]]]).filter(([, text]) => text));
  const out = new Map();
  for (const [n, text] of texts) {
    let up = n;
    while (up >= 0 && !/(^| )pf-v6-c-wizard__nav-link( |$)/.test(attr(up, 'class'))) up = nodes.parentIndex[up];
    if (up >= 0) out.set(up, [...(out.get(up) ?? []), text]);
  }
  return [...out.values()].map((x) => [x[0], x.slice(1).join('')]);
}

async function app(env, fn) {
  const all = { ...process.env, WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_SHOW_PLATFORM: 'linux', XDG_CONFIG_HOME: join(tmp, `config-${Math.random()}`), ...env };
  delete all.ELECTRON_RUN_AS_NODE;
  const a = await electron.launch({ args: ['.'], env: all });
  try {
    const page = await a.firstWindow();
    await page.evaluate(() => localStorage.setItem('lang', 'en'));
    await page.reload();
    const cdp = await page.context().newCDPSession(page);
    const numbers = async (pages, what) => {
      await page.waitForFunction((n) => document.querySelectorAll('.pf-v6-c-wizard__nav-link').length === n, pages, { timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(300);
      const got = await drawn(cdp);
      check(got.length === pages && got.every(([n, name], i) => n === String(i + 1) && name), `${what}: ${got.map((x) => x.join(' ')).join(', ')}`);
    };
    await fn(page, numbers);
  } finally { await a.close(); }
}

const pick = (page, task) => page.click(`label[for="task-${task}"]`);
/** Pages each task has. */
const PAGES = { windows: 5, stick: 3, uefi: 3, 'uefi-keep': 3, upgrade: 4, 'uefi-sd': 3, settings: 3, 'usb-drive': 3, partitions: 3, armbian: 4, 'add-armbian': 4, factory: 4, 'factory-card': 4 };

try {
  // In a window that is shown, with the movement (motion.ts) that keeps a step for a moment after it is gone, and without.
  for (const hidden of ['1', '']) await app({ WOA_IMAGER_HIDDEN: hidden, WOA_IMAGER_UI_MODE: 'advanced' }, async (page, numbers) => {
    const how = hidden ? 'hidden window' : 'window';
    await numbers(3, `${how}, at the start`);
    await page.click('label[for="board-tspi3m"]');
    await page.click(NEXT);
    await numbers(3, `${how}, no task yet`);
    await pick(page, 'add-armbian');
    await numbers(4, `${how}, add-armbian chosen first`);
    await page.click(NEXT);
    await page.waitForSelector('dl[aria-label]');
    await numbers(4, `${how}, on its own page`);
    await page.click(NEXT);
    await page.waitForSelector('#add-connect');
    await numbers(4, `${how}, on the last page`);
    await page.click('.pf-v6-c-wizard__nav-link:has-text("What to write")');
    const offered = await page.evaluate((ids) => ids.filter((id) => document.querySelector(`label[for="task-${id}"]`)), Object.keys(PAGES));
    check(['windows', 'upgrade', 'armbian', 'add-armbian', 'factory', 'partitions'].every((id) => offered.includes(id)), `the tasks are there: ${offered.join(', ')}`);
    // Every task once after the one before it, then back, and between the ones with the most and the fewest pages.
    for (const id of [...offered, ...[...offered].reverse(), 'windows', 'partitions', 'windows', 'add-armbian', 'partitions', 'add-armbian', 'windows', 'uefi', 'armbian']) {
      if (!await page.isEnabled(`#task-${id}`)) { console.log(`     ${id} cannot be chosen here`); continue; }
      await pick(page, id);
      await numbers(PAGES[id], `${how}, ${id}`);
    }
  });
  await app({ WOA_IMAGER_HIDDEN: '', WOA_IMAGER_UI_MODE: 'simple' }, async (page, numbers) => { await numbers(4, 'Simple mode'); });
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
