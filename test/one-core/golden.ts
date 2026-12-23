// The recorded answers: one file for each board, a line for each case, so a
// change shows as the lines of the cases it touches. A case says only what is
// not as in the case it is like: a row that is the same stands there by its
// name alone. UPDATE_GOLDEN=1 writes them.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Asked, Seen } from './app';

export type Answer = Seen & { does?: string[]; read?: Asked };
type Rows = Array<string | [string, string]>;
type Packed = { like?: string; last?: { rows?: Rows }; [k: string]: unknown };

const file = (name: string) => join(__dirname, 'golden', `${name}.json`);
export const UPDATE = process.env.UPDATE_GOLDEN === '1';
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function golden<T>(name: string): Record<string, T> {
  return existsSync(file(name)) ? JSON.parse(readFileSync(file(name), 'utf8')) as Record<string, T> : {};
}
export function record(name: string, all: Record<string, unknown>): void {
  writeFileSync(file(name), `{\n${Object.entries(all).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
}

/** "advanced windows to sd" is like "advanced windows whole". */
const model = (name: string) => `${name.split(' ').slice(0, 2).join(' ')} whole`;

const rowsIn = (a: { rows?: unknown } | undefined) => (a?.rows ?? []) as Array<[string, string]>;
/** The rows that `like` has as well stand there by name; what a question says alike is left out. */
function pack(a: Record<string, unknown> & { rows?: unknown }, like: typeof a): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(like)])) if (k !== 'rows' && !same(a[k], like[k])) out[k] = a[k] ?? null;
  if (!same(a.rows, like.rows)) out.rows = rowsIn(a).map((r) => (rowsIn(like).some((x) => same(x, r)) ? r[0] : r));
  return out;
}
function unpack(p: Record<string, unknown>, like: Record<string, unknown>): Record<string, unknown> {
  const all = { ...like, ...p, ...(p.rows ? { rows: (p.rows as Rows).map((r) => (typeof r === 'string' ? rowsIn(like).find((x) => x[0] === r)! : r)) } : {}) };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null));
}
const NESTED = ['last', 'read'] as const;

export function recordCases(board: string, all: Record<string, Answer>): void {
  record(board, Object.fromEntries(Object.entries(all).map(([name, a]): [string, unknown] => {
    const like = all[model(name)] as unknown as Record<string, unknown> | undefined;
    const own = a as unknown as Record<string, unknown>;
    if (!like || name === model(name)) return [name, a];
    const { ...out } = pack(own, like);
    for (const k of NESTED) if (out[k] && like[k]) out[k] = pack(out[k] as Record<string, unknown>, like[k] as Record<string, unknown>);
    return [name, { like: model(name), ...out }];
  })));
}

export function goldenCases(board: string): Record<string, Answer> {
  const raw = golden<Packed>(board);
  return Object.fromEntries(Object.entries(raw).map(([name, p]) => {
    if (!p.like) return [name, p as unknown as Answer];
    const { like, ...own } = p, base = raw[like] as Record<string, unknown>;
    for (const k of NESTED) if (own[k] && base[k]) own[k] = unpack(own[k] as Record<string, unknown>, base[k] as Record<string, unknown>) as never;
    return [name, unpack(own, base) as unknown as Answer];
  }));
}
