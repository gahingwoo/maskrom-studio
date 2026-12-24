// The question before a write (renderer/confirm.tsx): what it says, for every board and task of Simple mode in both
// languages. That the box and the buttons are in sight at the smallest window is scripts/electron-confirm-e2e.mjs's.
import { afterEach, describe, expect, it } from 'vitest';
import { oncePerName, partName, shortPath, whatIsThere } from '../src/renderer/confirm-facts';
import { MESSAGES } from '../src/renderer/messages';
import { SIMPLE_BOARDS, simpleTasks } from '../src/woa/simple-mode';
import { woaBoard } from '../src/woa/boards';
import { openPage, type Opened } from './page-harness';

const open: Opened[] = [];
afterEach(() => { while (open.length) open.pop()!.close(); });
const GB = 1e9;
const card = { device: '/dev/sdy', description: 'SD card reader', size: 64 * GB, mountpoints: [], kind: 'sd', internal: false, disabled: null, warning: null };
const armbian = { id: 'Trixie_vendor_minimal', file: 'Armbian.img.xz', url: '', size: 3e8, distro: 'trixie', branch: 'vendor', variant: 'minimal', desktop: false, version: '26.11.1', kernel: '6.1.115', imageBytes: 2 * GB, minBytes: 4 * GB, date: null };
const terms = (root: ParentNode) => [...root.querySelectorAll('.pf-v6-c-description-list__term')].map((x) => x.textContent!.trim());

describe('the last page', () => {
  it.each(['en', 'zh-CN'] as const)('has four facts, the box and the button for every board and task, and no name twice (%s)', async (lang) => {
    let seen = 0;
    for (const id of SIMPLE_BOARDS) for (const task of simpleTasks(woaBoard(id)!).filter((x) => x !== 'usb-drive')) { // usb-drive.test.ts has it
      const p = await openPage({ lang, api: { listDrives: async () => ({ targets: [card], hidden: [] }) as never, listArmbian: async () => ({ offers: [armbian] }) as never, findArmbian: async () => armbian as never,
        prepareUpgrade: async () => ({ version: '0.6.3', origin: 'edk2-rk3576 0.6.3', served: { token: 'u', url: '', size: 1, name: 'fw.img' } }) as never,
        pickFactory: async () => ({ token: 'f', fileName: 'update.img', chip: 'RK3566', model: 'TSPI', version: '1.0', partitions: [], refuse: null, cardBytes: 8 * GB }) as never } });
      open.push(p);
      const at = `${id} ${task}`;
      const primary = () => p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary')!;
      const next = async () => { await p.until(() => primary() && !primary().disabled, `${at}: Next`); await p.next(); };
      await p.click(`#s-board-input-${id}`); await next();
      await p.click(`#s-task-${task}`);
      if (task === 'windows') { await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), at); }
      if (task.startsWith('factory')) await p.click('#choose-factory');
      await next();
      await p.until(() => p.$('#maskrom-live, #s-ready-drives'), `${at}: Get ready`);
      const drive = () => p.$('[id="disk-/dev/sdy"], [id="stick-/dev/sdy"]');
      if (p.$('#s-ready-drives')) { await p.until(drive, `${at}: the card`); expect(primary().disabled, `${at}: a card has to be named`).toBe(true); await p.click(drive()!); }
      await next();
      await p.until(() => p.$('#s-confirm-page'), `${at}: Confirm`);
      const body = p.$('.confirm-body')!;
      const shown = terms(body.querySelector('.confirm-facts')!);
      expect(shown, at).toEqual(['cf.board', 'cf.install', 'cf.time'].map((k) => MESSAGES[k][lang]));
      expect(body.querySelectorAll('.confirm-erased').length, at).toBe(1);
      expect(body.querySelector('.confirm-erased')!.textContent!.length, at).toBeGreaterThan(20);
      for (const v of body.querySelectorAll('.confirm-facts .pf-v6-c-description-list__description')) expect(v.textContent!.trim().length, at).toBeGreaterThan(3);
      const all = terms(body);
      expect(new Set(all).size, `${at}: ${all.join(', ')}`).toBe(all.length);
      expect(p.$('.confirm-more button')!.getAttribute('aria-expanded'), `${at}: Details are closed`).toBe('false');
      // The box stands in the footer, beside the button it is for.
      const erases = task !== 'upgrade';
      expect(!!p.$('.pf-v6-c-wizard__footer #s-understand'), at).toBe(erases);
      if (erases) { expect(primary().disabled, at).toBe(true); await p.click('#s-understand'); }
      expect(primary().disabled, `${at}: Start`).toBe(false);
      expect(body.textContent, at).not.toMatch(/undefined|null|NaN|\{\w+\}/);
      seen++;
      p.close(); open.pop();
    }
    expect(seen).toBeGreaterThan(12);
  }, 300000);
});

describe('its parts', () => {
  it('says a name once, with every value under it', () => {
    expect(oncePerName([['UEFI settings', 'Kept.'], ['Kept', 'x'], ['UEFI settings', 'SDIO set.'], ['Kept', 'x']])).toEqual([['UEFI settings', 'Kept. SDIO set.'], ['Kept', 'x']]);
  });
  it('names what a person would miss, not the firmware\'s partitions', () => {
    const p = (name: string, bytes: number) => ({ name, bytes });
    expect(whatIsThere([p('firmware', 64e6), p('Armbian', 57.7e9)])).toEqual(['Armbian']);
    expect(whatIsThere([p('EFI', 1e9), p('Basic data partition', 50e9), p('userdata', 100e9), p('recovery', 2e9), p('misc', 4e6)])).toEqual(['userdata', 'Windows']);
    expect(whatIsThere([])).toEqual([]);
  });

  it('a name from the disk cannot pass for a sentence of the app, nor hide or turn text round', () => {
    expect(partName('rootfs')).toBe('rootfs');
    expect(partName('Nothing is erased. Old backups')).toBe('"Nothing is erased. Old backups"');
    expect(partName('x\u202edesare ton si atad ruoY')).toBe('"xdesare ton si atad ruoY"');
    expect(partName('a\nb\u200b\u{e0041}\u2066c')).toBe('"a bc"');
    expect(partName('say "yes"')).toBe('"say \'yes\'"');
    expect(partName('x'.repeat(36 * 2)).length).toBeLessThanOrEqual(36 + 3 + 2);
    expect(whatIsThere([{ name: 'Nothing is erased. Old backups', bytes: 30e9 }])).toEqual(['"Nothing is erased. Old backups"']);
  });
  it('shortens a path in its middle', () => {
    const p = '/home/me/.config/Maskrom Studio/nvdata-backups/2026-12-24-09-53-11-tspi3m';
    expect(shortPath(p).length).toBe(48);
    expect(shortPath(p)).toMatch(/^\/home\/me.*\.\.\..*tspi3m$/);
    expect(shortPath('/a/b')).toBe('/a/b');
  });
});
