// Messages to the main process count only from the app's own page (main/ipc-guard.ts), and no file turns the
// assistant's interface on (docs/dev/ai-control-security.md, rule 12).
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromApp, guardIpc } from '../src/main/ipc-guard';
import { parsePrimaryGpt, tableAround } from '../src/woa/gpt';

const ORIGIN = 'app://local';
const src = (f: string) => readFileSync(join(__dirname, '..', 'src', 'main', f), 'utf8');

function window(url = 'app://local/index.html') {
  const mainFrame = { url };
  const webContents = { isDestroyed: () => false, mainFrame };
  return { win: { isDestroyed: () => false, webContents }, webContents, mainFrame };
}

describe('who a message comes from', () => {
  it('the main frame of the app\'s window, at the app\'s address', () => {
    const { win, webContents, mainFrame } = window();
    expect(fromApp({ sender: webContents, senderFrame: mainFrame }, win, ORIGIN)).toBe(true);
  });
  it('nobody else', () => {
    const { win, webContents, mainFrame } = window();
    const other = window();
    expect(fromApp({ sender: other.webContents, senderFrame: other.mainFrame }, win, ORIGIN), 'another window').toBe(false);
    expect(fromApp({ sender: webContents, senderFrame: { url: 'app://local/index.html' } }, win, ORIGIN), 'a frame inside the page').toBe(false);
    expect(fromApp({ sender: webContents, senderFrame: null }, win, ORIGIN), 'a frame that is gone').toBe(false);
    expect(fromApp({ sender: webContents, get senderFrame(): never { throw new Error('disposed'); } }, win, ORIGIN), 'a frame that throws').toBe(false);
    expect(fromApp({ sender: webContents, senderFrame: mainFrame }, null, ORIGIN), 'no window').toBe(false);
    expect(fromApp({ sender: webContents, senderFrame: mainFrame }, { ...win, isDestroyed: () => true }, ORIGIN), 'a closed window').toBe(false);
    for (const url of ['https://evil.example/', 'app://localx/index.html', 'app://local.evil/', 'file:///x', 'about:blank', '']) {
      const w = window(url);
      expect(fromApp({ sender: w.webContents, senderFrame: w.mainFrame }, w.win, ORIGIN), url).toBe(false);
    }
  });
  it('a handler does not run for anybody else, and a page that waits still gets an answer', () => {
    const { win, webContents, mainFrame } = window();
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    const ipc = guardIpc({ handle: (c, f) => { handlers.set(`h:${c}`, f as never); }, on: (c, f) => { handlers.set(`o:${c}`, f as never); } }, () => win, ORIGIN);
    const ran = vi.fn(() => 'done');
    ipc.handle('x', ran);
    ipc.on('y', ran);
    const good = { sender: webContents, senderFrame: mainFrame };
    const bad: { sender: unknown; senderFrame: unknown; returnValue?: unknown } = { sender: {}, senderFrame: mainFrame };
    expect(handlers.get('h:x')!(good, 1)).toBe('done');
    handlers.get('o:y')!(good, 2);
    expect(ran).toHaveBeenCalledTimes(2);
    expect(() => handlers.get('h:x')!(bad)).toThrow(/not from the app/);
    handlers.get('o:y')!(bad);
    expect(bad.returnValue).toBeNull();
    expect(ran).toHaveBeenCalledTimes(2);
  });
  it('the main process has no handler beside the guarded ones', () => {
    const main = src('main.ts');
    expect(main).toMatch(/ipcMain as everyIpc/);
    expect(main).toMatch(/const ipcMain = guardIpc<[^>]+>\(everyIpc, \(\) => win, ORIGIN\);/);
    expect(main.match(/everyIpc/g)).toHaveLength(2);
    for (const f of ['serial.ts', 'updater.ts', 'ai-server.ts', 'usb.ts']) expect(src(f), f).not.toMatch(/ipcMain/);
  });
});

describe('the assistant\'s interface and the settings file', () => {
  it('the switch is kept, by the switch alone, and never who was allowed', () => {
    const main = src('main.ts');
    expect(main.match(/\baiStart\(\)/g)).toHaveLength(2); // its definition and aiSet
    expect(main.match(/\baiSet\(/g)).toHaveLength(3); // its definition, 'ai:set' and the start of the app
    expect(main).toMatch(/if \(loadSettings\(\)\.assistant\) aiSet\(true\)/);
    expect(main.match(/\bassistant: /g)).toHaveLength(1); // written by 'ai:set'; 'settings:set' has no such field
    expect(src('ai-server.ts')).not.toMatch(/settings/i);
  });
});

describe('a partition table with impossible sectors', () => {
  const table = (first: bigint, last: bigint) => {
    const entries = new Uint8Array(128 * 128);
    entries.fill(0x11, 0, 32);
    const v = new DataView(entries.buffer);
    v.setBigUint64(32, first, true); v.setBigUint64(40, last, true);
    return tableAround({ diskSectors: 1 << 20, diskGuid: '11111111-2222-3333-4444-555555555555', entries }).primary;
  };
  it('is not a table to work with', () => {
    expect(parsePrimaryGpt(table(2048n, 4095n)).partitions).toHaveLength(1);
    expect(() => parsePrimaryGpt(table(100n, 50n))).toThrow(/impossible sectors/);
    expect(() => parsePrimaryGpt(table(2048n, 1n << 60n))).toThrow(/impossible sectors/);
  });
});
