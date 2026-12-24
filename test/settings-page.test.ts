// Settings (settings-page.tsx, updates.tsx): one area with its tabs, one way to update the app from two of them.
import { afterEach, expect, it } from 'vitest';
import { MESSAGES } from '../src/renderer/messages';
import type { UpdateCheck, UpdateResult } from '../src/shared/update';
import { changesIn } from '../src/shared/update';
import { openPage, type Opened } from './page-harness';

let open: Opened[] = [];
const page = async (...a: Parameters<typeof openPage>) => { const p = await openPage(...a); open.push(p); return p; };
afterEach(() => { for (const p of open) p.close(); open = []; });
const settings = async (p: Opened) => { await p.click([...p.doc.querySelectorAll('.pf-v6-c-masthead button')].find((b) => b.textContent === MESSAGES.settings.en)!); await p.until(() => p.$('#language'), 'the settings'); };
const tab = (p: Opened, id: string) => p.click(`#pf-tab-${id}-settings`);
const newer: UpdateCheck = { state: 'newer', offer: { version: '9.9.9', url: 'https://github.com/x', beta: false, notes: 'One.', changes: ['One.', 'Two.'], kind: 'appimage', asset: { name: 'a.AppImage', size: 100 } } };

it('every way leads into the one area, at its tab, and back gives the step', async () => {
  const p = await page({ api: { checkUpdate: async () => newer } });
  await settings(p); expect(p.$('#language')).toBeTruthy();
  const tabs = [...p.doc.querySelectorAll('[role="tab"]')];
  expect(tabs.map((x) => x.textContent)).toEqual(['General', 'Downloads', 'AI assistant', 'Updates', 'About']);
  for (const x of tabs) {
    await p.click(x);
    expect(x.isConnected && p.$('[role="tab"][aria-selected="true"]')!.textContent).toBe(x.textContent);
    const panel = p.$('[role="tabpanel"]')!;
    expect(p.$(`#${panel.getAttribute('aria-labelledby')}`)!.textContent).toBe(x.textContent);
    expect(panel.querySelector('h2')!.textContent).toBe(x.textContent);
  }
  await p.click('#settings-back');
  expect(p.$('.page-here .pf-v6-c-wizard')).toBeTruthy();
  await p.click('#help-toggle'); await p.click('#help-about'); expect(p.$('#about-facts')).toBeTruthy(); await p.click('#settings-back');
  await p.click([...p.doc.querySelectorAll('.update-notice button')].find((b) => b.textContent === MESSAGES['settings.update'].en)!);
  expect(p.$('#update-offer')!.textContent).toMatch(/One\.Two\./);
});

it('Updates and About: one state, one button; the download goes on from one to the other', async () => {
  let progress = (_: { bytes: number; total: number }) => {}, end = (_: UpdateResult) => {}, asked = 0;
  const p = await page({ api: { checkUpdate: async () => newer, onUpdateProgress: (f) => { progress = f; return () => {}; }, installUpdate: () => { asked++; return new Promise((r) => { end = r; }); } } });
  await settings(p); await tab(p, 'about');
  await p.until(() => p.$('#update-go'), 'the button');
  expect(p.$('#update-state')!.textContent).toBe('9.9.9 is available');
  expect(asked).toBe(0);
  await p.click('#update-go');
  progress({ bytes: 40, total: 100 });
  await tab(p, 'updates');
  await p.until(() => p.$('#update-progress [aria-valuenow="40"]'), 'the download');
  expect([asked, !!p.$('#update-go')]).toEqual([1, false]);
  end({ ok: false, reason: 'Cancelled. Nothing was installed.' });
  await p.until(() => p.$('#update-again'), 'the end');
  await p.click('#update-again');
  end({ ok: true, restart: true, message: 'Maskrom Studio 9.9.9 is installed. Restart to use it.' });
  await p.until(() => p.$('#update-restart'), 'restart');
  await p.click('#update-restart');
  expect(p.calls.map(([n]) => n)).toContain('restartApp');
});

it('Updates: what a check says, with the reason when it did not work', async () => {
  let answer: UpdateCheck | null = null;
  const p = await page({ lang: 'zh-CN', api: { checkUpdate: async () => answer } });
  await p.click('#help-toggle'); await p.click('#help-about');
  expect(p.$('#update-state')!.textContent).toBe(MESSAGES['update.never']['zh-CN']);
  await tab(p, 'updates');
  await p.until(() => p.$('#check-now'), 'the button');
  answer = { state: 'error', message: 'Could not reach GitHub (offline).' };
  await p.click('#check-now');
  await p.until(() => p.$('#update-error'), 'the reason');
  expect(p.$('#update-error')!.textContent).toContain('无法连接 GitHub：offline');
  expect(p.$('#update-last')!.textContent).toBe(MESSAGES['update.last.never']['zh-CN']);
  answer = { state: 'current', version: '0.5.0', beta: false, newerBeta: null };
  await p.click('#check-now');
  await p.until(() => !p.$('#update-error'), 'no reason any more');
  expect(p.$('#update-state')!.textContent).toBe(MESSAGES['update.is.current']['zh-CN']);
  expect(p.$('#update-last')!.textContent).toMatch(/年/);
});

it('the items of the release notes, as plain text', () => {
  expect(changesIn('\n## New\n\n- **Fix** of [a thing](https://x)\n  that goes on.\n- `b`\n\nMore.\n* c')).toEqual(['Fix of a thing that goes on.', 'b', 'c']);
  expect(changesIn(null)).toEqual([]);
});
