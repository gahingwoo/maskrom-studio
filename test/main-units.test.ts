import { describe, expect, it, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';

vi.mock('electron', () => ({ webContents: {}, protocol: {} }));

const { allowedDevice, chooseDevice, originOf } = await import('../src/main/usb');
const { parseRange } = await import('../src/main/protocol');
const { commandLine, quote, runHelper } = await import('../src/main/elevate');

describe('WebUSB policy', () => {
  const policy = { origins: ['app://local'], vendorIds: [0x2207] };
  it('reads the origin of the app scheme (URL.origin says "null" there)', () => {
    expect(originOf('app://local/')).toBe('app://local');
    expect(originOf('app://local/index.html')).toBe('app://local');
    expect(originOf('https://example.com/x')).toBe('https://example.com');
    expect(originOf(undefined)).toBe('');
  });
  it('grants Rockchip devices to the app only', () => {
    expect(allowedDevice(policy, 'app://local', { vendorId: 0x2207 })).toBe(true);
    expect(allowedDevice(policy, 'app://local/', { vendorId: 0x2207 })).toBe(true);
    expect(allowedDevice(policy, 'app://local', { vendorId: 0x1234 })).toBe(false);
    expect(allowedDevice(policy, 'https://evil.example', { vendorId: 0x2207 })).toBe(false);
    expect(allowedDevice(policy, 'app://local', undefined)).toBe(false);
  });
  it('picks the only Rockchip device without asking, asks when there are several', async () => {
    const ask = vi.fn(async () => 'b');
    const dev = (deviceId: string, vendorId: number) => ({ deviceId, vendorId, productId: 0x350e });
    expect(await chooseDevice([dev('m', 0x046d), dev('a', 0x2207)], policy, ask)).toBe('a');
    expect(ask).not.toHaveBeenCalled();
    expect(await chooseDevice([dev('a', 0x2207), dev('b', 0x2207)], policy, ask)).toBe('b');
    expect(await chooseDevice([dev('m', 0x046d)], policy, ask)).toBe('');
  });
});

describe('Range requests', () => {
  it('parses the forms the worker and browsers send', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=900-', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=990-2000', 1000)).toEqual({ start: 990, end: 999 });
    expect(parseRange('bytes=1000-1001', 1000)).toBeNull();
    expect(parseRange('bytes=5-1', 1000)).toBeNull();
    expect(parseRange('items=0-1', 1000)).toBeNull();
    expect(parseRange(null, 1000)).toBeNull();
  });
});

describe('starting the writer', () => {
  it('quotes arguments for sh', () => {
    expect(quote("/tmp/it's here", 'linux')).toBe("'/tmp/it'\\''s here'");
    expect(commandLine({ exec: '/opt/Maskrom Studio/writer', env: {} }, ['--device', '/dev/sdb'], 'linux'))
      .toBe("'/opt/Maskrom Studio/writer' '--device' '/dev/sdb'");
  });
  it('quotes for cmd and refuses what cmd cannot take', () => {
    expect(quote('\\\\.\\PhysicalDrive1', 'win32')).toBe('"\\\\.\\PhysicalDrive1"');
    expect(() => quote('50%', 'win32')).toThrow();
  });

  // A stand-in helper: connects, says hello with the token, reports, finishes.
  function fakeElevate(script: string) {
    return (cmd: string) => new Promise<void>((resolve, reject) => {
      const args = cmd.match(/'[^']*'/g)!.map((a) => a.slice(1, -1));
      const p = spawn(process.execPath, ['-e', script, '--', ...args.slice(1)], { stdio: 'inherit' });
      p.on('exit', (c) => (c === 0 ? resolve() : reject(new Error(`exit ${c}`))));
    });
  }
  const launch = () => ({ exec: '/x/writer', env: {} });

  it('passes progress and the outcome over the socket', async () => {
    const script = `
      const a = process.argv; const get = (k) => a[a.indexOf('--' + k) + 1];
      const s = require('net').connect(get('socket'), () => {
        s.write(JSON.stringify({ type: 'hello', token: get('token') }) + '\\n');
        s.write(JSON.stringify({ type: 'progress', stage: 'write', percent: 50, bytes: 5, speed: 1 }) + '\\n');
        s.end(JSON.stringify({ type: 'done', ok: true, sha256: 'abc' }) + '\\n');
      });`;
    const seen: unknown[] = [];
    const out = await runHelper({
      launch, args: (socket, token) => ['--socket', socket, '--token', token],
      onMessage: (m) => seen.push(m), elevate: fakeElevate(script),
    });
    expect(out).toEqual({ type: 'done', ok: true, sha256: 'abc' });
    expect(seen[0]).toMatchObject({ type: 'progress', percent: 50 });
  });

  it('ignores a client without the token', async () => {
    const script = `
      const a = process.argv; const get = (k) => a[a.indexOf('--' + k) + 1];
      const s = require('net').connect(get('socket'), () => {
        s.write(JSON.stringify({ type: 'hello', token: 'wrong' }) + '\\n');
        s.write(JSON.stringify({ type: 'done', ok: true, sha256: 'forged' }) + '\\n');
      });
      s.on('close', () => process.exit(0)); s.on('error', () => process.exit(0));`;
    const out = await runHelper({ launch, args: (socket, token) => ['--socket', socket, '--token', token], onMessage: () => {}, elevate: fakeElevate(script) });
    expect(out.ok).toBe(false);
  });

  it('ends a helper that starts after Stop was pressed at the password dialog', async () => {
    const script = `
      const a = process.argv; const get = (k) => a[a.indexOf('--' + k) + 1];
      const s = require('net').connect(get('socket'), () => {
        s.write(JSON.stringify({ type: 'hello', token: get('token') }) + '\\n');
        setTimeout(() => s.end(JSON.stringify({ type: 'done', ok: true, sha256: 'written' }) + '\\n'), 3000);
      });
      s.on('data', (d) => { if (d.toString().includes('"cancel"')) process.exit(3); });`;
    const stop = new AbortController();
    const out = await runHelper({ launch, args: (socket, token) => ['--socket', socket, '--token', token], onMessage: () => {}, signal: stop.signal,
      elevate: (cmd) => { stop.abort(); return fakeElevate(script)(cmd); } });
    expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/^Cancelled/) });
  });

  it('says plainly when administrator rights were refused', async () => {
    const out = await runHelper({ launch, args: () => [], onMessage: () => {},
      elevate: async () => { throw new Error('User did not grant permission.'); } });
    expect(out).toEqual({ type: 'done', ok: false, reason: 'Administrator rights were not granted. Nothing was written.' });
  });
  void connect;
});

describe('sudo-prompt on Node.js without util.isObject', () => {
  it('checks its arguments without the functions Node.js 23 removed', async () => {
    const util = (await import('node:util')).default as unknown as Record<string, unknown>;
    const saved = { isObject: util.isObject, isFunction: util.isFunction };
    // As in Electron's Node.js, where "Node.util.isObject is not a function".
    delete util.isObject;
    delete util.isFunction;
    try {
      const { loadSudoPrompt } = await import('../src/main/elevate');
      const sudo = await loadSudoPrompt();
      // A command starting with "sudo" is refused right after the argument
      // checks, before any password prompt.
      const err = await new Promise<Error | undefined>((resolve) => {
        sudo.exec('sudo true', { name: 'Maskrom Studio', env: { A: '1' } }, resolve);
      });
      expect(String(err)).toMatch(/should not be prefixed with "sudo"/);
    } finally {
      Object.assign(util, saved);
    }
  });
});

// Everything else uses a pretend elevation: on 2026-12-25 a real one started nothing, because the library refuses an
// `env` without entries. Here the library itself runs; only the program it starts last is ours.
describe('the real sudo-prompt', () => {
  const cp = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process');
  const fs = createRequire(import.meta.url)('node:fs') as typeof import('node:fs');
  const on = async (platform: string, run: () => Promise<void>) => {
    const was = Object.getOwnPropertyDescriptor(process, 'platform')!;
    Object.defineProperty(process, 'platform', { ...was, value: platform });
    try { await run(); } finally { Object.defineProperty(process, 'platform', was); vi.restoreAllMocks(); }
  };
  it.each(['linux', 'win32', 'darwin'])('%s: the app\'s options pass its checks, and it gets as far as starting something', async (platform) => {
    const { sudoOptions, loadSudoPrompt } = await import('../src/main/elevate');
    const sudo = await loadSudoPrompt();
    // Its own folder in the temporary one goes with the test's.
    const temp = tempDir('sudo-real-');
    for (const env of [undefined, {}, { A: '1' }] as Array<Record<string, string> | undefined>) await on(platform, async () => {
      const started: string[] = [];
      vi.stubEnv('USER', 'me');
      for (const k of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(k, temp);
      vi.spyOn(fs, 'stat').mockImplementation(((_p: string, cb: (e: null, s: object) => void) => cb(null, { size: 9 })) as never);
      vi.spyOn(cp, 'exec').mockImplementation(((cmd: string, _o: unknown, cb: (e: Error) => void) => { started.push(cmd); setImmediate(() => cb(new Error('no rights in this test'))); return { stdin: { end: () => {} } }; }) as never);
      const err = await new Promise<Error | undefined>((r) => { sudo.exec("'/opt/x/writer' '--disk-session'", sudoOptions(env), r); });
      expect(started.length, `${JSON.stringify(env)}: ${String(err)}`).toBeGreaterThan(0);
      expect(started[0]).toMatch({ linux: /(pkexec|kdesudo).*writer/, win32: /powershell\.exe Start-Process.*runAs/, darwin: /unzip/ }[platform]!);
      vi.unstubAllEnvs();
    });
  });
  it.skipIf(process.platform !== 'linux')('Linux: every character of a file\'s name arrives, through both shells', async () => {
    const { sudoPromptElevate } = await import('../src/main/elevate');
    const dir = tempDir('sudo-'), out = join(dir, 'args.json'), nasty = ["it's", 'a "b" c', '$HOME', '`id`', '$(id)', 'back\\slash', 'x; y & z', '中文 名', '100%'];
    const real = cp.exec;
    vi.spyOn(fs, 'stat').mockImplementation(((_p: string, cb: (e: null, s: object) => void) => cb(null, {})) as never);
    vi.spyOn(cp, 'exec').mockImplementation(((cmd: string, o: object, cb: never) => real(cmd.replace(/"[^"]*pkexec" --disable-internal-agent|"[^"]*kdesudo".*? -- /, ''), o, cb)) as never);
    try {
      await sudoPromptElevate(commandLine({ exec: process.execPath, env: {} }, ['-e', `require('fs').writeFileSync(process.argv[1], JSON.stringify(process.argv.slice(2)))`, out, ...nasty]), {});
    } finally { vi.restoreAllMocks(); }
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual(nasty);
  });
});

import { migrateOldData } from '../src/main/migrate';
import { tempDir } from './temp';
describe('data from the old name', () => {
  it('copies the settings, the page\'s choices and the settings backups once, and nothing that is already there', async () => {
    const { mkdirSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const appData = tempDir('appdata-');
    const old = join(appData, 'WoA RK3576 Imager');
    mkdirSync(join(old, 'Local Storage'), { recursive: true });
    mkdirSync(join(old, 'images'), { recursive: true });
    writeFileSync(join(old, 'settings.json'), '{"updateCheck":false}');
    writeFileSync(join(old, 'Local Storage', 'x'), 'theme');
    writeFileSync(join(old, 'images', 'big.img'), 'cache');
    const now = join(appData, 'Maskrom Studio');
    expect(migrateOldData(appData, now)).toEqual(['settings.json', 'Local Storage']);
    expect(readFileSync(join(now, 'settings.json'), 'utf8')).toBe('{"updateCheck":false}');
    expect(existsSync(join(now, 'images'))).toBe(false);
    writeFileSync(join(old, 'settings.json'), '{"changed":true}');
    expect(migrateOldData(appData, now)).toEqual([]);
    expect(readFileSync(join(now, 'settings.json'), 'utf8')).toBe('{"updateCheck":false}');
  });
});

describe('variables for tests', () => {
  it('do nothing in the packaged app, but for the way through the Rockusb driver and what the system sets', () => {
    const text = readFileSync(join(__dirname, '..', 'src', 'main', 'main.ts'), 'utf8');
    // Read only when unpackaged: directly, or behind FAKE_RELEASES, which is.
    const loose = text.split('\n').filter((l) => /process\.env\.WOA_IMAGER_/.test(l) && !/!app\.isPackaged|app\.isPackaged \? undefined|FAKE_RELEASES/.test(l)).map((l) => /WOA_IMAGER_\w+/.exec(l)![0]);
    // Below a guard: the settings file and the features file of FAKE_RELEASES, and the checksum and size beside a guarded address.
    expect([...new Set(loose)].sort()).toEqual(['WOA_IMAGER_FAKE_SETTINGS', 'WOA_IMAGER_RK3576_DRIVERS_SHA256', 'WOA_IMAGER_RK3576_DRIVERS_SIZE', 'WOA_IMAGER_RK3576_TOOLS_SHA256', 'WOA_IMAGER_RK3576_TOOLS_SIZE', 'WOA_IMAGER_TEST_FEATURES']);
  });
});
