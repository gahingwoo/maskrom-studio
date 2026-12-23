// The page's language: shared/i18n.ts with the page's messages, in a React
// context. The choice is kept in localStorage ("lang"); without one the
// system's languages decide.
import { createContext, useContext, useMemo, useState } from 'react';
import { boardNames } from '../shared/board-name';
import { pickLang, translateMessage, translator, type Lang, type T } from '../shared/i18n';
import { MESSAGE_PATTERNS, MESSAGES } from './messages';

interface I18n { lang: Lang; t: T; setLang(l: Lang): void; msg(english: string): string }

function stored(): string | null {
  try { return localStorage.getItem('lang'); } catch { return null; }
}

export function initialLang(): Lang {
  return pickLang(stored(), typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []);
}

const Ctx = createContext<I18n>({ lang: 'en', t: translator(MESSAGES, 'en'), setLang: () => {}, msg: (m) => m });

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const value = useMemo<I18n>(() => ({
    lang,
    t: withBoards(forSystem(translator(MESSAGES, lang), typeof window === 'undefined' ? '' : window.imager?.platform ?? ''), lang),
    setLang: (l) => {
      setLangState(l);
      try { localStorage.setItem('lang', l); } catch { /* no storage */ }
      document.documentElement.lang = l;
    },
    msg: (m) => boardNames(translateMessage(m, MESSAGE_PATTERNS, lang), lang),
  }), [lang]);
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The words for this system where they differ: `key@win32`, `key@darwin` or `key@linux`, else `key`. */
export const forSystem = (t: T, platform: string): T => (key, vars) => t(`${key}@${platform}` in MESSAGES ? `${key}@${platform}` : key, vars);

const withBoards = (t: T, lang: Lang): T => (key, vars) => boardNames(t(key, vars), lang);

export const useI18n = (): I18n => useContext(Ctx);
