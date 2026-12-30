// Where the release lists come from (src/woa/release-source.ts): the API,
// github.com without it, the saved copy; no network, a 403 of the rate limit,
// an answer that takes too long. GitHub is a pretend one here.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { releaseStore } from '../src/main/release-store';
import { CATALOG_FORMAT, CATALOG_URL, ListError, parseReleaseFeed, releaseSource, type Saved, type Store } from '../src/woa/release-source';
import { firmwareRelease, loadFirmwareFeatures, tierRelease, winpeRelease } from '../src/woa/releases';

const REPO = 'gahingwoo/edk2-rk3576';
const FEATURES = JSON.stringify({ schema: 1, boards: { TaishanPi3M: { features: { armbianOnce: { built: true }, windows: { built: true } } } } });
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const FILES: Record<string, string> = { 'TaishanPi3M-emmc-edk2-0.6.2.img': 'x'.repeat(5000), 'CM5IO-emmc-edk2-0.6.2.img': 'y'.repeat(4000), 'ROCK4D-spi-edk2-0.6.2.img': 'z'.repeat(3000), 'FEATURES.json': FEATURES, 'notes.txt': 'n' };
const SUMS = Object.entries(FILES).map(([n, d]) => `${sha(d)}  ${n}`).join('\n') + `\n${'0'.repeat(64)}  named-but-not-attached.img\n`;
const DOWNLOAD = `https://github.com/${REPO}/releases/download`;
const apiList = [{ tag_name: '0.6.2', name: '0.6.2', draft: false, prerelease: false, html_url: 'u', assets: [...Object.entries(FILES), ['SHA256SUMS.txt', SUMS]].map(([name, d]) => ({ name, size: (d as string).length, browser_download_url: `${DOWNLOAD}/0.6.2/${name}`, digest: `sha256:${sha(d as string)}` })) }];
const entry = (tag: string, title: string, body = '') => `<entry><id>tag:github.com,2008:Repository/1/${tag}</id><updated>2026-12-22T10:00:00Z</updated><title>${title}</title><content type="html">${body}</content></entry>`;
const FEED = `<?xml version="1.0"?><feed>${entry('ci', 'CI build ea77915 2026-12-22', '&lt;p&gt;Built from &lt;tt&gt;ea77915&lt;/tt&gt; &amp;amp; more&lt;/p&gt;')}${entry('0.7.0', '0.7.0')}${entry('archive%2Fold', 'archive/old').replace('archive%2Fold', 'archive/old')}${entry('0.6.2', '0.6.2')}</feed>`;

type How = 'ok' | 'offline' | 'limit' | 'slow' | 'error';
function github(o: { api: How; web: How; sums?: string }) {
  const calls: string[] = [];
  const headers: Array<Record<string, string>> = [];
  const net = async (url: string, init: RequestInit = {}): Promise<Response> => {
    calls.push(`${init.method ?? 'GET'} ${url}`);
    headers.push((init.headers ?? {}) as Record<string, string>);
    const how = url.startsWith('https://api.github.com/') ? o.api : o.web;
    if (how === 'offline') throw new TypeError('net::ERR_NAME_NOT_RESOLVED');
    if (how === 'limit') return new Response('{"message":"API rate limit exceeded"}', { status: 403 });
    if (how === 'error') return new Response('', { status: 502 });
    if (how === 'slow') return new Promise<Response>((_r, no) => { init.signal?.addEventListener('abort', () => no(new Error('aborted'))); });
    const answer = (text: string, more: ResponseInit = {}, at = url) => { const r = new Response(init.method === 'HEAD' ? null : text, more); Object.defineProperty(r, 'url', { value: at }); return r; };
    if (url.startsWith('https://api.github.com/')) {
      if ((init.headers as Record<string, string>)['If-None-Match'] === '"v1"') return new Response(null, { status: 304 });
      return answer(JSON.stringify(apiList), { headers: { etag: '"v1"' } });
    }
    if (url.endsWith('releases.atom')) return answer(FEED);
    if (url.endsWith('/releases/latest')) return answer('', {}, `https://github.com/${REPO}/releases/tag/0.6.2`);
    const m = /\/releases\/download\/([^/]+)\/(.+)$/.exec(url)!;
    if (m[2] === (o.sums ?? 'SHA256SUMS.txt')) return answer(SUMS);
    const file = FILES[m[2]];
    return file === undefined ? answer('', { status: 404 }) : answer(file, { headers: { 'content-length': String(file.length) } });
  };
  return { net, calls, headers };
}
const memory = (from: Record<string, Saved> = {}): Store & { all: Record<string, Saved> } => ({ all: from, get: (u) => from[u] ?? null, set: (u, s) => { from[u] = s; } });
const load = async (g: ReturnType<typeof github>, store: Store) => {
  const s = releaseSource(g.net, store, { timeoutMs: 40, now: () => new Date('2026-12-23T12:00:00Z') });
  const { rel, sums } = await tierRelease(REPO, 'stable', s.fetch);
  return { fw: await loadFirmwareFeatures(firmwareRelease(rel, sums), rel, sums, s.fetch), s };
};
const good = (fw: Awaited<ReturnType<typeof load>>['fw']) => {
  expect(fw.tag).toBe('0.6.2');
  expect(fw.images.tspi3m).toMatchObject({ file: 'TaishanPi3M-emmc-edk2-0.6.2.img', size: 5000, sha256: sha(FILES['TaishanPi3M-emmc-edk2-0.6.2.img']), url: `${DOWNLOAD}/0.6.2/TaishanPi3M-emmc-edk2-0.6.2.img` });
  expect(fw.features).toMatchObject({ from: 'release', boards: { tspi3m: { features: { armbianOnce: { built: true } } } } });
  expect(fw.features.failed).toBeUndefined();
};

describe('the release lists', () => {
  it('from the API, saved, and asked with the ETag the next time', async () => {
    const store = memory();
    const a = await load(github({ api: 'ok', web: 'ok' }), store);
    good(a.fw);
    expect(a.s.state(REPO)).toEqual({ saved: null, fault: null });
    const g = github({ api: 'ok', web: 'ok' });
    good((await load(g, store)).fw);
    expect(g.headers[0]['If-None-Match']).toBe('"v1"');
  });
  it('one request for a list that several readers want', async () => {
    const g = github({ api: 'ok', web: 'ok' });
    const s = releaseSource(g.net, memory());
    await Promise.all([1, 2, 3].map(() => tierRelease(REPO, 'stable', s.fetch)));
    expect(g.calls.filter((c) => c.includes('api.github.com')).length).toBe(1);
  });
  it.each(['limit', 'offline', 'slow', 'error'] as const)('without the API (%s): the same release from github.com', async (api) => {
    const { fw, s } = await load(github({ api, web: 'ok' }), memory());
    good(fw);
    expect(s.state(REPO)).toEqual({ saved: null, fault: null });
  });
  it('without the API: a release that has its checksums as SHA256SUMS', async () => {
    const { fw } = await load(github({ api: 'limit', web: 'ok', sums: 'SHA256SUMS' }), memory());
    good(fw);
  });
  it('without the API a newer release that is not the latest is not taken for a stable one', async () => {
    const s = releaseSource(github({ api: 'limit', web: 'ok' }).net, memory());
    expect((await tierRelease(REPO, 'ci', s.fetch)).rel).toMatchObject({ tag_name: 'ci', name: 'CI build ea77915 2026-12-22', body: 'Built from ea77915 & more' });
    // 0.7.0 has no hyphen in its name, so only "latest" tells.
    const list = await (await s.fetch(`https://api.github.com/repos/${REPO}/releases?per_page=50`)).json() as Array<{ tag_name: string; prerelease: boolean }>;
    expect(list.map((r) => [r.tag_name, r.prerelease])).toEqual([['ci', true], ['0.7.0', true], ['0.6.2', false]]);
  });
  it.each(['offline', 'slow', 'limit', 'error'] as const)('neither answers (%s): the saved copy, and why', async (how) => {
    const store = memory();
    await load(github({ api: 'ok', web: 'ok' }), store);
    const g = github({ api: how, web: how === 'limit' ? 'error' : how });
    const { fw, s } = await load(g, store);
    good(fw);
    expect(s.state(REPO)).toEqual({ saved: '2026-12-23T12:00:00.000Z', fault: how === 'error' ? 'server' : how });
  });
  it.each(['offline', 'slow', 'limit'] as const)('neither answers (%s) and nothing is saved: an error with its reason, not an empty list', async (how) => {
    const s = releaseSource(github({ api: how, web: 'offline' }).net, memory(), { timeoutMs: 40 });
    const e = await tierRelease(REPO, 'stable', s.fetch).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ListError);
    expect((e as ListError).fault).toBe(how);
    expect(s.state(REPO)).toEqual({ saved: null, fault: how });
  });
  it('a dead network is waited for once, not once for each repository', async () => {
    const g = github({ api: 'slow', web: 'slow' });
    const s = releaseSource(g.net, memory(), { timeoutMs: 40 });
    const from = Date.now();
    for (const r of [REPO, 'gahingwoo/woa-rockchip', 'gahingwoo/edk2-rk3588', 'gahingwoo/quartz64_uefi']) await tierRelease(r, 'stable', s.fetch).catch(() => {});
    expect(Date.now() - from).toBeLessThan(400);
    expect(g.calls.length).toBe(2);
  });
  it('a new try does not wait for the one before: that ends at once, and asks nothing more', async () => {
    const g = github({ api: 'slow', web: 'slow' });
    const s = releaseSource(g.net, memory(), { timeoutMs: 60_000 });
    const load1 = tierRelease(REPO, 'stable', s.fetch).catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 5));
    const from = Date.now();
    s.cancel();
    expect(await load1).toBeInstanceOf(ListError);
    expect(await tierRelease('gahingwoo/woa-rockchip', 'stable', s.fetch).catch((e: unknown) => e)).toBeInstanceOf(ListError);
    expect(Date.now() - from).toBeLessThan(1000);
    expect(g.calls.length).toBe(1);
  });
  const catalog = (made = '2026-12-23T11:30:00.000Z', format = CATALOG_FORMAT) => JSON.stringify({ format, made, lists: { [REPO]: apiList },
    files: { [`${DOWNLOAD}/0.6.2/SHA256SUMS.txt`]: SUMS, [`${DOWNLOAD}/0.6.2/FEATURES.json`]: FEATURES } });
  const withCatalog = (g: ReturnType<typeof github>, text: string | null) => ({ ...g, net: async (url: string, init?: RequestInit) => {
    if (url !== CATALOG_URL) return g.net(url, init);
    g.calls.push(`GET ${url}`);
    return text === null ? new Response('', { status: 404 }) : new Response(text);
  } });
  const loadCat = async (g: ReturnType<typeof github>, store: Store = memory()) => {
    const s = releaseSource(g.net, store, { catalog: true, timeoutMs: 40, now: () => new Date('2026-12-23T12:00:00Z') });
    const { rel, sums } = await tierRelease(REPO, 'stable', s.fetch);
    return { fw: await loadFirmwareFeatures(firmwareRelease(rel, sums), rel, sums, s.fetch), s };
  };
  it('from the catalog with one request, and nothing else', async () => {
    const g = withCatalog(github({ api: 'limit', web: 'offline' }), catalog());
    const store = memory();
    const { fw, s } = await loadCat(g, store);
    good(fw);
    expect(g.calls).toEqual([`GET ${CATALOG_URL}`]);
    expect(s.state(REPO)).toEqual({ saved: null, fault: null });
    // And it is what the app starts with when nothing answers after that.
    good((await load(github({ api: 'offline', web: 'offline' }), store)).fw);
  });
  it.each([['no catalog', null], ['another format', catalog(undefined, CATALOG_FORMAT + 1)], ['not a catalog', '<html>'], ['an old one', catalog('2026-12-20T00:00:00.000Z')]])('%s: the API is asked', async (_n, text) => {
    const g = withCatalog(github({ api: 'ok', web: 'ok' }), text);
    const { fw, s } = await loadCat(g);
    good(fw);
    expect(g.calls.some((c) => c.includes('api.github.com'))).toBe(true);
    expect(s.state(REPO)).toEqual({ saved: null, fault: null });
  });
  it('an old catalog, when nothing else answers: used, with its date', async () => {
    const { fw, s } = await loadCat(withCatalog(github({ api: 'limit', web: 'error' }), catalog('2026-12-20T00:00:00.000Z')));
    good({ ...fw, features: { from: 'release', boards: { tspi3m: { firmwareVersion: null, features: { armbianOnce: { built: true } } } } } });
    expect(s.state(REPO)).toEqual({ saved: '2026-12-20T00:00:00.000Z', fault: 'limit' });
  });
  it('a repository the catalog does not have comes from GitHub', async () => {
    const g = withCatalog(github({ api: 'ok', web: 'ok' }), JSON.stringify({ format: CATALOG_FORMAT, made: '2026-12-23T11:30:00.000Z', lists: {}, files: {} }));
    good((await loadCat(g)).fw);
  });
  it('a FEATURES.json that does not load makes the features unknown, not absent', async () => {
    const g = github({ api: 'ok', web: 'offline' });
    const s = releaseSource(g.net, memory());
    const sums = new Map(Object.entries(FILES).map(([n, d]) => [n, sha(d)]));
    const rel = apiList[0];
    const fw = await loadFirmwareFeatures(firmwareRelease(rel, sums), rel, sums, s.fetch);
    expect(fw.features).toEqual({ from: null, boards: {}, failed: true });
  });
  it('a release without the WinPE image is still that, and not a failed list', async () => {
    const { rel, sums } = await tierRelease(REPO, 'stable', releaseSource(github({ api: 'ok', web: 'ok' }).net, memory()).fetch);
    expect(winpeRelease(rel, sums)).toMatchObject({ image: null, problems: [expect.stringMatching(/has no woa-rockchip-winpe/)] });
  });
  it('reads the feed without the tags that are not releases of files', () => {
    expect(parseReleaseFeed(FEED).map((e) => e.tag)).toEqual(['ci', '0.7.0', 'archive/old', '0.6.2']);
    expect(parseReleaseFeed('<html>blocked</html>')).toEqual([]);
  });
});

describe('the saved lists on the disk', () => {
  it('survive a restart; a damaged file is as if there were none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lists-'));
    try {
      const p = join(dir, 'sub', 'release-lists.json');
      const a = releaseStore(p);
      a.set('u', { text: 'é', time: '2026-12-23T00:00:00.000Z', etag: '"1"' });
      a.flush();
      expect(releaseStore(p).get('u')).toEqual({ text: 'é', time: '2026-12-23T00:00:00.000Z', etag: '"1"' });
      expect(JSON.parse(readFileSync(p, 'utf8'))).toHaveProperty('u');
      writeFileSync(p, '{"u": 5, "v"');
      expect(releaseStore(p).get('u')).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
