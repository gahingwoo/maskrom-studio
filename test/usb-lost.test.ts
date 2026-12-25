// The cable is pulled during a write through USB disk mode: what the page, the top bar and an assistant say until the
// board is back. The worker is a pretend one that tells what the real way tells (usb-disk.test.ts).
import { afterAll, expect, it } from 'vitest';
import { openPage, type Opened } from './page-harness';
import { MESSAGES } from '../src/renderer/messages';

const open: Opened[] = [];
afterAll(() => open.forEach((p) => p.close()));

async function writing(lang: 'en' | 'zh-CN') {
  const served = (name: string) => ({ token: name, url: `app://local/${name}`, size: 1000, name });
  const p = await openPage({ mode: 'simple', lang, api: { hashWindows: async () => ({ sha256: 'a'.repeat(64) }), prepareFirmware: async () => served('fw'), prepareWinpe: async () => served('winpe'), serveWindows: async () => served('image'),
    prepareExtras: async () => ({ token: 'x', files: [] }), getLoader: async () => ({ url: 'app://local/loader', loaderMode: false }) } as never });
  open.push(p);
  let worker: { onmessage?: (e: { data: unknown }) => void } | null = null;
  (p.win as unknown as Record<string, unknown>).Worker = class { onmessage?: never; constructor() { worker = this; } postMessage() {} terminate() {} };
  await p.click('#s-board-input-tspi3m'); await p.next();
  await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the file'); await p.next(); await p.next();
  await p.click('#s-understand'); await p.next();
  await p.until(() => worker, 'the worker');
  const post = async (...all: unknown[]) => { for (const data of all) worker!.onmessage!({ data }); await new Promise((r) => { setTimeout(r, 40); }); };
  await p.assistant.connect();
  return { p, post, progress: async () => (await p.assistant.say({ method: 'progress' })).result as Record<string, unknown> };
}
const GIB = 2 ** 30;
/** Written long enough for a time left. */
async function some(post: (...x: unknown[]) => Promise<void>, p: Opened, of: 'write' | 'check') {
  const real = p.win.Date.now;
  let now = real();
  p.win.Date.now = () => now;
  for (let i = 1; i <= 25; i++) { now += 2000; await post({ type: 'progress', of, done: i * 0.1 * GIB, total: 6.4 * GIB }); }
  p.win.Date.now = real;
}

for (const lang of ['en', 'zh-CN'] as const) {
  const word = (k: string) => MESSAGES[k][lang === 'en' ? 'en' : 'zh-CN' as never] as string;
  it(`in a virtual machine: first the lost connection, under it the machine, and no time left (${lang})`, async () => {
    const { p, post, progress } = await writing(lang);
    await post({ type: 'usb-tell', key: 'usb.wait.vm' });
    expect(p.$('#usb-tell')!.textContent).toContain(word('usb.wait.vm'));
    expect(p.$('#usb-tell-more')).toBeNull();
    for (const of of ['write', 'check'] as const) {
      await post({ type: 'usb-stage', stage: of });
      await some(post, p, of);
      expect(p.$('#usb-tell')).toBeNull();
      expect(p.$(`#eta-${of}`), `time left, ${of}`).not.toBeNull();
      expect((await progress()).time_left).toBeTruthy();

      await post({ type: 'usb-tell', key: 'usb.back.linkLost.again' }, { type: 'usb-tell', key: 'usb.wait.vm' });
      expect(p.$('#usb-tell .pf-v6-c-alert__title')!.textContent).toContain(word('usb.back.linkLost.again'));
      expect(p.$('#usb-tell-more')!.textContent).toBe(word('usb.wait.vm'));
      expect(p.doc.querySelector('.job-eta')).toBeNull();
      expect(p.$('.job-steps')!.textContent).not.toContain('GiB');
      const said = await progress();
      expect(said.person_must).toBe(word('usb.back.linkLost.again') + (lang === 'en' ? ' ' : '') + word('usb.wait.vm'));
      expect(JSON.stringify(said)).not.toMatch(/time_left|GiB/);

      // The board is back: the message goes, and the write begins at the start.
      await post({ type: 'usb-stage', stage: 'write' }, { type: 'progress', of: 'write', done: 0.1 * GIB, total: 6.4 * GIB });
      expect(p.$('#usb-tell')).toBeNull();
      expect(p.$('#stage-write')!.classList.contains('pf-m-current')).toBe(true);
      expect(p.$('#stage-write')!.textContent).toContain('GiB');
      const on = await progress();
      expect([on.person_must, on.note]).toEqual([undefined, undefined]);
    }
  }, 60000);
}

it('on a computer of its own: one line', async () => {
  const { p, post, progress } = await writing('en');
  await post({ type: 'usb-stage', stage: 'write' }, { type: 'usb-tell', key: 'usb.back.linkLost.again' });
  expect(p.$('#usb-tell')!.textContent).toContain(MESSAGES['usb.back.linkLost.again'].en);
  expect(p.$('#usb-tell-more')).toBeNull();
  expect((await progress()).person_must).toBe(MESSAGES['usb.back.linkLost.again'].en);
}, 60000);
