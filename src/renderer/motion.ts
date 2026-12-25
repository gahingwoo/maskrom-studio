// The movement PatternFly has no option for, in one place for all of the window. moveAll() watches the document, so no
// page says what it shows, and what is new gets it by itself:
//   - what appears opens its room and pushes the rest down; what goes closes it, seen until it is gone; what only
//     changes its height (a longer line) does so in the same time: 'room', one duration and one curve for all three;
//   - a page, a step or a tab that takes the place of another fades in while the old one fades out: 'enter', 'leave';
//   - a menu goes as it came. Dialogs, expandable sections and progress bars: PatternFly's own and app.css.
// React has its last state at once. What goes is put back for the time it takes, without its ids and names, deaf to
// the mouse and the keys and hidden from a screen reader, so nothing waits for it. Nothing moves as a page is opened,
// nor at all with "reduce motion" in the system, nor in the tests. docs/dev/motion.md.
import { cloneElement, useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';

const QUIET = '(prefers-reduced-motion: reduce)';
/** The system asks for it, or a test (main.ts). */
const quiet = (): boolean => window.matchMedia(QUIET).matches || window.location.search === '?still';
/** Nothing moves: asked for, or this is no browser. */
export const still = (): boolean => typeof Element.prototype.animate !== 'function' || quiet();

/** PatternFly's own switch for all of its movement follows the system's setting. */
export function followMotion(): void {
  const m = window.matchMedia(QUIET), set = () => document.documentElement.classList.toggle('pf-v6-m-no-motion', quiet());
  set();
  m.addEventListener('change', set);
}

const token = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(`--pf-t--global--motion--${name}`).trim();
function timing(curve: 'default' | 'decelerate', d = token('duration--fade--default')): KeyframeAnimationOptions {
  return { duration: parseFloat(d) * (/ms$/.test(d) ? 1 : 1000) || 0, easing: token(`timing-function--${curve}`) || 'ease' };
}

/** Fades in what has just taken the place of something else; `drop`: from a little above, as PatternFly's expandable section. */
export function enter(el: Element | null | undefined, drop = false): void {
  if (!el || still()) return;
  // A page comes with its parts: they do not fade once more in it.
  for (const a of el.getAnimations({ subtree: true })) if (a.id === 'enter') a.cancel();
  el.animate([{ opacity: 0, ...(drop ? { translate: '0 calc(-1 * var(--pf-t--global--spacer--sm))' } : {}) }, {}], { ...timing('decelerate'), id: 'enter' });
}
/** The page in the window, when `view` names another one; those that stay in the document out of sight are none of the watcher's. */
export function useEnterView(view: string): void {
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    for (const el of document.querySelectorAll('.pf-v6-c-page__main .pf-v6-c-page__main-section, .pf-v6-c-page__main .pf-v6-c-page__main-wizard')) if (!el.matches(NOTICE) && el.getClientRects().length) enter(el);
  }, [view]);
}

/** Of what stands around the pages only these come and go; everything else there is a page. */
const NOTICE = '.update-notice, .serial-bar';
/** Pages in a page: a step, a tab of Settings. */
const PAGE = '.step, .settings-panel';
/** Where parts come and go: the pages, the notices above them, the buttons below, the bar, a dialog. */
const REGION = `.pf-v6-c-page__main, .pf-v6-c-wizard__footer, .pf-v6-c-masthead, .pf-v6-c-modal-box`;
/** Lines that come by themselves all the time, and what PatternFly moves itself. */
const ALONE = '.serial-log, .ai-calls, .pf-v6-c-code-block, .pf-v6-c-progress, .pf-v6-c-menu, svg, [data-leaving]';
const SETTLE = 250;

const px = (s: string) => parseFloat(s) || 0;
const SHUT = { height: '0px', minHeight: '0px', marginBlockStart: '0px', marginBlockEnd: '0px', paddingBlockStart: '0px', paddingBlockEnd: '0px', borderBlockWidth: '0px', opacity: 0, overflow: 'clip', alignContent: 'start' };
/** The element that stands there: a wrapper without a box is its first one. */
const real = (el: Element | null): Element | null => (el && getComputedStyle(el).display === 'contents' ? real(el.firstElementChild) : el);
const shown = (el: Element | null): boolean => !!el && el.getClientRects().length > 0;
const beside = (el: Element, way: 'previousElementSibling' | 'nextElementSibling', but?: Set<Element>, leaving = false): Element | null => {
  let x = el[way];
  while (x && (but?.has(x) || (!leaving && x.hasAttribute('data-leaving')) || !shown(real(x)) || /absolute|fixed/.test(getComputedStyle(real(x)!).position))) x = x[way];
  return real(x);
};

/** Watches the document from now on. */
export function moveAll(): void {
  if (still()) return;
  const heights = new WeakMap<Element, { h: number; w: number }>(), scrolls = new WeakMap<Element, number>(), born = new WeakMap<Element, number>();
  /** What moves now, and until when it is left alone: its own steps are no news. */
  const moving = new Map<Element, number>(), opening_ = new Map<Element, Animation>();
  document.addEventListener('scroll', (e) => { if (e.target instanceof Element) scrolls.set(e.target, e.target.scrollTop); }, { capture: true, passive: true });

  const goes = (el: Element, frames: Keyframe[] | PropertyIndexedKeyframes, more: KeyframeAnimationOptions = {}) => {
    const how = { ...timing('default'), id: 'room', ...more };
    moving.set(el, performance.now() + Number(how.duration) + 120);
    return el.animate(frames, how);
  };
  const inRegion = (el: Element) => !!el.closest(REGION) && !el.closest(ALONE);
  /** A page that is new, or that fades in, is seen as a whole for the first time: its parts do not move. */
  const opening = (el: Element): boolean => {
    for (let p: Element | null = el; p; p = p.parentElement) {
      if (performance.now() - (born.get(p) ?? -1e9) < SETTLE || p.getAnimations().some((a) => a.id === 'enter')) return true;
    }
    return false;
  };
  /** Does it stand in a line with others, or have the width to itself? */
  const inLine = (el: Element): boolean => {
    const r = el.getBoundingClientRect(), meets = (x: Element | null) => { const s = x?.getBoundingClientRect(); return !!s && s.width > 0 && Math.min(s.bottom, r.bottom) - Math.max(s.top, r.top) > Math.min(s.height, r.height) / 2; };
    return meets(beside(el, 'previousElementSibling')) || meets(beside(el, 'nextElementSibling'));
  };

  /** Neighbours that come or go together: closed they take no room at all, not even the gaps the layout gives them. */
  interface Run { list: HTMLElement[]; opens: boolean; done?: () => void; /** The margins without those that leave beside them. */ own?: Array<{ marginBlockStart: string; marginBlockEnd: string }> }
  const rooms = (runs: Run[]) => {
    const later: Array<() => void> = [];
    for (const { list, opens, done, own: margins } of runs) {
      const made: Animation[] = [], go = (...x: Parameters<typeof goes>) => { made.push(goes(...x)); };
      const parent = list[0].parentElement!, s = getComputedStyle(parent), gap = px(s.rowGap), grid = s.display.includes('grid'), all = new Set<Element>(list);
      const way = (shut: Keyframe, open: Keyframe): Keyframe[] => (opens ? [shut, open] : [open, shut]), fill = opens ? {} : { fill: 'forwards' as const }, add = { composite: 'add' as const, ...fill };
      if (inLine(list[0])) {
        // The buttons below a page stand still: nobody should have to follow one with the mouse.
        const flex = s.display.includes('flex') && !parent.closest('.pf-v6-c-wizard__footer');
        for (const el of list) go(el, way({ opacity: 0, ...(flex ? { marginInlineEnd: `${-(el.getBoundingClientRect().width + px(s.columnGap))}px` } : {}) }, {}), fill);
      } else if (list[0].tagName === 'TR') {
        // Rows have no height of their own to close: what stands below the table moves.
        const table = list[0].closest('table'), h = list.reduce((n, el) => n + el.getBoundingClientRect().height, 0);
        for (const el of list) go(el, way({ opacity: 0 }, {}), fill);
        if (table && h) later.push(() => go(table, way({ marginBlockEnd: `${-h}px` }, { marginBlockEnd: '0px' }), add));
      } else {
        // The neighbour that has its height while this one has none: what goes for what comes, and the other way round.
        const tall = (el: Element, where: 'previousElementSibling' | 'nextElementSibling') => { let x = beside(el, where, all, true); while (x && runs.some((r) => r.opens === opens && r.list.includes(x as HTMLElement))) x = beside(x, where, all, true); return x; };
        const before = tall(list[0], 'previousElementSibling'), after = tall(list[list.length - 1], 'nextElementSibling'), only = !before && !after;
        list.forEach((el, i) => {
          if (el.tagName === 'TABLE') { go(el, way({ opacity: 0, marginBlockEnd: `${-el.getBoundingClientRect().height - (gap && !grid && !only ? gap : 0)}px` }, { marginBlockEnd: '0px' }), fill); return; }
          const own = margins?.[i] ?? getComputedStyle(el), stays = { height: `${(opens ? null : heights.get(el)?.h) ?? el.getBoundingClientRect().height}px`, minHeight: '0px', marginBlockStart: own.marginBlockStart, marginBlockEnd: own.marginBlockEnd, overflow: 'clip', alignContent: 'start' };
          // A flex column takes a margin less than nothing for the gap.
          const a = goes(el, way({ ...SHUT, ...(gap && !grid && !(only && i === list.length - 1) ? { marginBlockEnd: `${-gap}px` } : {}) }, stays), fill);
          made.push(a);
          if (opens) { opening_.set(el, a); void a.finished.finally(() => opening_.delete(el)).catch(() => {}); }
        });
        if (gap && grid && list.length > 1) {
          // A grid gives every row its gap, however low it is: the grid's own gap opens, and those who were there keep theirs.
          later.push(() => {
            go(parent, way({ rowGap: '0px' }, { rowGap: `${gap}px` }), fill);
            for (const x of parent.children) if (!all.has(x) && shown(x) && beside(x, 'previousElementSibling', all)) go(x, way({ marginBlockStart: `${gap}px` }, { marginBlockStart: '0px' }), add);
          });
        } else if (gap && grid && !only) {
          const side = before ? 'marginBlockEnd' : 'marginBlockStart';
          later.push(() => go((before ?? after)!, way({ [side]: `${-gap}px` }, { [side]: '0px' }), add));
        }
        // Alone in a part that is not drawn when it is empty: that part's gap comes and goes with it.
        if (only && parent.matches('.step-part')) {
          const outer = px(getComputedStyle(parent.parentElement!).rowGap);
          if (outer && (beside(parent, 'nextElementSibling') || beside(parent, 'previousElementSibling'))) go(parent, way({ marginBlockEnd: `${-outer}px` }, { marginBlockEnd: '0px' }), fill);
        }
      }
      // Taken away and its neighbours' margins given back in one go: nothing is drawn in between.
      if (done) later.push(() => { void Promise.allSettled(made.map((a) => a.finished)).then(() => { done(); made.forEach((a) => a.cancel()); }); });
    }
    later.forEach((x) => x());
  };

  /** Makes of what React has let go a picture of it: no id, no name (a radio button would take the choice), no click, no key. */
  const picture = (el: Element) => {
    el.setAttribute('data-leaving', '');
    el.setAttribute('inert', '');
    el.setAttribute('aria-hidden', 'true');
    if (el instanceof HTMLElement) el.style.counterIncrement = 'none';
    for (const x of [el, ...el.querySelectorAll('*')]) for (const a of ['id', 'name', 'for', 'aria-live', 'autofocus', 'tabindex']) x.removeAttribute(a);
  };
  /** The window's page fades out where it stood, over the one that is there now. */
  const pageLeaves = (el: HTMLElement, parent: Element) => {
    let top = parent;
    while (top.parentElement && !/auto|scroll/.test(getComputedStyle(top).overflowY)) top = top.parentElement;
    if (!/auto|scroll/.test(getComputedStyle(top).overflowY)) return;
    const r = top.getBoundingClientRect();
    if (!r.width) return;
    // Where the new one stands; around it the same elements for the style sheet, without a place of their own.
    const now = [...parent.children].find((x) => shown(x) && !x.hasAttribute('data-leaving')) ?? parent, at = now.getBoundingClientRect();
    el.style.cssText = `position:absolute;margin:0;top:${at.top - r.top + top.scrollTop - (scrolls.get(top) ?? 0)}px;left:${at.left - r.left}px;width:${at.width}px`;
    let inner: Element = el;
    for (let p: Element | null = parent; p && p !== top; p = p.parentElement) { const c = p.cloneNode(false) as HTMLElement; c.style.display = 'contents'; c.append(inner); inner = c; }
    const over = document.createElement('div');
    over.append(inner);
    picture(over);
    over.style.cssText = `position:fixed;top:${r.top}px;left:${r.left}px;width:${r.width}px;height:${r.height}px;margin:0;overflow:hidden;pointer-events:none;z-index:1;background:none`;
    top.parentElement!.append(over);
    over.animate([{}, { opacity: 0 }], { ...timing('default', token('duration--fade--short')), id: 'leave', fill: 'forwards' }).finished.finally(() => over.remove());
  };
  /** Cards side by side make way for others in the same places: the old ones fade out over the new. */
  const cardsLeave = (list: HTMLElement[], parent: Element) => {
    const top = parent.closest('.pf-v6-c-wizard__main, .pf-v6-c-modal-box__body, .pf-v6-c-page__main') ?? parent, o = top.getBoundingClientRect(), r = parent.getBoundingClientRect();
    const over = document.createElement('div'), box = parent.cloneNode(false) as HTMLElement;
    box.append(...list);
    picture(box);
    box.style.cssText = `position:absolute;margin:0;top:${r.top - o.top}px;left:${r.left - o.left}px;width:${r.width}px`;
    over.className = 'step';
    over.setAttribute('data-leaving', '');
    over.style.cssText = `position:fixed;max-width:none;top:${o.top}px;left:${o.left}px;width:${o.width}px;height:${o.height}px;overflow:hidden;pointer-events:none;z-index:1`;
    over.append(box);
    document.body.append(over);
    over.animate([{}, { opacity: 0 }], { ...timing('default', token('duration--fade--short')), id: 'leave', fill: 'forwards' }).finished.finally(() => over.remove());
  };
  /** An expandable section: PatternFly keeps what is in it and hides it. */
  const folds = (el: HTMLElement) => {
    const opens = !el.hidden, h = heights.get(el)?.h ?? 0, seen = { display: 'block', visibility: 'visible', maxHeight: 'none', overflow: 'clip' };
    if (!inRegion(el) || opening(el)) return;
    const shut = { ...seen, height: '0px', paddingBlockEnd: '0px', opacity: 0 }, open = { ...seen, height: `${opens ? el.getBoundingClientRect().height : h}px`, opacity: 1 };
    goes(el, opens ? [shut, open] : [open, shut]);
  };
  /** A run of neighbours that is gone, put back where it was. */
  const back = (list: HTMLElement[], parent: Element, before: Node | null, after: Node | null): Run => {
    let put: HTMLElement[] = list;
    if (list.length > 1 && getComputedStyle(parent).display.includes('grid')) {
      // As one: it has one gap to give back, not one for each.
      const box = parent.cloneNode(false) as HTMLElement, plain = document.createElement('div');
      box.style.cssText = 'margin:0;padding:0;border:0;min-width:0';
      box.append(...list);
      plain.append(box);
      put = [plain];
    }
    // A table is never lower than what is in it: something around it closes.
    put = put.map((x) => { if (x.tagName !== 'TABLE') return x; const plain = document.createElement('div'); plain.append(x); return plain; });
    put.forEach(picture);
    // What stood first stands first: some margins depend on it.
    if (!before) parent.prepend(...put);
    else if (after?.parentNode === parent) (after as ChildNode).before(...put);
    else if (before?.parentNode === parent) (before as ChildNode).after(...put);
    else parent.append(...put);
    return { list: put, opens: false, done: () => put.forEach((x) => x.remove()) };
  };

  const block = (n: Node): n is HTMLElement => n instanceof HTMLElement && (!/^(SPAN|A|B|I|BR|STRONG|SMALL|CODE|OPTION|SCRIPT|STYLE)$/.test(n.tagName) || /__(body|description)\b/.test(n.className));
  const learn = (root: Element) => { for (const x of [root, ...root.querySelectorAll('*')]) if (block(x)) sizes.observe(x); };
  /** What is still opening and got more in it, a list that was read meanwhile, opens as far as it has to now. */
  const further = (el: Element): boolean => {
    const x = [...opening_.keys()].find((y) => y !== el && y.contains(el));
    if (!x) return false;
    const a = opening_.get(x)!, at = a.currentTime;
    a.effect = null;
    const h = x.getBoundingClientRect().height, own = getComputedStyle(x);
    a.effect = new KeyframeEffect(x, [SHUT, { height: `${h}px`, minHeight: '0px', marginBlockStart: own.marginBlockStart, marginBlockEnd: own.marginBlockEnd, overflow: 'clip', alignContent: 'start' }], timing('default'));
    a.currentTime = at;
    return true;
  };
  /** What only changes its height: the innermost of those that do. */
  const sizes = new ResizeObserver((list) => {
    const now = performance.now(), changed: Array<{ el: HTMLElement; from: number; to: number }> = [];
    for (const [el, until] of moving) if (until < now) moving.delete(el);
    for (const x of list) {
      const el = x.target as HTMLElement, { blockSize: h, inlineSize: w } = x.borderBoxSize[0], old = heights.get(el);
      heights.set(el, { h, w });
      if (old && old.h && h && Math.abs(old.h - h) > 2 && Math.abs(old.w - w) < 1) changed.push({ el, from: old.h, to: h });
    }
    if (!changed.length) return;
    for (const { el, from, to } of changed) {
      if (further(el)) continue;
      if (changed.some((y) => y.el !== el && el.contains(y.el)) || !el.isConnected || !inRegion(el) || opening(el)) continue;
      if ([...moving.keys()].some((m) => el.contains(m) || m.contains(el))) continue;
      const s = getComputedStyle(el);
      if (/^(INPUT|TEXTAREA|SELECT|IMG|TABLE|TBODY|THEAD|TR|TD|TH|SVG|BUTTON)$/.test(el.tagName) || /inline|table/.test(s.display) || s.overflowY !== 'visible' || px(s.flexGrow) > 0 || /absolute|fixed/.test(s.position)) continue;
      goes(el, [from, to].map((h) => ({ height: `${h}px`, overflow: 'clip', alignContent: 'start' })));
    }
  });

  const look = new MutationObserver((list) => {
    const now = performance.now(), added = new Set<Node>();
    interface Gone { nodes: HTMLElement[]; parent: Element; before: Node | null; after: Node | null }
    const gone: Gone[] = [], move: Run[] = [];
    for (const m of list) {
      if (m.type === 'attributes') { const el = m.target as HTMLElement; if (el.matches('.pf-v6-c-expandable-section__content') && (m.oldValue === null) === el.hidden) folds(el); continue; }
      const parent = m.target as Element;
      for (const n of m.addedNodes) if (n instanceof HTMLElement && !n.closest('[data-leaving]')) added.add(n);
      for (const n of m.removedNodes) {
        if (!(n instanceof HTMLElement) || n.isConnected || n.hasAttribute('data-leaving') || added.has(n)) continue;
        const last = gone.at(-1);
        if (last && last.parent === parent && (last.after === n || last.before === m.previousSibling)) { last.nodes.push(n); last.after = m.nextSibling; } else gone.push({ nodes: [n], parent, before: m.previousSibling, after: m.nextSibling });
      }
    }
    const come = [...added].filter((n): n is HTMLElement => n instanceof HTMLElement && n.isConnected && ![...added].some((x) => x !== n && x.contains(n)));

    // Pages first: what is in them is seen with them.
    const pages = come.filter((n) => n.matches(PAGE) || (n.matches('.pf-v6-c-page__main-section, .pf-v6-c-page__main-wizard, .pf-v6-c-backdrop, .page-here, .pf-v6-c-page, .pf-v6-c-wizard') && !n.matches(NOTICE)) || !!n.querySelector(PAGE) || !!n.querySelector('.pf-v6-c-backdrop'));
    const margins = new Map(come.map((n) => { const el = real(n), m = el ? getComputedStyle(el) : null; return [el, { marginBlockStart: m?.marginBlockStart ?? '0px', marginBlockEnd: m?.marginBlockEnd ?? '0px' }]; }));
    for (const g of gone) {
      const { parent } = g;
      if (!parent.isConnected) continue;
      const menu = g.nodes.find((n) => n.matches('.pf-v6-c-menu') || (parent === document.body && n.querySelector('.pf-v6-c-menu')));
      if (menu) { picture(menu); parent.append(menu); menu.animate([{}, { opacity: 0 }], { ...timing('default', token('duration--fade--short')), id: 'leave', fill: 'forwards' }).finished.finally(() => menu.remove()); continue; }
      const page = g.nodes.find((n) => !n.matches(NOTICE) && (n.matches(`${PAGE}, .pf-v6-c-page__main-section, .pf-v6-c-page__main-wizard`) || n.querySelector(PAGE)));
      if (page) { if (inRegion(parent)) pageLeaves(page, parent); continue; }
      const nodes = g.nodes.filter((n) => block(n) && (heights.get(n)?.h ?? 0) > 1);
      if (!nodes.length || !inRegion(parent) || opening(parent) || pages.some((n) => n.contains(parent))) continue;
      if (getComputedStyle(parent).gridTemplateColumns.split(' ').length > 1 && nodes.length > 1) { if (![...parent.children].some((x) => !added.has(x))) cardsLeave(nodes, parent); } else move.push(back(nodes, parent, g.before, g.after));
    }
    for (const n of pages) { born.set(n, now); for (const p of n.matches(PAGE) ? [n] : n.querySelectorAll(PAGE)) if (!first && shown(p)) enter(p, true); }
    // Neighbours that came together open their room together.
    const runs: HTMLElement[][] = [];
    for (const n of come) {
      if (pages.includes(n) || !block(n) || !inRegion(n) || opening(n) || !shown(real(n)) || /absolute|fixed/.test(getComputedStyle(n).position) || further(n)) continue;
      const el = real(n) as HTMLElement, run = runs.find((r) => r.at(-1)!.nextElementSibling === el || r[0].previousElementSibling === el);
      if (!run) runs.push([el]); else if (run[0].previousElementSibling === el) run.unshift(el); else run.push(el);
    }
    rooms([...move, ...runs.map((list) => ({ list, opens: true, own: list.map((el) => margins.get(el)!) }))]);
    come.forEach(learn);
    first = false;
  });
  let first = true;
  born.set(document.body, performance.now());
  learn(document.body);
  look.observe(document.body, { childList: true, subtree: true, attributeFilter: ['hidden'], attributeOldValue: true });
}

/** When what moves the page about has come to rest. */
export const settled = (): Promise<unknown> => (still() ? Promise.resolve() : Promise.allSettled(document.getAnimations().filter((a) => a.id === 'room').map((a) => a.finished)));

/** Longer than PatternFly's dialog takes to go. */
const GOES = 300;
/** A dialog that is there only while it is asked for goes the way PatternFly's dialogs go, instead of vanishing: it is drawn a moment longer with `isOpen` false, when it takes no click and no key. */
export function Leaving({ children }: { children: ReactElement<{ isOpen?: boolean }> | false | null | undefined }) {
  const last = useRef<ReactElement<{ isOpen?: boolean }> | null>(null);
  const [, draw] = useState(0);
  if (children) last.current = children; else if (still()) last.current = null;
  const goes = !children;
  useEffect(() => {
    if (!goes || !last.current) return undefined;
    const id = setTimeout(() => { last.current = null; draw((n) => n + 1); }, GOES);
    return () => clearTimeout(id);
  }, [goes]);
  return children || (last.current && cloneElement(last.current, { isOpen: false }));
}
