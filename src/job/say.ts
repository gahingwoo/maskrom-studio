// What the job model says, before it is put into a language: message keys
// with their values, so the model needs neither React nor a dictionary, and
// the page, the assistant and a test can all read the same answer.

import { boardNames } from '../shared/board-name';
import { between, type Lang, type T } from '../shared/i18n';

export interface Msg {
  key: string;
  vars?: Record<string, Text>;
  /** The English text where it comes from a board list and the dictionary has the other languages only. */
  en?: string;
  /** Said instead when the dictionary does not have the key. */
  or?: Text;
}
/** An English sentence from code shared with the board or the main process (i18n.ts translateMessage). */
export interface Said { said: string }
/** A name the firmware's own settings list has in both languages. */
export interface Named { name: { en: string; zh: string | null } }
/** A Windows version beside an edition's name, which says "Windows 11" already. */
export interface Brief { brief: Text }
/** Chinese only: a space between Han characters and Latin letters or digits that values bring in. */
export interface Spaced { spaced: Text }
/** A board, by the name its buyers know (shared/board-name.ts). */
export interface OfBoard { board: string }
export type Text = string | number | Msg | Said | Named | Brief | Spaced | OfBoard | Text[];

export interface Speaker { t: T; lang: Lang; msg(english: string): string }

export const m = (key: string, vars?: Record<string, Text>): Msg => (vars ? { key, vars } : { key });

/** Only in English: "the eMMC", but nothing before it in Chinese. */
export const the = (x: Text): Text => [{ name: { en: 'the ', zh: '' } }, x];

export function join(items: Text[], between: Text): Text {
  return items.flatMap((x, i) => (i ? [between, x] : [x]));
}

const spaced = (z: string) => z.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2').replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2');

export function say(x: Text, s: Speaker): string {
  if (typeof x === 'string') return x;
  if (typeof x === 'number') return String(x);
  // A space between two sentences: Chinese punctuation has its own.
  if (Array.isArray(x)) return x.reduce<string>((a, y) => a + (y === ' ' ? between(a) : say(y, s)), '');
  if ('said' in x) return s.msg(x.said);
  if ('name' in x) return s.lang === 'zh-CN' && x.name.zh !== null ? x.name.zh : x.name.en;
  if ('board' in x) return boardNames(x.board, s.lang);
  if ('brief' in x) return say(x.brief, s).replace(/^Windows 1[01] /, '');
  if ('spaced' in x) return s.lang === 'en' ? say(x.spaced, s) : spaced(say(x.spaced, s));
  if (x.en !== undefined && s.lang === 'en') return x.en;
  const out = s.t(x.key, x.vars && Object.fromEntries(Object.entries(x.vars).map(([k, v]) => [k, typeof v === 'number' ? v : say(v, s)])));
  if (x.or !== undefined && (out === x.key || !out)) return say(x.or, s);
  return out || x.en || '';
}

/** "a, b or c". */
export function either(items: Text[]): Text {
  if (items.length < 2) return items;
  const list = [join(items.slice(0, -1), { name: { en: ', ', zh: '\u3001' } }), { name: { en: ' or ', zh: '\u6216' } }, items[items.length - 1]];
  return { spaced: list };
}
