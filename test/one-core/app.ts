// The real page (src/renderer/App.tsx with assistant.tsx) in Node, without a
// screen: made-up lists behind window.imager, the choices of a case clicked by
// their controls, and what the page then decides read from its tree. Texts are
// their keys ("@why.windows"), so other wording changes nothing here.
import { vi } from 'vitest';
import { hooks, isDirty, isEl, nameOf, names, render, text, unmount, walk, type El } from './react-stand-in';

vi.mock('react', async (original) => ({ ...await original<object>(), ...hooks }));
// The library's components are never drawn: a name for each will do.
vi.mock('@patternfly/react-core', () => names({ useWizardContext: () => ({ goToPrevStep: () => {} }) }));
vi.mock('@patternfly/react-table', () => names());
// (Vite would take theme.js, the script of index.html, for theme.ts.)
vi.mock('../../src/renderer/theme', () => ({ readTheme: () => 'system', applyTheme: () => {} }));
vi.mock('../../src/renderer/i18n', async (original) => ({ ...await original<object>(), useI18n: () => SPEAKER }));

import type { Choices, World } from '../../src/job';
import type { Target } from '../../src/shared/targets';
import type { WindowsChoice } from '../../src/shared/ipc';
import type { PageAnswer, PageRequest } from '../../src/main/ai-server';
import { woaBoard } from '../../src/woa/boards';
import { TRIM_KEYS } from '../../src/woa/trim';
import { LOCALE, ZONE } from './cases';
import { SPEAKER } from './speaker';
import { boardRead, upgradeImage } from './worlds';

// --- reading the tree ----------------------------------------------------------
type Props = Record<string, unknown>;

/** The question before a write (confirm.tsx): on the last page, and once the board was read. */
export interface Asked { ask?: string; as?: string; title: string; lost: string; erases: boolean; installs: string; time: string; warnings?: string[]; tick: string; rows: Array<[string, string]>; who?: string; more?: string; backup?: string }
export interface Seen {
  /** The pages, "closed" or "stop" (Next is off) said where it is so. */
  pages: string[];
  /** The last button: its words and whether it is on; `why` as the page says it beside it; the box to tick. */
  start: { label: string; on: boolean; why: string | null; tick?: string };
  /** What the last page says, with its rows; for a job that erases nothing the rows only. */
  last: Asked | { rows: Array<[string, string]> };
  /** What the page before it warns of (Simple mode), or the line under the question (Advanced mode). */
  note: string;
  /** The board: needed over MaskROM, off here (why), or not needed; and the choice between USB disk mode and MaskROM. */
  board: string;
  /** The drives that can be chosen. */
  drives?: Record<string, string[]>;
}

const rowsOf = (rows: unknown): Array<[string, string]> => (rows as Array<[string, unknown]>).map(([k, v]) => [k, text(v)]);
function asked(f: Record<string, unknown>): Asked {
  const warnings = f.warnings as string[];
  return { ...(f.question ? { ask: String(f.question), as: String(f.installsAs) } : {}), title: String(f.title ?? `@${f.erases ? 'cf.erase' : 'cf.keep'}{where=${String(f.where)}}`), lost: String(f.lost), erases: !!f.erases, installs: String(f.installs), time: String(f.time), ...(warnings.length ? { warnings } : {}),
    tick: String(f.tick), rows: rowsOf(f.more), ...(f.extra ? { more: [...walk(f.extra)].map((e) => (e.props.audit ? 'what is left out' : e.props.id ? String(e.props.id) : '')).filter(Boolean).join(', ') } : {}), ...(f.backup ? { backup: String(f.backup) } : {}) };
}

/** What window.imager answers now: the world of the page that is open. */
let now: Record<string, unknown> = {};
const loaded = new Map<string, () => unknown>();

const DONE = { type: 'result', result: { ok: true, written: 1, summary: null } };

/** Next is off: in a footer of ours with what it says is missing, or in the library's own. */
function stopped(footer: unknown): string {
  if (!isEl(footer)) return (footer as Props).isNextDisabled ? ' stop' : '';
  const all = [...walk(footer)], why = all.find((e) => e.props.id === 's-next-why');
  return all.find((e) => nameOf(e) === 'Button' && e.props.variant === 'primary')!.props.isDisabled ? ` stop${why ? `: ${text(why.props.children)}` : ''}` : '';
}

export class Page {
  private App!: () => unknown;
  private tree: unknown = null;
  readonly calls: Array<[string, unknown[]]> = [];
  private ask: ((n: number, req: PageRequest) => void) | null = null;
  private answers = new Map<number, (a: PageAnswer) => void>();
  private n = 0;
  /** The question after the board was read, once run() has come to it. */
  windowSeen: Asked | null = null;
  private picks: { windows: WindowsChoice | null; choices: Choices | null } = { windows: null, choices: null };

  constructor(private w: World, private mode: Choices['mode']) {}

  async open(): Promise<this> {
    const { w, calls } = this;
    const none = async () => undefined;
    const served = (name: string) => ({ token: name, url: `app://local/file/${name}`, size: 1000, name });
    const known: Record<string, unknown> = {
      platform: w.platform, version: '9.9.9', dataDir: '/data', systemLocale: LOCALE, timeZone: ZONE, ...(w.rockusb ? { rockusb: { ...w.rockusb, blockSectors: 128 } } : {}), usbDiskTest: w.usbDiskTest,
      releases: async () => w.releases, boardHere: async () => w.here ?? { rk3576: false, boardId: null, boardName: null, compatible: [], smbiosProduct: null, emmc: null, emmcRefusal: null, mtd: [], noMtdHelp: '' },
      getSettings: async () => ({ updateCheck: false, appChannel: 'stable', firmwareChannel: 'stable', resetAfterMaskrom: true, writeWay: 'auto', uiMode: this.mode }), setSettings: none, checkUpdate: async () => null,
      settingsSchema: async () => (w.settings ? { tag: w.settings.tag, firmwareVersion: w.settings.firmwareVersion, section: w.settings.options ? { schema: 1, options: w.settings.options.map((o) => ({ ...o, prompt: { 'en-US': o.prompt.en, 'zh-Hans': o.prompt.zh ?? undefined }, values: o.values.map((v) => ({ ...v, label: { 'en-US': v.label.en, 'zh-Hans': v.label.zh ?? undefined } })) })) } : undefined } : new Promise(() => {})),
      listArmbian: async () => ({ offers: w.offers }), findArmbian: async (_b: string, id: string) => w.images[id] ?? { error: `No ${id}.` },
      listDrives: async (min: number) => ({ targets: w.drives.map((d): Target => (d.size < min ? { ...d, disabled: 'too small' } : d)), hidden: [] }),
      pickWindows: async () => structuredClone(this.picks.windows), pickFactory: async () => this.picks.choices?.factory ?? null, pickDrivers: async () => this.picks.choices?.drivers ?? null,
      prepareUpgrade: async (_b: string, from: 'release' | 'file') => upgradeImage(from), onProgress: () => () => {}, hashWindows: async () => ({ sha256: 'ab' }),
      prepareFirmware: async () => served('firmware'), prepareWinpe: async () => served('winpe'), prepareArmbian: async () => served('armbian'), prepareFactory: async () => served('factory'), serveWindows: async () => served('windows'),
      prepareExtras: async () => ({ files: [] }), getLoader: async () => ({ url: 'app://local/loader', loaderMode: false }), writeDrive: async () => ({ ok: true, sha256: '' }), writeBoard: async () => ({ ok: true, sha256: '' }),
      writeWinpeStick: async () => ({ ok: true, sha256: '' }), hostBuild: async (r: { target: string }) => ({ ok: true, ...(r.target === 'emmc' ? { vhd: served('vhd') } : {}) }), maskromPnp: async () => [], servedProblem: async () => null, setBusy: () => {}, setTheme: () => {},
      ai: { state: async () => ({ on: true, asks: null, clients: [], calls: [], launcher: { command: '', args: [], env: {}, cli: '', commands: [] } }), onState: () => () => {}, clients: async () => [], setLang: () => {}, attention: () => {},
        computer: async () => ({ words: 'Test', windowsOnArm: false, freeBytes: 1e12, online: true }), onRequest: (cb: (n: number, req: PageRequest) => void) => { this.ask = cb; return () => {}; },
        reply: (n: number, a: PageAnswer) => { this.answers.get(n)?.(a); } },
    };
    now = new Proxy(known, { get: (o, k: string) => {
      // Properties the app looks at must stay unknown; what is left are calls of no interest here.
      const v = k in o ? o[k] : ['rockusb', 'testWorker', 'serial'].includes(k) ? undefined : none;
      return typeof v === 'function' && k !== 'onProgress' ? (...a: unknown[]) => { calls.push([k, a]); return (v as (...x: unknown[]) => unknown)(...a); } : v;
    } });
    const page = { imager: new Proxy({}, { get: (_o, k: string) => now[k] }), postMessage: () => {}, location: { origin: 'app://local' }, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {} }) };
    vi.stubGlobal('window', page);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
    vi.stubGlobal('document', { baseURI: 'app://local/index.html', addEventListener: () => {}, removeEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], activeElement: null, documentElement: { classList: { toggle: () => {} } } });
    vi.stubGlobal('navigator', { languages: ['zh-CN'], usb: { getDevices: async () => [] } });
    const said = (job: Record<string, unknown>) => calls.push(['worker', [job]]);
    vi.stubGlobal('Worker', class { onmessage?: (e: { data: unknown }) => void; terminate() {}
      postMessage(x: { type: string; job: Record<string, unknown> }) {
        if (x.type === 'woa-confirm') { setTimeout(() => this.onmessage?.({ data: DONE }), 0); return; }
        if (x.type !== 'woa-start') return;
        said(x.job);
        const summary = boardRead(x.job);
        setTimeout(() => this.onmessage?.({ data: summary ? { type: 'planned', summary } : DONE }), 0);
      } });
    // The page reads the computer once, as it is loaded: loaded anew for another one only.
    const computer = JSON.stringify([w.platform, w.rockusb]);
    if (!loaded.has(computer)) { vi.resetModules(); loaded.set(computer, (await import('../../src/renderer/App')).App as () => unknown); }
    this.App = loaded.get(computer)!;
    this.draw();
    await this.rest();
    return this;
  }
  close() { unmount(); vi.unstubAllGlobals(); }

  private draw() { this.tree = render(this.App); }
  /** Until nothing moves any more. */
  async rest() {
    for (let calm = 0, i = 0; calm < 3; i++) {
      if (i > 400) throw new Error('the page does not come to rest');
      await vi.advanceTimersByTimeAsync(1);
      if (isDirty()) { this.draw(); calm = 0; } else calm++;
    }
  }
  /** What the assistant's half of the page answers. */
  async assistant(req: PageRequest): Promise<PageAnswer> {
    const n = ++this.n;
    let answer: PageAnswer | null = null;
    this.answers.set(n, (a) => { answer = a; });
    this.ask!(n, req);
    for (let i = 0; i < 1200 && !answer; i++) { await vi.advanceTimersByTimeAsync(50); if (isDirty()) this.draw(); }
    if (!answer) throw new Error('no answer');
    return answer;
  }

  all(test: (e: El) => boolean): El[] { return [...walk(this.tree)].filter(test); }
  /** The control of this id (a question mark beside it may have the same). */
  find(id: string): El | null { return this.all((e) => e.props.id === id && nameOf(e) !== 'Help')[0] ?? null; }
  private async use(what: string, e: El | null, f: (p: Props) => void) {
    if (!e) throw new Error(`there is no ${what} on the page`);
    if (e.props.isDisabled) throw new Error(`${what} is off`);
    f(e.props);
    if (isDirty()) this.draw();
    await this.rest();
  }
  /** Clicks a radio, box or switch, or types into a field, unless it has the value already. */
  async set(id: string, value: unknown = true) {
    const e = this.find(id);
    if (e && ('isChecked' in e.props ? !!e.props.isChecked === value : 'value' in e.props && e.props.value === value)) return;
    // The page's own pickers take the value only.
    await this.use(id, e, (p) => ('choices' in p ? (p.onChange as (v: unknown) => void)(value) : (p.onChange as (e: unknown, v: unknown) => void)({}, value)));
  }
  async card(id: string) {
    const e = this.all((x) => (x.props.selectableActions as { selectableActionId?: string } | undefined)?.selectableActionId === id)[0] ?? null;
    if ((e?.props.selectableActions as { isChecked?: boolean })?.isChecked) return;
    await this.use(id, e, (p) => (p.selectableActions as { onChange: () => void }).onChange());
  }
  /** The box in the last page's footer. */
  get tick() { return this.mode === 'simple' ? 's-understand' : 'review-understood'; }
  async pickRow(id: string) { await this.use(id, this.find(id), (p) => (p.onRowClick as () => void)()); }
  async press(words: string) { await this.use(words, this.all((e) => nameOf(e) === 'Button' && text(e.props.children).startsWith(words))[0] ?? null, (p) => (p.onClick as () => void)()); }

  /** The switch in the bar at the top, with the question it may ask answered by yes; returns what it says goes back. */
  async switchTo(mode: Choices['mode']): Promise<string[]> {
    await this.use('Shell', this.all((e) => 'onMode' in e.props && 'mode' in e.props)[0] ?? null, (p) => (p.onMode as (m: string) => void)(mode));
    this.mode = mode;
    const asked = this.all((e) => nameOf(e) === 'Modal' && e.props['aria-labelledby'] === 'mode-title')[0];
    if (!asked?.props.isOpen) return [];
    const list = [...walk(asked)].filter((e) => nameOf(e) === 'ListItem').map(text);
    await this.press('@mode.reset.go');
    return list;
  }
  /** Makes the choices of a case, in the order a person would. */
  async make(c: Choices) {
    this.picks = { windows: c.windows, choices: c };
    const simple = c.mode === 'simple', b = woaBoard(c.board!)!;
    if (simple) await this.card(`s-board-input-${b.id}`);
    else {
      await this.set(`board-${b.id}`);
      if (this.find('via-here')) await this.set(c.via === 'here' ? 'via-here' : 'via-maskrom');
    }
    const task = c.task!;
    await this.set(simple ? `s-task-${task}` : `task-${task}`);
    if (task === 'windows') await this.windows(c, simple);
    if (task === 'armbian') {
      if (!simple && this.find(`restore-to-${c.armbianTo}`)) await this.set(`restore-to-${c.armbianTo}`);
      if (c.armbian) {
        if (simple) { await this.branch(c.armbian); await this.card(`s-armbian-input-${c.armbian}`); } else await this.pickRow(`offer-${c.armbian}`);
      }
      if (c.armbianBoot === 'replace') await this.set('armbian-boot-replace');
    }
    if (task === 'usb-drive') await this.set(c.driveChanges ? 'ud-changes' : 'ud-read');
    if (c.factory) await this.press('@restore.factory.choose');
    if (task === 'upgrade' && !simple) {
      if (c.upgradeFrom === 'file') await this.press('@upgrade.useFile');
      await this.set('keep-settings', c.keepSettings);
    }
    if (!simple) for (const [id, v] of [['fresh-on', c.freshFirmware], ['fresh-keep', c.freshKeepSettings]] as const) if (this.find(id)) await this.set(id, v);
    if (Object.keys(c.settings).length) await this.use('settings', this.all((e) => nameOf(e) === 'FlashSettingsPicker')[0] ?? null, (p) => (p.onChange as (v: unknown) => void)(c.settings));
    for (const [group, device] of [['disk', c.disk], ['sd', c.sdDrive], ['stick', c.drive]] as const) {
      if (!device) continue;
      // The ROCK 4D's first place for Windows is there without a click, and then nothing lists the drives (differences.test.ts).
      if (!this.find(`${group}-${device}`)) await this.press('@refresh');
      await this.set(`${group}-${device}`);
    }
    if (c.understood) await this.set(this.tick);
  }
  private async branch(id: string) { const br = id.split('_')[1]; if (this.find(`s-branch-${br}`)) await this.set(`s-branch-${br}`); }

  private async windows(c: Choices, simple: boolean) {
    if (!simple) { await this.set(`dest-${c.dest}`); if (this.find(`method-${c.method}`)) await this.set(`method-${c.method}`); }
    if (c.windows) {
      if (simple) await this.use('s-win', this.find('s-win'), (p) => (p.onClick as () => void)()); else await this.press('@win.choose');
    }
    if (!simple) {
      await this.set(c.skipSetup ? 'first-skip' : 'first-oobe');
      if (c.skipSetup) {
        for (const k of ['user', 'password', 'computerName'] as const) await this.set(`acc-${k}`, c.account[k]);
        await this.set('acc-password2', c.password2);
      }
      await this.set('oobe-updates', c.skipUpdates);
      await this.set('ssh', c.ssh);
      if (c.ssh) await this.set('ssh-key', c.sshKey);
      if (c.drivers) await this.press('@setup.drivers.choose');
      if (c.driverRelease) await this.set('driver-release', c.driverRelease);
      for (const d of c.optionalDrivers) await this.set(`opt-driver-${d}`);
    }
    if (c.withArmbian) {
      await this.set(simple ? 's-systems-both' : 'hybrid-on');
      if (c.hybridImage) {
        if (simple) { await this.branch(c.hybridImage); await this.card(`s-armbian-input-${c.hybridImage}`); } else await this.set(`hybrid-${c.hybridImage}`);
      }
      if (this.find('hybrid-size')) await this.set('hybrid-size', c.armbianGb);
      if (c.hybridDefault) await this.set(`hybrid-default-${c.hybridDefault}`);
      if (this.find('hybrid-timeout')) await this.set('hybrid-timeout', c.pickerSecs);
    }
    if (!simple && c.layout === 'custom') {
      await this.set('layout-custom');
      await this.set('layout-win', c.winGb);
      await this.set(`rest-${c.rest === 'unallocated' ? 'free' : c.rest}`);
      if (c.rest !== 'unallocated') await this.set('layout-label', c.dataLabel);
      await this.set('layout-linux', c.linuxGb);
    }
    if (simple) await this.set('s-trim', TRIM_KEYS.some((k) => c.trim[k]));
    else for (const k of TRIM_KEYS) if (this.find(`trim-${k}`)) await this.set(`trim-${k}`, c.trim[k]);
    for (const [id, v] of [['rk-tools', c.tools], ['charsiu-desktop', c.charsiu], ['ehci-on', c.ehci]] as const) { const e = this.find(id); if (e && !e.props.isDisabled) await this.set(id, v); }
  }

  // --- what the page decides ---------------------------------------------------
  private steps() { return this.all((e) => nameOf(e) === 'WizardStep'); }
  private foot() { const s = this.steps(); return [...walk(s[s.length - 1].props.footer)]; }
  see(): Seen {
    const steps = this.steps(), last = steps[steps.length - 1], foot = this.foot();
    const inside = (x: unknown, name: string) => [...walk(x)].filter((e) => nameOf(e) === name);
    const simple = this.mode === 'simple';
    const go = foot.find((e) => nameOf(e) === 'Button' && e.props.variant === 'primary')!, why = foot.find((e) => e.props.className === 'footer-note'), tick = foot.find((e) => nameOf(e) === 'Checkbox');
    const place = simple ? steps[2] : last;
    const off = inside(place, 'MaskromOffNote')[0], live = inside(place, 'MaskromLive')[0], way = inside(place, 'WriteWayPicker')[0];
    const drives: Record<string, string[]> = {};
    for (const g of inside(place, 'FormGroup')) {
      if (!['disk', 'sd-drive', 'stick'].includes(String(g.props.fieldId))) continue;
      drives[String(g.props.fieldId)] = inside(g, 'Radio').filter((r) => !r.props.isDisabled).map((r) => String(r.props.id).replace(/^\w+-/, ''));
    }
    const question = inside(last, 'ConfirmBody')[0];
    const warned = simple ? inside(steps[2], 'Alert').pop()! : null;
    return {
      pages: steps.map((s) => `${s.props.id}${s.props.isDisabled ? ' closed' : ''}${s !== last ? stopped(s.props.footer) : ''}`),
      start: { label: text(go.props.children), on: !go.props.isDisabled, why: why ? text(why.props.children) : null, ...(tick ? { tick: String(tick.props.label) } : {}) },
      last: question ? asked(question.props.facts as Props) : { rows: rowsOf(inside(last, 'Rows')[0].props.rows) },
      note: warned ? `${String(warned.props.variant)}: ${String(warned.props.title)}: ${text(warned.props.children)}` : text(this.find('review-erase')?.props.children),
      board: `${off ? `off: ${!this.w.rockusb && off.props.note !== 'maskrom.off.card' ? 'maskrom.off.arm' : String(off.props.note)}${off.props.reason ? ` (${String(off.props.reason)})` : ''}` : live ? 'MaskROM' : 'not needed'}${way ? `; USB disk${way.props.shown === null ? '' : ', also from its menu'}` : ''}`,
      ...(Object.keys(drives).length ? { drives } : {}),
    };
  }
  /** The tasks shown, "off" said where one cannot be chosen. */
  tasks(): string[] {
    const own = this.mode === 'simple' ? 's-task-' : 'task-';
    return this.all((e) => nameOf(e) === 'Radio' && String(e.props.id).startsWith(own)).map((e) => String(e.props.id).slice(own.length) + (e.props.isDisabled ? ' off' : ''));
  }
  /** Presses the last button and says what was got and written, in order. */
  async run(): Promise<string[]> {
    const from = this.calls.length;
    (this.foot().find((e) => nameOf(e) === 'Button' && e.props.variant === 'primary')!.props.onClick as () => void)();
    for (let i = 0; i < 20; i++) {
      await this.rest();
      const w = this.all((e) => nameOf(e) === 'ConfirmWindow')[0];
      if (w && !this.windowSeen) { this.windowSeen = asked(w.props.facts as Props); (w.props.onGo as () => void)(); }
    }
    const KEEP = ['prepareFirmware', 'prepareWinpe', 'prepareArmbian', 'prepareFactory', 'prepareExtras', 'writeDrive', 'writeBoard', 'writeWinpeStick', 'hostBuild', 'worker', 'getLoader', 'serveWindows'];
    return this.calls.slice(from).filter(([k]) => KEEP.includes(k)).map(([k, a]) => `${k} ${brief(k === 'getLoader' ? a[1] : k === 'prepareFirmware' || k === 'prepareArmbian' ? a : a[0])}`.trim());
  }
}

/** A request in one line, without what is the same every time. */
function brief(x: unknown): string {
  if (x === undefined || x === null) return '';
  if (typeof x !== 'object') return String(x);
  if (Array.isArray(x)) return x.map(brief).join(' ');
  return Object.entries(x).filter(([k, v]) => v !== undefined && v !== null && v !== false && !['image', 'winpe', 'vhd', 'extras', 'appVersion', 'spotCheck', 'token', 'windowsToken', 'drive', 'options', 'firmwareVersion'].includes(k)
    && !(Array.isArray(v) && !v.length) && v !== '')
    .map(([k, v]) => (k === 'trim' && typeof v === 'object' ? `trim(${Object.values(v as object).filter(Boolean).length}${(v as { chrome: boolean }).chrome ? ' chrome' : ''})` : v === true ? k : typeof v === 'object' ? `${k}(${brief(v)})` : `${k}=${String(v)}`)).join(' ');
}
