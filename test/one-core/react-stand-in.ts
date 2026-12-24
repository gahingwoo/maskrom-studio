// Just enough of React to run our own components without a screen: each is
// called with hooks of its own, its effects run, and the result is a tree of
// elements whose properties say what the page shows and does. The library's
// components are names only (names()), so nothing is drawn. Where a control
// stands in our files makes no difference to what the tests see.

type Cell = { value?: unknown; set?: (v: unknown) => void; deps?: unknown[]; undo?: (() => void) | void; ref?: { current: unknown } };
type Props = Record<string, unknown>;
/** `out`: what a component of ours made of its properties. */
export interface El { type: unknown; props: Props; key?: unknown; out?: unknown }

/** A component's hooks, by its place in the tree. */
interface Place { type: unknown; cells: Cell[]; seen: number }
const places = new Map<string, Place>();
const contexts = new Map<unknown, unknown[]>();
const drawn = new WeakSet<object>();
let place: Place;
let at = 0, round = 0, dirty = false;
let effects: Array<() => void> = [];

export const isEl = (x: unknown): x is El => !!x && typeof x === 'object' && 'type' in x && 'props' in x;
export const nameOf = (e: El): string => (typeof e.type === 'string' ? e.type : (e.type as { displayName?: string } | null)?.displayName ?? (e.type as { name?: string } | null)?.name ?? '');
/** Ours, but with nothing in them a choice depends on: they look at USB, the clock or the network. */
const CLOSED = ['MaskromLive', 'PartitionsView', 'SettingsPage', 'TaskPill', 'Picker', 'Help', 'FlashSettingsPicker', 'SettingsEditor', 'MaskromOffNote', 'RepairView', 'DriveCard', 'DriversNote', 'CopyBlock'];

const cell = (): Cell => (place.cells[at++] ??= {});
const changed = (a: unknown[] | undefined, b: unknown[] | undefined) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));
const memo = (make: () => unknown, deps?: unknown[]) => { const c = cell(); if (changed(c.deps, deps)) { c.value = make(); c.deps = deps; } return c.value; };

export const hooks = {
  useState(first?: unknown) {
    const c = cell();
    if (!c.set) {
      c.value = typeof first === 'function' ? (first as () => unknown)() : first;
      c.set = (v) => {
        const next = typeof v === 'function' ? (v as (x: unknown) => unknown)(c.value) : v;
        if (!Object.is(next, c.value)) { c.value = next; dirty = true; }
      };
    }
    return [c.value, c.set];
  },
  useReducer(change: (s: unknown, a: unknown) => unknown, first: unknown) { const [v, set] = hooks.useState(first) as [unknown, (f: (s: unknown) => unknown) => void]; return [v, (a: unknown) => set((s) => change(s, a))]; },
  useRef(first: unknown) { const c = cell(); return (c.ref ??= { current: first }); },
  useMemo: memo,
  useCallback: (f: unknown, deps?: unknown[]) => memo(() => f, deps),
  useId: () => 'id',
  useEffect(run: () => (() => void) | void, deps?: unknown[]) {
    const c = cell();
    if (!changed(c.deps, deps)) return;
    c.deps = deps;
    effects.push(() => { c.undo?.(); c.undo = run(); });
  },
  useLayoutEffect(run: () => (() => void) | void, deps?: unknown[]) { hooks.useEffect(run, deps); },
  useContext: (ctx: { _currentValue: unknown }) => { const over = contexts.get(ctx); return over?.length ? over[over.length - 1] : ctx._currentValue; },
};

function draw(x: unknown, path: string): unknown {
  if (Array.isArray(x)) return x.map((y, i) => draw(y, `${path}/${isEl(y) && y.key != null ? `k${String(y.key)}` : i}`));
  if (!isEl(x)) return x;
  const { type } = x;
  if (typeof type === 'function' && !(type as { prototype?: { isReactComponent?: unknown } }).prototype?.isReactComponent && !drawn.has(type) && !CLOSED.includes(nameOf(x))) {
    const here = `${path}<${nameOf(x)}>`;
    let p = places.get(here);
    if (!p || p.type !== type) { p?.cells.forEach((c) => c.undo?.()); places.set(here, p = { type, cells: [], seen: 0 }); }
    p.seen = round;
    const [before, was] = [place, at];
    place = p; at = 0;
    const made = (type as (props: Props) => unknown)(x.props);
    place = before; at = was;
    return { ...x, props: x.props, out: draw(made, here) };
  }
  const provides = type && typeof type === 'object' && '_currentValue' in type;
  if (provides) contexts.set(type, [...(contexts.get(type) ?? []), x.props.value]);
  const props = Object.fromEntries(Object.entries(x.props).map(([k, v]) => [k, isEl(v) || Array.isArray(v) ? draw(v, `${path}.${k}`) : v]));
  if (provides) contexts.get(type)!.pop();
  return { ...x, props };
}

/** Draws the component until nothing changes any more; returns its last tree. */
export function render(component: () => unknown): unknown {
  let tree: unknown;
  let n = 0;
  do {
    if (++n > 60) throw new Error('the page does not come to rest');
    dirty = false;
    round++;
    tree = draw({ type: component, props: {} }, '');
    for (const [k, p] of places) if (p.seen !== round) { p.cells.forEach((c) => c.undo?.()); places.delete(k); }
    const run = effects;
    effects = [];
    for (const f of run) f();
  } while (dirty);
  return tree;
}
export const isDirty = () => dirty;
export function unmount() {
  for (const p of places.values()) for (const c of p.cells) c.undo?.();
  places.clear();
  effects = [];
  dirty = false;
}

/** Every element that is there, a component of ours before what it is made of. */
export function* walk(x: unknown): Generator<El> {
  if (Array.isArray(x)) { for (const y of x) yield* walk(y); return; }
  if (!isEl(x)) return;
  yield x;
  if ('out' in x) { yield* walk(x.out); return; }
  for (const v of Object.values(x.props)) if (isEl(v) || Array.isArray(v)) yield* walk(v);
}
export function text(x: unknown): string {
  if (typeof x === 'string' || typeof x === 'number') return String(x);
  if (Array.isArray(x)) return x.map(text).join('');
  return isEl(x) ? text('out' in x ? x.out : x.props.children) : '';
}

/** A module in which everything asked for is a component of that name. */
export function names(own: Record<string, unknown> = {}): Record<string, unknown> {
  const known: Record<string, unknown> = { ...own };
  return new Proxy(known, {
    has: (_o, k) => k !== 'then',
    get: (o, k) => {
      if (typeof k !== 'string' || k === 'then') return undefined;
      if (!(k in o)) { const c = Object.assign(() => null, { displayName: k }); drawn.add(c); o[k] = c; }
      return o[k];
    },
  });
}
