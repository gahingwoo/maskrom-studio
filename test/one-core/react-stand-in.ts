// Just enough of React's hooks to run one component by itself, without a
// screen: App() is called, its effects run, and what it returns is a tree of
// elements whose properties say what the page shows and does. Its children
// are not run. React keeps its own hooks for everything in node_modules.

type Cell = { value?: unknown; set?: (v: unknown) => void; deps?: unknown[]; undo?: (() => void) | void; ref?: { current: unknown } };

let cells: Cell[] = [];
let at = 0;
let dirty = false;
let effects: Array<() => void> = [];

const cell = (): Cell => (cells[at++] ??= {});
const changed = (a: unknown[] | undefined, b: unknown[] | undefined) => !a || !b || a.length !== b.length || a.some((x, i) => !Object.is(x, b[i]));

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
  useRef(first: unknown) { return (cell().ref ??= { current: first }) && cells[at - 1].ref; },
  useMemo(make: () => unknown, deps?: unknown[]) {
    const c = cell();
    if (changed(c.deps, deps)) { c.value = make(); c.deps = deps; }
    return c.value;
  },
  useEffect(run: () => (() => void) | void, deps?: unknown[]) {
    const c = cell();
    if (!changed(c.deps, deps)) return;
    c.deps = deps;
    effects.push(() => { c.undo?.(); c.undo = run(); });
  },
  useContext: (ctx: { _currentValue: unknown }) => ctx._currentValue,
};

/** Calls the component until nothing changes any more; returns its last tree. */
export function render<T>(component: () => T): T {
  let tree: T;
  let n = 0;
  do {
    if (++n > 60) throw new Error('the page does not come to rest');
    dirty = false;
    at = 0;
    tree = component();
    const run = effects;
    effects = [];
    for (const f of run) f();
  } while (dirty);
  return tree;
}
export const isDirty = () => dirty;
export function unmount() {
  for (const c of cells) c.undo?.();
  cells = [];
  effects = [];
  dirty = false;
}

/** A module in which everything asked for is a component of that name. */
export function names(): Record<string, unknown> {
  const known: Record<string, unknown> = {};
  return new Proxy(known, {
    has: (_o, k) => k !== 'then',
    get: (o, k) => (typeof k !== 'string' || k === 'then' ? undefined : (o[k] ??= Object.assign(() => null, { displayName: k }))),
  });
}
