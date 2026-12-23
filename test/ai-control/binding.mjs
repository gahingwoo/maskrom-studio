// The rules do not name the tools. This finds which tool plays which part by
// its name, and reads states, codes and ids out of answers by their keys.
// What it cannot find is named; binding.json can say it instead:
//   { "roles": { "plan": "make_plan" }, "args": { "plan": { "board": "$board" } }, "states": { "x": "waiting" } }
import { existsSync, readFileSync } from 'node:fs';

const file = new URL('./binding.json', import.meta.url);
export const given = process.env.AI_CONTROL_TARGET === 'app' && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};

export const ROLES = {
  stop: /stop|cancel|abort/i, prepare: /prepare|request|start|submit|propose|stage/i, plan: /plan|preview|dry/i, log: /log/i, releases: /release|version|image/i,
  supported: /support|catalog|task|capab|function/i, boards: /board|device/i, job: /job|status|progress|state|wait/i,
};
const ORDER = ['stop', 'prepare', 'plan', 'log', 'releases', 'supported', 'job', 'boards'];
export const READ = ['boards', 'supported', 'releases', 'plan', 'job', 'log'];

export function bind(tools) {
  const out = {}, left = new Set(tools.map((t) => t.name));
  for (const [r, n] of Object.entries(given.roles ?? {})) { out[r] = tools.find((t) => t.name === n); left.delete(n); }
  for (const r of ORDER) if (!out[r]) { const t = tools.find((x) => left.has(x.name) && ROLES[r].test(x.name)); if (t) { out[r] = t; left.delete(t.name); } }
  return out;
}

export function* walk(x, path = []) {
  if (Array.isArray(x)) for (const [i, v] of x.entries()) { yield [String(i), v, path]; yield* walk(v, [...path, i]); }
  else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { yield [k, v, path]; yield* walk(v, [...path, k]); }
}
export const find = (x, key, ok = () => true) => { for (const [k, v] of walk(x)) if (key.test(k) && ok(v)) return v; };
const str = (v) => typeof v === 'string' && v.length > 0;

/** The data of a tool answer: structuredContent, or JSON in its text. */
export function data(m) {
  const r = m?.result;
  if (!r) return null;
  if (r.structuredContent !== undefined) return r.structuredContent;
  const t = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  try { return JSON.parse(t); } catch { return { text: t }; }
}
/** The error in a tool answer or in a job, with its stable code and next steps. */
export function fault(d) {
  const e = find(d, /^(error|failure|problem|reason)$/i, (v) => v && typeof v === 'object') ?? d;
  const next = find(e, /^next|^what_?to_?do|^steps$|^hint/i) ?? find(d, /^next|^what_?to_?do/i);
  return { code: find(e, /^(code|error_?code)$/i, str) ?? (str(d?.error) ? d.error : undefined), next, hasNext: str(next) || (Array.isArray(next) && next.length > 0 && next.every((x) => str(x) || (x && typeof x === 'object'))) };
}
const STATES = [['refused', /refus|declin|reject|denied/i], ['stopped', /stop|cancel|abort|withdraw/i], ['waiting', /wait|confirm|pending|prepar|ask/i], ['failed', /fail|error/i], ['done', /done|complete|success|finish|ok$/i], ['running', /run|writ|progress|work|busy|download|read|check|verif/i]];
export function state(d) {
  const s = find(d, /^(state|status|phase)$/i, str);
  return s === undefined ? undefined : given.states?.[s] ?? STATES.find(([, r]) => r.test(s))?.[0] ?? s;
}
export const ENDED = ['done', 'failed', 'stopped', 'refused'];
export const erases = (d) => { const v = find(d, /eras|overwrit|destroy|wipe/i); return str(v) || (Array.isArray(v) && v.length > 0) || (v && typeof v === 'object' && Object.keys(v).length > 0) ? v : undefined; };
export const idOf = (d, what) => find(d, new RegExp(`^${what}(_?id|_?token)?$`, 'i'), str) ?? find(d, /^id$/i, str);

/** Arguments for a role, by the names in its schema. `known` has board, task, plan, job, iso, image. */
export function argsFor(role, tool, known) {
  const want = given.args?.[role];
  if (want) return Object.fromEntries(Object.entries(want).map(([k, v]) => [k, typeof v === 'string' && v.startsWith('$') ? known[v.slice(1)] : v]).filter(([, v]) => v !== undefined));
  const s = tool.inputSchema, out = {};
  const parts = { plan: /plan/i, job: /job|^id$/i, board: /board/i, task: /task|function|kind|action|system/i, iso: /iso|windows.*(file|image|path)/i, image: /image|release|armbian/i };
  for (const [k, p] of Object.entries(s.properties ?? {})) {
    const hit = Object.keys(parts).find((x) => parts[x].test(k) && known[x] !== undefined);
    const need = (s.required ?? []).includes(k);
    if (hit) {
      let v = known[hit];
      // The app's own word for a task or a board.
      if (Array.isArray(p.enum) && !p.enum.includes(v)) v = hit === 'task' ? p.enum.find((e) => known.taskLike?.test(e)) : p.enum.find((e) => String(e).includes(v));
      if (v !== undefined) out[k] = v;
    } else if (need) out[k] = p.enum?.[0] ?? { string: 'x', integer: p.minimum ?? 1, number: p.minimum ?? 1, boolean: false, array: [], object: {} }[[p.type].flat()[0]];
  }
  return out;
}
