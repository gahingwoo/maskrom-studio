// The TaishanPi boards in Chinese: 泰山派 is what their buyers know and what is printed on them.
import type { Lang } from './i18n';

/** In Chinese "TaishanPi 3M" becomes "泰山派 3M (TaishanPi 3M)" where a text names it first, then "泰山派 3M". Said twice, it changes nothing. */
export function boardNames(text: string, lang: Lang): string {
  if (lang !== 'zh-CN') return text;
  if (text.includes('Other RK')) return boardNames(text.replace(/Other (RK\d+)(?: or (RK\d+))? board/g, (_a, x: string, y?: string) => `其他 ${x}${y ? ` / ${y}` : ''} 板子`), lang);
  if (!text.includes('TaishanPi ')) return text;
  const named = new Set<string>();
  return text.replace(/泰山派 (\d[A-Z]) \(TaishanPi \1\)|TaishanPi (\d[A-Z])/g, (_all, a?: string, b?: string) => {
    const model = (a ?? b)!;
    if (named.has(model)) return `泰山派 ${model}`;
    named.add(model);
    return `泰山派 ${model} (TaishanPi ${model})`;
    // Chinese before the Chinese name: the space was for the Latin one.
  }).replace(/([\u4e00-\u9fff\u3001-\u3011\uff01-\uff1f]) (?=泰山派 \d)/g, '$1');
}
