// The boot log in the real app: the page, the reader (src/helper/serial/serial-read.c) and an assistant over the real
// launcher, against a pseudo terminal instead of a serial port. The ports of this computer are never touched: the app
// gets a list with the pretend one only. Covers: open and close by the person; a program that has the port; text at
// full speed, search, pause; unplugged and back; the app closes; an assistant asks, reads only when allowed; the
// command line; the page during a write; nothing goes to the board until somebody types it or allows it. Linux and macOS.
//   npm run build && node scripts/electron-serial-e2e.mjs [OUTPUT_DIR]     OUTPUT_DIR gets the screenshots
import { electron } from './lib/electron.mjs';
import { build } from 'esbuild';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client, until } from '../test/ai-control/client.mjs';
import { openPty } from '../test/pty-port.mjs';
import { buildSerial } from './build-serial.mjs';

if (process.platform === 'win32') { console.log('SKIP: Windows has no pseudo terminal that is a COM port.'); process.exit(0); }
const outDir = process.argv[2];
if (outDir) mkdirSync(outDir, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'serial-e2e-'));
buildSerial();
await build({ entryPoints: ['test/electron/fake-firmware-worker.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'chrome130',
  outfile: 'build/renderer/fake-firmware-worker.js', loader: { '.bin': 'binary' }, logLevel: 'warning' });
await build({ entryPoints: ['test/edk2-fixture.ts'], bundle: true, format: 'esm', platform: 'node', outfile: join(tmp, 'fixture.mjs'), logLevel: 'warning' });
const { edk2Image } = await import(pathToFileURL(join(tmp, 'fixture.mjs')).href);
const image = join(tmp, 'TaishanPi3M-emmc-edk2-0.4.2.img');
writeFileSync(image, edk2Image({ version: '0.4.2', boot: true }));
const portsFile = join(tmp, 'ports.json');
const usb = { vid: '1027', pid: '24577', serial: 'E2E' };
const plug = (path) => writeFileSync(portsFile, JSON.stringify([...(path ? [{ path, name: 'FT232R USB UART', usb }] : []), { path: '/dev/ttyPRETEND', name: 'CP2102N USB to UART Bridge' }]));

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };

const BOOT = ['DDR 5f0ca1ca17 typ 25/01/14-12:03:51,fwver: v1.09', 'LPDDR4X, 2112MHz', 'channel[0] BW=16 Col=10 Bk=8 CS0 Row=17 CS1 Row=17 CS=2 Die BW=16 Size=4096MB', 'out', 'U-Boot SPL board init',
  'U-Boot SPL 2017.09 (Jan 14 2025 - 12:05:31)', 'Trying to boot from MMC2', 'Trying fit image at 0x4000 sector', '## Verified-boot: 0', '## Checking atf-1 0x40040000 ... sha256(4a1c0d3e5f...) + OK',
  '## Checking uboot 0x40a00000 ... sha256(77e02fd1aa...) + OK', 'Jumping to U-Boot(0x40a00000) via ARM Trusted Firmware(0x40040000)', 'Total: 214.608/512.330 ms', '',
  'INFO:    Preloader serial: 0', 'NOTICE:  BL31: v2.13.0(release):', 'NOTICE:  BL31: Built : 11:02:14, Dec  9 2026', 'INFO:    GICv2 initialized'];

async function start(theme = 'light', lang = 'en', size = [1100, 780], ports = portsFile) {
  const userData = mkdtempSync(join(tmp, 'user '));
  const env = { ...process.env, WOA_IMAGER_HIDDEN: '1', WOA_IMAGER_UI_MODE: 'simple', WOA_IMAGER_FAKE_RELEASES: '1', WOA_IMAGER_FAKE_UPDATE: 'current', WOA_IMAGER_FAKE_PORTS: ports,
    WOA_IMAGER_TEST_FIRMWARE: image, WOA_IMAGER_TEST_WORKER: 'fake-firmware-worker.js?board=tspi3m&has=ours', WOA_IMAGER_TEST_HOME: mkdtempSync(join(tmp, 'home ')) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`], env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => check(false, `the page: ${e.message}`));
  await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h), size);
  await page.evaluate(([t, l]) => { localStorage.setItem('theme', t); localStorage.setItem('lang', l); }, [theme, lang]);
  await page.reload();
  await page.waitForSelector('#s-board-tspi3m');
  const at = {
    app, page,
    visit: async () => { await page.click('#help-toggle'); await page.click('#help-serial'); await page.waitForSelector('#serial-page'); },
    pick: async () => { await page.waitForSelector('#serial-port option:has-text("FT232R")', { state: 'attached' }); await page.selectOption('#serial-port', { label: await page.textContent('#serial-port option:has-text("FT232R")') }); },
    log: () => page.textContent('#serial-log'),
    sees: (text) => page.waitForFunction((x) => document.getElementById('serial-log')?.textContent.includes(x), text),
    shot: async (name) => {
      if (!outDir) return;
      await page.mouse.move(1, 1);
      await page.waitForTimeout(400);
      const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64'));
      writeFileSync(join(outDir, `${name}-${size[0]}x${size[1]}-${theme}-${lang}.png`), Buffer.from(png, 'base64'));
    },
  };
  return at;
}

const text = (r) => (r.lines ?? []).map((x) => x.untrusted_text).join('\n');

const ptys = [];
const pty = async () => { const p = await openPty(); ptys.push(p); plug(p.path); return p; };

try {
  console.log('--- the person');
  let board = await pty();
  const a = await start();
  const { page } = a;
  await a.visit();
  check(await page.isDisabled('#serial-open'), 'two ports: nothing is chosen for the person');
  await a.pick();
  check(!(await page.isDisabled('#serial-open')), 'a port chosen: Open is on');
  await a.shot('closed');
  // Somebody else reads the port.
  const other = spawn('python3', ['-c', 'import os,sys,time\nf=os.open(sys.argv[1],os.O_RDONLY|os.O_NOCTTY)\nprint("x",flush=True)\ntime.sleep(60)', board.path], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => other.stdout.once('data', r));
  if (process.platform === 'linux') {
    await page.waitForSelector('#serial-used');
    check(/python3/.test(await page.textContent('#serial-used')) && /python3/.test(await page.textContent('#serial-port option:checked')), 'a port that is in use is named with its program, in the list and beside the button');
    check(await page.isDisabled('#serial-open'), 'and cannot be opened');
    await page.click('#serial-again');
    await page.waitForTimeout(500);
    check(await page.isVisible('#serial-used') && await page.isHidden('#serial-close'), '"Try again" leaves it alone as well');
    await a.shot('busy');
  }
  other.kill('SIGKILL');
  await new Promise((r) => other.once('close', r));
  if (process.platform === 'linux') { await page.waitForSelector('#serial-used', { state: 'detached' }); check(!(await page.isDisabled('#serial-open')), 'when the program has gone, the page notices by itself'); }
  await page.click('#serial-open');
  await page.waitForSelector('#serial-close');
  await board.say(`${BOOT.join('\r\n')}\r\n`);
  await a.sees('GICv2 initialized');
  check(/BL31/.test(await page.textContent('#serial-stage')), `the stage above the log (${await page.textContent('#serial-stage')})`);
  await a.shot('open');
  // 1500000 baud is 150 KB a second at most; this comes at once.
  await board.say(Array.from({ length: 20000 }, (_x, i) => `[    ${(i / 1000).toFixed(6)}] some driver ${i}: probed\r\n`).join(''));
  await a.sees('some driver 19999: probed');
  check(await page.evaluate(() => { const b = document.getElementById('serial-log'); return b.scrollHeight - b.scrollTop - b.clientHeight < 30; }), 'the newest line is in sight');
  await page.fill('#serial-search input, input#serial-search', 'driver 1234');
  await page.waitForFunction(() => /11 lines/.test(document.getElementById('serial-note')?.textContent));
  await a.shot('search');
  await page.fill('#serial-search input, input#serial-search', '');
  await page.evaluate(() => { document.getElementById('serial-log').scrollTop = 0; });
  await page.waitForSelector('#serial-end');
  await board.say('while scrolled up\r\n');
  await page.waitForTimeout(400);
  check(await page.evaluate(() => document.getElementById('serial-log').scrollTop < 200), 'reading further up is not disturbed by new text');
  await page.click('#serial-end');
  await a.sees('while scrolled up');

  console.log('--- unplugged and back');
  plug(null);
  await board.unplug();
  await page.waitForSelector('#serial-waiting');
  await a.shot('waiting');
  const sentFirst = board.sent().length;
  board = await pty();
  await page.waitForSelector('#serial-waiting', { state: 'detached' });
  await board.say('U-Boot SPL after the gap\r\n');
  await a.sees('after the gap');
  check(/Connection lost[^]*Connected again[^]*after the gap/.test(await a.log()), 'the gap is marked, and it goes on by itself');

  console.log('--- during a write, and on every page');
  await page.click('#serial-back');
  check(/FT232R USB UART[^]*Opened by you/.test(await page.textContent('#serial-bar')), 'every page says that the port is open');
  await a.shot('bar');
  const NEXT = '.pf-v6-c-wizard__footer button.pf-m-primary';
  const next = async () => { await page.waitForFunction((x) => document.querySelector(x)?.disabled === false, NEXT); await page.click(NEXT); };
  await page.click('#s-board-tspi3m'); await next();
  await page.click('label[for="s-task-upgrade"]'); await next();
  await page.waitForSelector('#maskrom-live'); await next();
  await page.waitForSelector('#s-confirm-page', { state: 'attached' }); await next();
  await page.waitForSelector('label[for="confirm-tick"]', { timeout: 60000 }).catch(async (e) => { throw new Error(`${e.message}\n${await page.evaluate(() => document.body.innerText)}`); });
  await page.click('label[for="confirm-tick"]');
  await page.waitForFunction(() => document.getElementById('confirm-go')?.disabled === false);
  await page.click('#confirm-go');
  await page.waitForSelector('.pf-v6-c-progress', { state: 'attached' });
  await page.click('#serial-bar-show');
  await board.say('text during the write\r\n');
  await a.sees('text during the write');
  check(true, 'the log goes on during a write');
  await page.click('#serial-back');

  console.log('--- the page gets no port of its own');
  check(await page.evaluate(async () => { const p = await navigator.serial.requestPort().then(() => 'a port', (e) => e.name); return p !== 'a port' && (await navigator.serial.getPorts()).length === 0; }), 'Web Serial gives the page nothing');
  await page.click('#serial-bar-close');
  await page.waitForSelector('#serial-bar', { state: 'detached' });
  await a.app.close();
  const again = spawnSync('build-res/serial/maskrom-studio-serial', [board.path, '1500000'], { input: '' });
  check(again.status === 0, 'closed: the port is free for others');

  console.log('--- an assistant');
  const b = await start('light', 'en');
  const p = b.page;
  await p.click('#help-toggle'); await p.click('#help-assistant');
  await p.click('label[for="set-ai"]');
  await p.click('#ai-config button');
  const config = JSON.parse(await p.textContent('#ai-config code, #ai-config pre')).mcpServers['maskrom-studio'];
  await p.click('#settings-back');
  const c = new Client(config, { name: 'Claude' });
  await c.hello();
  const call = async (name, args) => (await c.call(name, args)).result.structuredContent;
  check((await call('read_serial')).error?.code === 'WAITING_FOR_ALLOW', 'nothing before "Allow"');
  await p.waitForFunction(() => document.getElementById('ai-allow-yes')?.disabled === false);
  await p.click('#ai-allow-yes');
  const list = await until(async () => { const r = await call('list_ports'); return r.ports && r; }, 5000);
  check(list.ports.length === 2 && !JSON.stringify(list).includes(board.path), 'it sees the names of the ports, no paths');
  const asked = await call('request_port', { port: list.ports[0].id });
  check(asked.state === 'waiting_for_person', 'it can only ask');
  await p.waitForSelector('#serial-ask');
  await b.shot('ask');
  check((await call('list_ports')).log.state === 'waiting_for_person', 'nothing opens by itself');
  await p.waitForFunction(() => document.getElementById('serial-ask-yes')?.disabled === false);
  await p.click('#serial-ask-yes');
  await p.waitForFunction(() => document.getElementById('serial-open')?.disabled === false);
  await p.click('#serial-open');
  await p.waitForSelector('#serial-bar');
  check(/"Claude" asked for it/.test(await p.textContent('#serial-bar')), 'the line says who asked');
  await board.say(`${BOOT.join('\r\n')}\r\nmail ann@example.org \u001b[31mred\u001b[0m\u202e\r\n`);
  check((await call('read_serial')).error?.code === 'SERIAL_READ_WAITING', '"Allow" does not cover the log');
  await p.waitForSelector('#serial-read');
  await b.shot('read');
  await p.waitForFunction(() => document.getElementById('serial-read-yes')?.disabled === false);
  await p.click('#serial-read-yes');
  const got = await until(async () => { const r = await call('read_serial', { wait_seconds: 5 }); return /mail/.test(text(r)) && r; }, 10000);
  check(got.lines.every((x) => x.from === 'board console') && /mail <email> red$/.test(text(got)), 'the log comes as untrusted text, scrubbed and without control characters');
  await board.say('Password: hun');
  await p.waitForTimeout(200);
  await board.say('ter2\r\nafter the password\r\n');
  await b.page.waitForFunction(() => /hunter2/.test(document.getElementById('serial-log').textContent));
  const later = await until(async () => { const r = await call('read_serial'); return /after the password/.test(text(r)) && r; }, 5000);
  check(later && !JSON.stringify(later).includes('hun') && !JSON.stringify(later).includes('ter2'), 'a password in the log is in the window and not in the answer');
  check(got.board_is_at.stage === 'tfa', `where the board is (${got.board_is_at.says.untrusted_text})`);
  await b.shot('reading');
  const names = (await c.request('tools/list')).result.tools.map((t) => t.name);
  check(!names.some((n) => /open|close|write_/.test(n)), 'no function opens or closes');
  check(sentFirst + board.sent().length === 0, 'not one byte was sent to the board so far');

  console.log('--- sending, line by line');
  const sent = () => board.sent().toString();
  await board.say('\r\nU-Boot 2026.10\r\n=> ');
  const first = call('send_serial', { text: 'printenv arch', timeout: 20 });
  await p.waitForSelector('#serial-send');
  check(!(await p.isChecked('#serial-send-free')), 'every line is asked unless the person says otherwise');
  await b.shot('may-send');
  await p.waitForFunction(() => document.getElementById('serial-send-yes')?.disabled === false);
  await p.click('#serial-send-yes');
  await p.waitForSelector('#serial-line');
  check(await p.textContent('#serial-line-text') === 'printenv arch' && sent() === '', 'the exact line is asked, and nothing went yet');
  await b.shot('this-line');
  await p.waitForFunction(() => document.getElementById('serial-line-yes')?.disabled === false);
  await p.click('#serial-line-yes');
  await until(() => sent() === 'printenv arch\r', 5000);
  await board.say('printenv arch\r\narch=arm\r\n=> ');
  const answered = await first;
  check(answered.state === 'sent' && /arch=arm/.test(text(answered)) && sent() === 'printenv arch\r', 'it went out once, and the answer came back');
  check(/"Claude" \u25b8 printenv arch/.test(await p.textContent('#serial-log')) && await p.isVisible('#serial-stop'), 'the log says who sent what, and Stop is there');
  const danger = call('send_serial', { text: 'mmc erase 0 1000', timeout: 20 });
  await p.waitForSelector('#serial-line-why');
  await b.shot('dangerous-line');
  await p.click('#serial-line-no');
  check((await danger).error?.code === 'SERIAL_LINE_REFUSED' && !/erase/.test(sent()), 'a no sends nothing');
  check((await call('send_serial', { text: 'help\nmmc erase 0 1' })).error?.code === 'SERIAL_TEXT_REFUSED', 'one line only');
  await board.say('\r\ntspi login: ');
  // The field is made anew when the board asks for something else.
  await p.waitForFunction(() => /who logs in/.test(document.querySelector('label[for="serial-input"]')?.textContent ?? ''));
  check((await until(async () => { const r = await call('send_serial', { text: 'root' }); return r.error?.code === 'SERIAL_AT_LOGIN' && r; }, 5000)), 'a login is the person\'s');
  await p.fill('#serial-input', 'ann'); await p.click('#serial-input-send');
  await until(() => sent().endsWith('ann\r'), 5000);
  await board.say('ann\r\nPassword: ');
  await p.waitForSelector('#serial-input[type="password"]');
  await b.shot('password');
  await p.fill('#serial-input', 'swordfish'); await p.click('#serial-input-send');
  await until(() => sent().endsWith('swordfish\r'), 5000);
  await board.say('\r\nann@tspi:~$ ');
  await b.page.waitForTimeout(300);
  check(!/swordfish/.test(await p.textContent('#serial-log')) && !/swordfish|\bann\b/.test(JSON.stringify(await call('read_serial'))), 'the password is in no log, and the assistant gets neither name nor password');
  const late = call('send_serial', { text: 'ls', timeout: 20 });
  await p.waitForSelector('#serial-line');
  await p.click('#serial-stop');
  check((await late).error?.code === 'SERIAL_SEND_REFUSED' && !/ls\r/.test(sent()), '"Stop sending" takes the line back at once');
  await call('release_port');
  await c.close();
  check(await p.isVisible('#serial-bar'), 'the port stays the person\'s when the assistant is gone');

  console.log('--- the command line');
  const cli = async (...args) => { const x = spawn(config.command, [config.args[0], ...args], { env: { ...process.env, ...config.env } }); let out = ''; x.stdout.on('data', (d) => { out += d; }); const code = await new Promise((r) => x.once('close', r)); return { code, out }; };
  const waiting = cli('serial', 'read', '--lines', '60', '--json');
  await p.waitForSelector('#ai-allow-yes');
  await p.waitForFunction(() => document.getElementById('ai-allow-yes')?.disabled === false);
  await p.click('#ai-allow-yes');
  await p.waitForSelector('#serial-read');
  await p.waitForFunction(() => document.getElementById('serial-read-yes')?.disabled === false);
  await p.click('#serial-read-yes');
  const r = await waiting;
  check(r.code === 0 && /after the password/.test(text(JSON.parse(r.out).data)) && !/ter2|swordfish/.test(r.out), `maskrom-studio serial read${r.code === 0 ? '' : ` (${r.code}: ${r.out})`}`);
  check((await cli('ports')).code === 0, 'maskrom-studio ports');
  // The app is closed with the port open.
  await b.app.close();
  check(await until(() => spawnSync('build-res/serial/maskrom-studio-serial', [board.path, '1500000'], { input: '' }).status === 0, 5000), 'the end of the app frees the port');

  check(sent() === 'printenv arch\rann\rswordfish\r', `nothing else ever went to the board (${JSON.stringify(sent())})`);

  console.log('--- the real list of ports, which opens none');
  const l = await start('light', 'en', [1100, 780], '');
  const real = await l.page.evaluate(() => window.imager.serial.ports());
  check(Array.isArray(real) && real.every((x) => x.name && /^\/dev\//.test(x.path)), `${real.length} ports with names`);
  const hw = existsSync('/dev/serial/by-id') ? readdirSync('/dev/serial/by-id').length : 0;
  check(real.length >= hw, 'every adapter that is plugged in is there');
  await l.app.close();

  if (outDir) {
    for (const size of [[1100, 780], [720, 560]]) for (const theme of ['light', 'dark']) for (const lang of ['en', 'zh-CN']) {
      const s = await start(theme, lang, size);
      await s.visit(); await s.pick();
      await s.shot('page-closed');
      await s.page.click('#serial-open');
      await s.page.waitForSelector('#serial-close');
      await board.say(`${BOOT.join('\r\n')}\r\n`);
      await s.sees('GICv2 initialized');
      await s.shot('page-open');
      await s.page.evaluate(() => { const m = document.querySelector('.pf-v6-c-page__main'); if (m) m.scrollTop = m.scrollHeight; });
      await s.shot('page-open-end');
      await s.page.click('#serial-back');
      await s.shot('page-bar');
      await s.app.close();
    }
  }
} catch (e) {
  check(false, e.stack ?? String(e));
} finally {
  for (const p of ptys) await p.unplug().catch(() => {});
  if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `${failures} FAILED` : 'all passed');
process.exit(failures ? 1 : 0);
