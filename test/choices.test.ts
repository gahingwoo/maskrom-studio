// Choices that must not outlive what they were made for, on the real page in jsdom (found by the one-core work).
import { afterEach, describe, expect, it } from 'vitest';
import { windowsVersion } from '../src/shared/windows-version';
import { openPage, releases, windowsFile, type Opened, type Options } from './page-harness';
import { MESSAGES } from '../src/renderer/messages';

const open: Opened[] = [];
const page = async (o: Options = {}) => { const p = await openPage(o); open.push(p); return p; };
afterEach(() => { while (open.length) open.pop()!.close(); });
const primary = (p: Opened) => p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary')!;
const next = async (p: Opened, what: string) => { await p.until(() => primary(p) && !primary(p).disabled, `${what}: Next`); await p.next(); };
const back = (p: Opened) => p.click([...p.doc.querySelectorAll('.pf-v6-c-wizard__footer button')].find((x) => x.textContent === MESSAGES.back.en)!);
const w24 = () => { const f = windowsFile('RK3588'); f.fileName = 'Win11_24H2_ARM64.iso'; f.editions[0] = { ...f.editions[0], build: 26100, release: 'Windows 11 24H2', version: windowsVersion(26100, 'RK3588') }; return f; };
const card = (device: string, size: number) => ({ device, description: 'SD card reader', size, mountpoints: [], kind: 'sd', internal: false, disabled: null, warning: null });

describe('another board after the Windows file was chosen', () => {
  it('Simple mode: a 24H2 file for the TaishanPi 4M is none for the 3M, and the page says so', async () => {
    const p = await page({ api: { pickWindows: async () => w24() } });
    await p.click('#s-board-input-tspi4m'); await next(p, 'board');
    await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'taken on the RK3588');
    await back(p); await p.click('#s-board-input-tspi3m'); await next(p, 'board');
    await p.until(() => p.$('#s-win'), 'the tasks');
    expect(p.$('#s-win-ok')).toBeNull();
    expect(p.text()).toContain('Win11_24H2_ARM64.iso was checked for another board');
    expect(primary(p).disabled).toBe(true);
  });
  it('keeps the file for another board with the same chip', async () => {
    const p = await page();
    await p.click('#s-board-input-tspi3m'); await next(p, 'board');
    await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the file');
    await back(p); await p.click('#s-board-input-cm5io'); await next(p, 'board');
    await p.until(() => p.$('#s-win-ok'), 'still there');
  });
});

it('a card that became too small for the image chosen later is not chosen any more', async () => {
  const img = (id: string, minBytes: number, desktop: boolean) => ({ id, file: `${id}.img.xz`, url: '', size: 3e8, distro: 'trixie', branch: 'vendor', variant: desktop ? 'gnome' : 'minimal', desktop, version: '26.11.1', kernel: '6.1.115', imageBytes: 2e9, minBytes, date: null });
  const small = img('Trixie_vendor_minimal', 4e9, false), large = img('Trixie_vendor_gnome_desktop', 30e9, true);
  const p = await page({ mode: 'advanced', api: { listArmbian: async () => ({ offers: [large, small] }) as never, findArmbian: (async (_b: string, id: string) => (id === small.id ? small : large)) as never,
    listDrives: async () => ({ targets: [card('/dev/sdy', 16e9), card('/dev/sdz', 64e9)], hidden: [] }) as never } });
  await p.click('#board-rock4d'); await next(p, 'board'); await p.click('#task-armbian'); await next(p, 'task');
  const row = (text: string) => p.click([...p.doc.querySelectorAll('tr')].find((x) => x.textContent!.includes(text))!.querySelector('input')!);
  await p.until(() => /No desktop/.test(p.text()), 'the images'); await row('No desktop');
  await p.until(() => /minimal\.img/.test(p.text()), 'the small image'); await next(p, 'image');
  await p.click('[id="stick-/dev/sdy"]'); await p.click('#review-understood');
  expect(primary(p).disabled, 'it fits').toBe(false);
  await back(p); await row('GNOME'); await p.until(() => /gnome_desktop\.img/.test(p.text()), 'the large one'); await next(p, 'image');
  await p.until(() => p.$('[id="stick-/dev/sdy"]'), 'the cards');
  expect(p.$<HTMLInputElement>('[id="stick-/dev/sdy"]')!.checked).toBe(false);
  if (!p.$<HTMLInputElement>('#review-understood')!.checked) await p.click('#review-understood');
  expect(primary(p).disabled, 'Start needs a card that is large enough').toBe(true);
}, 60000);

it('from Advanced to Simple mode: every choice stays, and what Simple mode has no field for is named there', async () => {
  const p = await page({ mode: 'advanced', api: { pickDrivers: async () => ({ token: 'd', name: 'my-drivers', infs: 1, files: 2, bytes: 10 }) as never } });
  await p.click('#board-tspi3m'); await next(p, 'board'); await p.click('#task-windows'); await next(p, 'task');
  await p.click([...p.doc.querySelectorAll('button')].find((b) => b.textContent === MESSAGES['win.choose'].en)!);
  await p.until(() => /Windows 11 Pro/.test(p.text()), 'the file'); await next(p, 'file');
  await p.click('#first-oobe');
  const key = p.$<HTMLTextAreaElement>('#ssh-key')!;
  Object.getOwnPropertyDescriptor(p.win.HTMLTextAreaElement.prototype, 'value')!.set!.call(key, 'not a key');
  key.dispatchEvent(new p.win.Event('input', { bubbles: true }));
  await p.click([...p.doc.querySelectorAll('button')].find((b) => b.textContent === MESSAGES['setup.drivers.choose'].en)!);
  await p.until(() => /my-drivers/.test(p.text()), 'the folder');
  expect(primary(p).disabled, 'the key is wrong').toBe(true);
  await p.click([...p.doc.querySelectorAll('.pf-v6-c-masthead button')].find((b) => b.textContent === MESSAGES.settings.en)!);
  await p.click('#set-mode-simple');
  await p.until(() => p.$('#s-boards'), 'Simple mode');
  await next(p, 'board');
  await p.until(() => p.$('#hidden-choices'), 'the note');
  expect(p.$('#hidden-choices')!.textContent).toMatch(/Your SSH key[\s\S]*Your folder of extra drivers/);
  await next(p, 'task'); await next(p, 'ready');
  await p.until(() => p.$('#s-confirm-page'), 'Confirm');
  await p.click('#s-understand');
  expect(primary(p).disabled, 'the key is still wrong').toBe(true);
  // Named here as well, with the way back.
  await p.click('#hidden-back');
  await p.until(() => !p.$('#hidden-choices'), 'nothing is hidden any more');
  if (!p.$<HTMLInputElement>('#s-understand')!.checked) await p.click('#s-understand');
  expect(primary(p).disabled, 'Start is on: no wrong key is left').toBe(false);
}, 60000);

it('ROCK 4D in Advanced mode: the drives are listed without a click on Refresh', async () => {
  const p = await page({ mode: 'advanced', api: { listDrives: async () => ({ targets: [card('/dev/sdz', 64e9)], hidden: [] }) as never } });
  await p.click('#board-rock4d'); await next(p, 'board'); await p.click('#task-windows'); await next(p, 'task');
  await p.click([...p.doc.querySelectorAll('button')].find((b) => b.textContent === MESSAGES['win.choose'].en)!);
  await p.until(() => /Windows 11 Pro/.test(p.text()), 'the file'); await next(p, 'file'); await p.click('#first-oobe'); await next(p, 'setup');
  await p.until(() => p.$('[id="disk-/dev/sdz"]'), 'the drive');
});

it('an assistant hears the same of Armbian from the task list and from the plan: all is erased where the firmware cannot start it', async () => {
  // The release's settings have no Armbian value for the default system.
  const p = await page({ api: { listArmbian: async () => ({ offers: [] }), settingsSchema: async () => ({ tag: '0.4.1', section: null, firmwareVersion: null }) as never } });
  await p.assistant.connect();
  const list = async () => ((await p.assistant.say({ method: 'boards' })).result.boards as Array<{ id: string; tasks: Array<{ id: string; erases: string }> }>).find((b) => b.id === 'tspi3m')!.tasks.find((x) => x.id === 'armbian')!.erases;
  expect(await list()).toBe(MESSAGES['s.erase.all'].en);
  await p.click('#s-board-input-tspi3m'); await next(p, 'board'); await p.click('#s-task-armbian');
  await p.until(() => p.$<HTMLInputElement>('#s-task-armbian')!.checked, 'Armbian');
  expect(await list()).toBe(MESSAGES['s.erase.all'].en);
  expect(releases().firmware).toBeTruthy();
});

it.each([['write', true], ['download', false]] as const)('a card that failed in the stage "%s": chosen again only when it was written to', async (stage, touched) => {
  const img = { id: 'Trixie_vendor_minimal', file: 'Armbian.img.xz', url: '', size: 3e8, distro: 'trixie', branch: 'vendor', variant: 'minimal', desktop: false, version: '26.11.1', kernel: '6.1.115', imageBytes: 2e9, minBytes: 4e9, date: null };
  // Windows gives the disk another table as soon as it is written to.
  let table = 'MBR:1';
  const id = () => ({ size: 64e9, model: 'Reader', serial: null, instance: 'USB\\1', table });
  let say: (p: unknown) => void = () => {};
  const p = await page({ mode: 'advanced', platform: 'win32', api: { listArmbian: async () => ({ offers: [img] }) as never, findArmbian: async () => img as never,
    listDrives: async () => ({ targets: [{ ...card('\\\\.\\PhysicalDrive2', 64e9), id: id() }], hidden: [] }) as never,
    onProgress: ((f: (p: unknown) => void) => { say = f; return () => {}; }) as never,
    writeDrive: async () => { say({ stage, bytes: 1, total: 100 }); if (touched) table = 'GPT:2'; return { ok: false, reason: 'Writing failed.' }; } } });
  await p.click('#board-rock4d'); await next(p, 'board'); await p.click('#task-armbian'); await next(p, 'task');
  await p.until(() => p.doc.querySelector('tr input'), 'the images'); await p.click('tr input'); await next(p, 'image');
  const drive = () => p.$<HTMLInputElement>('input[id^="stick-"]');
  await p.until(drive, 'the card'); await p.click(drive()!); await p.click('#review-understood');
  await p.until(() => !primary(p).disabled, 'Start'); await p.click(primary(p));
  const button = (k: string) => [...p.doc.querySelectorAll('button')].find((b) => b.textContent === MESSAGES[k].en);
  for (const b of p.doc.querySelectorAll('.pf-v6-c-modal-box__footer button.pf-m-primary, .pf-v6-c-modal-box__footer button.pf-m-danger')) await p.click(b);
  await p.until(() => button('run.backToSteps'), 'the failure');
  expect(!!button('run.again')).toBe(!touched);
  const before = p.calls.filter(([n]) => n === 'listDrives').length;
  await p.click(button('run.backToSteps')!);
  if (!touched) return;
  await p.until(() => p.calls.filter(([n]) => n === 'listDrives').length > before && drive(), 'the list, read again');
  expect(drive()!.checked).toBe(false);
}, 60000);
