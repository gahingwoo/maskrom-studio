// Movement has one place, src/renderer/motion.ts: what a page adds later gets it without asking (moveAll watches the
// document). That it then really moves, for every choice there and back, is scripts/electron-motion-choices-e2e.mjs.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const dir = join(__dirname, '..', 'src', 'renderer');
const files = readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.tsx?$/.test(f)).map((f) => ({ f, s: readFileSync(join(dir, f), 'utf8') }));

it('nothing else starts a movement, and no page has one of its own', () => {
  for (const { f, s } of files) if (f !== 'motion.ts') {
    expect(/\.animate\(|startViewTransition|animationDuration|hasAnimations/.test(s), f).toBe(false);
    expect(/style=\{\{[^}]*(transition|animation)/.test(s), f).toBe(false);
  }
  expect(files.filter(({ s }) => /\bmoveAll\(\)/.test(s)).map((x) => x.f).sort()).toEqual(['main.tsx', 'motion.ts']);
});
it('a dialog that is there only while it is asked for goes like every other one', () => {
  for (const { f, s } of files) for (const m of s.matchAll(/<(Modal|LangModal|ConfirmWindow|ChangeWindow)\b[^>]*/g)) {
    // PatternFly takes it away when isOpen turns false; one that is not there at all any more needs <Leaving>.
    if (/isOpen=\{/.test(m[0])) continue;
    const before = s.slice(0, m.index), open = before.lastIndexOf('<Leaving>');
    expect(open > before.lastIndexOf('</Leaving>'), `${f}: ${m[0].slice(0, 60)}`).toBe(true);
  }
});
it('the style sheet has no duration of its own', () => {
  const css = readFileSync(join(dir, 'app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/(?:transition|animation)[\w-]*:([^;]+);/g)) expect(m[1].replace(/\b0s\b/g, ''), m[0]).not.toMatch(/\d(ms|s)\b|cubic-bezier|\bease/);
});
