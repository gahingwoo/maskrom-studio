// Boards with images of one kernel and of two (armbian.github.io#631): what is recommended, what the pages offer and
// say, and that no choice is kept that they do not show. Mainline is the recommended kernel wherever there are images
// with it; the lists are as Armbian has them for the boards, or will have them.
import { afterEach, describe, expect, it } from 'vitest';
import { choicesFor, setMode, start } from '../src/job/choose';
import { MESSAGES } from '../src/renderer/messages';
import { format } from '../src/shared/i18n';
import { offerOrder, recommendedBranch, simpleOffers, type ArmbianOffer } from '../src/woa/armbian-restore';
import { branchOf, onlyWith, simpleBranches, switchBranch } from '../src/woa/simple-mode';
import { openPage, type Opened } from './page-harness';

type Row = [distro: string, branch: string, variant: string, promoted?: boolean];
const list = (...rows: Row[]): ArmbianOffer[] => rows.map(([distro, branch, variant, promoted = false]): ArmbianOffer => ({
  id: `${distro[0].toUpperCase()}${distro.slice(1)}_${branch}_${variant}`, distro, branch, variant, desktop: variant !== 'minimal', version: '26.11.0-trunk.181', kernel: branch === 'vendor' ? '6.1.172' : branch === 'current' ? '6.18.2' : '7.4.0',
  size: 4e8, date: '2026-12-26', promoted, nightly: false })).sort(offerOrder);
const full = (branch: string, promoted = false): Row[] => [['trixie', branch, 'minimal', promoted], ['resolute', branch, 'minimal'], ['resolute', branch, 'gnome', promoted], ['resolute', branch, 'kde-plasma']];
const some = (branch: string): Row[] => [['trixie', branch, 'minimal'], ['resolute', branch, 'gnome']];
const LISTS = {
  'vendor only (CM5-IO, Orange Pi 5 Pro)': list(...full('vendor', true)),
  'edge only (TaishanPi 1M)': list(...full('edge', true)),
  'both in full (ROCK 4D)': list(...full('vendor', true), ...full('edge')),
  'edge with some of them (TaishanPi 3M and 4M)': list(...full('vendor', true), ...some('edge')),
  'vendor with some of them (TaishanPi 1M)': list(...full('edge', true), ...some('vendor')),
  'current beside vendor': list(...full('vendor', true), ...some('current')),
  'all three': list(...full('vendor', true), ...full('current'), ...some('edge')),
  // Its GNOME was not built, on one kernel or the other.
  'no GNOME with edge': list(...full('vendor', true), ['trixie', 'edge', 'minimal'], ['resolute', 'edge', 'kde-plasma']),
  'no GNOME with vendor': list(['trixie', 'vendor', 'minimal', true], ['resolute', 'vendor', 'kde-plasma'], ...some('edge')),
};
type Name = keyof typeof LISTS;
const cards = (offers: ArmbianOffer[], branch?: string) => { const s = simpleOffers(offers, branch); return [...s.desktops, ...(s.cli ? [s.cli] : [])].map((o) => o.id); };

describe('the recommended kernel and image', () => {
  it.each<[Name, string[], string]>([
    ['vendor only (CM5-IO, Orange Pi 5 Pro)', ['vendor'], 'Resolute_vendor_gnome'],
    ['edge only (TaishanPi 1M)', ['edge'], 'Resolute_edge_gnome'],
    ['both in full (ROCK 4D)', ['edge', 'vendor'], 'Resolute_edge_gnome'],
    ['edge with some of them (TaishanPi 3M and 4M)', ['edge', 'vendor'], 'Resolute_edge_gnome'],
    ['vendor with some of them (TaishanPi 1M)', ['edge', 'vendor'], 'Resolute_edge_gnome'],
    ['current beside vendor', ['current', 'vendor'], 'Resolute_current_gnome'],
    ['all three', ['edge', 'current', 'vendor'], 'Resolute_edge_gnome'],
    ['no GNOME with edge', ['edge', 'vendor'], 'Resolute_edge_kde-plasma'],
    ['no GNOME with vendor', ['edge', 'vendor'], 'Resolute_edge_gnome'],
  ])('%s: %j, %s', (name, branches, best) => {
    const offers = LISTS[name as Name];
    expect(simpleBranches(offers)).toEqual(branches);
    expect(recommendedBranch(offers)).toBe(branches[0]);
    expect(simpleOffers(offers).recommended).toBe(best);
    // Every kernel that is offered has cards, each of its own kernel, and its recommended one is a card.
    for (const br of branches) {
      expect(cards(offers, br).length).toBeGreaterThan(0);
      expect(cards(offers, br).map((id) => branchOf(offers, id)).filter((x) => x !== br)).toEqual([]);
      expect(cards(offers, br)).toContain(simpleOffers(offers, br).recommended);
    }
    // Both tasks, both modes: beside Windows, Advanced mode has the person choose.
    for (const mode of ['simple', 'advanced'] as const) {
      const c = choicesFor({ ...start(mode), board: 'tspi3m', task: 'armbian' }, offers);
      expect([c.armbian, c.hybridImage]).toEqual([best, mode === 'simple' ? best : null]);
      expect(choicesFor({ ...start(mode), board: 'tspi3m', task: 'add-armbian' }, offers).armbian).toBe(best);
    }
  });
  it('nothing in the list: nothing to choose', () => {
    expect([simpleBranches([]), cards([]), onlyWith([], 'edge')]).toEqual([[], [], []]);
  });
  it('a kernel the app does not know is offered only where there is no other', () => {
    expect(simpleBranches(list(...full('legacy')))).toEqual(['legacy']);
    expect(cards(list(...full('legacy')))).toHaveLength(3);
    const both = list(...full('legacy', true), ...some('edge'));
    expect(simpleBranches(both)).toEqual(['edge']);
    // Chosen in Advanced mode, it does not stay behind Simple mode's cards.
    const c = { ...start('advanced'), board: 'tspi3m' as const, task: 'armbian' as const, armbian: 'Resolute_legacy_gnome' };
    expect(choicesFor(c, both).armbian).toBe('Resolute_legacy_gnome');
    expect(setMode(c, 'simple', both).armbian).toBeNull();
    expect(choicesFor({ ...c, mode: 'simple' }, both).armbian).toBe('Resolute_edge_gnome');
  });
});

describe('changing the kernel', () => {
  const every = Object.entries(LISTS).filter(([, offers]) => simpleBranches(offers).length > 1);
  it.each(every)('%s: always to a card that is shown, of the same desktop where there is one', (_name, offers) => {
    for (const from of simpleBranches(offers)) for (const id of cards(offers, from)) for (const to of simpleBranches(offers)) {
      const next = switchBranch(offers, id, to, simpleOffers(offers, to));
      expect(cards(offers, to)).toContain(next);
      const was = offers.find((o) => o.id === id)!, is = offers.find((o) => o.id === next)!;
      if (cards(offers, to).some((x) => offers.find((o) => o.id === x)!.variant === was.variant)) expect(is.variant).toBe(was.variant);
      else expect(next).toBe(simpleOffers(offers, to).recommended);
    }
  });
  it('what only the other kernel has is named', () => {
    const partial = LISTS['edge with some of them (TaishanPi 3M and 4M)'];
    expect(onlyWith(partial, 'edge')).toEqual([{ branch: 'vendor', variants: ['kde-plasma'] }]);
    expect(onlyWith(partial, 'vendor')).toEqual([]);
    expect(onlyWith(LISTS['no GNOME with vendor'], 'edge')).toEqual([{ branch: 'vendor', variants: ['kde-plasma'] }]);
    expect(onlyWith(LISTS['both in full (ROCK 4D)'], 'edge')).toEqual([]);
    expect(onlyWith(list(...some('edge'), ['resolute', 'vendor', 'gnome']), 'vendor')).toEqual([{ branch: 'edge', variants: [null] }]);
  });
  it('an image that is gone from the list is replaced by the recommended one', () => {
    const c = { ...start('simple'), board: 'tspi4m' as const, task: 'armbian' as const, armbian: 'Resolute_vendor_kde-plasma', hybridImage: 'Resolute_vendor_kde-plasma' };
    const now = choicesFor(c, LISTS['edge only (TaishanPi 1M)']);
    expect([now.armbian, now.hybridImage]).toEqual(['Resolute_edge_gnome', 'Resolute_edge_gnome']);
    // Beside Windows in Advanced mode it has to be chosen again.
    expect(choicesFor({ ...c, mode: 'advanced' }, LISTS['edge only (TaishanPi 1M)']).hybridImage).toBeNull();
    // One that is still there stays, recommended or not.
    expect(choicesFor(c, LISTS['both in full (ROCK 4D)']).armbian).toBe('Resolute_vendor_kde-plasma');
  });
});

describe('on the page', () => {
  const open: Opened[] = [];
  afterEach(() => { while (open.length) open.pop()!.close(); });
  const show = async (mode: 'simple' | 'advanced', offers: ArmbianOffer[], lang: 'en' | 'zh-CN' = 'en') => {
    const found = (o: ArmbianOffer) => ({ id: o.id, branch: o.branch, file: `${o.id}.img.xz`, size: o.size, version: o.version, kernel: o.kernel, distro: o.distro, variant: o.variant, signed: '2026-12-26', desktop: o.desktop, imageBytes: 7e9, minBytes: 11e9 });
    const p = await openPage({ mode, lang, api: { listArmbian: async () => ({ offers }) as never, findArmbian: (async (_b: string, id: string) => found(offers.find((o) => o.id === id)!)) as never } });
    open.push(p);
    const next = async () => { const b = () => p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary'); await p.until(() => b() && !b()!.disabled, 'Next'); await p.next(); };
    await p.click(mode === 'simple' ? '#s-board-input-tspi3m' : '#board-tspi3m'); await next();
    const t = (key: string, vars?: Record<string, string>) => format(MESSAGES[key][lang], vars);
    const chosen = (name = 's-armbian') => [...p.doc.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)].filter((x) => x.checked).map((x) => x.id);
    const looked = () => p.calls.filter(([n]) => n === 'findArmbian').at(-1)?.[1][1];
    return { p, next, t, chosen, looked };
  };
  const partial = LISTS['edge with some of them (TaishanPi 3M and 4M)'];
  /** The kernel, the cards and the line under them; for Armbian alone and beside Windows. */
  const kernels = async ({ p, t, chosen, looked }: Awaited<ReturnType<typeof show>>) => {
    await p.until(() => chosen().length === 1, 'an image');
    const radios = () => [...p.doc.querySelectorAll<HTMLInputElement>('input[name="s-branch"]')].map((x) => [x.id, x.checked]);
    expect(radios()).toEqual([['s-branch-edge', true], ['s-branch-vendor', false]]);
    expect(p.text().split(t('s.branch.recommended', { name: t('s.branch.edge') })).length).toBe(2);
    expect(p.text()).not.toContain(t('s.branch.recommended', { name: t('s.branch.vendor') }));
    expect(chosen()).toEqual(['s-armbian-input-Resolute_edge_gnome']);
    const also = t('s.branch.also', { kernel: t('s.branch.vendor'), what: 'KDE Plasma' });
    expect(p.$('#s-branch-also-vendor')!.textContent).toContain(also);
    await p.click('#s-branch-vendor');
    expect(chosen()).toEqual(['s-armbian-input-Resolute_vendor_gnome']);
    expect(p.$('#s-branch-also-vendor')).toBeNull();
    await p.click('[id="s-armbian-input-Resolute_vendor_kde-plasma"]');
    expect(chosen()).toEqual(['s-armbian-input-Resolute_vendor_kde-plasma']);
    // KDE is not there with mainline: another card is chosen, and that is the image that is looked up.
    await p.click('#s-branch-edge');
    expect(chosen()).toEqual(['s-armbian-input-Resolute_edge_gnome']);
    await p.until(() => looked() === 'Resolute_edge_gnome', 'its file');
  };
  it.each(['en', 'zh-CN'] as const)('Simple mode, Armbian alone (%s)', async (lang) => {
    const o = await show('simple', partial, lang);
    await o.p.click('#s-task-armbian');
    await kernels(o);
  }, 60000);
  it('Simple mode, Windows and Armbian', async () => {
    const o = await show('simple', partial);
    await o.p.click('#s-task-windows');
    await o.p.click('#s-win');
    await o.p.click('#s-systems-both');
    await kernels(o);
  }, 60000);
  it('Simple mode with one kernel asks for none', async () => {
    for (const name of ['vendor only (CM5-IO, Orange Pi 5 Pro)', 'edge only (TaishanPi 1M)'] as Name[]) {
      const { p, chosen } = await show('simple', LISTS[name]);
      await p.click('#s-task-armbian');
      await p.until(() => chosen().length === 1, 'an image');
      expect(p.$('input[name="s-branch"]')).toBeNull();
      expect(p.$('[id^="s-branch-also"]')).toBeNull();
    }
  }, 60000);
  it.each(['armbian', 'add-armbian'])('Advanced mode, %s: our mark and Armbian\'s, and what is said of the kernels', async (task) => {
    const { p, next, t, chosen } = await show('advanced', partial);
    await p.click(`#task-${task}`); await next();
    await p.until(() => p.$('#offer-Resolute_edge_gnome') && p.text().includes('Resolute_edge_gnome.img.xz'), 'the image');
    const row = (id: string) => p.$(`[id="offer-${id}"]`)!;
    expect(row('Resolute_edge_gnome').querySelector('input')!.checked).toBe(true);
    expect(row('Resolute_edge_gnome').textContent).toContain(`(${t('restore.recommended')})`);
    expect(row('Resolute_vendor_gnome').textContent).toContain(`(${t('restore.promoted')})`);
    expect(row('Resolute_vendor_gnome').textContent).not.toContain(t('restore.recommended'));
    expect(p.$('#armbian-kernels')!.textContent).toBe(`${t('restore.kernels')} ${t('armbian.kernelLater')}`);
    expect(chosen('nothing')).toEqual([]);
  }, 60000);
  it('Advanced mode, only the maker\'s kernel: mainline is not recommended, only that it can be had later', async () => {
    const { p, next, t } = await show('advanced', LISTS['vendor only (CM5-IO, Orange Pi 5 Pro)']);
    await p.click('#task-armbian'); await next();
    await p.until(() => p.$('#armbian-kernels'), 'the note');
    expect(p.$('#armbian-kernels')!.textContent).toBe(t('armbian.kernelLater'));
    expect(p.$('[id="offer-Resolute_vendor_gnome"]')!.textContent).toContain(`(${t('restore.recommended')}, ${t('restore.promoted')})`);
  }, 60000);
});
