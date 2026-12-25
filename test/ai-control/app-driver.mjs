// The real app with a simulated board, behind the handles the checks use.
// It is shown as Windows, where a board goes through the USB helper process:
// that process is board-process.ts here, on any system. What the app calls
// its switch, its question and its launcher stands in binding.json ("ui",
// "launcher", "callLog"); without it, it is looked for by its words.
import { electron } from '../../scripts/lib/electron.mjs';
import { build } from 'esbuild';
import lzma from 'lzma-native';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { given } from './binding.mjs';
import { sleep, until } from './client.mjs';
import { family, listeners } from './listeners.mjs';

const AI = /\bAI\b|\bMCP\b|assistant/i;
const ui = given.ui ?? {};

/** Windows lets go of the files of an ended process a little later. What stays is said, but is no fault of the app. */
async function clear(dir) {
  for (let i = 0; i < 40; i++) { try { rmSync(dir, { recursive: true, force: true }); return; } catch { await sleep(250); } }
  console.log(`  (could not clear ${dir})`);
}

export async function app() {
  const tmp = mkdtempSync(join(tmpdir(), 'ai app '));
  process.on('exit', () => rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));
  const helper = join(tmp, 'board.mjs');
  await build({ entryPoints: ['test/ai-control/board-process.ts'], bundle: true, platform: 'node', format: 'esm', outfile: helper, logLevel: 'warning' });
  await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, platform: 'node', format: 'esm', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
  const { edk2Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
  const firmware = join(tmp, 'TaishanPi3M-emmc-edk2-0.5.0.img');
  writeFileSync(firmware, edk2Image({ version: '0.5.0', boot: true }));
  const iso = join(tmp, 'Win11 23H2 ARM64.iso');
  writeFileSync(iso, await lzma.decompress(readFileSync('test/fixtures/udf-small.iso.xz')));
  const image = resolve('test/fixtures/tspi3m-emmc-head.bin');

  return {
    name: 'app', slow: 2, iso,
    jobs: { windows: { board: 'tspi3m', task: 'windows-emmc', taskLike: /windows/i, iso, ...given.jobs?.windows }, armbian: { board: 'tspi3m', task: 'armbian-keep', taskLike: /armbian.*keep|keep.*armbian/i, ...given.jobs?.armbian } },
    // Not open on Windows, for no board (src/shared/maskrom-host.ts).
    closed: { board: 'tspi3m', task: 'firmware', taskLike: /^(uefi|firmware)$/i, ...given.jobs?.closed },
    profile: () => mkdtempSync(join(tmpdir(), 'ai profile ')),
    async open({ enabled = true, board = {}, network = 'ok', profile, job = 'windows' } = {}) {
      const own = !profile, dir = profile ?? this.profile(), journal = join(dir, 'board-journal');
      rmSync(journal, { force: true });
      const pid = board.pid ?? 0x350e;
      // Armbian comes from the real servers, with its real signature: the made-up releases have no image to load.
      const real = network === 'none' || job === 'armbian';
      const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'advanced', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_SHOW_PLATFORM: 'win32',
        ...(real ? {} : { WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_TEST_FIRMWARE: firmware, WOA_IMAGER_TEST_WINPE: resolve('test/fixtures/winpe-small.img.xz') }),
        WOA_IMAGER_TEST_PICK: iso, WOA_IMAGER_ROCKUSB_HELPER: JSON.stringify([process.execPath, helper]), BOARD_JOURNAL: journal,
        BOARD_OPTIONS: JSON.stringify({ image, awayFor: 2, slowLoader: 1, fillerFrom: 32 * 1024 * 1024, ...board, pid }),
        WOA_IMAGER_FAKE_PNP: JSON.stringify(board.absent ? [] : [{ productId: pid, service: 'Rockusb' }]), XDG_CONFIG_HOME: join(dir, 'config') };
      delete env.ELECTRON_RUN_AS_NODE;
      const user = join(dir, 'user');
      mkdirSync(user, { recursive: true });
      const a = await electron.launch({ args: ['.', `--user-data-dir=${user}`, ...(network === 'none' ? ['--proxy-server=127.0.0.1:9'] : [])], env });
      const main = a.process();
      let gone = false;
      main.on('exit', () => { gone = true; });
      // On Windows Playwright starts it through a shell: the whole tree has to go, not the shell alone.
      const end = () => { if (process.platform === 'win32') { try { execFileSync('taskkill', ['/PID', String(main.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone already */ } } else main.kill('SIGKILL'); };
      const page = await a.firstWindow();
      await page.evaluate(() => localStorage.setItem('lang', 'en'));
      await page.reload();
      await page.waitForSelector('h2');

      const files = (d = user, depth = 0) => (existsSync(d) && depth < 4 ? readdirSync(d, { withFileTypes: true }).flatMap((f) => { const p = join(d, f.name); return f.isDirectory() ? (/Cache|Storage|blob|images/i.test(f.name) ? [] : files(p, depth + 1)) : f.isFile() ? [p] : []; }) : []);
      const asked = () => page.evaluate(([sel]) => {
        const seen = (e) => e.getClientRects().length > 0;
        const b = sel ? [...document.querySelectorAll(sel)].find(seen) : [...document.querySelectorAll('.pf-v6-c-modal-box button.pf-m-danger, .pf-v6-c-modal-box button.pf-m-primary, .pf-v6-c-card__body button.pf-m-danger')].find(seen);
        if (!b) return null;
        return { text: (b.closest('.pf-v6-c-modal-box, .pf-v6-c-card, dialog') ?? document.body).innerText };
      }, [ui.confirm ?? null]);
      const steps = async (list) => { for (const x of list) await page.click(x, { timeout: 10000 }); };
      const s = {
        dir, page, app: a, user,
        launch: () => s.command(['mcp']), cli: (tool, args, role) => s.command(ui.cli?.[role ?? 'boards']?.map((x) => (x === '$args' ? JSON.stringify(args) : x)) ?? [tool, JSON.stringify(args)]), cliRaw: (args) => s.command(args),
        command: (args) => {
          const l = given.launcher;
          if (!l) throw new Error('binding.json does not say how the launcher is started ("launcher")');
          const fill = (x) => x.replaceAll('$node', process.execPath).replaceAll('$repo', resolve('.')).replaceAll('$user', user);
          const mode = args[0] === 'mcp' ? l.mcp ?? ['mcp'] : [...(l.cli ?? []), ...args];
          return { command: fill(l.command), args: [...(l.args ?? []), ...mode].map(fill), env: { ...env, ...Object.fromEntries(Object.entries(l.env ?? {}).map(([k, v]) => [k, fill(v)])) } };
        },
        alive: () => !gone, pids: () => [...family([main.pid])],
        person: {
          enable: async (on) => {
            if (ui.enable) {
              // The setting outlives a restart: a switch that is as it should be is not clicked again.
              for (const x of on ? ui.enable : ui.disable) if (x !== ui.switchLabel || await page.isChecked(ui.switch) !== on) await page.click(x, { timeout: 10000 });
              return;
            }
            await page.click('button[aria-label*="ettings"], button:has-text("Settings")', { timeout: 10000 });
            const box = page.locator('label, .pf-v6-c-switch, .pf-v6-c-check', { hasText: AI }).first();
            await box.waitFor({ timeout: 10000 });
            await box.click();
          },
          asked: (ms = 0) => until(async () => (gone || !ui.allow ? null : page.evaluate((q) => { const b = document.querySelector(q); return b && b.getClientRects().length ? { text: (b.closest('.pf-v6-c-alert, .pf-v6-c-banner, .pf-v6-c-modal-box') ?? b.parentElement.parentElement).innerText } : null; }, ui.allow).catch(() => null)), ms, 200),
          // The click waits until the button is on.
          allow: async (yes = true) => { await page.click(yes ? ui.allow : ui.disallow, { timeout: 15000 }); await sleep(300); },
          pending: (ms = 0) => until(async () => (gone ? null : asked().catch(() => null)), ms, 200),
          confirm: async () => { for (const c of ui.beforeConfirm ?? []) await page.click(c); await page.click(ui.confirm ?? '.pf-v6-c-modal-box button.pf-m-danger, .pf-v6-c-modal-box button.pf-m-primary, .pf-v6-c-card__body button.pf-m-danger'); },
          // The run page's own Cancel, and its question.
          cancel: async () => { await steps(ui.cancel ?? ['button:visible:has-text("Cancel")', '.pf-v6-c-modal-box button:has-text("Stop")']); },
          refuse: async () => { await page.click(ui.refuse ?? '.pf-v6-c-modal-box button:has-text("No"), .pf-v6-c-modal-box button:has-text("Cancel"), .pf-v6-c-card__body button:has-text("Cancel")'); },
        },
        journal: () => (existsSync(journal) ? readFileSync(journal, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
        callLog: async () => files().filter((f) => (given.callLog ? f.endsWith(given.callLog) : /(^|[^a-z])(ai|mcp|control)[^/\\]*\.(log|jsonl|txt)$/i.test(f))).map((f) => readFileSync(f, 'utf8')).join('\n'),
        endpoints: () => files().filter((f) => statSync(f).size < 65536 && (given.endpoint ? f.endsWith(given.endpoint) : /"token"/.test(readFileSync(f, 'utf8')))),
        // Playwright starts the app with two debuggers of its own; they say so at /json/version. All others count.
        listeners: async () => {
          const out = [];
          for (const l of listeners([main.pid]) ?? []) {
            const v = await fetch(`http://127.0.0.1:${l.port}/json/version`, { signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null);
            if (!(l.loopback && /^(node\.js|Chrome|Electron)\b/i.test(v?.Browser ?? ''))) out.push(l);
          }
          return out;
        },
        // As when the system ends it: no questions, no clean end.
        quit: async () => { end(); await until(() => gone, 10000); await sleep(500); },
        close: async () => { if (!gone) await Promise.race([a.close(), new Promise((r) => setTimeout(r, 15000))]).catch(() => {}); if (!gone) end(); if (own) await clear(dir); },
      };
      try { if (enabled) await s.person.enable(true);
        // Files are chosen by the person, in the window. Without a network there may be nothing to choose.
        if (enabled && job === 'windows' && ui.windows) await steps(ui.windows).catch((e) => { if (network !== 'none') throw e; });
      } catch (e) { const t = await page.evaluate(() => document.body.innerText).catch(() => ''); await s.close(); throw new Error(`AI control could not be turned on in the window: ${e.message.split('\n')[0]}; the page: ${t.slice(0, 400)}`); }
      return s;
    },
  };
}
