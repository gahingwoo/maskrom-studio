// What opens in the browser is made by external.tsx, so that it has the mark and a screen reader says it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { MESSAGES } from '../src/renderer/messages';
import { openPage, type Opened } from './page-harness';

let open: Opened[] = [];
afterEach(() => { for (const p of open) p.close(); open = []; });
const root = join(__dirname, '..', 'src', 'renderer');

it('no page makes such a link itself', () => {
  const own = (readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && f !== 'external.tsx')
    .flatMap((f) => readFileSync(join(root, f), 'utf8').split('\n').flatMap((l, i) => (/_blank|openExternal|reportProblem|component="a"|<a\s/.test(l) ? [`${f}:${i + 1}`] : [])));
  expect(own).toEqual([]);
});

it('the mark and the words are there, in the pages and in the Help menu, and not on what stays in the app', async () => {
  const p = await openPage({ api: { checkUpdate: async () => ({ state: 'newer', offer: { version: '9.9.9', url: 'https://github.com/x', beta: false, notes: 'x', kind: 'none', asset: null } }) } }); open.push(p);
  const marked = (el: Element) => !!el.querySelector('svg') && el.textContent!.endsWith(MESSAGES['link.browser'].en);
  const look = () => [...p.doc.querySelectorAll('a[href]')].filter((a) => !marked(a)).map((a) => a.textContent);
  expect(look()).toEqual([]);
  await p.click('#help-toggle');
  const items = [...p.doc.querySelectorAll('.pf-v6-c-menu__item')].map((x) => [x.closest('[id]')?.id || x.id, marked(x)]);
  expect(items.length).toBeGreaterThan(5);
  for (const x of p.doc.querySelectorAll('.pf-v6-c-menu__item')) expect(marked(x), x.textContent!).toBe(['help.guide', 'help.noStart', 'help.trouble'].some((k) => x.textContent!.startsWith(MESSAGES[`menu.${k}`].en)) || x.textContent!.startsWith(MESSAGES['report.open'].en));
  await p.click('#help-about');
  expect(p.doc.querySelectorAll('#about-facts a[href]').length).toBeGreaterThan(4);
  expect(look()).toEqual([]);
  expect(marked(p.$('#about-report')!)).toBe(true);
});
