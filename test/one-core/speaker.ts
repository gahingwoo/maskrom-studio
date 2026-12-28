import type { OffWords } from '../../src/job';
import { MESSAGES } from '../../src/renderer/messages';

/** Keys instead of words: "@key" with its values, in the order of their names. A key the page does not have stays as it is. */
export const SPEAKER = {
  lang: 'zh-CN' as const,
  t: (key: string, vars?: Record<string, string | number>) => {
    if (!MESSAGES[key]) return key;
    const v = Object.keys(vars ?? {}).sort().map((k) => `${k}=${vars![k]}`).join(', ');
    return `@${key}${v ? `{${v}}` : ''}`;
  },
  msg: (x: string) => (x.startsWith('@') ? x : `"${x}"`),
};

/** How a job that is off stands in the recorded answers: the words' name, and the catalog's reason in Chinese. */
export function offAnswer(x: OffWords): string {
  const reason = x.lines.find((l): l is { name: { en: string; zh: string } } => typeof l === 'object' && !Array.isArray(l) && 'name' in l)?.name.zh;
  return `off: ${x.title.key}${reason ? ` (${reason})` : ''}`;
}
