// The whole page (App.tsx) in jsdom, once per computer system and language, with a pretend main process: for tests
// that look at what is said and at what a click does. No layout and no worker: those are the Electron tests'.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import type { ImagerApi, Releases, WindowsChoice } from '../src/shared/ipc';
import { windowsVersion } from '../src/shared/windows-version';
import { BUILT_IN_GATE } from '../src/shared/maskrom-host';
import type { Lines, SerialState } from '../src/shared/serial';
import { WOA_BOARDS } from '../src/woa/boards';
import { featuresFromRelease } from './page-features';

const root = join(__dirname, '..');
let bundle: Promise<string> | null = null;
const page = () => (bundle ??= build({
  stdin: { contents: "import { createRoot } from 'react-dom/client'; import { App } from './src/renderer/App'; import { I18nProvider } from './src/renderer/i18n';\ncreateRoot(document.getElementById('root')).render(<I18nProvider><App /></I18nProvider>);", resolveDir: root, loader: 'tsx' },
  bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', jsx: 'automatic', logLevel: 'error',
  loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty', '.woff2': 'empty' }, define: { 'process.env.NODE_ENV': '"production"' },
}).then((r) => r.outputFiles[0].text));

const tier = (label: string) => ({ asked: 'stable' as const, used: 'stable' as const, label });
export const releases = (): Releases => ({
  firmware: { tag: '0.6.3', url: null, tier: tier('0.6.3') as never, features: featuresFromRelease(),
    boards: Object.fromEntries(WOA_BOARDS.filter((b) => b.firmwareStorage).map((b) => [b.id, { file: `${b.id}.img`, size: 32 << 20 }])), sdcard: { tspi3m: { file: 'sd.img', size: 32 << 20 }, cm5io: { file: 'sd.img', size: 32 << 20 } } },
  winpe: { tag: '0.8.1', url: null, file: 'winpe.img.xz', size: 3e8, tier: tier('0.8.1') as never, tools: { file: 'tools.zip', size: 2e6, everyBoard: false }, drivers: { file: 'drivers.zip', size: 8e7 } },
  boardUefi: Object.fromEntries(WOA_BOARDS.filter((b) => b.otherUefi).map((b) => [b.id, { project: b.otherUefi!.project, tag: 'v1', url: null, file: 'fw.img', size: 16 << 20 }])),
  driverReleases: [], charsiu: null, driversNeeded: true, problems: [], windowsGate: BUILT_IN_GATE,
  lists: { firmware: { failed: false, saved: null, fault: null }, winpe: { failed: false, saved: null, fault: null }, uefi: Object.fromEntries(WOA_BOARDS.filter((b) => b.otherUefi).map((b) => [b.id, { failed: false, saved: null, fault: null }])) },
});
export const windowsFile = (soc: WindowsChoice['soc'] = 'RK3576'): WindowsChoice => ({
  token: 'w', fileName: 'Win11_23H2_ARM64.iso', container: 'iso', imageName: 'install.wim', imageSize: 4e9, fileSize: 5e9, extents: null, boot: { arm64: 'bootaa64.efi' } as never, refuse: null, soc,
  editions: [{ index: 6, name: 'Windows 11 Pro', build: 22631, sure: true, spBuild: 2428, archName: 'arm64', release: 'Windows 11 23H2', version: windowsVersion(22631)!, languages: ['en-US'],
    refuse: null, check: { level: 'ok', code: null, vars: {} } as never, totalBytes: 2e10 }],
});
const EXE: Record<string, string> = { win32: 'C:\\Users\\me\\AppData\\Local\\Programs\\Maskrom Studio\\Maskrom Studio.exe', darwin: '/Applications/Maskrom Studio.app/Contents/MacOS/Maskrom Studio', linux: '/opt/maskrom-studio/maskrom-studio' };
export const launcher = (platform: string, exe = EXE[platform]) => {
  const dir = platform === 'win32' ? 'C:\\Users\\me\\AppData\\Roaming\\Maskrom Studio\\ai' : platform === 'darwin' ? '/Users/me/Library/Application Support/Maskrom Studio/ai' : '/home/me/.config/Maskrom Studio/ai';
  const at = (f: string) => dir + (platform === 'win32' ? '\\' : '/') + f;
  return { command: exe, args: [at('launcher.js'), 'mcp'], env: { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' }, cli: at(platform === 'win32' ? 'maskrom-studio.cmd' : 'maskrom-studio') };
};

export interface Opened {
  dom: JSDOM; win: JSDOM['window']; doc: Document;
  /** Calls of the pretend main process, by name. */
  calls: Array<[string, unknown[]]>;
  $: <T extends Element = HTMLElement>(sel: string) => T | null;
  text: () => string;
  /** A real page would get a trusted click; the parts that insist on one are the Electron tests'. */
  click: (sel: string | Element) => Promise<void>;
  key: (key: string, on?: Element) => Promise<void>;
  until: (ok: () => unknown, what: string) => Promise<void>;
  /** A click as from a person's hand, where the page insists on one. */
  hand: (sel: string) => Promise<void>;
  /** An assistant is connected (or not); `say` puts a call to the page as the main process does. */
  assistant: { connect: (name?: string) => Promise<void>; leave: () => Promise<void>; say: (req: Record<string, unknown>) => Promise<{ ok: boolean; code?: string; result: Record<string, unknown>; details?: { untrusted_text: string } }> };
  /** The Windows ISO a program named is another file now. */
  isoChanged: (x: boolean) => void;
  /** The board on USB (its product ID), or none. */
  plug: (pid: number | null) => void;
  /** The boot log, as the main process sends it. */
  serial: { state: (s: Partial<SerialState>) => Promise<void>; lines: (l: Partial<Lines>) => Promise<void> };
  /** The page's next step. */
  next: () => Promise<void>;
  close: () => void;
}
/** An Armbian image on this computer, as the main process describes it. */
export const armbianFile = (file: string, named?: { asked: string; path: string; by: string }) => ({ id: `local:${file}`, branch: 'vendor', file, size: 4e8, version: '26.11.0', kernel: '6.1.172', distro: 'trixie', variant: 'minimal', signed: null, desktop: false, imageBytes: 2e9, minBytes: 3.1e9,
  local: { checked: null, otherBoard: /4m/i.test(file) ? 'JLCLab (LCKFB) TaishanPi 4M' : null, faults: { parts: null, card: null }, ...(named ? { named } : {}) } });
export interface Options { platform?: 'win32' | 'darwin' | 'linux'; lang?: 'en' | 'zh-CN'; mode?: 'simple' | 'advanced'; api?: Partial<ImagerApi>; exe?: string; width?: number }

export async function openPage(o: Options = {}): Promise<Opened> {
  const platform = o.platform ?? 'linux';
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'https://app.local/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window as unknown as Window & typeof globalThis & Record<string, unknown>;
  const calls: Opened['calls'] = [];
  const settings = { updateCheck: false, appChannel: 'stable', firmwareChannel: 'stable', resetAfterMaskrom: true, uiMode: o.mode ?? 'simple' };
  const l = launcher(platform, o.exe ?? EXE[platform]);
  const { clientCommands } = await import('../src/main/ai-clients');
  let ai = { on: false, clients: [], calls: [], asks: null, launcher: { ...l, commands: clientCommands(l, platform) }, skill: readFileSync(join(root, 'resources/assistant/SKILL.md'), 'utf8') } as unknown as Awaited<ReturnType<NonNullable<ImagerApi['ai']>['state']>>;
  const off = () => () => {};
  const page_ = { state: (_s: unknown) => {}, request: (_n: number, _r: unknown) => {} };
  const serialNow = { state: { open: null, problem: null, request: null, readAsk: null, readers: [], sendAsk: null, sender: null, lineAsk: null } as SerialState, onState: (_s: SerialState) => {}, onLines: (_l: Lines) => {} };
  const waiting = new Map<number, (a: never) => void>();
  const changed = { iso: false };
  let usb: Array<{ vendorId: number; productId: number }> = [];
  const base = {
    platform, version: '0.5.0', dataDir: '~/data', systemLocale: 'en-NZ', timeZone: 'Pacific/Auckland',
    ...(platform === 'win32' ? { rockusb: { test: null, blockSectors: 128 } } : {}),
    releases: async () => releases(), pickWindows: async (soc) => windowsFile(soc), getSettings: async () => settings as never, setSettings: async (s) => { Object.assign(settings, s); },
    listDrives: async () => ({ targets: [], hidden: [] }), checkUpdate: async () => null, boardHere: async () => ({ rk3576: false, boardId: null, boardName: null, compatible: [], smbiosProduct: null, emmc: null, emmcRefusal: null, mtd: [], noMtdHelp: '' }), maskromPnp: async () => [], boardShowsDisk: async () => false, servedProblem: async () => null,
    settingsSchema: async () => ({ tag: null, section: null, firmwareVersion: null }) as never,
    listArmbian: async () => ({ offers: [] }), cacheInfo: async () => ({ images: { dir: '~/data/images', bytes: 5e8, files: 2, names: ['a'] }, loaders: { dir: '', bytes: 0, files: 0, names: [] }, nvdata: { dir: '~/data/nvdata-backups', bytes: 0, files: 0, names: [] } }),
    onProgress: off, onUsbChoice: off, commandLine: { state: async () => null, set: async () => ({ now: null, error: null }) },
    ai: { computer: async () => ({ words: 'Linux arm64', windowsOnArm: false, freeBytes: 5e10, online: true }), state: async () => ai,
      set: async (on: boolean) => (ai = { ...ai, on }), allow: async () => {}, onState: (f: never) => { page_.state = f; return () => {}; }, onRequest: (f: never) => { page_.request = f; return () => {}; }, reply: (n: number, a: never) => { waiting.get(n)?.(a); }, attention: () => {}, setLang: () => {},
      clients: async () => [{ id: 'claude-desktop', name: 'Claude Desktop', state: 'ready' }, { id: 'chatgpt', name: 'ChatGPT', state: 'absent' }, { id: 'cursor', name: 'Cursor', state: 'added' }], addToClient: async () => true,
      windowsAt: async (path: string, soc: never, by: string) => (/gone|text/.test(path) ? { error: 'There is no file at this path.' } : { ...windowsFile(soc), token: `at ${path} ${calls.push(['ai.windowsAt', [path, soc, by]])}`, fileName: path.split(/[\\/]/).pop()!, named: { asked: path, path, by } }),
      canBe: async (kind: string, path: string) => { calls.push(['ai.canBe', [kind, path]]); return !/passwd|gone|text/.test(path); },
      windowsSame: async (token: string, path?: string) => { calls.push(['ai.windowsSame', [token, path]]); return !changed.iso && (path === undefined || path === '/home/me/picked.iso'); },
      armbianAt: async (path: string, _board: string, by: string) => { calls.push(['ai.armbianAt', [path, by]]); return /gone|broken/.test(path) ? { error: 'There is no file at this path.' } : armbianFile(path.split('/').pop()!, { asked: path, path, by }); },
      armbianSame: async () => !changed.iso } as never,
    serial: { get: async () => ({ state: serialNow.state, log: { lines: [], tail: '', first: 1, heard: null, asks: null, asksAfter: null, stage: { stage: 'nothing', text_en: '', text_zh: '' } } }), ports: async () => [{ id: 'p1', name: 'FT232R USB UART', path: '/dev/ttyUSB0' }, { id: 'p2', name: 'Debug Probe', path: '/dev/ttyACM0' }],
      open: async (...a: unknown[]) => { calls.push(['serial.open', a]); }, close: async () => { calls.push(['serial.close', []]); }, clear: async () => { calls.push(['serial.clear', []]); }, save: async () => null,
      refuse: async (...a: unknown[]) => { calls.push(['serial.refuse', a]); }, allowRead: async (...a: unknown[]) => { calls.push(['serial.allowRead', a]); }, type: async (...a: unknown[]) => { calls.push(['serial.type', a]); return null; },
      allowSend: async (...a: unknown[]) => { calls.push(['serial.allowSend', a]); }, allowLine: async (...a: unknown[]) => { calls.push(['serial.allowLine', a]); }, stopSend: async () => { calls.push(['serial.stopSend', []]); },
      onState: (f: never) => { serialNow.onState = f; return () => {}; }, onLines: (f: never) => { serialNow.onLines = f; return () => {}; } } as never,
    ...o.api,
  } as Partial<ImagerApi>;
  (win as Record<string, unknown>).imager = new Proxy(base, { get: (t, k: string) => {
    const v = (t as Record<string, unknown>)[k];
    if (typeof v === 'function') return (...a: unknown[]) => { calls.push([k, a]); return (v as (...x: unknown[]) => unknown)(...a); };
    if (v !== undefined || k in t) return v;
    // What the page may leave out is not there; every other call answers nothing.
    return ['rockusb', 'testWorker', 'usbDiskTest', 'installUpdate', 'setBusy', 'onUpdateProgress', 'onUpdateStage', 'onUpdateLog'].includes(k) ? undefined : (...a: unknown[]) => { calls.push([k, a]); return Promise.resolve(null); };
  } });
  win.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as never;
  win.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
  win.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
  win.scrollTo = (() => {}) as never;
  win.Element.prototype.scrollIntoView = () => {};
  win.structuredClone = structuredClone as never;
  Object.defineProperty(win.navigator, 'usb', { value: Object.assign(new win.EventTarget(), { getDevices: async () => usb }), configurable: true });
  if (o.width) Object.defineProperty(win, 'innerWidth', { value: o.width, configurable: true });
  win.localStorage.setItem('lang', o.lang ?? 'en');
  const errors: string[] = [];
  win.addEventListener('error', (e) => { errors.push(String(e.error?.stack ?? e.message)); });
  (dom.window as unknown as { eval(s: string): void }).eval(await page());
  const doc = win.document;
  const $ = <T extends Element = HTMLElement>(sel: string) => doc.querySelector<T>(sel);
  const pause = (ms = 0) => new Promise<void>((r) => { setTimeout(r, ms); });
  const until = async (ok: () => unknown, what: string) => {
    for (let i = 0; i < 400; i++) { if (errors.length) throw new Error(errors[0]); if (ok()) return; await pause(10); }
    throw new Error(`not seen: ${what}\n${doc.body.textContent?.slice(0, 1500)}`);
  };
  const click = async (sel: string | Element) => {
    if (typeof sel === 'string') await until(() => $(sel), sel);
    const el = typeof sel === 'string' ? $(sel)! : sel as HTMLElement;
    for (const x of ['mousedown', 'mouseup', 'click']) el.dispatchEvent(new win.MouseEvent(x, { bubbles: true, cancelable: true }));
    await pause(20);
  };
  const key = async (k: string, on: Element = doc.activeElement ?? doc.body) => {
    const code = { Enter: 13, Escape: 27, Tab: 9 }[k] ?? 0;
    if (on.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, keyCode: code, bubbles: true, cancelable: true } as never)) && k === 'Enter' && on.tagName === 'BUTTON') (on as HTMLElement).click();
    on.dispatchEvent(new win.KeyboardEvent('keyup', { key: k, keyCode: code, bubbles: true } as never));
    await pause(20);
  };
  await until(() => $('.pf-v6-c-wizard'), 'the wizard');
  await pause(30);
  // jsdom keeps isTrusted on the object behind the event.
  const hand = async (sel: string) => {
    await until(() => $(sel) && !($(sel) as HTMLButtonElement).disabled, `${sel}, on`);
    const e = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    const impl = (e as unknown as Record<symbol, { isTrusted: boolean }>)[Object.getOwnPropertySymbols(e).find((x) => String(x) === 'Symbol(impl)')!];
    impl.isTrusted = true;
    // dispatchEvent() takes it back: it is put on again as the event reaches the document.
    win.addEventListener('click', () => { impl.isTrusted = true; }, { capture: true, once: true });
    $(sel)!.dispatchEvent(e);
    await pause(30);
  };
  let calls_ = 0;
  const assistant: Opened['assistant'] = {
    connect: async (name = 'Claude') => { ai = { ...ai, on: true, clients: [{ id: 1, name, role: 'mcp' }] } as never; page_.state(ai); await pause(30); },
    leave: async () => { ai = { ...ai, clients: [] } as never; page_.state(ai); await pause(30); },
    say: (req) => new Promise((resolve) => { const n = ++calls_; waiting.set(n, resolve as never); page_.request(n, { client: { id: 1, name: 'Claude', role: 'mcp' }, ...req }); }),
  };
  const serial: Opened['serial'] = {
    state: async (s) => { serialNow.state = { ...serialNow.state, ...s }; serialNow.onState(serialNow.state); await pause(100); },
    lines: async (l) => { serialNow.onLines({ lines: [], tail: '', first: 1, heard: null, asks: null, asksAfter: null, stage: { stage: 'nothing', text_en: '', text_zh: '' }, ...l }); await pause(100); },
  };
  return { serial, hand, assistant, isoChanged: (x) => { changed.iso = x; }, plug: (pid) => { usb = pid === null ? [] : [{ vendorId: 0x2207, productId: pid }]; }, dom, win: dom.window, doc, calls, $, text: () => doc.body.textContent ?? '', click, key, until, close: () => dom.window.close(),
    next: () => click('.pf-v6-c-wizard__footer button.pf-m-primary') };
}
export const css = () => readFileSync(join(root, 'src/renderer/app.css'), 'utf8');
