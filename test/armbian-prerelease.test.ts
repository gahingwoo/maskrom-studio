// Armbian's images that are only in a pre-release on GitHub (woa/armbian-prerelease.ts): which are offered, where the
// list comes from, and what the file is checked with. Names, sizes and SHA-256 of the TaishanPi 4M as GitHub had
// them on 2026-12-26 (26.11.0-trunk.179); GitHub is a pretend one here.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadReleaseFile } from '../src/main/release-download';
import { checkSigned, findOfferedArmbian, findPrerelease, listWithPrereleases, type FetchFn } from '../src/main/restore';
import { choicesFor, setMode, start } from '../src/job/choose';
import { askPrereleases, isPrereleaseId, prereleaseOffers, shortList, withPrereleases } from '../src/woa/armbian-prerelease';
import { ARMBIAN_INDEX, OFFER_ID, parseArmbianIndex, simpleOffers, type ArmbianOffer } from '../src/woa/armbian-restore';
import { CATALOG_FORMAT, CATALOG_URL, readCatalog, releaseSource, type Saved, type Store } from '../src/woa/release-source';
import type { GithubAsset, GithubRelease } from '../src/woa/releases';
import { branchOf, simpleBranches } from '../src/woa/simple-mode';
import { openPage, type Opened } from './page-harness';
import { MESSAGES } from '../src/renderer/messages';

const TAG = '26.11.0-trunk.179', SLUG = 'lckfb-taishanpi-4m';
const at = (tag: string, name: string) => `https://github.com/armbian/community/releases/download/${tag}/${name}`;
const nameOf = (tag: string, board: string, rest: string) => `Armbian_community_${tag}_${board}_${rest}.img.xz`;
const asset = (tag: string, name: string, size = 1000, digest: string | null = `sha256:${'a'.repeat(64)}`): GithubAsset => ({ name, size, browser_download_url: at(tag, name), digest });
const release = (tag: string, assets: GithubAsset[], more: Partial<GithubRelease> = {}): GithubRelease => ({ tag_name: tag, draft: false, prerelease: true, published_at: '2026-12-25T02:52:53Z', assets, ...more });
const OURS: Array<[string, number, string]> = [
  ['resolute_vendor_6.1.172_gnome_desktop', 1079669712, '3ecb769afc57bab01f886996726fc82e0bbbf0f8c6df835675933824d6c736ee'],
  ['resolute_vendor_6.1.172_kde-plasma_desktop', 1327165848, 'f82bd9f05a0c3928ecaaa13dc9f284b6a0a9c33a8b8bb2a47dd325ece34f4293'],
  ['resolute_vendor_6.1.172_minimal', 384369912, '9b47d33423a2f5069740f2e793c6af9d3af7feb30c1ed679bf4f67e634e4dde1'],
  ['trixie_vendor_6.1.172_minimal', 382149308, 'fc4055dc5169e36ff31205782c29bcb87389249b3d451cecc33c739f6e1e5da2'],
];
const four = OURS.map(([rest, size, sha]) => asset(TAG, nameOf(TAG, 'Lckfb-taishanpi-4m', rest), size, `sha256:${sha}`));
const TRUNK = release(TAG, [asset(TAG, nameOf(TAG, 'Lckfb-taishanpi-3m', 'trixie_vendor_6.1.172_minimal')), ...four, asset(TAG, nameOf(TAG, 'Bananapim7', 'trixie_vendor_6.1.172_minimal'))]);
const IDS = ['Resolute_vendor_minimal_prerelease', 'Trixie_vendor_minimal_prerelease', 'Resolute_vendor_gnome_prerelease', 'Resolute_vendor_kde-plasma_prerelease'];
const ids = (list: ArmbianOffer[]) => list.map((o) => o.id);
const one = (a: Partial<GithubAsset>) => prereleaseOffers([release(TAG, [{ ...four[0], ...a }])], SLUG);

describe('what is offered of a pre-release', () => {
  it('the four images of the TaishanPi 4M, with what GitHub says of them', () => {
    const offers = prereleaseOffers([TRUNK], SLUG);
    expect(ids(offers)).toEqual(IDS);
    expect(offers[2]).toEqual({ id: IDS[2], distro: 'resolute', branch: 'vendor', variant: 'gnome', desktop: true, version: TAG, kernel: '6.1.172', size: 1079669712, date: '2026-12-25', promoted: false, nightly: false,
      prerelease: { file: four[0].name, url: at(TAG, four[0].name), sha256: OURS[0][2], asc: null } });
    // No name the redirector of the signed images could be asked for.
    for (const id of ids(offers)) { expect(OFFER_ID.test(id)).toBe(false); expect(isPrereleaseId(id)).toBe(true); }
  });
  it('no other board\'s: the TaishanPi 1M is not the 3M or the 4M', () => {
    expect(prereleaseOffers([TRUNK], 'lckfb-taishanpi')).toEqual([]);
    expect(ids(prereleaseOffers([TRUNK], 'lckfb-taishanpi-3m'))).toEqual(['Trixie_vendor_minimal_prerelease']);
  });
  it('none without GitHub\'s SHA-256, without a size, at another address, or with more in it than Armbian', () => {
    expect(one({})).toHaveLength(1);
    for (const digest of [null, undefined, '', 'sha1:abc', `sha256:${'g'.repeat(64)}`]) expect(one({ digest })).toEqual([]);
    for (const size of [0, -1, Number.NaN]) expect(one({ size })).toEqual([]);
    const name = four[0].name;
    for (const url of [`https://example.com/${name}`, at('26.11.0-trunk.180', name), `${at(TAG, name)}?x`, at(TAG, name).replace('armbian/community', 'armbian/other'), at(TAG, name).replace('https', 'http')]) expect(one({ browser_download_url: url })).toEqual([]);
    for (const variant of ['minimal-homeassistant', 'gnome-crypt_desktop', 'minimal-grub', 'gnome']) { const n = nameOf(TAG, 'Lckfb-taishanpi-4m', `trixie_vendor_6.1.172_${variant}`); expect(one({ name: n, browser_download_url: at(TAG, n) }), variant).toEqual([]); }
  });
  it('the newest pre-release that has images for the board, in whatever order GitHub lists them; no release and no draft', () => {
    const tagged = (n: number, day: string, board: string, more: Partial<GithubRelease> = {}) => { const t = `26.11.0-trunk.${n}`; return release(t, [asset(t, nameOf(t, board, 'trixie_vendor_6.1.172_minimal'))], { published_at: `2026-12-${day}T00:00:00Z`, ...more }); };
    const board = 'Lckfb-taishanpi-4m';
    const list = [tagged(137, '30', board, { prerelease: false }), tagged(171, '16', board), tagged(180, '26', 'Bananapim7'), tagged(173, '18', board), tagged(181, '27', board, { draft: true })];
    expect(prereleaseOffers(list, SLUG).map((o) => o.version)).toEqual(['26.11.0-trunk.173']);
    // The short list for the catalog says the same, with nothing else in it.
    expect(prereleaseOffers(shortList(list), SLUG)).toEqual(prereleaseOffers(list, SLUG));
    // With the newest promoted release, which the index may not have yet.
    expect(shortList([TRUNK, ...list]).map((r) => [r.tag_name, r.prerelease, r.assets.length])).toEqual([[TAG, true, 5], ['26.11.0-trunk.137', false, 1]]);
  });
});

const index = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'armbian-images.json'), 'utf8')) as unknown;
const indexed = parseArmbianIndex(index, 'armsom-cm5-io');
const cm5 = release(TAG, ['trixie_vendor_6.1.172_minimal', 'resolute_vendor_6.1.172_cinnamon_desktop'].map((x) => asset(TAG, nameOf(TAG, 'Armsom-cm5-io', x))));
const extra = prereleaseOffers([cm5], 'armsom-cm5-io');

describe('beside Armbian\'s index', () => {
  const all = withPrereleases(indexed, extra);
  it('Advanced mode has them as extra rows after the index\'s; the same version is not there twice', () => {
    expect(ids(all)).toEqual([...ids(indexed), ...ids(extra)]);
    const same = indexed.find((o) => o.id === 'Trixie_vendor_minimal')!;
    expect(ids(withPrereleases([same], [{ ...extra[0], version: same.version }, extra[1]]))).toEqual([same.id, extra[1].id]);
  });
  it('Simple mode offers the index\'s only; without any there, the pre-release\'s', () => {
    expect(simpleOffers(all)).toEqual(simpleOffers(indexed));
    expect(branchOf(all, extra[0].id)).toBeNull();
    expect(simpleBranches([indexed.find((o) => o.branch === 'vendor')!, { ...extra[0], branch: 'edge' }])).toEqual(['vendor']);
    const only = simpleOffers(prereleaseOffers([TRUNK], SLUG));
    expect([ids(only.desktops), only.cli?.id, only.recommended]).toEqual([[IDS[2], IDS[3]], IDS[0], IDS[2]]);
  });
  it('one chosen in Advanced mode does not go along to Simple mode, unless that offers it too', () => {
    const c = { ...start('advanced'), armbian: extra[0].id };
    expect(setMode(c, 'simple', all).armbian).toBeNull();
    expect(choicesFor({ ...c, mode: 'simple' }, all).armbian).toBe('Resolute_vendor_gnome');
    expect(choicesFor(c, all).armbian).toBe(extra[0].id);
    const pre = prereleaseOffers([TRUNK], SLUG);
    expect(choicesFor(setMode({ ...c, armbian: IDS[3] }, 'simple', pre), pre).armbian).toBe(IDS[3]);
  });
  const says = (json: unknown, status = 200): FetchFn => async (url) => { expect(url).toBe(ARMBIAN_INDEX); return new Response(JSON.stringify(json), { status }); };
  const none = { assets: [] };
  it('the list: both, or one of them; an index that does not answer is no list', async () => {
    expect(ids(await listWithPrereleases('cm5io', says(index), async () => [cm5]))).toEqual(ids(all));
    expect(ids(await listWithPrereleases('tspi4m', says(none), async () => [TRUNK]))).toEqual(IDS);
    await expect(listWithPrereleases('tspi4m', says(none), async () => [])).rejects.toThrow(/^Armbian's image index lists no image for lckfb-taishanpi-4m\.$/);
    await expect(listWithPrereleases('tspi4m', says(none, 502), async () => [TRUNK])).rejects.toThrow(/Armbian answered HTTP 502/);
  });
  it('GitHub fails or is slow: the index\'s images all the same, and an error only where there is nothing else', async () => {
    const fails = async () => { throw new Error('GitHub answered 502 for the armbian/community releases'); };
    expect(await listWithPrereleases('cm5io', says(index), fails)).toEqual(indexed);
    expect(await listWithPrereleases('cm5io', says(index), () => new Promise(() => {}), 10)).toEqual(indexed);
    await expect(listWithPrereleases('tspi4m', says(none), fails)).rejects.toThrow(/lists no image for lckfb-taishanpi-4m\. Whether a pre-release has one could not be read from GitHub: GitHub answered 502/);
  });
});

/** Pages of two releases, as asked for. */
const paged = (list: GithubRelease[], page: string) => JSON.stringify(list.slice((Number(page) - 1) * 2, Number(page) * 2));
const pageOf = (url: string) => /^https:\/\/api\.github\.com\/repos\/armbian\/community\/releases\?per_page=2&page=(\d+)$/.exec(url)![1];
const older = (n: number) => release(`26.11.0-trunk.${n}`, [], { prerelease: false });

describe('GitHub\'s own list', () => {
  it('is read page by page, and a page that fails with 502 or is cut off is asked for again', async () => {
    const asked: string[] = [];
    const waits: number[] = [];
    const list = await askPrereleases(async (url) => {
      const page = pageOf(url);
      asked.push(page);
      const n = asked.filter((x) => x === page).length;
      if (page === '1' && n === 1) return { status: 502, text: '<html>' };
      if (page === '2' && n < 3) return n === 1 ? { status: 200, text: '[{"tag_name"' } : { status: 504, text: '' };
      return { status: 200, text: paged([older(120), older(130), older(137), older(138), TRUNK], page) };
    }, async (ms) => { waits.push(ms); });
    expect(asked).toEqual(['1', '1', '2', '2', '2', '3']);
    expect(waits).toEqual([1000, 1000, 2000]);
    expect(ids(prereleaseOffers(list, SLUG))).toEqual(IDS);
  });
  it('is no list when a page keeps failing, and too many requests are not made more', async () => {
    let n = 0;
    await expect(askPrereleases(async (url) => { n++; return pageOf(url) === '1' ? { status: 200, text: paged([TRUNK, older(1), older(2)], '1') } : { status: 502, text: '' }; }, async () => {})).rejects.toThrow(/GitHub answered 502/);
    expect(n).toBe(5);
    n = 0;
    await expect(askPrereleases(async () => { n++; return { status: 403, text: '' }; }, async () => {})).rejects.toThrow(/GitHub answered 403/);
    expect(n).toBe(1);
  });
});

describe('where the list comes from', () => {
  const memory = (all: Record<string, Saved> = {}): Store => ({ get: (u) => all[u] ?? null, set: (u, s) => { all[u] = s; } });
  const catalog = (more: object, made = '2026-12-26T11:30:00.000Z') => JSON.stringify({ format: CATALOG_FORMAT, made, lists: {}, files: {}, ...more });
  const source = (text: string | null, api: 'ok' | 'error', store = memory()) => {
    const calls: string[] = [];
    const s = releaseSource(async (url) => {
      calls.push(url);
      if (url === CATALOG_URL) return text === null ? new Response('', { status: 404 }) : new Response(text);
      return api === 'ok' ? new Response(paged([TRUNK], pageOf(url))) : new Response('', { status: 502 });
    }, store, { catalog: true, timeoutMs: 40, wait: async () => {}, now: () => new Date('2026-12-26T12:00:00Z') });
    return { calls, get: async () => ids(prereleaseOffers(await s.armbianPrereleases(), SLUG)) };
  };
  it('the catalog, with one request; one that says there are none is believed', async () => {
    const s = source(catalog({ armbianPrereleases: shortList([TRUNK]) }), 'ok');
    expect(await s.get()).toEqual(IDS);
    expect(s.calls).toEqual([CATALOG_URL]);
    expect(await source(catalog({ armbianPrereleases: [] }), 'ok').get()).toEqual([]);
  });
  it.each([['a catalog from before this list', catalog({})], ['no catalog', null], ['an old one', catalog({ armbianPrereleases: [] }, '2026-12-20T00:00:00.000Z')], ['a broken list', catalog({ armbianPrereleases: 'x' })]])('%s: GitHub is asked', async (_n, text) => {
    const s = source(text, 'ok');
    expect(await s.get()).toEqual(IDS);
    expect(s.calls).toHaveLength(2);
  });
  it('neither: the copy saved before, else an error', async () => {
    const store = memory();
    await source(catalog({ armbianPrereleases: shortList([TRUNK]) }), 'ok', store).get();
    expect(await source(null, 'error', store).get()).toEqual(IDS);
    await expect(source(null, 'error').get()).rejects.toThrow(/GitHub answered 502/);
  });
  it('a mistake in this list does not make the app refuse the catalog, and a file from elsewhere is not offered', async () => {
    const bad = { ...TRUNK, assets: [{ ...four[0], browser_download_url: 'https://example.com/x.img.xz' }] };
    const text = catalog({ armbianPrereleases: [bad] });
    expect(readCatalog(text)).not.toBeNull();
    expect(await source(text, 'ok').get()).toEqual([]);
  });
});

describe('the file', () => {
  const data = Buffer.from('the image'), sha256 = createHash('sha256').update(data).digest('hex');
  const offer = (more: Partial<NonNullable<ArmbianOffer['prerelease']>> = {}, size = data.length): ArmbianOffer => {
    const o = prereleaseOffers([release(TAG, [{ ...four[0], size, digest: `sha256:${sha256}` }])], SLUG)[0];
    return { ...o, prerelease: { ...o.prerelease!, ...more } };
  };
  const server = (o: { status?: number; body?: Buffer; asc?: string } = {}): FetchFn & { asked: string[] } => {
    const asked: string[] = [];
    const body = o.body ?? data;
    return Object.assign((async (url, init) => {
      asked.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('.asc')) return new Response(o.asc ?? '', { status: o.asc === undefined ? 404 : 200 });
      return new Response(init?.method === 'HEAD' || o.status ? null : new Uint8Array(body), { status: o.status ?? 200, headers: { 'content-length': String(body.length) } });
    }) as FetchFn, { asked });
  };
  it('comes from the release itself, and the redirector of the signed images is not asked', async () => {
    const s = server();
    const { image, reread } = await findOfferedArmbian('tspi4m', IDS[2], offer(), s);
    expect(reread).toBe(false);
    expect(image).toMatchObject({ file: four[0].name, url: at(TAG, four[0].name), size: data.length, sha256, asc: null, signed: null, prerelease: true, version: TAG, desktop: true });
    expect(new Set(s.asked.map((x) => x.split(' ')[1]))).toEqual(new Set([at(TAG, four[0].name)]));
  });
  it('is refused with another size, and when it is gone', async () => {
    await expect(findPrerelease('tspi4m', offer({}, 10), server())).rejects.toThrow(/another size .* Nothing was downloaded/);
    await expect(findPrerelease('tspi4m', offer(), server({ status: 404 }))).rejects.toThrow(/GitHub answered HTTP 404 .* read the list again/);
  });
  const dir = mkdtempSync(join(tmpdir(), 'armbian-pre-'));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  it('is not kept when its SHA-256 is another one', async () => {
    const a = await findPrerelease('tspi4m', offer(), server());
    const get = (body: Buffer) => downloadReleaseFile({ file: a.file, url: a.url, size: a.size, sha256: a.sha256, sample: false }, dir, () => {}, undefined, server({ body }) as never);
    await expect(get(Buffer.from('the imagE'))).rejects.toThrow(/does not match/);
    expect(readFileSync(await get(data))).toEqual(data);
  });
  it('must have a right signature where the release has one; an image of the index is never without', async () => {
    const asc = readFileSync(join(__dirname, 'fixtures', 'openpgp', 'data.bin.asc'), 'utf8');
    const listed = prereleaseOffers([release(TAG, [four[0], asset(TAG, `${four[0].name}.asc`, 800)])], SLUG)[0];
    expect(listed.prerelease!.asc).toBe(at(TAG, `${four[0].name}.asc`));
    const a = await findPrerelease('tspi4m', offer({ asc: listed.prerelease!.asc }), server({ asc }));
    expect(a.asc).toBe(asc);
    const path = join(mkdtempSync(join(tmpdir(), 'armbian-pre-')), 'x');
    writeFileSync(path, data);
    // Signed with another key than Armbian's.
    expect(await checkSigned(path, a)).toMatch(/signature does not check out/);
    await expect(findPrerelease('tspi4m', offer({ asc: listed.prerelease!.asc }), server())).rejects.toThrow(/GitHub answered HTTP 404/);
    expect(await checkSigned(path, { asc: null, prerelease: true })).toBeNull();
    expect(await checkSigned(path, { asc: null })).toMatch(/signature does not check out/);
    rmSync(join(path, '..'), { recursive: true, force: true });
  });
});

describe('on the page', () => {
  const open: Opened[] = [];
  afterEach(() => { while (open.length) open.pop()!.close(); });
  const show = async (mode: 'simple' | 'advanced', lang: 'en' | 'zh-CN', board: string, offers: ArmbianOffer[]) => {
    const found = (o: ArmbianOffer) => ({ id: o.id, branch: o.branch, file: o.prerelease?.file ?? `${o.id}.img.xz`, size: o.size, version: o.version, kernel: o.kernel, distro: o.distro, variant: o.variant, signed: o.prerelease ? null : '2026-11-20', desktop: o.desktop,
      imageBytes: 7e9, minBytes: 11e9, ...(o.prerelease ? { prerelease: { signed: false } } : {}) });
    const p = await openPage({ mode, lang, api: { listArmbian: async () => ({ offers }) as never, findArmbian: (async (_b: string, id: string) => found(offers.find((o) => o.id === id)!)) as never } });
    open.push(p);
    const next = async () => { const b = () => p.$<HTMLButtonElement>('.pf-v6-c-wizard__footer button.pf-m-primary'); await p.until(() => b() && !b()!.disabled, 'Next'); await p.next(); };
    const s = mode === 'simple' ? 's-' : '';
    await p.click(mode === 'simple' ? `#s-board-input-${board}` : `#board-${board}`); await next();
    await p.click(`#${s}task-armbian`); if (mode === 'advanced') await next();
    await p.until(() => p.text().includes(offers[0].version) || p.$(`#offer-${offers[0].id}`), 'the images');
    return p;
  };
  const times = (text: string, what: string) => text.split(what).length - 1;
  it.each(['en', 'zh-CN'] as const)('Simple mode, TaishanPi 4M (%s): the same cards, marked, and once what was checked', async (lang) => {
    const p = await show('simple', lang, 'tspi4m', prereleaseOffers([TRUNK], SLUG));
    const cards = [...p.doc.querySelectorAll('[id^="s-armbian-input-"]')].map((x) => x.id);
    expect(cards).toEqual([IDS[2], IDS[3], IDS[0]].map((id) => `s-armbian-input-${id}`));
    expect(p.$<HTMLInputElement>(`[id="s-armbian-input-${IDS[2]}"]`)!.checked).toBe(true);
    for (const id of [IDS[2], IDS[3], IDS[0]]) expect(p.$(`[id="s-armbian-${id}"]`)!.textContent).toContain(MESSAGES['tier.prerelease'][lang]);
    expect(times(p.text(), MESSAGES['armbian.prerelease.checks'][lang])).toBe(1);
  }, 60000);
  it('Advanced mode: extra rows; what is checked goes with the image chosen', async () => {
    const p = await show('advanced', 'en', 'cm5io', withPrereleases(indexed, extra));
    expect(p.$(`[id="offer-${extra[1].id}"]`)!.textContent).toContain('Prerelease');
    expect(p.text()).toContain(MESSAGES['restore.checks'].en);
    expect(p.text()).not.toContain(MESSAGES['armbian.prerelease.checks'].en);
    // trunk.137, the index's: its first start does not ask for a kernel; trunk.179's does.
    expect(p.text()).toContain(MESSAGES['restore.kernels'].en);
    expect(p.text()).not.toContain(MESSAGES['armbian.kernelLater'].en);
    await p.click(`[id="offer-${extra[1].id}"] input`);
    await p.until(() => p.text().includes(MESSAGES['armbian.prerelease.checks'].en), 'the other words');
    expect(p.text()).not.toContain(MESSAGES['restore.checks'].en);
    expect(p.text()).not.toContain(MESSAGES['restore.signed'].en);
    expect(p.text()).toContain(MESSAGES['armbian.kernelLater'].en);
  }, 60000);
});
