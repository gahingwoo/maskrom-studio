// The page while no board is in MaskROM mode, but one still shows its storage as a USB disk: after a job that was
// stopped (2026-12-24, TaishanPi 3M) it said only that no board was found.
import { afterEach, expect, it } from 'vitest';
import { MESSAGES } from '../src/renderer/messages';
import { openPage, type Opened } from './page-harness';

const open: Opened[] = [];
afterEach(() => { while (open.length) open.pop()!.close(); });

it.each(['en', 'zh-CN'] as const)('says so where the board is waited for, and what to do (%s)', async (lang) => {
  for (const shown of [true, false]) {
    const p = await openPage({ lang, api: { boardShowsDisk: async () => shown,
      prepareUpgrade: async () => ({ version: '0.7.0', origin: 'edk2-rk3576 0.7.0', served: { token: 'u', url: '', size: 1, name: 'fw.img' } }) as never } });
    open.push(p);
    const next = async () => { await p.until(() => { const b = p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary'); return b && !b.disabled; }, 'Next'); await p.next(); };
    await p.click('#s-board-input-tspi3m'); await next();
    await p.click('#s-task-upgrade'); await next();
    await p.until(() => p.$('#maskrom-live')?.textContent!.includes(MESSAGES[shown ? 'live.disk' : 'live.none'][lang]), `the line, ${shown}`);
    expect(p.$('#maskrom-live')!.textContent!.includes(MESSAGES['live.disk.text'][lang])).toBe(shown);
  }
}, 120000);
