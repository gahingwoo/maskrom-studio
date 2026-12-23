//   node test/ai-control/run.mjs [mock|app] [scenario ...]
// Prints PASS, FAIL and SKIP lines with the id of each check; ends with 1 when
// one failed. AI_CONTROL_REPORT: a file for the result as JSON.
import { writeFileSync } from 'node:fs';

// Said before binding.mjs is loaded: binding.json is about the app only.
if (process.argv[1]?.endsWith('run.mjs') && process.argv[2] === 'app') process.env.AI_CONTROL_TARGET = 'app';
const { scenarios } = await import('./checks.mjs');

export async function run(target, names = Object.keys(scenarios), quiet = false) {
  const results = [];
  const say = (kind, id, what, more) => { results.push({ kind, id, what, more }); if (!quiet) console.log(`${kind} ${id}: ${what}${kind === 'FAIL' && more !== undefined ? `\n     ${JSON.stringify(more)?.slice(0, 1200)}` : ''}`); };
  for (const n of names) {
    if (!scenarios[n]) throw new Error(`no scenario ${n}; there are ${Object.keys(scenarios).join(', ')}`);
    if (!quiet) console.log(`-- ${n}`);
    try { await scenarios[n](target, { check: (id, ok, what, more) => say(ok ? 'PASS' : 'FAIL', id, what, more), skip: (id, why) => say('SKIP', id, why), note: () => {} }); } catch (e) { say('FAIL', `${n}!`, `the scenario broke off: ${e.message}`, e.stack?.split('\n').slice(1, 4)); }
  }
  return results;
}
if (process.argv[1]?.endsWith('run.mjs')) {
  const [which = 'mock', ...names] = process.argv.slice(2);
  const target = which === 'mock' ? (await import('./mock-driver.mjs')).mock(process.env.MOCK_FAULT) : await (await import('./app-driver.mjs')).app();
  const r = await run(target, names.length ? names : undefined);
  const n = (k) => r.filter((x) => x.kind === k).length;
  console.log(`${n('PASS')} passed, ${n('FAIL')} failed, ${n('SKIP')} not looked at (${which})`);
  if (process.env.AI_CONTROL_REPORT) writeFileSync(process.env.AI_CONTROL_REPORT, JSON.stringify(r, null, 2));
  process.exit(n('FAIL') ? 1 : 0);
}
