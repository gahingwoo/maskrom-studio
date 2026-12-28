// The answers of the app as text for a person: tables, lists and one line of
// progress. Pure: data in, text out, so that the tests compare whole outputs.
// Text from outside is cleaned once more here, for a terminal obeys control
// characters.
import type { Lang } from '../shared/i18n';
import { cleanText } from './protocol';
import { COMMANDS, GLOBAL, OPTIONS, pick, stateWord, word, type Command, type Word } from './cli-text';

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj => (x && typeof x === 'object' ? x as Obj : {});
export const list = (x: unknown): Obj[] => (Array.isArray(x) ? x.map(obj) : []);
/** A text or a marked one ({ untrusted_text }), on one line. */
export const say = (x: unknown): string => {
  const s = typeof x === 'string' ? x : typeof x === 'number' ? String(x) : obj(x).untrusted_text;
  return typeof s === 'string' ? cleanText(s, 4000).replace(/\s*\n\s*/g, ' ').trim() : '';
};

/** A line of a log: as it was, with its indentation. */
const logLine = (x: unknown): string => cleanText(String(obj(x).untrusted_text ?? ''), 4000).replace(/\n/g, ' ').trimEnd();

export interface Look { lang: Lang; color: boolean }
const paint = (l: Look, code: number, s: string) => (l.color && s ? `\u001b[${code}m${s}\u001b[0m` : s);
export const bold = (l: Look, s: string): string => paint(l, 1, s);
export const red = (l: Look, s: string): string => paint(l, 31, s);
export const green = (l: Look, s: string): string => paint(l, 32, s);

/** Columns a character takes on a terminal: Chinese, Japanese, Korean and full-width ones take two. */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
export const width = (s: string): number => [...s].reduce((n, c) => n + (/\p{M}/u.test(c) ? 0 : WIDE.test(c) ? 2 : 1), 0);
const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - width(s)));
/** Cut to so many columns, for the one line that is written over. */
export function fit(s: string, columns: number): string {
  if (width(s) <= columns) return s;
  let out = '';
  for (const c of s) { if (width(out + c) > columns - 3) break; out += c; }
  return `${out}...`;
}

export function table(l: Look, head: string[], rows: string[][]): string {
  const w = head.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i] ?? ''))));
  const line = (r: string[]) => r.map((c, i) => (i === r.length - 1 ? c : pad(c, w[i]))).join('  ').trimEnd();
  return `${[bold(l, line(head)), ...rows.map(line)].join('\n')}\n`;
}
/** Name and value, one a line; empty ones are left out. */
export function pairs(rows: Array<[string, string]>): string {
  const some = rows.filter(([, v]) => v);
  const w = Math.max(0, ...some.map(([k]) => width(k)));
  return some.map(([k, v]) => `${pad(k, w)}  ${v}\n`).join('');
}
const section = (l: Look, title: string, body: string) => `${bold(l, title)}\n${body}`;
const sections = (...x: string[]) => x.filter(Boolean).join('\n');

function usbBoard(c: Obj, lang: Lang): string {
  const could = Array.isArray(c.could_be) ? c.could_be.map(say).join(lang === 'zh-CN' ? '、' : ', ') : '';
  const what = [say(c.chip), could ? `(${could})` : ''].filter(Boolean).join(' ');
  return `${what ? `${what}: ` : ''}${stateWord(c.state, lang)}`;
}

type View = (d: Obj, l: Look) => string;
const w = (k: Word, l: Look, vars?: Record<string, string | number>) => word(k, l.lang, vars);
const yesNo = (x: unknown, l: Look) => (x === true ? w('yes', l) : x === false ? w('no', l) : w('unknown', l));

const drives: View = (d, l) => {
  const all = list(d.drives);
  return all.length ? table(l, ['ID', w('name', l), w('size', l), w('kind', l)], all.map((x) => [say(x.id), say(x.name) + (Array.isArray(x.drive_letters) ? ` (${x.drive_letters.map(say).join(' ')})` : ''), say(x.size), w(x.kind === 'sd_card' ? 'card' : 'usbDrive', l)])) : `${w('none', l)}\n`;
};
const ports: View = (d, l) => {
  const all = list(d.ports), log = obj(d.log);
  return (all.length ? table(l, ['ID', w('name', l)], all.map((x) => [say(x.id), say(x.name)])) : `${w('none', l)}\n`)
    + `\n${pairs([[w('bootLog', l), stateWord(log.state, l.lang) + (log.port ? ` (${say(log.port)}, ${say(log.speed)})` : '')]])}`;
};
const addresses = (x: unknown): string => list(x).map((a) => `${a.recommended ? '*' : ' '} ${say(a.name)}  ${say(a.address)}\n`).join('');

export const VIEWS: Record<string, View> = {
  status: (d, l) => pairs([
    [w('app', l), say(d.app)], [w('computer', l), say(d.computer)], [w('space', l), d.free_space_gb === undefined ? '' : `${say(d.free_space_gb)} GB`],
    [w('internet', l), d.internet === undefined ? '' : yesNo(d.internet, l)], [w('mode', l), d.simple_mode === undefined ? '' : w(d.simple_mode ? 'simple' : 'advanced', l)],
    [w('onUsb', l), d.connected ? usbBoard(obj(d.connected), l.lang) : ''], [w('chosen', l), say(d.board_on_the_page)], [w('activity', l), stateWord(d.activity ?? d.state, l.lang)]]),
  boards: (d, l) => table(l, [w('board', l), w('name', l), w('chip', l), w('tasks', l)], list(d.boards).map((b) => [say(b.id), say(b.name), say(b.chip), list(b.tasks).map((x) => say(x.id)).join(' ')])),
  board: (d, l) => list(d.boards).map((b) => sections(pairs([[w('board', l), say(b.name)], [w('chip', l), say(b.chip)]]),
    table(l, [w('task', l), w('what', l), w('here', l), w('erases', l)], list(b.tasks).map((x) => [say(x.id), say(x.name), yesNo(x.open_on_this_computer, l), say(x.erases)])),
    list(b.tasks).filter((x) => x.why_not).map((x) => `${say(x.id)}: ${say(x.why_not)}\n`).join(''))).join('\n'),
  connect: (d, l) => sections(section(l, say(d.board), (Array.isArray(d.steps) ? d.steps : []).map((s, i) => `${i + 1}. ${say(s)}\n`).join('')), pairs([[w('cable', l), say(d.cable)], [w('driver', l), say(d.driver)], [w('worked', l), say(d.when_it_worked)]])),
  drives, ports,
  devices: (d, l) => sections(pairs([[w('onUsb', l), usbBoard(obj(d.board), l.lang)]]), section(l, w('drives', l), drives(d, l)), section(l, w('ports', l), ports(d, l))),
  images: (d, l) => {
    const item = (x: unknown) => { const i = obj(x); return i.version ? [say(i.project), say(i.version), say(i.size) && `(${say(i.size)})`].filter(Boolean).join(' ') : ''; };
    const linux = list(d.armbian);
    return sections(pairs([[w('firmware', l), item(d.firmware)], [w('windowsTools', l), item(d.windows_tools)]]),
      addresses(obj(d.windows_file).addresses) && section(l, w('windowsFile', l), `${addresses(obj(d.windows_file).addresses)}${w('windowsHow', l)}\n`),
      linux.length ? section(l, 'Armbian', `${table(l, ['ID', w('desktop', l), w('kernel', l), w('size', l)], linux.map((x) => [`${say(x.id)}${x.recommended ? ' *' : ''}`, say(x.desktop) || w('none', l), say(x.kernel), say(x.download)]))}${w('recommended', l)}\n`) : '');
  },
  plan: (d, l) => {
    const s = obj(d.storage), room = obj(d.disk_space), blocked = obj(d.blocked);
    const need: Record<string, Word> = { windows_file: 'needWindows', factory_file: 'needFactory', drive: 'needDrive' };
    return sections(
      pairs([[w('board', l), say(d.board)], [w('task', l), say(d.task)], [w('erases', l), say(d.erases)],
        [w('storage', l), d.storage ? [say(s.name) || stateWord(s.kind, l.lang), say(s.size) && `(${say(s.size)})`].filter(Boolean).join(' ') : ''],
        [w('disk', l), room.needed ? `${say(room.needed)}${room.free ? ` (${w('freeNow', l, { x: say(room.free) })})` : ''}` : ''],
        [w('onUsb', l), d.connected ? usbBoard(obj(d.connected), l.lang) : '']]),
      pairs(list(d.details).map((x) => [say(x.what), say(x.value)])),
      list(d.missing).length ? section(l, w('missing', l), list(d.missing).map((m) => `- ${need[String(m.what)] ? w(need[String(m.what)], l) : say(m.what)}\n${addresses(m.addresses)}`).join('')) : '',
      d.blocked ? section(l, w('blocked', l), `${say(blocked.message)}\n${addresses(blocked.addresses)}`) : '',
      d.state === 'waiting_for_person' ? `${w('answerNow', l)}\n` : '');
  },
  progress: (d, l) => `${live(d, l).text || stateWord(d.state, l.lang)}\n`,
  end: (d, l) => sections(`${green(l, w('done', l))}: ${say(d.message)}\n${d.checked ? `${say(d.checked)}\n` : ''}`, (Array.isArray(d.next) ? d.next : []).map((x) => `- ${say(x)}\n`).join('')),
  log: (d, l) => (d.left_out ? `[${w('leftOut', l, { x: say(d.left_out) })}]\n` : '') + (list(d.lines).map((x) => `${logLine(x)}\n`).join('') || `${w('emptyLog', l)}\n`),
  serial: (d) => list(d.lines).map((x) => `${logLine(x)}\n`).join(''),
  doctor: (d, l) => pairs([[w('running_', l), yesNo(d.app_running, l)], [w('reached', l), yesNo(d.connected, l)], [w('allowed', l), yesNo(d.allowed, l)], [w('appVersion', l), say(d.app_version) || w('unknown', l)], [w('cliVersion', l), say(d.command_line_version)], [w('screen', l), d.display === undefined ? '' : yesNo(d.display, l)]]),
};

/** What get_progress says, in one line; `step` tells one thing from the next, `moves` whether it changes by itself. */
export function live(d: Obj, l: Look): { text: string; step: string; moves: boolean } {
  const still = (text: string) => ({ text, step: text, moves: false });
  switch (d.state) {
    case 'waiting_for_person_to_allow': return still(w('allowNow', l));
    case 'waiting_for_person': return still(d.change_to ? [w('answerNow', l), say(d.person_must)].filter(Boolean).join(' ') : w('startNow', l));
    case 'waiting_for_choice': return still([say(d.person_must) || w('chooseNow', l), d.page ? `(${say(d.page)}${d.button ? `, ${say(d.button)}` : ''})` : ''].filter(Boolean).join(' '));
    case 'downloading': return { text: `${w('downloading', l)}${typeof d.percent === 'number' ? ` ${Math.floor(d.percent)}%` : ''}`, step: 'downloading', moves: true };
    case 'preparing': case 'running': {
      const all = list(d.stages);
      const at = all.find((s) => s.percent !== 100) ?? all.at(-1);
      const title = w(d.state, l);
      if (d.person_must) return still(say(d.person_must));
      if (!at) return { text: title, step: title, moves: true };
      const step = `${title}: ${say(at.step)}`;
      return { text: `${step}${typeof at.percent === 'number' ? ` ${Math.floor(at.percent)}%` : ''}${at.time_left ? `, ${w('left', l, { x: say(at.time_left) })}` : ''}`, step, moves: true };
    }
    default: return still(stateWord(d.state, l.lang));
  }
}

const optionLine = (k: string) => `--${k}${OPTIONS[k].value ? ` ${OPTIONS[k].value}` : ''}`;
const usageOf = (c: Command) => ['maskrom-studio', c.name, ...c.args, ...c.options.map((k) => `[${optionLine(k)}]`)].join(' ');
export function overview(l: Look): string {
  const shown = COMMANDS.filter((c) => !c.hidden);
  return sections(`${w('usageLine', l)}\n${w('intro', l)}\n`,
    section(l, w('commands', l), pairs(shown.map((c) => [`  ${[c.name, ...c.args].join(' ')}`, pick(c.what, l.lang)]))),
    section(l, w('options', l), pairs(GLOBAL.map((k) => [`  ${optionLine(k)}`, pick(OPTIONS[k].what, l.lang)]))), `${w('outro', l)}\n`);
}
export function helpFor(c: Command, l: Look): string {
  return sections(`${usageOf(c)}\n${pick(c.what, l.lang)}\n${c.more ? `${pick(c.more, l.lang)}\n` : ''}`,
    section(l, w('options', l), pairs([...c.options, ...GLOBAL].map((k) => [`  ${optionLine(k)}`, pick(OPTIONS[k].what, l.lang)]))),
    section(l, w('examples', l), c.examples.map((x) => `  ${x}\n`).join('')));
}
