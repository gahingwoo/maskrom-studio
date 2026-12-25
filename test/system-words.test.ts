// Nobody is told to run, open or install what their computer does not have: every text of the page and every page a
// person can reach, as shown on Windows, macOS and Linux, holds no word of another system.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ERROR_CODES, explain } from '../src/ai/codes';
import { GUIDE, HINTS } from '../src/ai/guide';
import texts from '../ai/texts.json';
import { MESSAGE_PATTERNS, MESSAGES } from '../src/renderer/messages';
import { openPage, type Opened } from './page-harness';

type System = 'win32' | 'darwin' | 'linux';
const SYSTEMS: System[] = ['win32', 'darwin', 'linux'];
/** Words that only mean something on one system. */
const WORDS: Record<System, RegExp> = {
  win32: /\.exe\b|DriverAssistant|DriverInstall|Zadig|WinUSB|RKDevTool|Rockusb|Device Manager|设备管理器|%APPDATA%|%USERPROFILE%|Command Prompt|命令提示符|PowerShell|drive letter|盘符|\b[A-Z]:\\/i,
  darwin: /\bbrew\b|Homebrew|\bDMG\b|\bFinder\b|~\/Library|实用工具|\bUtilities\b/i,
  linux: /\bsudo\b|\budev\b|\.deb\b|\.rpm\b|AppImage|apt |pkexec|软件源|package repository/i,
};
/** Texts that are shown on one system only, by where the page uses them; the pages below show that it holds. */
const ONLY: Array<[RegExp, System]> = [
  [/^update\.(brewManual|plan\.brew|plan\.dmg)$/, 'darwin'], [/^cli\.brew$/, 'darwin'], [/^update\.(apt|plan\.pkg|plan\.appimage)$/, 'linux'], [/^update\.plan\.windows$/, 'win32'],
  [/^drivers\.linux(\.|$)/, 'linux'], [/^live\.win\./, 'win32'], [/^maskrom\.test/, 'win32'], [/^(method\.host|ask\.host)/, 'win32'],
];
/** About the Windows that is installed on the board, and nothing to do on this computer. */
const ON_THE_BOARD = /^(setup\.ssh\.desc|next\.|trim\.|s\.after\.|selftest|ehci\.|tools\.|setup\.)/;

const others = (s: System) => SYSTEMS.filter((x) => x !== s);
const foreign = (text: string, s: System): string[] => others(s).flatMap((x) => WORDS[x].exec(text)?.[0] ?? []);

describe.each(SYSTEMS)('the texts on %s', (s) => {
  it('name nothing of another system', () => {
    const bad: string[] = [];
    for (const [key, v] of Object.entries(MESSAGES)) {
      const at = /@(\w+)$/.exec(key)?.[1];
      if (at ? at !== s : `${key}@${s}` in MESSAGES) continue;
      if (ONLY.some(([re, x]) => re.test(key) && x !== s) || ON_THE_BOARD.test(key)) continue;
      for (const l of ['en', 'zh-CN'] as const) for (const w of foreign(v[l], s)) bad.push(`${key} (${l}): ${w}`);
    }
    expect(bad).toEqual([]);
  });
});
it('a text for one system has one for every system, or its place on the page is only there', () => {
  const names = new Set(Object.keys(MESSAGES).filter((k) => k.includes('@')).map((k) => k.split('@')[0]));
  const lacking = [...names].filter((n) => !(n in MESSAGES)).flatMap((n) => SYSTEMS.filter((s) => !(`${n}@${s}` in MESSAGES)).map((s) => `${n}@${s}`));
  // A Mac needs nothing for the board, so the list of things to check leaves the line out there.
  // Linux has drivers.linux instead, by how the app was installed.
  expect(lacking).toEqual(['drivers.note@linux', 'noboard.driver@darwin']);
});
it('the errors of the engine, in Chinese, ask for nothing of a system', () => {
  const bad = MESSAGE_PATTERNS.flatMap(([re, v]) => (WORDS.win32.test(v['zh-CN']) || WORDS.darwin.test(v['zh-CN']) || WORDS.linux.test(v['zh-CN']) ? [String(re)] : []));
  expect(bad).toEqual([]);
});

describe('what an assistant is told', () => {
  it('names the Windows driver only where it is told on Windows', () => {
    const { connected, windows_on_arm: _arm, ...hints } = HINTS;
    const { no_driver: _a, wrong_driver: _b, ...states } = connected;
    // NO_DRIVER is given for a state only Windows has (assistant.tsx boardFault).
    const errors = ERROR_CODES.filter((c) => c !== 'NO_DRIVER').flatMap((c) => (['en', 'zh-CN'] as const).map((l) => JSON.stringify(explain(c, l))));
    for (const text of [GUIDE, JSON.stringify(texts.tools), JSON.stringify(hints), JSON.stringify(states), ...errors]) for (const s of SYSTEMS) expect(WORDS[s].exec(text)?.[0], text.slice(0, 80)).toBeUndefined();
  });
});

let open: Opened[] = [];
afterEach(() => { for (const p of open) p.close(); open = []; });
const shown = (p: Opened) => p.text().replace(/\s+/g, ' ');

/** Walks every task of a board in both modes and the pages beside them; `see` gets what each page says. */
async function walk(platform: System, lang: 'en' | 'zh-CN', see: (where: string, text: string) => void, o: { exe?: string } = {}) {
  for (const mode of ['simple', 'advanced'] as const) {
    const p = await openPage({ platform, lang, mode, ...o });
    open.push(p);
    const pre = mode === 'simple' ? 's-' : '';
    for (const board of ['tspi3m', 'tspi1m', 'tspi4m', 'cm5io', 'rock4d']) {
      await p.click(mode === 'simple' ? `#s-board-input-${board}` : `#board-${board}`);
      see(`${mode} ${board}: board`, shown(p));
      await p.next();
      await p.until(() => p.$(`[name="${pre}task"]`), 'the tasks');
      const tasks = [...p.doc.querySelectorAll<HTMLInputElement>(`[name="${pre}task"]`)].filter((x) => !x.disabled).map((x) => x.id);
      for (const task of tasks) {
        await p.click(`#${task}`);
        await p.until(() => p.$<HTMLInputElement>(`#${task}`)?.checked, task);
        if (task === 's-task-windows') { await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the Windows file'); }
        // On from here as far as the page lets one go without a file or a board.
        for (let n = 0; n < 6; n++) {
          see(`${mode} ${board} ${task}: page ${n}`, shown(p));
          if (p.$('#win-file-area.drop')) { await p.click([...p.doc.querySelectorAll('.page-here button')].find((b) => b.textContent === MESSAGES['win.choose'][lang])!); await p.until(() => /Windows 11 Pro/.test(p.text()), 'the editions'); }
          if (p.$('#first-oobe')) await p.click('#first-oobe');
          const next = p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary');
          const last = !!p.$('#review-understood, #s-confirm-page');
          if (!next || next.disabled || last) break;
          await p.next();
          // A task without a box to tick has begun, and ends for want of a board: that page too, then back.
          if (!p.$('.pf-v6-c-wizard')) {
            const back = () => [...p.doc.querySelectorAll('button')].find((b) => b.textContent === MESSAGES['run.backToSteps'][lang]);
            await p.until(back, 'the end of the run');
            see(`${mode} ${board} ${task}: result`, shown(p));
            await p.click(back()!);
            break;
          }
        }
        // Back to the tasks.
        for (let n = 0; n < 6 && !p.$(`#${task}`); n++) await p.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
      }
      for (let n = 0; n < 6 && !p.$(mode === 'simple' ? '#s-board-tspi3m' : '#board-tspi3m'); n++) await p.click('.pf-v6-c-wizard__footer button.pf-m-secondary');
    }
    await p.click([...p.doc.querySelectorAll('.pf-v6-c-masthead button')].find((b) => b.textContent === MESSAGES.settings[lang])!);
    await p.until(() => p.$('#pf-tab-ai-settings'), 'Settings');
    see(`${mode}: Settings`, shown(p));
    await p.click('#pf-tab-ai-settings');
    await p.click('#set-ai');
    await p.click('#ai-config button');
    see(`${mode}: AI assistant`, shown(p));
  }
}

describe.each(SYSTEMS)('every page on %s', (s) => {
  it.each(['en', 'zh-CN'] as const)('names nothing of another system (%s)', async (lang) => {
    const bad = new Set<string>();
    let pages = 0;
    await walk(s, lang, (where, text) => { pages++; for (const w of foreign(text, s)) bad.add(`${where}: ${text.slice(Math.max(0, text.indexOf(w) - 60), text.indexOf(w) + 60)}`); });
    expect(pages).toBeGreaterThan(60);
    // The Windows installed on the board: its SSH server's folder and shell, and the driver folder's files.
    expect([...bad].filter((x) => !/OpenSSH|cmd\.exe/.test(x))).toEqual([]);
  }, 180000);
});

describe('Linux', () => {
  const ready = async (exe?: string) => {
    const p = await openPage({ platform: 'linux', ...(exe ? { exe } : {}) });
    open.push(p);
    await p.click('#s-board-input-tspi3m'); await p.next(); await p.click('#s-task-windows'); await p.click('#s-win'); await p.until(() => p.$('#s-win-ok'), 'the file'); await p.next();
    await p.until(() => p.$('#maskrom-live'), 'Get ready');
    return shown(p);
  };
  it('asks for the USB rule from the AppImage only', async () => {
    expect(await ready('/home/me/Apps/maskrom-studio-0.5.0-linux-arm64.AppImage')).toMatch(/With the AppImage.*sudo tee/);
    const installed = await ready();
    expect(installed).toMatch(/the package you installed lets you use the board/);
    expect(installed).not.toMatch(/sudo|AppImage/);
    // Built from source: both are said.
    expect(await ready('/home/me/src/node_modules/electron/dist/electron')).toMatch(/\.deb or \.rpm package, this computer is ready\. With the AppImage/);
  });
});

it('the guide keeps the commands of each system under its own heading', () => {
  for (const f of ['docs/install.md', 'docs/zh-CN/install.md', 'docs/ai-assistant.md', 'docs/zh-CN/ai-assistant.md']) {
    const parts = readFileSync(join(__dirname, '..', f), 'utf8').split(/^(?=#{2,3} )/m);
    for (const s of SYSTEMS) {
      const head = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[s];
      const own = parts.filter((x) => new RegExp(`^#{2,3} ${head}\\s*$`, 'm').test(x));
      expect(own.length, `${f}: ${head}`).toBeGreaterThan(0);
      for (const x of own) expect(foreign(x.replace(/^.*(DriverInstall|install\.sh).*$/gm, (m) => (s === 'win32' || /install\.sh/.test(m) ? '' : m)), s), `${f}: ${head}`).toEqual([]);
    }
  }
});
