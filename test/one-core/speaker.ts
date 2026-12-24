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
