// The one question about a feature (shared/features.ts), the file that switches it from afar (catalog/features.json),
// and what a new board needs (docs/dev/new-board.md).
//   UPDATE_DOCS=1 npx vitest run test/features.test.ts    write the table of docs/dev/features.md anew
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { facts, here, offered, offWords, say, start, type Text, type World } from '../src/job';
import { BUILT_IN_FEATURES, feature, FEATURE_IDS, featureGate, featureProblems, featureRules, FEATURES, featureTable, type FeatureGate, type FeatureId } from '../src/shared/features';
import { translator, type Lang } from '../src/shared/i18n';
import { MESSAGES } from '../src/renderer/messages';
import { boardNames } from '../src/shared/board-name';
import { maskromSteps, OTHER_BOARDS, otherStorageProblem, WOA_BOARDS, woaBoard, type BoardId } from '../src/woa/boards';
import { world } from './one-core/worlds';

const root = join(__dirname, '..'), read = (p: string) => readFileSync(join(root, p), 'utf8');
const reason = { en: 'It stops early.', 'zh-CN': '写入提前停止。' };
const gateOf = (features: unknown[], windowsMaskrom?: unknown, version = '0.5.2') => featureGate({ features: { features }, windowsMaskrom }, version);
const ask = (id: FeatureId, board: BoardId | null, platform: string, gate?: FeatureGate) => feature(id, board, { platform, rockusb: platform === 'win32' ? { test: null } : null, gate });
const ALL: Array<[string, unknown]> = [['nothing', undefined], ['null', null], ['text', 'x'], ['a number', 3], ['a list', []], ['an empty file', {}], ['no list in it', { features: {} }], ['something else in it', { features: [null, 7, 'x', [], {}] }]];

describe('a feature', () => {
  it('is what the board has and what is switched on', () => {
    expect(ask('windows-armbian', 'tspi1m', 'linux').state).toBe('none');
    expect(ask('upgrade', 'tspi3m', 'linux').state).toBe('open');
    expect(ask('upgrade', 'tspi3m', 'win32')).toMatchObject({ state: 'closed', by: 'windows' });
    expect(ask('repair-windows', null, 'win32').state).toBe('open');
    expect(ask('other-boards', null, 'linux').state).toBe('hidden');
    expect(feature('windows-emmc', 'tspi3m', { platform: 'win32', rockusb: null })).toMatchObject({ state: 'closed', by: 'arm' });
  });
  it('is closed by the catalog on the systems, boards and versions it names, with the reason', () => {
    const off = { feature: 'factory', boards: ['tspi3m'], platforms: ['macos', 'linux'], maxVersion: '0.5.3', on: false, reason };
    const g = gateOf([off]);
    expect(ask('factory', 'tspi3m', 'linux', g)).toEqual({ state: 'closed', by: 'catalog', reason, works: { version: '0.5.3', already: false } });
    expect(ask('factory', 'cm5io', 'linux', g).state).toBe('open');
    expect(ask('factory', 'tspi3m', 'linux', gateOf([off], undefined, '0.5.4')).state).toBe('open');
    expect(ask('factory', 'tspi3m', 'linux', gateOf([{ ...off, minVersion: '0.5.3' }])).state).toBe('open');
  });
  it('is opened by it too, but only what is in the app and what the board has', () => {
    const on = (f: string, boards: unknown = 'all') => gateOf([{ feature: f, boards, on: true }]);
    expect(ask('upgrade', 'tspi3m', 'win32', on('upgrade')).state).toBe('open');
    expect(ask('other-boards', null, 'linux', on('other-boards')).state).toBe('open');
    expect(ask('windows-armbian', 'tspi1m', 'linux', on('windows-armbian')).state).toBe('none');
    expect(featureRules({ features: [{ feature: 'https://example.com/x', boards: 'all', on: true }] }, '0.5.2')).toEqual([]);
  });
  it('off goes before on, and features.json before windows-maskrom.json', () => {
    const on = { feature: 'windows-emmc', boards: 'all', on: true }, off = { feature: 'windows-emmc', boards: ['tspi3m'], on: false, reason };
    const old = { open: { 'windows-emmc': ['cm5io'] }, closed: [{ function: 'windows-emmc', board: 'tspi3m', reason }] };
    expect(ask('windows-emmc', 'tspi3m', 'win32', gateOf([on, off])).state).toBe('closed');
    expect(ask('windows-emmc', 'tspi3m', 'win32', gateOf([], old)).state).toBe('closed');
    expect(ask('windows-emmc', 'tspi3m', 'win32', gateOf([on], old)).state).toBe('open');
    expect(ask('windows-emmc', 'cm5io', 'win32', gateOf([], old)).state).toBe('open');
    expect(ask('windows-emmc', 'cm5io', 'win32', gateOf([{ ...off, boards: ['cm5io'] }], old)).state).toBe('closed');
  });
  it('that is not for everybody yet stays unmentioned when it is closed', () => {
    expect(ask('other-boards', null, 'linux', gateOf([{ feature: 'other-boards', boards: 'all', on: false, reason }])).state).toBe('hidden');
  });
});

describe('a file the app cannot use', () => {
  for (const [name, raw] of ALL) it(`changes nothing: ${name}`, () => {
    for (const r of [raw, { features: raw }, { features: raw, windowsMaskrom: raw }]) expect(featureGate(r, '0.5.2')).toEqual(BUILT_IN_FEATURES);
  });
  it('counts an entry with anything unknown in it for nothing, and the ones beside it as they are', () => {
    const good = { feature: 'factory', boards: ['tspi3m'], on: false, reason };
    for (const bad of [{ ...good, feature: 'erase' }, { ...good, feature: 'constructor' }, { ...good, boards: undefined }, { ...good, boards: [] }, { ...good, boards: ['tspi99'] }, { ...good, on: 'yes' }, { ...good, platforms: ['beos'] }, { ...good, maxVersion: 'soon' }, { ...good, url: 'https://example.com' }]) {
      expect(featureRules({ features: [bad, good] }, '0.5.2'), JSON.stringify(bad)).toHaveLength(1);
    }
    // A board of a later version does not keep the entry from the boards of this one.
    expect(featureRules({ features: [{ ...good, boards: ['tspi3m', 'tspi99'] }] }, '0.5.2')[0].boards).toEqual(['tspi3m']);
  });
  it('shows a reason as one short line, and closes without one', () => {
    const of = (r: unknown) => featureRules({ features: [{ feature: 'factory', boards: 'all', on: false, reason: r }] }, '0.5.2')[0].reason;
    expect(of({ en: 'a\n\u202eb', 'zh-CN': 5 })).toEqual({ en: 'a b', 'zh-CN': 'a b' });
    expect(of({ en: 'x'.repeat(5000), 'zh-CN': '' })!.en).toHaveLength(160);
    expect(of(undefined)).toBeNull();
  });
  it('without a network: what was closed stays closed, what was opened is forgotten', () => {
    const raw = { features: { features: [{ feature: 'other-boards', boards: 'all', on: true }, { feature: 'windows-emmc', boards: ['tspi3m'], on: true }, { feature: 'factory', boards: ['tspi3m'], on: false, reason }] },
      windowsMaskrom: { open: { upgrade: ['tspi3m'] }, closed: [{ function: 'windows-emmc', board: 'tspi3m', reason }] } };
    const saved = featureGate(raw, '0.5.2', true);
    expect(ask('other-boards', null, 'linux', saved).state).toBe('hidden');
    expect(ask('upgrade', 'tspi3m', 'win32', saved).state).toBe('closed');
    expect(ask('factory', 'tspi3m', 'linux', saved).state).toBe('closed');
    // The newer file had lifted what the older one closed: that is remembered.
    expect(ask('windows-emmc', 'tspi3m', 'win32', saved).state).toBe('open');
  });
});

describe('catalog/features.json', () => {
  it('opens from 0.5.3 on, and not before, what came with it', () => {
    const { features } = JSON.parse(read('catalog/features.json')), now = gateOf(features, undefined, '0.5.3'), before = gateOf(features, undefined, '0.5.2');
    for (const [id, board] of [['windows-drive', 'tspi4m'], ['more-boards', 'rock-5b'], ['windows-drive', 'rock-5b'], ['firmware', 'rock-5b']] as Array<[FeatureId, BoardId]>) {
      expect([id, board, ask(id, board, 'linux', now).state, ask(id, board, 'linux', before).state]).toEqual([id, board, 'open', 'hidden']);
    }
    expect(ask('windows-armbian', 'tspi4m', 'linux', before).state).toBe('open');
    // Not mentioned anywhere until they are opened.
    for (const os of ['linux', 'win32']) for (const [id, board] of [['repair-update-drivers', 'tspi3m'], ['windows-emmc', 'rock-5b']] as Array<[FeatureId, BoardId]>) expect(ask(id, board, os, now).state).toBe('hidden');
  });
  it('has nothing in it that the app would not understand', () => expect(featureProblems(JSON.parse(read('catalog/features.json')))).toEqual([]));
  it('is refused with a mistake', () => {
    const good = { feature: 'factory', boards: ['tspi3m'], on: false, reason }, wrong = (e: object) => featureProblems({ features: [e] }).join();
    expect(wrong(good)).toBe('');
    expect(wrong({ ...good, feature: 'factroy' })).toMatch(/no feature "factroy"/);
    expect(wrong({ ...good, boards: ['rock4d'] })).toMatch(/does not have factory/);
    expect(wrong({ ...good, reason: { en: 'x' } })).toMatch(/reason in zh-CN/);
    expect(wrong({ ...good, minVersion: '0.6.0', maxVersion: '0.5.2' })).toMatch(/later/);
    expect(wrong({ feature: 'windows-armbian', boards: 'all', on: true })).toMatch(/tspi4m too/);
    expect(featureProblems({ features: [good, { ...good, on: true, reason: undefined }] }).join()).toMatch(/same as entry 1/);
    for (const x of [null, [], {}, { features: [], more: 1 }]) expect(featureProblems(x)).toHaveLength(1);
  });
  it('goes into the catalog, and a change to it makes the catalog anew', () => {
    expect(read('scripts/catalog.mjs')).toContain('app.featureProblems(features)');
    expect(read('scripts/catalog.mjs')).toContain("export { featureProblems } from './src/shared/features'");
    expect(read('.github/workflows/catalog.yml')).toContain('- catalog/features.json');
  });
});

describe('what the page says about a job that is off', () => {
  const words = (lang: Lang, w: World, choices: object) => {
    const c = { ...start('simple'), board: 'tspi3m' as const, task: 'windows' as const, ...choices }, f = facts(c, w);
    expect(f.off).toBe(true);
    const x = offWords(f.what!, f.board, f.may!, here(w), f), speaker = { t: translator(MESSAGES, lang), lang, msg: (m: string) => m };
    return [x.title, ...x.lines].map((l: Text) => say(l, speaker));
  };
  const closed = { open: {}, closed: [{ function: 'windows-armbian', board: 'tspi3m', reason, fixedIn: '0.6.0' }] };
  const w = (() => { const x = world('win32', 'tspi3m'); return { ...x, releases: { ...x.releases!, gate: gateOf([], closed) } }; })();
  it('names the part that is off, the reason, what can be done now, and the version', () => {
    expect(words('en', w, { withArmbian: true })).toEqual(['"Windows and Armbian together" is switched off for the JLCLab (LCKFB) TaishanPi 3M for now', 'It stops early.',
      'What you can do now: choose "Windows only". Windows alone can be installed from this computer.', 'Maskrom Studio 0.6.0 and later have it. Update the app.', 'It also works from a Linux or macOS computer.']);
    expect(words('zh-CN', w, { withArmbian: true }).slice(0, 4).join('')).toMatch(/“同时安装 Windows 和 Armbian”暂时停用.*只装 Windows.*0\.6\.0/);
    expect(words('en', w, { mode: 'advanced', withArmbian: true }).join()).toContain('turn "Also install Armbian on the eMMC" off');
  });
  it('does not send anybody to another computer where it is off as well', () => {
    const l = world('usual', 'tspi3m'), g = { ...l, releases: { ...l.releases!, gate: gateOf([{ feature: 'windows-armbian', boards: 'all', on: false, reason }]) } };
    expect(words('en', g, { withArmbian: true }).join()).not.toMatch(/Linux or macOS|Update the app/);
  });
  it('and a hidden one is not there at all', () => {
    const l = world('usual', 'tspi3m'), secret = FEATURE_IDS.filter((id) => FEATURES[id].wired !== 'app' && ask(id, 'tspi3m', 'linux').state === 'hidden');
    expect(secret).toEqual(['repair-update-drivers']);
    expect(offered({ ...start('advanced'), board: 'tspi4m' }, { ...l, ...world('usual', 'tspi4m') }).map((x) => x.task)).not.toContain('add-armbian');
  });
});

describe('a board the app does not know', () => {
  const on = gateOf([{ feature: 'other-boards', boards: 'all', on: true }]);
  const tasks = (platform: string, gate: FeatureGate, mode: 'simple' | 'advanced' = 'advanced') => OTHER_BOARDS.map((b) => { const w = world('usual', 'tspi3m'); return offered({ ...start(mode), board: b.id }, { ...w, platform, rockusb: platform === 'win32' ? { test: null } : null, releases: { ...w.releases!, gate } }).map((x) => x.task).join(' '); });
  it('has the partitions and an update.img, in Advanced mode, once the catalog says so', () => {
    expect(tasks('linux', BUILT_IN_FEATURES)).toEqual(['', '', '']);
    expect(tasks('linux', on)).toEqual(['partitions factory', 'partitions factory', 'partitions factory']);
    expect(tasks('linux', on, 'simple')).toEqual(['', '', '']);
    expect(OTHER_BOARDS.flatMap((b) => FEATURE_IDS.filter((id) => FEATURES[id].wired !== 'app' && ask(id, b.id, 'win32', on).state === 'open'))).toEqual([]);
  });
  it('is in no list of the boards the app knows, and has its words in both languages', () => {
    for (const b of OTHER_BOARDS) {
      expect(WOA_BOARDS.some((x) => x.id === b.id)).toBe(false);
      expect(woaBoard(b.id)).toBe(b);
      expect(WOA_BOARDS.some((x) => x.maskromPid === b.maskromPid && x.loader === b.loader)).toBe(true);
      for (const k of [`maskrom.${b.id}.1`, `maskrom.${b.id}.2`, `maskrom.${b.id}.note`, `s.ready.${b.id}.1`, `restore.factory.${b.id}`]) expect(MESSAGES[k]?.['zh-CN'], k).toBeTruthy();
    }
    expect(OTHER_BOARDS.map((b) => boardNames(b.name, 'zh-CN'))).toEqual(['其他 RK3576 板子', '其他 RK3588 板子', '其他 RK3566 / RK3568 板子']);
  });
  it('without an eMMC is left alone', () => {
    expect(otherStorageProblem(OTHER_BOARDS[0], 16 << 20)).toMatch(/Nothing was written/);
    expect(otherStorageProblem(OTHER_BOARDS[0], null)).toMatch(/Nothing was written/);
    expect(otherStorageProblem(OTHER_BOARDS[0], 8e9)).toBeNull();
    expect(otherStorageProblem(woaBoard('rock4d')!, 16 << 20)).toBeNull();
    for (const f of ['src/partitions/job.ts', 'src/woa/woa-worker.ts']) expect(read(f)).toContain('otherStorageProblem(board, p.capacity)');
  });
});

describe('docs/dev/features.md', () => {
  it('has the table the code makes', () => {
    const file = 'docs/dev/features.md', was = read(file), mark = /(<!-- features -->\n)[\s\S]*?(\n<!-- \/features -->)/;
    expect(was).toMatch(mark);
    const now = was.replace(mark, (_a, x: string, y: string) => x + featureTable() + y);
    if (process.env.UPDATE_DOCS === '1') writeFileSync(join(root, file), now);
    else expect(now, 'run: UPDATE_DOCS=1 npx vitest run test/features.test.ts').toBe(was);
  });
});

describe('every board is complete (docs/dev/new-board.md)', () => {
  const names = readdirSync(join(root, 'resources/boards'));
  for (const b of WOA_BOARDS) it(b.name, () => {
    expect(names).toContain(`${b.id}.png`);
    if (b.maskromEntry === 'pads') expect(names).toContain(`${b.id}-maskrom.jpg`);
    const m = maskromSteps(woaBoard(b.id)!);
    expect(m.steps.length).toBeGreaterThan(0);
    m.steps.forEach((_s, i) => expect(MESSAGES[`maskrom.${b.id}.${i + 1}`]?.['zh-CN'], `maskrom.${b.id}.${i + 1}`).toBeTruthy());
    if (m.note) expect(MESSAGES[`maskrom.${b.id}.note`]?.['zh-CN'], `maskrom.${b.id}.note`).toBeTruthy();
    for (const l of ['en', 'zh-CN'] as const) expect(MESSAGES[`s.ready.${b.id}.1`]?.[l], `s.ready.${b.id}.1`).toBeTruthy();
    expect(existsSync(join(root, `test/one-core/golden/${b.id}.json`)), 'UPDATE_GOLDEN=1 npx vitest run test/one-core').toBe(true);
    expect(FEATURE_IDS.filter((id) => ask(id, b.id, 'linux').state === 'open').length).toBeGreaterThan(3);
  });
});
