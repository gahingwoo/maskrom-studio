// A small translation helper, written to be shared between Maskrom Studio
// and Roxora Imager (neither had one): no dependencies, no React.
//
// A dictionary maps a key to its text in each language, side by side, so a
// missing translation shows in review and in test/i18n.test.ts. Text may
// hold {name} placeholders. The language follows the system (the browser's
// navigator.languages, which Electron fills from the OS) unless the user
// chose one, which the page keeps in localStorage.

export type Lang = 'en' | 'zh-CN';
export const LANGS: Lang[] = ['en', 'zh-CN'];
export const LANG_NAMES: Record<Lang, string> = { en: 'English', 'zh-CN': '简体中文' };

export type Dict = Record<string, Record<Lang, string>>;

/** The language to use: the stored choice if valid, else the first system language we have. */
export function pickLang(stored: string | null | undefined, system: readonly string[]): Lang {
  if (stored && (LANGS as string[]).includes(stored)) return stored as Lang;
  for (const l of system) {
    const low = l.toLowerCase();
    if (low.startsWith('zh')) return low.includes('tw') || low.includes('hk') || low.includes('hant') ? 'en' : 'zh-CN';
    if (low.startsWith('en')) return 'en';
  }
  return 'en';
}

export function format(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

const HAN = '\u4e00-\u9fff', FULL = '\u3001-\u3011\uff01-\uff1f\u201d';
const NO_SPACE_AFTER = new RegExp(`[${FULL}]$`);
/** What stands between two sentences: nothing after Chinese punctuation, which has its own room, else a space. */
export const between = (before: string): '' | ' ' => (NO_SPACE_AFTER.test(before) ? '' : ' ');
/** Two sentences after one another; either may be empty. For reduce() too. */
export const sentences = (a: string, b: string): string => (a && b ? a + between(a) + b : a || b);

/** The Chinese texts have a space around a value for Latin names; a value that is Chinese itself needs none. */
const OPEN = new RegExp(`([${HAN}${FULL}]) \\{(\\w+)\\}`, 'g'), CLOSE = new RegExp(`\\{(\\w+)\\} (?=[${HAN}${FULL}])`, 'g');
const STARTS = new RegExp(`^[${HAN}\u3001-\u3011\uff01-\uff1f\u201c]`), ENDS = new RegExp(`[${HAN}${FULL}]$`);
export function formatChinese(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return format(text
    .replace(OPEN, (all, c: string, k: string) => (k in vars && STARTS.test(String(vars[k])) ? `${c}{${k}}` : all))
    .replace(CLOSE, (all, k: string) => (k in vars && ENDS.test(String(vars[k])) ? `{${k}}` : all)), vars);
}

export type T = (key: string, vars?: Record<string, string | number>) => string;

export function translator(dict: Dict, lang: Lang): T {
  return (key, vars) => {
    const e = dict[key];
    if (!e) return format(key, vars);
    return lang === 'zh-CN' && e[lang] ? formatChinese(e[lang], vars) : format(e[lang] || e.en, vars);
  };
}

/**
 * Messages that come from code shared with the command line or the board
 * (English sentences), shown in the page's language where a pattern knows
 * them; anything unknown stays as it came.
 */
export function translateMessage(msg: string, patterns: Array<[RegExp, Record<Lang, string>]>, lang: Lang): string {
  if (lang === 'en') return msg;
  for (const [re, out] of patterns) {
    const m = re.exec(msg);
    if (m) return out[lang].replace(/\$(\d)/g, (_x, n: string) => m[Number(n)] ?? '');
  }
  return msg;
}
