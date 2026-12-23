// What the job model says, before it is put into a language: message keys
// with their values, so the model needs neither React nor a dictionary, and
// the page, the assistant and a test can all read the same answer.

import type { Lang, T } from '../shared/i18n';

export interface Msg {
  key: string;
  vars?: Record<string, Text>;
  /** The English text where it comes from a board list and the dictionary has the other languages only. */
  en?: string;
  /** Said instead when the dictionary does not have the key. */
  or?: Text;
  /** Chinese only: a space between Han characters and Latin letters or digits that the values bring in. */
  spaced?: boolean;
}
/** An English sentence from code shared with the board or the main process (i18n.ts translateMessage). */
export interface Said { said: string }
/** A name the firmware's own settings list has in both languages. */
export interface Named { name: { en: string; zh: string | null } }
export type Text = string | number | Msg | Said | Named | Text[];

export interface Speaker { t: T; lang: Lang; msg(english: string): string }

export const m = (key: string, vars?: Record<string, Text>): Msg => (vars ? { key, vars } : { key });

export function join(items: Text[], between: Text): Text {
  return items.flatMap((x, i) => (i ? [between, x] : [x]));
}

const spaced = (z: string) => z.replace(/([\u4e00-\u9fff])([A-Za-z0-9])/g, '$1 $2').replace(/([A-Za-z0-9])([\u4e00-\u9fff])/g, '$1 $2');

export function say(x: Text, s: Speaker): string {
  if (typeof x === 'string') return x;
  if (typeof x === 'number') return String(x);
  if (Array.isArray(x)) return x.map((y) => say(y, s)).join('');
  if ('said' in x) return s.msg(x.said);
  if ('name' in x) return s.lang === 'zh-CN' && x.name.zh ? x.name.zh : x.name.en;
  if (x.en !== undefined && s.lang === 'en') return x.en;
  const out = s.t(x.key, x.vars && Object.fromEntries(Object.entries(x.vars).map(([k, v]) => [k, typeof v === 'number' ? v : say(v, s)])));
  if (x.or !== undefined && (out === x.key || !out)) return say(x.or, s);
  return (x.spaced && s.lang !== 'en' ? spaced(out) : out) || x.en || '';
}
