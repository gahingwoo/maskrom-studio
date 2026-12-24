// The job model (src/job) against what the page decides today (golden/*.json,
// recorded by golden.test.ts from the page itself), for every case, and what
// must hold for any choice.
import { describe, expect, it } from 'vitest';
import { facts, hiddenChoices, job, offered, pickBoard, pickTask, pickWindows, question, say, setMode, start, type BoardRead, type Choices, type Question, type Text, type World } from '../../src/job';
import type { Row } from '../../src/job/summary';
import type { Asked } from './app';
import { taskFacts } from '../../src/ai/board-tasks';
import { MESSAGES } from '../../src/renderer/messages';
import { translator } from '../../src/shared/i18n';
import { WOA_BOARDS, woaBoard } from '../../src/woa/boards';
import { simpleTasks } from '../../src/woa/simple-mode';
import { cases, type Case } from './cases';
import { golden, goldenCases, type Answer } from './golden';
import { SPEAKER } from './speaker';
import { boardRead, DRIVES, windowsFile, world, type WorldId } from './worlds';

const words = (x: Text) => say(x, SPEAKER);
const all = cases();

const rows = (list: Row[]) => list.map(([k, v]) => [words(k), words(v)] as [string, string]);
function asked(q: Question): Asked {
  return { ...(q.ask ? { ask: words(q.ask), as: words(q.installsAs!) } : {}), title: q.title ? words(q.title) : `@${q.erases ? 'cf.erase' : 'cf.keep'}{where=${words(q.where)}}`, lost: words(q.lost), erases: q.erases, installs: words(q.installs), time: words(q.time),
    ...(q.warnings.length ? { warnings: q.warnings.map(words) } : {}), tick: words(q.tick), rows: rows(q.more), ...(q.byHand ? { more: 'acpi-by-hand' } : {}) };
}
/** The model's answers in the shape golden.test.ts records the page's. */
function answer(c: Choices, w: World): Omit<Answer, 'does'> {
  const j = job(c, w), f = j.facts, simple = c.mode === 'simple';
  const why = j.start.why;
  const minimum = (n: number | null) => DRIVES.filter((d) => d.size >= (n ?? 0)).map((d) => d.device);
  const drives: Record<string, string[]> = {
    ...(f.windowsToDrive ? { disk: minimum(f.driveMin).filter((d) => !f.hybridSd || d !== c.sdDrive) } : {}),
    ...(f.hybridSd ? { 'sd-drive': minimum(f.hybridImage?.minBytes ?? null).filter((d) => d !== c.disk) } : {}),
    ...(f.driveTask || f.task === 'stick' ? { stick: minimum(f.driveMin) } : {}),
  };
  const erased = `${j.erased.sure === 'no' ? 'info' : 'warning'}: ${words({ key: j.erased.sure === 'depends' ? 's.erase.depends.title' : j.erased.sure === 'yes' ? 's.erase.title' : 's.erase.none.title' })}: ${words(j.erased.short)}`;
  return {
    pages: j.pages.map((p) => `${p.id}${p.open ? '' : ' closed'}${p.next || p === j.pages[j.pages.length - 1] ? '' : ` stop${p.why ? `: ${words(p.why)}` : ''}`}`),
    start: { label: words(j.start.label), on: j.start.on, why: why === null ? null : words(why), ...(j.question && f.erases ? { tick: words(j.question.tick) } : {}) },
    last: j.question ? asked(j.question) : { rows: rows(j.summary.full) },
    note: simple ? erased : `${words(j.erased.note!.title)} ${words(j.erased.note!.text)}`,
    board: `${f.off ? `off: ${(j.missing[0].say as { key: string }).key}${f.closed?.reason ? ` (${f.closed.reason['zh-CN']})` : ''}` : f.fn ? 'MaskROM' : 'not needed'}${f.usbDisk ? `; USB disk${f.usbShownOffered ? ', also from its menu' : ''}` : ''}`,
    ...(Object.keys(drives).length ? { drives } : {}),
  };
}

for (const b of WOA_BOARDS) {
  describe(`${b.name}: as the page`, () => {
    const page = goldenCases(b.id);
    for (const c of all.filter((x) => x.board === b.id)) {
      it(c.name, () => {
        const { does, read, ...seen } = page[c.name];
        const model = answer(c.choices, world(c.world, b.id));
        // Advanced mode's pages do not say what is missing yet.
        if (c.choices.mode === 'advanced') model.pages = model.pages.map((p) => p.replace(/ stop: .*/, ' stop'));
        expect(model).toEqual(asPage(seen, c));
        // The window after the board was read: the job that ran says what the board answered (worlds.ts boardRead).
        if (read) {
          const w = world(c.world, b.id), sent = boardRead(jobOf(does!, c))!;
          expect(asked(question(c.choices, w, facts(c.choices, w), sent as unknown as BoardRead)!)).toEqual(read);
        }
      });
    }
  });
}
/** The job of a run as boardRead() needs it, from the run's own line. */
function jobOf(does: string[], c: Case): Record<string, unknown> {
  const line = does.find((x) => /^worker kind=(?!armbian-once|vhd|settings)/.test(x))!;
  const is = (k: string) => new RegExp(`\\b${k}\\b`).test(line), of = (k: string) => new RegExp(`\\b${k}=(\\S+?)(?=[ )]|$)`).exec(line)?.[1];
  const edits = /edits\(([^)]*)\)/.exec(line)?.[1];
  const f = facts(c.choices, world(c.world, c.board));
  return { kind: of('kind'), boardId: c.board, targetId: of('targetId'), label: of('label') ?? (line.includes('label=The Armbian image') ? 'The Armbian image' : undefined), keepSettings: is('keepSettings'), orFresh: is('orFresh'),
    ...(is('fresh') ? { fresh: {} } : {}), ...(edits !== undefined && line.includes('boot(') ? { boot: { edits: Object.fromEntries(edits.split(' ').map((x) => x.split('='))) } } : {}),
    ...(line.includes('armbian(') ? { armbian: { partitionBytes: f.armbianBytes, label: f.hybridImage!.file } } : {}), changes: is('changes'), setup: f.layout ? { layout: {} } : {}, ...(is('settings') ? { settings: {} } : {}) };
}
/** Where the model answers otherwise than the page on purpose: what is wrong with the page is in docs/dev/one-core.md. */
function asPage(seen: Omit<Answer, 'does'>, c: Case): Omit<Answer, 'does'> {
  const { mode, task } = c.choices;
  const out = { ...seen, start: { ...seen.start } };
  // Simple mode keeps Start off without a word while the box is not ticked, or while the board is still to be chosen.
  if (mode === 'simple' && !out.start.on && out.start.why === null) out.start.why = '@review.tick';
  // Advanced mode's last page looks for the edition, not for whether the image fits.
  if (mode === 'advanced' && task === 'windows' && c.name.includes('image too big')) out.pages = out.pages.map((p) => (p === 'review' ? 'review closed' : p));
  return out;
}

describe('the tasks', () => {
  for (const [name, tasks] of Object.entries(golden<string[]>('tasks'))) {
    it(name, () => {
      const [, b, mode, w] = /^(\w+) (\w+) \[(.+)\]$/.exec(name)!;
      const list = offered({ ...start(mode as Choices['mode']), board: b as Choices['board'], via: w === 'here' ? 'here' : 'maskrom' }, world(w as WorldId, b as Choices['board']));
      expect(list.map((x) => x.task + (x.on ? '' : ' off')).sort()).toEqual([...tasks].sort());
    });
  }
});

/** What a run got from the network, from its requests; what a drive job gets, the main process does itself. */
function got(does: string[], c: Choices): string[] {
  const out: string[] = [];
  for (const line of does) {
    const [what] = line.split(' '), has = (x: RegExp, id: string) => { if (x.test(line)) out.push(id); };
    if (what === 'prepareFirmware' || /^writeBoard kind=(firmware|spinor)/.test(line)) out.push('firmware');
    if (what === 'prepareWinpe' || what === 'writeWinpeStick') out.push('winpe');
    if (what === 'prepareArmbian') out.push('armbian');
    if (what === 'writeDrive') { has(/kind=armbian/, 'armbian'); has(/kind=uefi-sd/, 'card-firmware'); }
    if (what === 'prepareExtras' || what === 'hostBuild' || /^writeBoard kind=stage/.test(line)) {
      if (what !== 'prepareExtras') out.push('winpe', 'drivers');
      has(/ boardId=.* build=/, 'drivers'); has(/\bssh\b/, 'openssh'); has(/\bchrome\b/, 'chrome'); has(/\brkTools\b/, 'tools'); has(/\bcharsiu(Desktop)?\b/, 'charsiu'); has(/\behci\(/, 'ehci');
    }
    if (/^worker kind=upgrade/.test(line) && c.upgradeFrom === 'release') out.push('firmware');
  }
  return [...new Set(out)].sort();
}

describe('for every case', () => {
  const each = (check: (c: Case, j: ReturnType<typeof job>, page: Answer) => void) => {
    for (const b of WOA_BOARDS) { const page = goldenCases(b.id); for (const c of all.filter((x) => x.board === b.id)) check(c, job(c.choices, world(c.world, b.id)), page[c.name]); }
  };
  it('names the downloads the run makes', () => {
    each((c, j, page) => { if (page.does) expect(j.downloads.map((d) => d.id).sort(), c.name).toEqual(got(page.does, c.choices)); });
  });
  it('has a page for whatever is missing, so nobody is sent to a step that is not there', () => {
    each((c, j) => { for (const x of j.missing) expect(j.pages.some((p) => p.steps.includes(x.step)), `${c.name}: ${x.id}`).toBe(true); });
  });
  it('gives a reason whenever Start is off, and none when it is on', () => {
    each((c, j) => { expect(j.start.why === null, c.name).toBe(j.start.on); });
  });
  it('has every text in both languages', () => {
    const unknown = new Set<string>();
    const look = (x: Text | undefined): void => {
      if (x === undefined) return;
      if (Array.isArray(x)) { x.forEach(look); return; }
      if (typeof x !== 'object' || !('key' in x)) return;
      if (!MESSAGES[x.key] && x.or === undefined) unknown.add(x.key);
      Object.values(x.vars ?? {}).forEach(look);
    };
    each((_c, j) => { [...j.missing.map((x) => x.say), ...[...j.summary.short, ...j.summary.full].flat(), j.start.label, j.erased.short, j.erased.note?.text ?? '', j.erased.note?.title ?? '',
      ...(j.question ? [j.question.where, j.question.lost, j.question.installs, j.question.time, j.question.tick, ...j.question.warnings] : [])].forEach(look); });
    expect([...unknown]).toEqual([]);
    const c = all.find((x) => x.name === 'simple windows and Armbian, emmc')!, j = job(c.choices, world('usual', c.board));
    const inWords = (lang: 'en' | 'zh-CN') => j.summary.short.map((r) => say(r[1], { t: translator(MESSAGES, lang), lang, msg: (x) => x })).join('\n');
    expect(inWords('en')).toContain('Everything on the board\'s built-in storage except the boot firmware');
    expect(inWords('zh-CN')).toContain('板载存储中除启动固件以外的全部内容');
  });
});

describe('what a choice changes', () => {
  const at = (id: string) => world('usual', id as Choices['board']);
  const on = (id: 'tspi3m' | 'cm5io' | 'rock4d' | 'tspi1m' | 'tspi4m', mode: Choices['mode'] = 'simple') => pickBoard(start(mode), at(id), id);

  it('drops a Windows file that was checked for another chip, in both modes', () => {
    for (const mode of ['simple', 'advanced'] as const) {
      const c = pickWindows(pickTask(on('tspi4m', mode), 'windows'), windowsFile('RK3588', [26100]));
      expect(job(c, at('tspi4m')).facts.edition?.build).toBe(26100);
      expect(pickBoard(c, at('tspi3m'), 'tspi3m')).toMatchObject({ windows: null, edition: null, task: 'windows' });
      const same = pickWindows(pickTask(on('tspi3m', mode), 'windows'), windowsFile('RK3576', [22631]));
      expect(pickBoard(same, at('cm5io'), 'cm5io').windows).not.toBeNull();
    }
  });
  it('asks anew for every drive that is erased, and never keeps a task the board does not have', () => {
    const c = { ...pickTask(on('rock4d'), 'windows'), disk: '/dev/sdx', sdDrive: '/dev/sdy', drive: '/dev/sdz', understood: true };
    expect(c.dest).toBe('board-nvme');
    expect(pickBoard(c, at('cm5io'), 'cm5io')).toMatchObject({ dest: 'emmc', disk: null, sdDrive: null, drive: null, understood: false });
    expect(pickBoard(pickTask(on('cm5io'), 'factory'), at('rock4d'), 'rock4d').task).toBeNull();
    for (const b of WOA_BOARDS) for (const mode of ['simple', 'advanced'] as const) expect(b.windowsTargets, b.id).toContain(on(b.id, mode).dest);
  });
  it('keeps every choice when more or less is shown, and names what Simple mode does not show', () => {
    const w = at('tspi3m');
    const c: Choices = { ...pickTask(on('tspi3m', 'advanced'), 'windows'), sshKey: 'nonsense', layout: 'custom', winGb: '40', freshFirmware: false, trim: { ...start('simple').trim, removeStore: true } };
    const simple = setMode(c, 'simple');
    expect({ ...simple, mode: 'advanced' }).toEqual(c);
    expect(hiddenChoices(simple, w)).toEqual([{ id: 'ssh-key', step: 'options' }, { id: 'layout', step: 'options' }, { id: 'trim', step: 'options' }, { id: 'fresh-firmware', step: 'options' }]);
    expect(hiddenChoices({ ...pickTask(on('tspi3m', 'advanced'), 'upgrade'), settings: { OsPickerTimeout: 9 }, keepSettings: false }, w).map((x) => x.id)).toEqual(['keep-settings', 'settings']);
    for (const b of WOA_BOARDS) for (const task of simpleTasks(b)) expect(hiddenChoices(pickTask(on(b.id), task), at(b.id)), `${b.id} ${task}`).toEqual([]);
  });
});

describe('an assistant and the command line', () => {
  it('are told the same place, needs and MaskROM function as the page has', () => {
    for (const b of WOA_BOARDS) for (const task of simpleTasks(b)) {
      const f = job(pickTask(pickBoard(start('simple'), world('usual', b.id), b.id), task), world('usual', b.id)).facts;
      const t = taskFacts(woaBoard(b.id)!, task)!;
      expect(t.fn, `${b.id} ${task}`).toBe(f.fn);
      expect(t.storage === 'drive', `${b.id} ${task}`).toBe(f.windowsToDrive || f.driveTask);
    }
  });
});
