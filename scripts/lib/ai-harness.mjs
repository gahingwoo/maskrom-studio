// What the end-to-end tests of assistant control share: the app started with
// a pretend board, a person who clicks in its window, an assistant (a plain
// MCP client, test/ai-control/client.mjs) and the command line, both started
// exactly as the app's page "AI assistant" says. scripts/electron-ai-e2e.mjs
// has the same helpers inside it, for the firmware flow; the scripts
// electron-ai-flow-*.mjs use these, one flow each.
import { _electron as electron } from 'playwright-core';
import { Client } from '../../test/ai-control/client.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** `tmp`: a folder of the script, removed by it at the end. */
export function harness(tmp) {
  let failures = 0;
  const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
  const clients = [];

  /** Ends the app; one that does not end by itself is a fault, and is ended all the same. */
  async function quit(app) {
    const child = app.process();
    let late;
    const timer = new Promise((r) => { late = setTimeout(() => r('late'), 20000); });
    if (await Promise.race([app.close().then(() => 'closed'), timer]) === 'late') { check(false, 'the app ends when its window closes'); child.kill('SIGKILL'); }
    clearTimeout(late);
  }

  /**
   * One start of the app in Simple mode, control off. `env`: what the flow needs (worker, files, drives);
   * `ready(page, app)`: after the first page is there, for what the flow puts into the page (a pretend navigator.usb, say);
   * `first`: a selector of the first page. `body(person)` gets what a person can do.
   */
  async function run(title, { env: more = {}, lang = 'en', first = 'h2', ready = async () => {} }, body) {
    console.log(`--- ${title}`);
    const home = mkdtempSync(join(tmp, 'home '));
    const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current',
      WOA_IMAGER_TEST_HOME: home, XDG_CONFIG_HOME: mkdtempSync(join(tmp, 'config-')), ...more };
    delete env.ELECTRON_RUN_AS_NODE;
    const app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmp, 'user '))}`], env });
    try {
      const page = await app.firstWindow();
      page.setDefaultTimeout(60000);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 780));
      await page.evaluate((l) => { localStorage.setItem('lang', l); }, lang);
      await page.reload();
      await page.waitForSelector(first);
      await ready(page, app);
      const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
      const person = {
        page, app, home,
        session: join(userData, 'ai', 'session.json'),
        text: () => page.evaluate(() => document.body.innerText),
        settings: async (f) => {
          // The page for an assistant, from the Help menu; the steps stay behind it.
          await page.click('#help-toggle');
          await page.click('#help-assistant');
          await page.waitForSelector('#set-ai');
          await f();
          await page.click('#assistant-back');
          await page.waitForSelector('#set-ai', { state: 'detached' });
        },
        /** Turns control on and returns what the page says to put into the assistant. */
        turnOn: async () => {
          let config;
          await person.settings(async () => {
            await page.click('label[for="set-ai"]');
            await page.waitForSelector('#ai-config');
            await page.click('#ai-config button');
            await page.waitForSelector('#ai-config code, #ai-config pre');
            config = JSON.parse(await page.evaluate(() => document.querySelector('#ai-config code, #ai-config pre').textContent)).mcpServers['maskrom-studio'];
          });
          return { ...config, person };
        },
        /** The question before the write, and the person's answers to it. */
        window: () => page.waitForSelector('#confirm-window'),
        windowText: () => page.evaluate(() => document.getElementById('confirm-window')?.textContent ?? ''),
        tick: () => page.click('label[for="confirm-tick"]'),
        start: async () => { await page.waitForFunction(() => document.getElementById('confirm-go')?.disabled === false); await page.click('#confirm-go'); },
        refuse: () => page.click('#confirm-stop'),
        /** Allows the program that asks at the top of the window. */
        allow: async () => {
          await page.waitForFunction(() => document.getElementById('ai-allow-yes')?.disabled === false);
          await page.click('#ai-allow-yes');
          await page.waitForSelector('#ai-allow', { state: 'detached' });
        },
      };
      await body(person);
    } catch (e) {
      check(false, `${title}: ${e.stack ?? e}`);
    } finally {
      for (const c of clients.splice(0)) await c.close().catch(() => {});
      await quit(app);
    }
  }

  /** An assistant: the MCP client, started with exactly what the page shows; allowed by the person at its first call. */
  async function assistant(config, name = 'Test Assistant') {
    const client = new Client({ command: config.command, args: config.args, env: { ...process.env, ...config.env } }, { name });
    clients.push(client);
    const call = async (tool, args = {}) => {
      const r = await client.call(tool, args, { ms: 110000 });
      const answer = r.result?.structuredContent ?? { error: r.error };
      call.log.push({ tool, args, answer });
      return answer;
    };
    call.log = [];
    call.kill = () => client.kill();
    /** get_progress until one of these states, or an end; `minutes` at most. */
    call.until = async (states, minutes = 5) => {
      for (const end = Date.now() + minutes * 60000; Date.now() < end;) {
        const p = await call('get_progress', { wait_seconds: 5 });
        if (states.includes(p.state) || ['failed', 'ended', 'refused', 'succeeded'].includes(p.state)) return p;
      }
      return { state: 'timeout' };
    };
    const first = await call('get_status');
    if (first.state === 'waiting_for_person_to_allow') await config.person.allow();
    return call;
  }

  /** One command of the command line, as JSON; `args` is an array, so that a path may have spaces. */
  const cli = (config, args) => new Promise((resolve) => {
    const p = spawn(config.command, [config.args[0], ...args, '--json'], { env: { ...process.env, ...config.env } });
    let out = '';
    p.stdout.on('data', (b) => { out += b; });
    p.stderr.on('data', () => {});
    p.on('close', (rc) => { let json = null; try { json = JSON.parse(out); } catch { console.log(out); } resolve({ rc, json, out }); });
  });
  /** The command line is allowed as a whole, at its first command. */
  const allowCli = async (config) => {
    const asking = cli(config, ['status']);
    await config.person.allow();
    return asking;
  };

  return { check, failed: () => failures, run, assistant, cli, allowCli, done: () => { console.log(failures ? `${failures} check(s) failed` : 'all checks passed'); return failures ? 1 : 0; } };
}
