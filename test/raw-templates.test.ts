// In String.raw a backslash before ${ keeps the value out: the script then has the text "${NAME}", which is an empty
// variable to PowerShell (0.5.3: the task "-File C:\Windows\Setup\Scripts\ -Phase Watch").
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx|mjs)$/.test(e.name) ? [join(dir, e.name)] : []));

/** The String.raw templates of a text, each up to its closing backtick. */
export function rawTemplates(text: string): string[] {
  return [...text.matchAll(/String\.raw`/g)].map((m) => {
    const from = m.index + m[0].length;
    for (let i = from, depth = 0; i < text.length; i++) {
      if (text[i] === '\\') i++;
      else if (text[i] === '$' && text[i + 1] === '{') { depth++; i++; } else if (text[i] === '}' && depth) depth--;
      else if (text[i] === '`' && !depth) return text.slice(from, i);
    }
    return text.slice(from);
  });
}

describe('String.raw', () => {
  it('finds what it looks for', () => expect(rawTemplates('x = String.raw`a\\${B} ${c}`;')[0]).toMatch(/\\\$\{/));
  it('has no backslash before a value, in any file', () => {
    const root = join(__dirname, '..');
    const wrong = [...files(join(root, 'src')), ...files(join(root, 'scripts'))].flatMap((f) => rawTemplates(readFileSync(f, 'utf8')).flatMap((t) => [...t.matchAll(/\\\$\{[^}]*\}/g)].map((m) => `${f}: ${m[0]}`)));
    expect(wrong).toEqual([]);
  });
});
