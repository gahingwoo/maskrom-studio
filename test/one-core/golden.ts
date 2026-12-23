// The recorded answers: one file for each board, a line for each case, so a
// change shows as the lines of the cases it touches. A case says only what is
// not as in the case it is like: a row that is the same stands there by its
// name alone. UPDATE_GOLDEN=1 writes them.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Seen } from './app';

export type Answer = Seen & { does?: string[] };
type Packed = Partial<Omit<Answer, 'rows'>> & { like?: string; rows?: Array<string | [string, string]> };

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

export function recordCases(board: string, all: Record<string, Answer>): void {
  record(board, Object.fromEntries(Object.entries(all).map(([name, a]): [string, Packed] => {
    const like = all[model(name)];
    if (!like || name === model(name)) return [name, a];
    const out: Record<string, unknown> = { like: model(name) };
    for (const k of new Set([...Object.keys(a), ...Object.keys(like)]) as Set<keyof Answer>) if (k !== 'rows' && !same(a[k], like[k])) out[k] = a[k] ?? null;
    if (!same(a.rows, like.rows)) out.rows = a.rows.map((r) => (like.rows.some((x) => same(x, r)) ? r[0] : r));
    return [name, out as Packed];
  })));
}

export function goldenCases(board: string): Record<string, Answer> {
  const raw = golden<Packed>(board);
  return Object.fromEntries(Object.entries(raw).map(([name, p]) => {
    if (!p.like) return [name, p as Answer];
    const { like, rows, ...own } = p;
    const base = raw[like] as Answer;
    const all = { ...base, ...own, rows: rows ? rows.map((r) => (typeof r === 'string' ? base.rows.find((x) => x[0] === r)! : r)) : base.rows };
    return [name, Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null)) as unknown as Answer];
  }));
}
