// The run page's steps stand in the order they run: whenever something is asked of the main process, the step that is
// marked is the one it belongs to, all above it are done and none below it has begun.
import { afterAll, expect, it } from 'vitest';
import { openPage, type Opened } from './page-harness';

const open: Opened[] = [];
afterAll(() => open.forEach((p) => p.close()));
/** Which step each call belongs to. */
const STEP: Record<string, string> = { hashWindows: 'image', prepareFirmware: 'fw', prepareWinpe: 'winpe', prepareExtras: 'extras', getLoader: 'board' };

it('Windows over MaskROM: the Windows file is checked first, and it stands first', async () => {
  const seen: Array<[string, string[]]> = [];
  let p!: Opened;
  const served = (name: string) => ({ token: name, url: `app://local/${name}`, size: 1000, name });
  const answers: Record<string, unknown> = { hashWindows: { sha256: 'a'.repeat(64) }, prepareFirmware: served('fw'), prepareWinpe: served('winpe'), serveWindows: served('image'), prepareExtras: { token: 'x', files: [] }, getLoader: { error: 'the end of this test' } };
  const states = () => [...p.doc.querySelectorAll('.job-steps > li')].map((li) => `${li.id.replace('stage-', '')} ${li.classList.contains('pf-m-current') ? 'runs' : li.classList.contains('pf-m-success') ? 'done' : li.classList.contains('pf-m-pending') ? 'waits' : '?'}`);
  const api = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, async () => { await new Promise((r) => { setTimeout(r, 60); }); seen.push([k, states()]); return v; }]));
  p = await openPage({ mode: 'simple', api: api as never });
  open.push(p);
  await p.click('#s-board-input-tspi3m'); await p.next();
  await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the file'); await p.next(); await p.next();
  await p.click('#s-understand'); await p.next();
  await p.until(() => seen.some(([k]) => k === 'getLoader'), 'the way to the board');
  for (const [call, now] of seen) {
    const at = now.findIndex((x) => / runs$/.test(x));
    if (STEP[call]) expect(now[at], `${call}: ${now.join(', ')}`).toBe(`${STEP[call]} runs`);
    expect(now.slice(0, at).every((x) => / done$/.test(x)), `above: ${now.join(', ')}`).toBe(true);
    expect(now.slice(at + 1).every((x) => / waits$/.test(x)), `below: ${now.join(', ')}`).toBe(true);
  }
  expect(seen.map(([k]) => k).filter((k) => STEP[k])).toEqual(['hashWindows', 'prepareFirmware', 'prepareWinpe', 'prepareExtras', 'getLoader']);
}, 60000);
