// Where the release lists come from when GitHub's API does not answer.
//
// The app reads a few small files at the start: the releases of its
// repositories, their SHA256SUMS.txt, FEATURES.json and driver tables. The
// API is slow or blocked for many users in China, and it answers 403 when
// too many requests came from one address. So, for a list of releases:
//
//   1. catalog.json, one file with all of them, made every hour by
//      .github/workflows/catalog.yml: a release asset, which GitHub does not
//      limit. One older than MAX_AGE_H is only used where a saved copy is;
//   2. api.github.com, asked with the ETag of the saved copy: "not changed"
//      does not count against the limit;
//   3. github.com without the API: the releases feed (releases.atom), the
//      "latest" redirect, and each release's SHA256SUMS.txt, which names its
//      files; their sizes come from HEAD requests;
//   4. the copy saved when it last worked.
//
// The other small files: the catalog, the network, else the saved copy. Nothing is less
// checked this way: images and FEATURES.json are compared with SHA256SUMS.txt
// as always, and a file is only taken from the release that lists it
// (release-trust.ts). One object serves one load: a way that failed for one
// repository is not waited for again for the next.

import { ARMBIAN_COMMUNITY, askPrereleases } from './armbian-prerelease';
import { listProblem, ownReleases } from './release-trust';
import type { Fetch, GithubAsset, GithubRelease } from './releases';

/** Why GitHub gave no list: no connection, too many requests, no answer in time, an error of GitHub's. */
export type ListFault = 'offline' | 'limit' | 'slow' | 'server';

export class ListError extends Error {
  constructor(public fault: ListFault, message: string) { super(message); }
}

export interface Saved { text: string; etag?: string; time: string }
export interface Store { get(url: string): Saved | null; set(url: string, s: Saved): void }

export const CATALOG_URL = 'https://github.com/gahingwoo/maskrom-studio/releases/download/catalog/catalog.json';
export const CATALOG_FORMAT = 1;
const MAX_AGE_H = 48;

/** scripts/catalog.mjs makes it with the readers of releases.ts, so it holds what they ask for. */
export interface Catalog {
  format: number;
  made: string;
  /** By repository, as the API lists them, without what the app does not read. */
  lists: Record<string, GithubRelease[]>;
  /** SHA256SUMS.txt, FEATURES.json and drivers.tsv, by URL. */
  files: Record<string, string>;
  /** catalog/features.json, for shared/features.ts. Versions before 0.5.2 do not read it. */
  features?: unknown;
  /** catalog/windows-maskrom.json, for shared/maskrom-host.ts windowsGate. 0.4.0 does not read it. */
  windowsMaskrom?: unknown;
  /**
   * The pre-releases of armbian/community that have images for our boards, with those files only (armbian-prerelease.ts).
   * Not in `lists`: 0.5.0 does not read it, and a mistake in it leaves the rest of the catalog in use. Left out when
   * GitHub did not answer; an empty list says there are none.
   */
  armbianPrereleases?: GithubRelease[];
}

/** Null for one of another format, and for one that names a file outside the release it lists it in (release-trust.ts): GitHub is asked then. */
export function readCatalog(text: string): Catalog | null {
  try {
    const c = JSON.parse(text) as Catalog;
    if (c.format !== CATALOG_FORMAT || Number.isNaN(Date.parse(c.made)) || !c.lists || typeof c.lists !== 'object' || !c.files || typeof c.files !== 'object') return null;
    const wrong = Object.entries(c.lists).map(([repo, list]) => listProblem(repo, list)).find((x) => x !== null);
    if (wrong) console.log(`The release catalog is not used: ${wrong}`);
    return wrong ? null : c;
  } catch { return null; }
}

export interface SourceOptions {
  /** Read the catalog first; false after it named something that is not there. */
  catalog?: boolean;
  /** For one request, its body included. */
  timeoutMs?: number;
  /** Between two tries for armbian/community, for tests. */
  wait?(ms: number): Promise<void>;
  now?(): Date;
}

export interface ReleaseSource {
  /** In place of fetch, for the readers in releases.ts. */
  fetch: Fetch;
  /** What the last answers for this repository were: from GitHub, or a saved copy and why; null when it was not asked. */
  state(repo: string): { saved: string | null; fault: ListFault | null } | null;
  /** Ends every request now, so that the load that waits for them ends too: a new one is wanted. */
  cancel(): void;
  /** What the catalog switches on and off, however old it is; both undefined when it was not read. */
  gate(): Promise<{ features?: unknown; windowsMaskrom?: unknown }>;
  /** The pre-releases of armbian/community with images for our boards: the catalog, GitHub's API, else the saved copy. */
  armbianPrereleases(): Promise<GithubRelease[]>;
}

const API = /^https:\/\/api\.github\.com\/repos\/([\w.-]+\/[\w.-]+)\/releases\b/;
/** The repository a github.com or raw.githubusercontent.com file belongs to. */
const OWNER = /^https:\/\/(?:github\.com|raw\.githubusercontent\.com)\/([\w.-]+\/[\w.-]+)\//;
/** The files whose size the app needs. */
const SIZED = /\.(img|xz|gz|zip|exe|json)$/;
/** How many of the newest releases are read without the API: one request for each, and one for each file. */
const WEB_RELEASES = 4;
const ARMBIAN_KEY = `${CATALOG_URL}#armbianPrereleases`;
/** For one page of armbian/community's releases: long, and slow when GitHub has to make it. */
const ARMBIAN_TIMEOUT_MS = 20_000;

const entities: Record<string, string> = { lt: '<', gt: '>', quot: '"', amp: '&', '#39': '\'' };
const plain = (s: string) => s.replace(/&(lt|gt|quot|amp|#39);/g, (_m, e: string) => entities[e]);

/** The releases a releases.atom names, newest first, without their files. */
export function parseReleaseFeed(xml: string): Array<{ tag: string; title: string; updated: string; body: string }> {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, e]) => {
    const tag = /<id>tag:github\.com,\d+:Repository\/\d+\/([^<]+)<\/id>/.exec(e)?.[1];
    if (!tag) return [];
    // The body is HTML inside XML: only its words are of use here (channel.ts ciCommit).
    const html = plain(/<content[^>]*>([\s\S]*?)<\/content>/.exec(e)?.[1] ?? '');
    return [{ tag: plain(tag), title: plain(/<title>([\s\S]*?)<\/title>/.exec(e)?.[1] ?? ''), updated: /<updated>([^<]+)<\/updated>/.exec(e)?.[1] ?? '',
      body: plain(html.replace(/<[^>]*>/g, '')) }];
  });
}

export function releaseSource(net: (url: string, init?: RequestInit) => Promise<Response>, store: Store, o: SourceOptions = {}): ReleaseSource {
  const timeoutMs = o.timeoutMs ?? 8000;
  const now = o.now ?? (() => new Date());
  const asked = new Map<string, Promise<{ status: number; text: string }>>();
  const states = new Map<string, { saved: string | null; fault: ListFault | null }>();
  /** A way that does not work now, and why. */
  let apiDown: ListError | null = null;
  let webDown: ListError | null = null;
  const given = new AbortController();
  const givenUp = () => new ListError('slow', 'given up for a new try');

  let catalog: Promise<(Catalog & { old: boolean }) | null> | null = null;
  const theCatalog = () => (catalog ??= (async () => {
    if (!o.catalog) return null;
    try {
      const r = await ask(CATALOG_URL);
      const c = r.status === 200 ? readCatalog(r.text) : null;
      return c && { ...c, old: Math.abs(now().getTime() - Date.parse(c.made)) > MAX_AGE_H * 3_600_000 };
    } catch (e) {
      // The same host the way without the API needs: not waited for twice.
      webDown = e as ListError;
      return null;
    }
  })());

  /** One request with its body, within the time. Throws ListError; any HTTP status is an answer. */
  async function ask(url: string, init: RequestInit = {}, ms = timeoutMs): Promise<{ status: number; text: string; etag: string | null; url: string; length: number | null }> {
    if (given.signal.aborted) throw givenUp();
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_r, no) => { timer = setTimeout(() => { no(new ListError('slow', `no answer from ${new URL(url).host} in ${Math.round(ms / 1000)} s`)); stop.abort(); }, ms);
      given.signal.addEventListener('abort', () => { no(givenUp()); stop.abort(); }, { once: true, signal: stop.signal }); });
    const work = (async () => {
      const r = await net(url, { ...init, signal: stop.signal });
      const length = Number(r.headers.get('content-length') ?? NaN);
      // The bytes stay what they are (FEATURES.json is compared with its SHA-256), a byte order mark too.
      const text = init.method === 'HEAD' ? '' : new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer());
      return { status: r.status, text, etag: r.headers.get('etag'), url: r.url || url, length: Number.isFinite(length) ? length : null };
    })();
    work.catch(() => {}); // after the time is up nobody waits for it
    try { return await Promise.race([work, late]); } catch (e) {
      if (e instanceof ListError) throw e;
      throw new ListError('offline', String((e as Error)?.message ?? e));
    } finally { clearTimeout(timer); }
  }

  const refused = (status: number, where: string): ListError => (status === 403 || status === 429
    ? new ListError('limit', `${where} answered ${status}: too many requests from this internet address`)
    : new ListError('server', `${where} answered ${status}`));

  /** A small file, from the network or as saved. 404 is an answer: the file is not there. */
  async function file(url: string): Promise<{ status: number; text: string }> {
    const c = await theCatalog();
    if (c && !c.old && typeof c.files[url] === 'string') { store.set(url, { text: c.files[url], time: c.made }); return { status: 200, text: c.files[url] }; }
    const own = store.get(url);
    const old = typeof c?.files[url] === 'string' ? { text: c.files[url], time: c.made } : null;
    const saved: Saved | null = old && (!own || own.time < old.time) ? old : own;
    const repo = OWNER.exec(url)?.[1];
    let fault = webDown;
    if (!fault) {
      try {
        const r = await ask(url);
        if (r.status === 200) { store.set(url, { text: r.text, time: now().toISOString() }); return { status: 200, text: r.text }; }
        if (r.status === 404) return { status: 404, text: '' };
        fault = refused(r.status, new URL(url).host);
      } catch (e) { fault = e as ListError; }
    }
    if (!saved) throw fault;
    if (repo) states.set(repo, { saved: states.get(repo)?.saved ?? saved.time, fault: states.get(repo)?.fault ?? fault.fault });
    return { status: 200, text: saved.text };
  }

  async function fromApi(repo: string, url: string, saved: Saved | null): Promise<string> {
    if (apiDown) throw apiDown;
    try {
      const r = await ask(url, { headers: { Accept: 'application/vnd.github+json', ...(saved?.etag ? { 'If-None-Match': saved.etag } : {}) } });
      if (r.status === 304 && saved) { store.set(url, { ...saved, time: now().toISOString() }); return saved.text; }
      if (r.status !== 200) throw refused(r.status, 'api.github.com');
      if (!Array.isArray(JSON.parse(r.text))) throw new ListError('server', `api.github.com gave no list for ${repo}`);
      store.set(url, { text: r.text, time: now().toISOString(), ...(r.etag ? { etag: r.etag } : {}) });
      return r.text;
    } catch (e) {
      const x = e instanceof ListError ? e : new ListError('server', `api.github.com gave no list for ${repo}`);
      if (x.fault !== 'server') apiDown = x;
      throw x;
    }
  }

  async function fromWeb(repo: string, url: string): Promise<string> {
    if (webDown) throw webDown;
    const base = `https://github.com/${repo}/releases`;
    const page = async (u: string, init?: RequestInit) => {
      try { return await ask(u, init); } catch (e) { webDown = e as ListError; throw e; }
    };
    const feed = await page(`${base}.atom`);
    if (feed.status !== 200) throw refused(feed.status, 'github.com');
    // GitHub's "latest" is never a pre-release; the feed does not tell them apart.
    const latest = await page(`${base}/latest`, { method: 'HEAD' });
    const latestTag = latest.status === 200 ? decodeURIComponent(/\/releases\/tag\/([^/?#]+)$/.exec(latest.url)?.[1] ?? '') : '';
    const all = parseReleaseFeed(feed.text).filter((e) => !e.tag.includes('/'));
    const latestAt = all.findIndex((e) => e.tag === latestTag);
    const entries = all.slice(0, WEB_RELEASES);
    if (latestAt >= WEB_RELEASES) entries.push(all[latestAt]);
    // What came after "latest" and is not it must be a pre-release; without a "latest" all are.
    const pre = (e: { tag: string }) => e.tag.includes('-') || e.tag === 'ci' || latestAt < 0 || all.findIndex((x) => x.tag === e.tag) < latestAt;
    const list = (await Promise.all(entries.map(async (e): Promise<GithubRelease | null> => {
      const at = `${base}/download/${encodeURIComponent(e.tag)}`;
      // Some releases have it under the shorter name (releases.ts takes both).
      let sumsName = 'SHA256SUMS.txt', sums = await file(`${at}/${sumsName}`);
      if (sums.status === 404) { sumsName = 'SHA256SUMS'; sums = await file(`${at}/${sumsName}`); }
      if (sums.status !== 200) return null; // its files cannot be named without the API
      const names = sums.text.split(/\r?\n/).flatMap((l) => /^[0-9a-f]{64}\s+\*?(?:\.\/)?([^\s/]+)$/i.exec(l.trim())?.[1] ?? []);
      const assets = await Promise.all(names.map(async (name): Promise<GithubAsset | null> => {
        const link = `${at}/${encodeURIComponent(name)}`;
        if (!SIZED.test(name)) return { name, size: 0, browser_download_url: link };
        const r = await page(link, { method: 'HEAD' });
        if (r.status === 404) return null; // named, but not attached
        if (r.status !== 200 || !r.length) throw refused(r.status, 'github.com');
        return { name, size: r.length, browser_download_url: link };
      }));
      return { tag_name: e.tag, name: e.title, body: e.body, draft: false, prerelease: e.tag !== latestTag && pre(e), html_url: `${base}/tag/${encodeURIComponent(e.tag)}`,
        published_at: e.updated, assets: [...assets.filter((x): x is GithubAsset => x !== null), { name: sumsName, size: 0, browser_download_url: `${at}/${sumsName}` }] };
    }))).filter((x): x is GithubRelease => x !== null);
    // Without one release whose files are known, "there is none" would be a guess.
    if (list.length === 0) throw new ListError('server', `github.com names no files for the ${repo} releases`);
    const text = JSON.stringify(list);
    store.set(url, { text, time: now().toISOString() });
    return text;
  }

  async function releases(repo: string, url: string): Promise<{ status: number; text: string }> {
    const c = await theCatalog();
    const listed = Array.isArray(c?.lists[repo]) && c!.lists[repo].length ? { text: JSON.stringify(c!.lists[repo]), time: c!.made } : null;
    if (listed && !c!.old) {
      states.set(repo, { saved: null, fault: null });
      store.set(url, listed);
      return { status: 200, text: listed.text };
    }
    const own = store.get(url);
    // An old catalog counts as a saved copy; the newer one of the two.
    const saved = listed && (!own || own.time < listed.time) ? listed : own;
    let first: ListError;
    try {
      const text = await fromApi(repo, url, own);
      states.set(repo, { saved: null, fault: null });
      return { status: 200, text };
    } catch (e) { first = e as ListError; }
    try {
      const text = await fromWeb(repo, url);
      states.set(repo, { saved: null, fault: null });
      return { status: 200, text };
    } catch { /* the first reason is the one to show */ }
    states.set(repo, { saved: saved?.time ?? null, fault: first.fault });
    if (!saved) throw first;
    return { status: 200, text: saved.text };
  }

  async function armbianPrereleases(): Promise<GithubRelease[]> {
    const c = await theCatalog();
    const own = (x: unknown): GithubRelease[] | null => (Array.isArray(x) ? ownReleases(ARMBIAN_COMMUNITY, x as GithubRelease[]) : null);
    const listed = own(c?.armbianPrereleases);
    const save = (list: GithubRelease[], time: string) => { store.set(ARMBIAN_KEY, { text: JSON.stringify(list), time }); return list; };
    if (listed && !c!.old) return save(listed, c!.made);
    try {
      if (apiDown) throw apiDown;
      return save(await askPrereleases((url) => ask(url, { headers: { Accept: 'application/vnd.github+json' } }, o.timeoutMs ?? ARMBIAN_TIMEOUT_MS), o.wait), now().toISOString());
    } catch (e) {
      const kept = store.get(ARMBIAN_KEY);
      if (listed && (!kept || kept.time < c!.made)) return listed;
      let saved: GithubRelease[] | null = null;
      try { saved = own(JSON.parse(kept?.text ?? 'null')); } catch { /* as if there were none */ }
      if (!saved) throw e;
      return saved;
    }
  }

  return {
    armbianPrereleases,
    state: (repo) => states.get(repo) ?? null,
    cancel: () => given.abort(),
    gate: async () => { const c = await theCatalog(); return { features: c?.features, windowsMaskrom: c?.windowsMaskrom }; },
    fetch: async (url) => {
      let p = asked.get(url);
      if (!p) {
        const repo = API.exec(url)?.[1];
        p = repo ? releases(repo, url).then((r) => ({ ...r, text: JSON.stringify(ownReleases(repo, JSON.parse(r.text) as GithubRelease[])) })) : file(url);
        asked.set(url, p);
      }
      const r = await p;
      return new Response(r.status === 200 ? r.text : null, { status: r.status });
    },
  };
}
