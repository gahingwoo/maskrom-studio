// Looks at the page as it is laid out now and says what is wrong with it: text over text, cut or broken letter by
// letter, neighbours without a gap, a sideways scroll bar, a control nothing can reach, a space after a Chinese full
// stop. auditLayout and coveredControls run inside the page: page.evaluate(auditLayout).
// electron-layout-e2e.mjs asks this of the app's pages; a new page only needs a line there.

/** Every fault as "kind: where (numbers)". `loose`: a very small window (200% zoom), where a button may take two lines. */
export function auditLayout({ loose = false } = {}) {
  const out = new Set();
  const say = (kind, el, more = '') => out.add(`${kind}: ${name(el)}${more ? ` (${more})` : ''}`);
  const name = (el) => {
    const id = el.closest('[id]')?.id ?? '';
    const cls = [...el.classList].filter((c) => !/^pf-m-/.test(c)).slice(0, 2).join('.').replace(/pf-v6-c-/g, '');
    const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 32);
    return `${id ? `#${id} ` : ''}${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}${text ? ` "${text}"` : ''}`;
  };
  const styles = new Map();
  const css = (el) => { let s = styles.get(el); if (!s) styles.set(el, s = getComputedStyle(el)); return s; };
  // What is in front: the last dialog, or the page.
  const fronts = [...document.querySelectorAll('.pf-v6-c-backdrop')];
  const root = fronts.at(-1) ?? document.body;
  const floats = '.pf-v6-c-menu, .pf-v6-c-popover, .pf-v6-c-tooltip';
  /** Kept for a screen reader only. */
  const spoken = new Map();
  const onlySpoken = (el) => { if (!el) return false; if (!spoken.has(el)) spoken.set(el, css(el).clipPath !== 'none' || onlySpoken(el.parentElement)); return spoken.get(el); };
  const seen = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest('.pf-v6-screen-reader, .pf-v6-u-screen-reader, [hidden], .page-away') && !onlySpoken(el);
  const floating = (el) => el.closest(floats);
  /** What the parents that cut leave of the window for this element. */
  const clips = new Map();
  const clip = (el) => {
    if (!el || el === document.documentElement) return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    if (clips.has(el)) return clips.get(el);
    let c = clip(el.parentElement);
    const s = css(el);
    if (s.overflowX !== 'visible' || s.overflowY !== 'visible') {
      const r = el.getBoundingClientRect();
      c = { left: Math.max(c.left, r.left), top: Math.max(c.top, r.top), right: Math.min(c.right, r.right), bottom: Math.min(c.bottom, r.bottom) };
    }
    clips.set(el, c);
    return c;
  };
  const cutTo = (r, c) => ({ left: Math.max(r.left, c.left), top: Math.max(r.top, c.top), right: Math.min(r.right, c.right), bottom: Math.min(r.bottom, c.bottom) });
  const size = (r) => r.right - r.left > 1 && r.bottom - r.top > 1;
  /** What it moves with when the page is scrolled: a bar that stays in place and the text that goes under it are no neighbours. */
  const scrollers = new Map();
  const scroller = (el) => {
    if (!el) return null;
    if (!scrollers.has(el)) scrollers.set(el, el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(css(el).overflowY) ? el : scroller(el.parentElement));
    return scrollers.get(el);
  };
  /** Its edge as it is seen: the border when it has one or a colour of its own, else what is inside the padding. */
  const edge = (el) => {
    const r = el.getBoundingClientRect(), s = css(el);
    if (el.matches('img, input, textarea, button') || s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderTopWidth) || parseFloat(s.borderBottomWidth)) return r;
    return { left: r.left, right: r.right, top: r.top + parseFloat(s.paddingTop), bottom: r.bottom - parseFloat(s.paddingBottom) };
  };
  const elements = [...root.querySelectorAll('*')].filter((el) => !(el instanceof SVGElement && el.tagName !== 'svg') && seen(el));

  // Sideways scrolling, and a page wider than the window.
  for (const el of elements) if (/auto|scroll/.test(css(el).overflowX) && el.scrollWidth > el.clientWidth + 1) say('scrolls sideways', el, `${el.scrollWidth} in ${el.clientWidth}`);

  // Every line of text.
  const texts = [];
  const range = document.createRange();
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const free = '.mono, .detail, .ai-calls, .serial-log, .pf-v6-c-code-block, .pf-v6-c-clipboard-copy, .path, .boot-file, .sources, input, textarea';
  while (walk.nextNode()) {
    const node = walk.currentNode, el = node.parentElement;
    if (!node.data.trim() || !el || /^(SCRIPT|STYLE|OPTION)$/.test(el.tagName) || el instanceof SVGElement || !seen(el)) continue;
    range.selectNodeContents(node);
    const lines = [...range.getClientRects()].filter((r) => r.width > 1);
    if (!lines.length) continue;
    const c = clip(el), em = parseFloat(css(el).fontSize), left = Math.min(...lines.map((r) => r.left)), right = Math.max(...lines.map((r) => r.right));
    if (right > c.right + 1.5 || left < c.left - 1.5) say('text is cut', el, `${Math.round(left)} to ${Math.round(right)}, there is ${Math.round(c.left)} to ${Math.round(c.right)}`);
    const rows = new Set(lines.map((r) => Math.round(r.top / 4))).size;
    if (rows >= 3 && right - left < 4.5 * em && node.data.trim().length > 6) say('text in a column of single letters', el, `${rows} lines, ${Math.round(right - left)} wide`);
    if (!el.closest(free)) {
      for (const w of node.data.matchAll(/[A-Za-z]{4,}/g)) {
        range.setStart(node, w.index); range.setEnd(node, w.index + w[0].length);
        const at = [...range.getClientRects()].filter((r) => r.width > 0.5);
        if (at.length > 1 && at.at(-1).top - at[0].top > em / 2) { if (!/[/\\_.@-]/.test(node.data.slice(Math.max(0, w.index - 1), w.index + w[0].length + 1))) say('a word is broken in two', el, w[0]); break; }
      }
    }
    const button = el.closest('button, .pf-v6-c-button, .pf-v6-c-label');
    if (!loose && rows > 1 && button && !button.matches('.pf-m-link, .pf-v6-c-expandable-section__toggle, .pf-v6-c-wizard__nav-link, .pf-v6-c-wizard__toggle') && !button.closest('.pf-v6-c-expandable-section__toggle, .pf-v6-c-menu')) say('a button takes several lines', button, `${rows}`);
    const all = lines.map((r) => cutTo(r, c)).filter(size);
    if (all.length) texts.push({ el, lines: all, float: floating(el) });
  }
  const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
  for (let i = 0; i < texts.length; i++) for (let k = i + 1; k < texts.length; k++) {
    if (texts[i].float !== texts[k].float) continue;
    if (texts[i].lines.some((a) => texts[k].lines.some((b) => over(a, b)))) say('text over text', texts[i].el, name(texts[k].el));
  }

  // Boxes and controls: over each other, over a text that is not theirs, or without a gap.
  const BOX = 'button, .pf-v6-c-button, .pf-v6-c-form-control, .pf-v6-c-menu-toggle, .pf-v6-c-toggle-group, .pf-v6-c-switch, .pf-v6-c-alert, .pf-v6-c-card, .pf-v6-c-code-block, .pf-v6-c-progress, .pf-v6-c-description-list, .pf-v6-c-table, .pf-v6-c-radio, .pf-v6-c-check, .drop, .serial-log, img';
  const boxes = elements.filter((el) => el.matches(BOX) && !el.matches('.pf-m-inline, .help') && !el.closest('.pf-v6-c-modal-box__close') && !(el.matches('img') && el.closest('.brand')))
    .filter((el) => !(el.matches('button') && el.parentElement.closest('.pf-v6-c-toggle-group, .pf-v6-c-menu, .pf-v6-c-menu-toggle, .pf-v6-c-card__header, .pf-v6-c-wizard__nav')))
    .map((el) => ({ el, r: cutTo(el.getBoundingClientRect(), clip(el)), float: floating(el) })).filter((x) => size(x.r));
  /** Partly scrolled away: its edge is not its own. */
  const cut = (x) => { const r = x.el.getBoundingClientRect(); return Math.abs(r.top - x.r.top) > 1 || Math.abs(r.bottom - x.r.bottom) > 1; };
  const kin = (a, b) => a.contains(b) || b.contains(a);
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let k = i + 1; k < boxes.length; k++) {
      const b = boxes[k];
      if (a.float !== b.float || kin(a.el, b.el)) continue;
      if (over(a.r, b.r)) { say('one over the other', a.el, name(b.el)); continue; }
      const across = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), down = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      const gap = across > 2 ? -down : down > 2 ? -across : 99;
      // A list of radio buttons is one thing; its own spacing is PatternFly's.
      const need = [a.el, b.el].every((x) => x.matches('.pf-v6-c-radio, .pf-v6-c-check')) ? 3.5 : 7.5;
      if (gap < need && scroller(a.el.parentElement) === scroller(b.el.parentElement) && !cut(a) && !cut(b)) say('no gap', a.el, `${gap.toFixed(1)} to ${name(b.el)}`);
    }
    for (const t of texts) if (t.float === a.float && !a.el.contains(t.el) && !t.el.contains(a.el) && t.lines.some((l) => over(a.r, l))) say('over a text', a.el, name(t.el));
  }

  // A text and its neighbour: paragraphs, headings, labels, lists and boxes, by their boxes' edges.
  const PART = 'h1, h2, h3, h4, p, ul, ol, dl, table, .pf-v6-c-content--p, .pf-v6-c-form__label, .pf-v6-c-form__helper-text, .pf-v6-c-form__section-title, .pf-v6-c-card__title, .pf-v6-c-expandable-section, .pf-v6-c-modal-box__description, .muted, .detail, .footer-note, .pf-v6-c-alert, .pf-v6-c-card, .pf-v6-c-code-block, .pf-v6-c-progress, .pf-v6-c-switch, .pf-v6-c-toggle-group, .pf-v6-c-button:not(.pf-m-inline, .help), .pf-v6-c-form-control, .pf-v6-c-menu-toggle, .drop, .serial-log';
  const parts = elements.filter((el) => el.matches(PART) && !el.closest('.pf-v6-c-masthead, .pf-v6-c-menu, .pf-v6-c-toggle-group > *, .pf-v6-c-table > *, .pf-v6-c-wizard__toggle, .pf-v6-c-wizard__nav'))
    .map((el) => ({ el, r: cutTo(edge(el), clip(el)), full: edge(el), float: floating(el) })).filter((x) => size(x.r));
  for (const a of parts) for (const b of parts) {
    if (a === b || a.float !== b.float || kin(a.el, b.el)) continue;
    const gap = b.r.top - a.r.bottom;
    if (gap < -1 || gap >= 3.5 || Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) < 8) continue;
    if (scroller(a.el.parentElement) !== scroller(b.el.parentElement) || [a, b].some((x) => Math.abs(x.full.top - x.r.top) > 1 || Math.abs(x.full.bottom - x.r.bottom) > 1)) continue;
    say('stuck to its neighbour', a.el, `${gap.toFixed(1)} to ${name(b.el)}`);
  }

  // Lists of facts: a question mark beside its name, one line for a name, and one column of values for all lists of a page.
  const lines = (el) => { const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].filter((q) => q.width > 1 && q.height > 4).map((q) => Math.round((q.top + q.bottom) / 2 / 12))).size; };
  const values = new Map();
  for (const dl of elements.filter((el) => el.matches('.pf-v6-c-description-list.pf-m-horizontal'))) for (const g of dl.querySelectorAll('.pf-v6-c-description-list__group')) {
    const term = g.querySelector('dt'), value = g.querySelector('dd'), help = term?.querySelector('.help');
    if (!term || !value || !seen(term)) continue;
    const text = term.querySelector('.name-help, .pf-v6-c-description-list__text') ?? term, r = term.getBoundingClientRect(), v = value.getBoundingClientRect(), beside = v.top < r.bottom - 4;
    if (help) { const h = help.getBoundingClientRect(), t = document.createRange(); t.selectNodeContents(text); const f = t.getClientRects()[0]; if (f && Math.abs((h.top + h.bottom) / 2 - (f.top + f.bottom) / 2) > 10) say('a question mark away from its name', term); }
    if (!loose && innerWidth >= 900 && beside && lines(text) > 1) say('a name on several lines', term);
    if (beside) { const box = dl.closest('.confirm-body, .settings-panel') ?? dl; values.set(box, [...(values.get(box) ?? []), [v.left, term]]); }
  }
  for (const list of values.values()) { const x = Math.min(...list.map(([l]) => l)); const other = list.find(([l]) => l - x > 0.6); if (other) say('values in two columns', other[1], `${x.toFixed(1)} and ${other[0].toFixed(1)}`); }
  // The page has most of the window beside the steps' names.
  const main = document.querySelector('.pf-v6-c-wizard__main-body'), whole = document.querySelector('.pf-v6-c-wizard');
  if (main && whole && seen(main) && main.getBoundingClientRect().width < whole.getBoundingClientRect().width * 0.72) say('little room for the page', main, `${Math.round(main.getBoundingClientRect().width)} of ${Math.round(whole.getBoundingClientRect().width)}`);

  // The mark of a link that opens in the browser stays with the last letter.
  for (const el of elements) if (el.matches('.external.pf-m-inline')) {
    const words = el.querySelector('.pf-v6-c-button__text'), last = [...(words?.getClientRects() ?? [])].at(-1), mark = el.querySelector('svg')?.getBoundingClientRect();
    if (last && mark && (mark.top + mark.bottom) / 2 > last.bottom) say('the mark of a link alone on a line', el);
  }

  // Chinese needs no space after its own punctuation.
  for (const el of elements) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || el.closest('.serial-log, .ai-calls, .pf-v6-c-code-block')) continue;
    const m = /.{0,8}[\u3002\uff01\uff1f\uff1b\uff0c\uff1a\u3001\uff09] +\S.{0,8}/.exec(el.textContent);
    if (m) say('a space after Chinese punctuation', el, m[0]);
  }
  return [...out];
}

/** Controls that stay under something else (a footer, a bar) or outside the window even after scrolling to them. */
export function coveredControls() {
  const fronts = [...document.querySelectorAll('.pf-v6-c-backdrop')];
  const root = fronts.at(-1) ?? document.body;
  // An open menu lies over the page on purpose.
  if (root.querySelector('.pf-v6-c-menu, .pf-v6-c-popover')) return [];
  const was = [...root.querySelectorAll('*')].filter((e) => e.scrollTop).map((e) => [e, e.scrollTop]);
  const onlySpoken = (el) => !!el && (getComputedStyle(el).clipPath !== 'none' || onlySpoken(el.parentElement));
  const bad = [];
  for (const el of root.querySelectorAll('button, a, input, textarea, .pf-v6-c-content--p, .pf-v6-c-alert')) {
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || el.closest('.page-away, .pf-v6-c-menu, .pf-v6-screen-reader') || !el.getClientRects().length || onlySpoken(el)) continue;
    const at = el.matches('input') && el.closest('.pf-v6-c-switch, .pf-v6-c-radio, .pf-v6-c-check, .pf-v6-c-card.pf-m-selectable') || el;
    at.scrollIntoView({ block: 'nearest' });
    const r = at.getClientRects()[0];
    const y = Math.min(r.top + r.height / 2, r.top + 12), hit = document.elementFromPoint(r.left + Math.min(r.width / 2, 12), y);
    if (!hit || !(at.contains(hit) || hit.contains(at))) bad.push(`cannot be reached: ${el.id ? `#${el.id} ` : ''}"${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40)}" at ${Math.round(r.top)} of ${innerHeight}, there is ${hit ? hit.className || hit.tagName : 'nothing'}`);
  }
  for (const e of root.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0;
  for (const [e, y] of was) e.scrollTop = y;
  return bad;
}
