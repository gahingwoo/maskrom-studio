// The hours after Armbian publishes a release, with canned answers as they were on 2026-12-27: its index has the new
// one, its redirector still has an old file or none; or GitHub has the release and the index does not. The person gets
// the file of the list that is shown, with every check, or a sentence in the page's language.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { choicesFor, start } from '../src/job/choose';
import { findDirect, findOfferedArmbian, listWithPrereleases, type FetchFn } from '../src/main/restore';
import { MESSAGE_PATTERNS } from '../src/renderer/messages';
import { translateMessage } from '../src/shared/i18n';
import { newerBuild, prereleaseOffers, releasedOffers, shortList, withPrereleases } from '../src/woa/armbian-prerelease';
import { ARMBIAN_INDEX, hasKernelChoice, parseArmbianIndex, simpleOffers, simplePool, type ArmbianOffer } from '../src/woa/armbian-restore';
import type { GithubRelease } from '../src/woa/releases';
import { branchOf, simpleBranches } from '../src/woa/simple-mode';

const asc = readFileSync(join(__dirname, 'fixtures', 'openpgp', 'Armbian_community_26.11.0-trunk.137_Lckfb-taishanpi-3m_trixie_vendor_6.1.172_minimal.img.xz.asc'), 'utf8');
const SLUG = 'lckfb-taishanpi-4m', ID = 'Resolute_vendor_gnome';
const trunk = (n: number) => `26.11.0-trunk.${n}`;
const file = (n: number, board = 'Lckfb-taishanpi-4m', rest = 'resolute_vendor_6.1.172_gnome_desktop') => `Armbian_community_${trunk(n)}_${board}_${rest}.img.xz`;
const onGithub = (n: number, name = file(n)) => `https://github.com/armbian/community/releases/download/${trunk(n)}/${name}`;
const onCache = (name: string) => `https://cache.armbian.com/artifacts/${SLUG}/archive/${name}`;
const redirect = `https://dl.armbian.com/${SLUG}/${ID}`;
const sha = (n: number) => String(n).padStart(64, '0');
const size = (n: number) => n * 1000;
/** One entry of the index, as Armbian writes it. */
const entry = (n: number, more: object = {}) => ({ board_slug: SLUG, armbian_version: trunk(n), file_url: onGithub(n), file_url_asc: `${onCache(file(n))}.asc`, file_url_sha: `${onCache(file(n))}.sha`, redi_url: redirect,
  file_size: String(size(n)), file_date: '2026-12-26T23:58:11Z', distro: 'resolute', branch: 'vendor', variant: 'gnome', file_application: '', promoted: 'true', file_extension: 'img.xz', kernel_version: '6.1.172', ...more });
const offerOf = (n: number, more: object = {}): ArmbianOffer => parseArmbianIndex({ assets: [entry(n, more)] }, SLUG)[0];

interface World { /** What the redirector has: a build, or an HTTP status. */ redirector: number; index?: number; /** What is on GitHub; null: it cannot be reached. */ github: number[] | null; mirror?: string }
function world(w: World, change: (url: string, method: string) => Response | null = () => null): { fetch: FetchFn; asked: string[] } {
  const asked: string[] = [];
  const answer = (body: string | null, init: ResponseInit, url: string) => { const r = new Response(body, init); Object.defineProperty(r, 'url', { value: url }); return r; };
  const fetch: FetchFn = async (url, init) => {
    const method = init?.method ?? 'GET';
    asked.push(`${method} ${url}`);
    const changed = change(url, method);
    if (changed) return changed;
    if (url === ARMBIAN_INDEX) return new Response(JSON.stringify({ assets: w.index ? [entry(w.index)] : [] }));
    if (url.startsWith('https://dl.armbian.com/')) {
      if (w.redirector >= 400) return new Response('not here', { status: w.redirector });
      if (url.endsWith('.sha')) return new Response(`${sha(w.redirector)} ${file(w.redirector)}\n`);
      if (url.endsWith('.asc')) return new Response(asc);
      const to = w.mirror ?? onGithub(w.redirector);
      if (to.startsWith('https://github.com/') && !w.github) throw new Error('net::ERR_CONNECTION_TIMED_OUT');
      return answer(null, { headers: { 'content-length': String(size(w.redirector)) } }, to);
    }
    const n = Number(/trunk\.(\d+)/.exec(url)![1]);
    if (url === `${onCache(file(n))}.sha`) return new Response(`${sha(n)} ${file(n)}\n`);
    if (url === `${onCache(file(n))}.asc`) return new Response(asc);
    if (url.startsWith('https://github.com/')) {
      if (!w.github) throw new Error('net::ERR_CONNECTION_TIMED_OUT');
      if (!w.github.includes(n)) return new Response(null, { status: 404 });
      return answer(null, { headers: { 'content-length': String(size(n)) } }, 'https://release-assets.githubusercontent.com/x');
    }
    return answer(null, { status: 200 }, url);
  };
  return { fetch, asked };
}
const find = (offer: ArmbianOffer, fetch: FetchFn) => findOfferedArmbian('tspi4m', ID, offer, fetch);
const zh = (e: unknown) => translateMessage((e as Error).message, MESSAGE_PATTERNS, 'zh-CN');

describe('the index has the release, the redirector does not', () => {
  it.each([['an older file', 137], ['HTTP 404', 404], ['HTTP 502', 502]])('%s: the file of the index entry, with its own .sha and signature', async (_n, redirector) => {
    const s = world({ redirector, github: [137, 181] });
    const { image, reread } = await find(offerOf(181), s.fetch);
    expect(reread).toBe(false);
    expect(image).toMatchObject({ board: 'tspi4m', id: ID, file: file(181), url: onGithub(181), size: size(181), sha256: sha(181), asc, version: trunk(181), distro: 'resolute', branch: 'vendor', variant: 'gnome', desktop: true });
    expect(s.asked).toContain(`GET ${onCache(file(181))}.sha`);
    expect(s.asked).not.toContain(`GET ${ARMBIAN_INDEX}`);
  });
  it('the redirector has the right file: it is taken from there, and GitHub is not asked', async () => {
    const mirror = `https://mirror.example/${file(181)}`;
    const s = world({ redirector: 181, github: null, mirror });
    expect((await find(offerOf(181), s.fetch)).image).toMatchObject({ url: mirror, version: trunk(181) });
    expect(s.asked.filter((x) => x.includes('github.com/armbian'))).toEqual([]);
  });
  it('GitHub cannot be reached and the redirector has an old file: that is said, and the old file is not taken', async () => {
    for (const redirector of [137, 404]) await expect(find(offerOf(181), world({ redirector, github: null, index: 181 }).fetch)).rejects.toThrow(/net::ERR_CONNECTION_TIMED_OUT/);
  });
});

describe('the index is older than the files', () => {
  it('the file it names is still there: the version that the list shows', async () => {
    const r = await find(offerOf(179), world({ redirector: 181, github: [179, 181], index: 181 }).fetch);
    expect(r).toMatchObject({ reread: false, image: { version: trunk(179), url: onGithub(179), sha256: sha(179) } });
  });
  it('it is gone: the index is read again, and the file must be the one it names now', async () => {
    const s = world({ redirector: 181, github: [181], index: 181 });
    expect(await find(offerOf(179), s.fetch)).toMatchObject({ reread: true, image: { version: trunk(181) } });
    expect(await find(offerOf(179), world({ redirector: 404, github: [181], index: 181 }).fetch)).toMatchObject({ reread: true, image: { version: trunk(181), url: onGithub(181) } });
    // The index still has the old one, or a third one that is nowhere.
    for (const index of [179, 183]) await expect(find(offerOf(179), world({ redirector: 181, github: [181], index }).fetch)).rejects.toThrow(/GitHub answered HTTP 404/);
  });
});

describe('the addresses of the index', () => {
  it('are used only where Armbian keeps such files, and under this image\'s name', () => {
    expect(offerOf(181).direct).toEqual({ file: file(181), url: onGithub(181), sha: `${onCache(file(181))}.sha`, asc: `${onCache(file(181))}.asc` });
    const archive = `https://dl.armbian.com/${SLUG}/archive/${file(181)}`;
    expect(offerOf(181, { file_url: archive, file_url_sha: `${archive}.sha`, file_url_asc: `${archive}.asc` }).direct?.url).toBe(archive);
    const other = file(181, 'Lckfb-taishanpi-3m'), edge = file(181, undefined, 'resolute_edge_7.4.0_gnome_desktop');
    for (const bad of [{ file_url: `https://example.com/${file(181)}` }, { file_url: onGithub(181).replace('https', 'http') }, { file_url: onGithub(181).replace('/community/', '/other/') }, { file_url: onGithub(180, file(181)) }, { file_url: onGithub(181, file(180)) },
      { file_url: onGithub(181, other) }, { file_url: onGithub(181, edge) }, { file_url: `${onGithub(181)}?x` }, { file_url_sha: `https://example.com/${file(181)}.sha` }, { file_url_asc: '' }, { file_url: undefined }]) {
      // The offer stays, and the redirector is its only way.
      expect(offerOf(181, bad)).toMatchObject({ id: ID, version: trunk(181) });
      expect(offerOf(181, bad).direct, JSON.stringify(bad)).toBeUndefined();
    }
  });
  it('the real index, as it was saved: every image has them', () => {
    const all = parseArmbianIndex(JSON.parse(readFileSync(join(__dirname, 'fixtures', 'armbian-images.json'), 'utf8')), 'lckfb-taishanpi-3m');
    expect(all.length).toBeGreaterThan(0);
    expect(all.filter((o) => !o.direct)).toEqual([]);
  });
  const refused = async (change: (url: string, method: string) => Response | null, o = offerOf(181)) => findDirect('tspi4m', o, world({ redirector: 404, github: [181] }, change).fetch).then(() => 'taken', (e: Error) => e.message);
  it('and what is there is checked: the .sha, the size, the signature, where GitHub sends the download', async () => {
    expect(await refused((u) => (u.endsWith('.sha') ? new Response(`${sha(181)} ${file(180)}\n`) : null))).toMatch(/\.sha file is not the one of/);
    expect(await refused((u) => (u.endsWith('.sha') ? new Response('<html>') : null))).toMatch(/could not be read/);
    expect(await refused((u) => (u.endsWith('.asc') ? new Response('<html>') : null))).toMatch(/OpenPGP signature of the image could not be read/);
    expect(await refused((_u, m) => (m === 'HEAD' ? new Response(null, { headers: { 'content-length': '5' } }) : null))).toMatch(/another size than Armbian's list/);
    expect(await refused((_u, m) => { if (m !== 'HEAD') return null; const r = new Response(null, { headers: { 'content-length': String(size(181)) } }); Object.defineProperty(r, 'url', { value: 'https://example.com/x' }); return r; })).toMatch(/was sent to example\.com/);
    // GitHub's own SHA-256, where it is known, is the .sha's.
    const o = offerOf(181);
    expect(await refused(() => null, { ...o, direct: { ...o.direct!, sha256: sha(181) } })).toBe('taken');
    expect(await refused(() => null, { ...o, direct: { ...o.direct!, sha256: sha(180) } })).toMatch(/\.sha file is not the one of/);
  });
});

const release = (n: number, prerelease: boolean, day: string, names = [file(n)]): GithubRelease => ({ tag_name: trunk(n), draft: false, prerelease, published_at: `2026-12-${day}T00:00:00Z`,
  assets: names.map((name) => ({ name, size: size(n), browser_download_url: onGithub(n, name), digest: `sha256:${sha(n)}` })) });
const listed = (index: ArmbianOffer[], releases: GithubRelease[]) => withPrereleases(index, prereleaseOffers(releases, SLUG), releasedOffers(releases, SLUG)).map((o) => `${o.id} ${o.version.slice(14)}`);
const minimal = 'resolute_vendor_6.1.172_minimal';

describe('releases on GitHub beside the index', () => {
  it('a pre-release that is older than the index is not listed, a newer one is', () => {
    expect(listed([offerOf(181)], [release(181, false, '26'), release(179, true, '25')])).toEqual([`${ID} 181`]);
    expect(listed([offerOf(181)], [release(181, true, '26')])).toEqual([`${ID} 181`]);
    expect(listed([offerOf(181)], [release(183, true, '28')])).toEqual([`${ID} 181`, `${ID}_prerelease 183`]);
    // Nor another image of the old one.
    expect(listed([offerOf(181)], [release(179, true, '25', [file(179, undefined, minimal)])])).toEqual([`${ID} 181`]);
  });
  it('a promoted release that is not in the index yet is offered in its place, and the pre-release before it is not', () => {
    const all = [release(181, false, '26', [file(181), file(181, undefined, minimal)]), release(179, true, '25')];
    expect(listed([], all)).toEqual(['Resolute_vendor_minimal 181', `${ID} 181`]);
    expect(listed([offerOf(137)], all)).toEqual(['Resolute_vendor_minimal 181', `${ID} 181`]);
    expect(listed([offerOf(137)], [...all, release(183, true, '28')])).toEqual(['Resolute_vendor_minimal 181', `${ID} 181`, `${ID}_prerelease 183`]);
    // Once the index has it, the index alone says what there is.
    expect(listed([offerOf(181)], all)).toEqual([`${ID} 181`]);
    expect(listed([offerOf(183)], all)).toEqual([`${ID} 183`]);
    // The catalog's short list says the same.
    expect(listed([], shortList(all))).toEqual(listed([], all));
    expect(withPrereleases([offerOf(137)], [], releasedOffers(all, SLUG)).find((o) => o.id === ID)).toMatchObject({ promoted: true, direct: { url: onGithub(181), sha256: sha(181) } });
  });
  it('such an image is found, signed as those of the index', async () => {
    const s = world({ redirector: 404, github: [181] });
    const [offer] = await listWithPrereleases('tspi4m', s.fetch, async () => [release(181, false, '26')]);
    expect(offer.prerelease).toBeUndefined();
    const { image } = await find(offer, s.fetch);
    expect(image).toMatchObject({ url: onGithub(181), sha256: sha(181), asc });
    expect(image.prerelease).toBeUndefined();
  });
  it('builds are compared by their number, not as text; a release and a trunk build by their dates', () => {
    const b = (version: string, date = '2026-12-01') => ({ version, date });
    expect(newerBuild(b(trunk(181)), b(trunk(99)))).toBeGreaterThan(0);
    expect(newerBuild(b('26.11.10'), b('26.11.3'))).toBeGreaterThan(0);
    expect(newerBuild(b('27.2.0-trunk.4'), b(trunk(400)))).toBeGreaterThan(0);
    expect(newerBuild(b(trunk(181)), b(trunk(181), '2026-12-09'))).toBe(0);
    expect(newerBuild(b(trunk(181), '2026-12-26'), b('26.11.3', '2026-11-25'))).toBeGreaterThan(0);
  });
});

describe('a board that has only edge images', () => {
  const edge = (variant: string, promoted: boolean) => offerOf(185, { branch: 'edge', variant, promoted: String(promoted), kernel_version: '7.4.0', redi_url: `https://dl.armbian.com/${SLUG}/Resolute_edge_${variant}` });
  const all = [edge('minimal', true), edge('gnome', true), edge('kde-plasma', false)];
  it('Simple mode offers all of them, recommends Armbian\'s, and asks for no kernel', () => {
    expect(simpleBranches(all)).toEqual(['edge']);
    const s = simpleOffers(all);
    expect([s.desktops.map((o) => o.id), s.cli?.id, s.recommended]).toEqual([['Resolute_edge_gnome', 'Resolute_edge_kde-plasma'], 'Resolute_edge_minimal', 'Resolute_edge_gnome']);
    expect(simpleOffers(all, 'edge')).toEqual(s);
    expect(branchOf(all, s.recommended)).toBe('edge');
    expect(choicesFor({ ...start('simple'), board: 'tspi4m', task: 'armbian' }, all).armbian).toBe('Resolute_edge_gnome');
    // One chosen from the list before is no choice any more.
    expect(choicesFor({ ...start('simple'), board: 'tspi4m', task: 'armbian', armbian: ID }, all).armbian).toBe('Resolute_edge_gnome');
  });
  it('the TaishanPi 4M in Simple mode: the index\'s images, no pre-release', () => {
    const list = withPrereleases([offerOf(181)], prereleaseOffers([release(183, true, '28')], SLUG));
    expect(simplePool(list).map((o) => o.version)).toEqual([trunk(181)]);
    expect(simpleOffers(list).recommended).toBe(ID);
  });
});

it('another kernel at the first start: from trunk.171 on, not in 26.11 releases, and not for a version that is not known', () => {
  for (const v of [trunk(171), trunk(181), '26.12.0-trunk.1', '27.2.0', '27.2.1-trunk.3']) expect(hasKernelChoice(v), v).toBe(true);
  for (const v of [trunk(137), trunk(170), '26.11.3', '26.11.10', '26.8.2', '25.12.0-trunk.400', '', undefined, 'x']) expect(hasKernelChoice(v), String(v)).toBe(false);
});

describe('in the Chinese page', () => {
  /** Every message the two files can give: what stands in Error(...), and the sentences that are returned; what is filled in becomes a sample. */
  const messages = (f: string): string[] => {
    const text = readFileSync(join(__dirname, '..', 'src', f), 'utf8');
    const quoted = [...text.matchAll(/`((?:[^`\\]|\\.)*)`|'((?:[^'\\\n]|\\.)*)'/g)].map((m) => ({ at: m.index, end: m.index + m[0].length, text: (m[1] ?? m[2]).replace(/\\'/g, '\'') }));
    const errors = [...text.matchAll(/new Error\(/g)].map((m) => m.index + m[0].length);
    // A call instead of a sentence: its sentence is found by itself below.
    const direct = errors.filter((at) => !/^(?:differs|notListed|e\b|String)/.test(text.slice(at))).map((at) => { const q = quoted.find((x) => x.at === at); expect(q, `${f}: ${text.slice(at, at + 80)}`).toBeTruthy(); return q!.text; });
    return [...new Set([...direct, ...quoted.map((q) => q.text).filter((x) => /^[A-Z$].{12,}\.(?: |$)/.test(x) && /[a-z] [a-z]/.test(x))])]
      .map((x) => x.replace(/\$\{github \? 'GitHub' : 'Armbian'\}|\$\{who\}/, 'GitHub').replace(/\$\{[^}]*status\}/, '404').replace(/\$\{ANSWER_MS[^}]*\}/, '30').replace(/\$\{what\}/, 'size').replace(/\$\{notListed\(slug\)\}/, `Armbian's image index lists no image for ${SLUG}.`)
        .replace(/\$\{bad\}/, 'The image\'s OpenPGP signature does not check out: x.').replace(/\$\{[^}]*\}/g, 'x'));
  };
  const NETWORK = /ETIMEDOUT/;
  const factory = /^The update\.img /;
  it.each(['main/restore.ts', 'woa/armbian-restore.ts'])('no message of %s is in English', (f) => {
    const all = messages(f).filter((x) => !factory.test(x) && !NETWORK.test(x));
    expect(all.length).toBeGreaterThan(1);
    // Never shown: caught where it is thrown.
    expect(all.filter((x) => x !== 'bad xz index' && !/[\u4e00-\u9fff]/.test(translateMessage(x, MESSAGE_PATTERNS, 'zh-CN')))).toEqual([]);
  });
  it('nor what the download itself can say', () => {
    for (const x of ['Download failed: HTTP 404', 'Download failed: no data', 'Download failed: the server sent another part of the file', 'The download ended early.', 'The download is longer than the release states.', 'The download does not match the release (sha256 a, expected b).',
      'Look up the Armbian image again.', 'There is not enough free space in /tmp/x: the Armbian image needs 8.0 GiB, 1.0 GiB is free. Free some space and try again. Nothing was written.', 'The disk that holds /tmp/x is full. Free some space and try again.',
      'http://x/y is not an https address. Nothing was downloaded.', 'The download was redirected to example.com without https. Nothing was used.', 'The image\'s OpenPGP signature does not check out: bad. The download was deleted.', 'GitHub answered 502 for the armbian/community releases']) {
      const got = translateMessage(x, MESSAGE_PATTERNS, 'zh-CN');
      expect(got, x).toMatch(/[\u4e00-\u9fff]/);
      expect(got, x).not.toMatch(/\$\d|undefined/);
    }
  });
  it('the two sentences seen on 2026-12-27', async () => {
    const plain = { ...offerOf(181), direct: undefined };
    const old = await find(plain, world({ redirector: 137, github: [], index: 181 }).fetch).catch((e: unknown) => e);
    expect((old as Error).message).toMatch(/with another size than Armbian's list of images names/);
    expect(zh(old)).toMatch(/^下载服务器提供的 Armbian_community_26\.11\.0-trunk\.137\S+ 和 Armbian 映像列表里的不一致。/);
    const none = await find(plain, world({ redirector: 404, github: [], index: 181 }).fetch).catch((e: unknown) => e);
    expect(zh(none)).toBe('Armbian 返回 HTTP 404。请稍后重试，或选择另一个映像。');
  });
});
