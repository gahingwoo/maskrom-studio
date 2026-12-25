// The question marks, the Help menu and the page for an AI assistant (help.tsx, assistant-page.tsx).
import { afterEach, describe, expect, it } from 'vitest';
import { HELP_IDS } from '../src/renderer/messages-help';
import { MESSAGES } from '../src/renderer/messages';
import { css, openPage, type Opened } from './page-harness';

let open: Opened[] = [];
const page = async (...a: Parameters<typeof openPage>) => { const p = await openPage(...a); open.push(p); return p; };
afterEach(() => { for (const p of open) p.close(); open = []; });
const popover = (p: Opened) => p.$('.pf-v6-c-popover');
const marks = (p: Opened) => [...p.doc.querySelectorAll<HTMLElement>('.page-here .help, .pf-v6-c-modal-box .help')];
const SYSTEMS = ['win32', 'darwin', 'linux'] as const;
const words = (id: string, platform: string) => MESSAGES[`help.${id}.text@${platform}`] ?? MESSAGES[`help.${id}.text`];

describe('the explanations', () => {
  it('are there in both languages on every system, one to three short sentences each', () => {
    for (const id of HELP_IDS) {
      expect(MESSAGES[`help.${id}`], id).toBeTruthy();
      for (const s of SYSTEMS) {
        const { en, 'zh-CN': zh } = words(id, s);
        expect(en.split(/\s+/).length, id).toBeLessThanOrEqual(45);
        expect(zh.length, id).toBeLessThanOrEqual(90);
        expect(en).toMatch(/\.$/); expect(zh).toMatch(/。$/);
      }
    }
  });
});

/** Every page of both modes that a person can reach without a board, in order. */
const visit = async (p: Opened, mode: 'simple' | 'advanced', each: (where: string) => Promise<void>) => {
  if (mode === 'simple') {
    await p.click('#s-board-input-tspi3m'); await each('board'); await p.next();
    await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the Windows file'); await each('what');
    await p.next(); await each('ready'); await p.next(); await p.until(() => p.$('#s-confirm-page'), 'Confirm'); await each('confirm');
    return;
  }
  await p.click('#board-tspi3m'); await each('board'); await p.next();
  await p.until(() => p.$('#task-windows'), 'the tasks'); await p.click('#task-windows'); await each('task'); await p.next();
  await p.until(() => p.$('.drop'), 'the image page'); await p.click([...p.doc.querySelectorAll('.page-here button')].find((b) => b.textContent === (MESSAGES['win.choose']?.en ?? 'Choose a file'))!);
  await p.until(() => /Windows 11 Pro/.test(p.text()), 'the editions'); await each('windows'); await p.next();
  await p.click('#first-oobe'); await each('setup'); await p.next(); await p.until(() => p.$('#review-understood'), 'Review'); await each('review');
};

describe.each(['simple', 'advanced'] as const)('question marks in %s mode', (mode) => {
  it('open and close by mouse and by keyboard, each with the way to the assistant', async () => {
    const p = await page({ mode });
    const seen = new Set<string>();
    await visit(p, mode, async (where) => {
      for (const id of marks(p).map((x) => x.dataset.help!)) {
        // Found again each time: the line about the board is made anew when it was looked for.
        const m = () => marks(p).find((x) => x.dataset.help === id)!;
        seen.add(id);
        const text = words(id, 'linux').en;
        await p.click(m());
        await p.until(() => popover(p)?.textContent?.includes(text), `${where}: ${id}`);
        expect(popover(p)!.textContent).toContain(MESSAGES['help.ai'].en);
        await p.click('.pf-v6-c-popover__close button');
        await p.until(() => !popover(p), `${id} closed by its button`);
        m().focus();
        await p.key('Enter', m());
        await p.until(() => popover(p), `${id} by Enter`);
        await p.key('Escape');
        await p.until(() => !popover(p), `${id} closed by Escape`);
        expect(m().getAttribute('aria-label')).toBe(MESSAGES['help.what'].en.replace('{word}', MESSAGES[`help.${id}`].en));
      }
    });
    for (const id of mode === 'simple' ? ['maskrom', 'uefi', 'windowsVersion', 'dualBoot', 'driverPackage', 'readBack', 'storage', 'armbian', 'updateImg', 'trim'] : ['maskrom', 'uefi', 'keepParts', 'uefiSettings', 'winpe', 'partitions', 'windowsVersion', 'windowsSetup', 'driverPackage', 'layout', 'storage', 'ssh', 'readBack']) expect([...seen], id).toContain(id);
  }, 120000);
});

describe('the page for an AI assistant', () => {
  it('stands in nothing that may not hold it: no <div> in a <p>', async () => {
    for (const mode of ['simple', 'advanced'] as const) {
      const p = await page({ mode });
      await visit(p, mode, async (where) => { for (const m of marks(p)) expect(m.closest('p'), `${where}: ${m.dataset.help}`).toBeNull(); });
    }
  }, 120000);
  it('opens from a question mark, the Help menu and Settings, starts nothing, and gives the step back with every choice', async () => {
    const p = await page();
    await p.click('#s-board-input-tspi3m'); await p.next();
    await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the Windows file');
    const step = () => p.$('.pf-v6-c-wizard__nav-link.pf-m-current')?.textContent;
    const at = step();
    const ways: Array<() => Promise<void>> = [
      async () => { await p.click('[data-help="windowsVersion"]'); await p.until(() => popover(p), 'the popover'); await p.click('.help-ai'); },
      async () => { await p.click('#help-toggle'); await p.click('#help-assistant'); },
      async () => { await p.click([...p.doc.querySelectorAll('.pf-v6-c-masthead button')].find((b) => b.textContent === 'Settings')!); await p.click('#pf-tab-ai-settings'); },
    ];
    for (const way of ways) {
      p.calls.length = 0;
      await way();
      await p.until(() => p.$('#assistant-page #set-ai'), 'the page');
      expect(p.$('.page-away .pf-v6-c-wizard')).toBeTruthy();
      expect(p.$<HTMLInputElement>('#set-ai')!.checked).toBe(false);
      await p.until(() => !p.$('.pf-v6-c-popover, .pf-v6-c-modal-box'), 'the popover and the dialog gone');
      expect(p.calls.map(([n]) => n)).not.toContain('addToClient');
      await p.click('#settings-back');
      await p.until(() => p.$('.page-here .pf-v6-c-wizard'), 'the step');
      expect(step()).toBe(at);
      expect([true, p.$<HTMLInputElement>('#s-task-windows')!.checked, !!p.$('#s-win-ok')]).toEqual([true, true, true]);
    }
    expect(css()).toMatch(/\.page-away \{ display: none; \}/);
  });
  it.each(SYSTEMS)('names every assistant, and the files and commands of %s only', async (platform) => {
    for (const lang of ['en', 'zh-CN'] as const) {
      const p = await page({ platform, lang });
      await p.click('#help-toggle'); await p.click('#help-assistant');
      await p.until(() => p.$('#set-ai'), 'the switch');
      for (const n of ['Claude Desktop', 'ChatGPT', 'Claude Code', 'Cursor', 'Visual Studio Code']) expect(p.text(), n).toContain(n);
      // Off: nothing to paste and nothing to press yet.
      expect(p.$('.ai-command code')).toBeNull();
      expect(p.$<HTMLButtonElement>('#ai-add-claude-desktop')!.disabled).toBe(true);
      await p.click('#set-ai');
      await p.until(() => p.$('.ai-command code'), 'the commands');
      expect(p.$<HTMLButtonElement>('#ai-add-claude-desktop')!.disabled).toBe(false);
      await p.click('#ai-config button');
      await p.until(() => /mcpServers/.test(p.text()), 'the settings by hand');
      const place = { win32: '%APPDATA%\\Claude\\', darwin: '~/Library/Application Support/Claude/', linux: '~/.config/Claude/' }[platform];
      expect(p.text()).toContain(place);
      await p.click('#ai-skill button');
      await p.until(() => /name: maskrom-studio/.test(p.text()), 'the rules to copy');
    }
  });
  it('command line: the state, the button, the first command, in both languages', async () => {
    const off = { way: 'windows' as const, state: 'off' as const, path: 'C:\\m\\bin\\maskrom-studio.cmd', place: 'C:\\m\\bin', first: '& "C:\\m\\bin\\maskrom-studio.cmd" status', stop: null, terminal: { on: 'sudo make it', off: 'sudo take it away' } };
    const on = { ...off, state: 'installed' as const, first: 'maskrom-studio status' };
    const asked: boolean[] = [];
    let error: string | null = 'terminal';
    const say = (k: string, lang: 'en' | 'zh-CN') => MESSAGES[k][lang].replace('{place}', off.place);
    const open_ = async (now: object | null, lang: 'en' | 'zh-CN' = 'en') => {
      const p = await page({ platform: 'win32', lang, api: { commandLine: { state: async () => now as never, set: async (v) => { asked.push(v); return { now: error ? off : v ? on : off, error }; } } } });
      await p.click('#help-toggle'); await p.click('#help-assistant');
      await p.until(() => p.$('#set-ai'), 'the switch');
      return p;
    };
    const p = await open_(off);
    await p.until(() => p.$('#cli-set'), 'the card');
    expect(p.$('#cli-state')!.textContent).toBe(say('cli.state.off', 'en'));
    expect(p.$('#command-line code')!.textContent).toBe(off.first);
    expect(asked).toEqual([]);
    await p.click('#cli-set');
    // On a Mac without the rights: the line for a terminal, and nothing asks for a password by itself.
    await p.until(() => p.$('#cli-terminal'), 'the line for a terminal');
    expect(p.$('#cli-terminal code')!.textContent).toBe('sudo make it');
    error = null;
    await p.click('#cli-set');
    await p.until(() => p.$('#cli-state')!.textContent === say('cli.state.installed', 'en'), 'installed');
    expect(p.$('#command-line code')!.textContent).toBe(on.first);
    await p.click('#cli-set');
    await p.until(() => p.$('#cli-state')!.textContent === say('cli.state.off', 'en'), 'removed');
    expect(asked).toEqual([true, true, false]);
    const zh = await open_({ ...off, way: 'portable', place: null }, 'zh-CN');
    await zh.until(() => zh.$('#cli-state'), 'the card');
    expect(zh.$('#cli-state')!.textContent).toBe(say('cli.state.portable', 'zh-CN'));
    expect(zh.$('#cli-set')).toBeNull();
    const taken = await open_({ ...off, stop: 'taken' });
    await taken.until(() => taken.$('#cli-set'), 'the card');
    expect(taken.$<HTMLButtonElement>('#cli-set')!.disabled).toBe(true);
    const none = await open_(null);
    expect(none.$('#command-line')).toBeNull();
  }, 60000);
});
