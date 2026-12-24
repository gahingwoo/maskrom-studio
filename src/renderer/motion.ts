// The movement PatternFly has no option for: a page or step that takes the place of another fades in, and what appears
// or goes in a form opens or closes its room. Times and curves are PatternFly's own (--pf-t--global--motion--*); the
// rest is in app.css. The page is in its last state at once and only drawn in between: clicks, keys and the focus are
// not held up. With "reduce motion" in the system, and in the tests, nothing moves.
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
function timing(curve: 'default' | 'decelerate'): KeyframeAnimationOptions {
  const d = token('duration--fade--default');
  return { duration: parseFloat(d) * (/ms$/.test(d) ? 1 : 1000) || 0, easing: token(`timing-function--${curve}`) || 'ease' };
}

/** Fades in what has just taken the place of something else; `drop`: from a little above, as PatternFly's expandable section. */
export function enter(el: Element | null | undefined, drop = false): void {
  if (!el || still()) return;
  // A page comes with its parts: they do not fade once more in it.
  for (const a of el.getAnimations({ subtree: true })) if (a.id === 'enter') a.cancel();
  el.animate([{ opacity: 0, ...(drop ? { translate: '0 calc(-1 * var(--pf-t--global--spacer--sm))' } : {}) }, {}], { ...timing('decelerate'), id: 'enter' });
}
/** For the element of a step or a tab: it fades in when it is new. */
export function useEnter<E extends Element>() {
  const ref = useRef<E | null>(null);
  useLayoutEffect(() => { enter(ref.current, true); }, []);
  return ref;
}
/** The page in the window, when `view` names another one. */
export function useEnterView(view: string): void {
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    for (const el of document.querySelectorAll('.pf-v6-c-page__main .pf-v6-c-page__main-section, .pf-v6-c-page__main .pf-v6-c-page__main-wizard')) if (!el.matches(NOTICE) && el.getClientRects().length) enter(el);
  }, [view]);
}

/** Parents whose parts stand below one another. */
const COLUMN = '.step-parts, .step-part, .pf-v6-l-stack, .pf-v6-l-stack__item, .pf-v6-c-form, .pf-v6-c-form__section, .pf-v6-c-form__group, .pf-v6-c-form__group-control';
/** Of the page itself only these come and go; everything else there is a page of its own. */
const NOTICE = '.update-notice, .serial-bar';

/**
 * What appears in `box` opens its room and pushes the rest down, what goes closes it. Watches the page itself, so no
 * step has to say what it shows.
 */
export function watchRoom(box: Element, notices = false): () => void {
  if (still()) return () => {};
  const heights = new WeakMap<Element, number>();
  const sizes = new ResizeObserver((list) => { for (const x of list) heights.set(x.target, x.borderBoxSize[0].blockSize); });
  const fits = (parent: Element) => (notices ? parent === box || parent.matches('.page-here') : parent.matches(COLUMN));
  const part = (n: Node | null): n is HTMLElement => n instanceof HTMLElement && (!notices || n.matches(NOTICE));
  const learn = (root: Element) => {
    for (const p of [root, ...root.querySelectorAll('*')]) if (fits(p)) for (const c of p.children) if (part(c)) sizes.observe(c);
  };
  learn(box);
  const px = (s: string) => parseFloat(s) || 0;
  /** The element that stands there: a wrapper without a box is its first one. */
  const real = (el: Element | null): Element | null => (el && getComputedStyle(el).display === 'contents' ? real(el.firstElementChild) : el);
  /** Room beside an element, on top of its own margin, that closes: more than there is, or less. */
  const room = (el: Element | null, side: 'marginBlockStart' | 'marginBlockEnd', from: number) => {
    real(el)?.animate([{ [side]: `${from}px` }, { [side]: '0px' }], { ...timing('default'), composite: 'add', id: 'room' });
  };
  const shown = (el: Element | null): boolean => !!el && el.getClientRects().length > 0;
  const beside = (el: Element, way: 'previousElementSibling' | 'nextElementSibling'): Element | null => { let x = el[way]; while (x && !shown(real(x))) x = x[way]; return x; };
  const opens = (el: HTMLElement) => {
    const h = el.getBoundingClientRect().height, s = getComputedStyle(el);
    if (!h || /absolute|fixed/.test(s.position)) return;
    // More than the window holds: it would only be a long slide.
    if (h > window.innerHeight) { enter(el); return; }
    const none = { height: '0px', minHeight: '0px', marginBlockStart: '0px', marginBlockEnd: '0px', paddingBlockStart: '0px', paddingBlockEnd: '0px', opacity: 0, overflow: 'clip' };
    el.animate([none, { height: `${h}px`, minHeight: '0px', overflow: 'clip' }], { ...timing('default'), id: 'room' });
    const gap = px(getComputedStyle(el.parentElement!).rowGap), before = beside(el, 'previousElementSibling');
    if (gap && before) room(before, 'marginBlockEnd', -gap); else if (gap) room(beside(el, 'nextElementSibling'), 'marginBlockStart', -gap);
  };
  const closes = (h: number, parent: Element, before: Node | null, after: Node | null) => {
    if (!h || h > window.innerHeight) return;
    // Its part has nothing left and is gone with it.
    if (!parent.childElementCount && parent.matches('.step-part')) { const p = parent.parentElement!; room(beside(parent, 'nextElementSibling'), 'marginBlockStart', h + px(getComputedStyle(p).rowGap)); return; }
    const all = h + (parent.childElementCount ? px(getComputedStyle(parent).rowGap) : 0);
    if (after instanceof Element && after.isConnected && shown(real(after))) room(after, 'marginBlockStart', all);
    else if (before instanceof Element && before.isConnected && shown(real(before))) room(before, 'marginBlockEnd', all);
  };
  const born = performance.now();
  const look = new MutationObserver((list) => {
    // What a page still fetches as it opens belongs to its first picture; and a page that fades in is new as a whole.
    let first = performance.now() - born < 400;
    for (let p: Element | null = box; p && !first; p = p.parentElement) first = p.getAnimations().some((a) => a.id === 'enter');
    const seen = new Set<Node>();
    for (const m of list) {
      const parent = m.target as Element;
      if (!parent.isConnected || !fits(parent)) continue;
      const gone = [...m.removedNodes].filter((n): n is HTMLElement => part(n) && !n.isConnected), come = [...m.addedNodes].filter((n): n is HTMLElement => part(n) && n.isConnected && n.parentElement === parent && !seen.has(n));
      come.forEach((n) => seen.add(n));
      if (!first) {
        for (const n of gone) { closes(heights.get(n) ?? 0, parent, m.previousSibling, m.nextSibling); heights.delete(n); }
        const whole = come.length > 0 && come.length === parent.childElementCount && parent.matches('.step-part') && !gone.length;
        for (const n of whole ? [parent as HTMLElement] : come) opens(n);
      }
      gone.forEach((n) => sizes.unobserve(n));
      come.forEach((n) => { sizes.observe(n); learn(n); });
    }
  });
  look.observe(box, { childList: true, subtree: true });
  return () => { look.disconnect(); sizes.disconnect(); };
}
/** For a ref: watches the element as long as it is there. */
export const roomRef = (el: Element | null) => (el ? watchRoom(el) : undefined);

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
