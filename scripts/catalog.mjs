// Makes catalog.json: the release lists and small files the app reads at the
// start, in one file (src/woa/release-source.ts). The app's own readers run
// here with a fetch that keeps what they ask for, so the catalog holds
// exactly that, for every tier.
//   node scripts/catalog.mjs OUT.json            make it, from GitHub's API
//   node scripts/catalog.mjs --check FILE|URL    is it what GitHub says now?
// GH_TOKEN, when set, is sent to api.github.com only (its request limit).
// Every file a list names is asked for: one that is not there fails the run,
// and nothing is published.
import { build } from 'esbuild';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'catalog-'));
const lib = join(tmp, 'lib.mjs');
await build({ stdin: { contents: "export * from './src/woa/releases'; export { CATALOG_FORMAT, readCatalog } from './src/woa/release-source'; export { askPrereleases } from './src/woa/armbian-prerelease'; export { MORE_BOARDS, WOA_BOARDS } from './src/woa/boards'; export { CHARSIU_REPO } from './src/woa/charsiu-desktop'; export { gateProblems } from './src/shared/maskrom-host'; export { featureProblems } from './src/shared/features';", resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: lib, logLevel: 'warning' });
const app = await import(pathToFileURL(lib).href);
rmSync(tmp, { recursive: true, force: true });

const NEWEST = 12;
const token = process.env.GH_TOKEN;

async function make() {
  // What is open and closed over MaskROM on Windows: the reviewed file, as it is.
  const windowsMaskrom = JSON.parse(readFileSync('catalog/windows-maskrom.json', 'utf8'));
  const wrong = app.gateProblems(windowsMaskrom);
  if (wrong.length) throw new Error(`catalog/windows-maskrom.json: ${wrong.join('; ')}`);
  // The features that are switched on and off, for every system; it goes before the file above.
  const features = JSON.parse(readFileSync('catalog/features.json', 'utf8'));
  const bad = app.featureProblems(features);
  if (bad.length) throw new Error(`catalog/features.json: ${bad.join('; ')}`);
  const lists = {};
  const files = {};
  const fetchFn = async (url) => {
    const repo = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/releases\b/.exec(url)?.[1];
    if (!repo) {
      if (files[url] !== undefined) return new Response(files[url]);
      const r = await fetch(url);
      if (!r.ok) return new Response(null, { status: r.status });
      files[url] = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer());
      return new Response(files[url]);
    }
    if (!lists[repo]) {
      const r = await fetch(url, { headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
      if (!r.ok) throw new Error(`GitHub answered ${r.status} for the ${repo} releases`);
      lists[repo] = (await r.json()).filter((x) => !x.draft && x.assets.some((a) => a.state === 'uploaded')).slice(0, NEWEST).map((x) => ({
        tag_name: x.tag_name, name: x.name, draft: false, prerelease: x.prerelease, html_url: x.html_url, target_commitish: x.target_commitish, published_at: x.published_at, created_at: x.created_at,
        // Read only for the commit of a ci release (shared/channel.ts).
        body: x.tag_name === 'ci' ? (x.body ?? '').slice(0, 300) : '',
        assets: x.assets.filter((a) => a.state === 'uploaded').map((a) => ({ name: a.name, size: a.size, browser_download_url: a.browser_download_url, digest: a.digest ?? null })),
      }));
    }
    return new Response(JSON.stringify(lists[repo]));
  };
  for (const channel of ['stable', 'prerelease', 'ci']) {
    const f = await app.tierRelease(app.FIRMWARE_REPO, channel, fetchFn);
    const fw = await app.loadFirmwareFeatures(app.firmwareRelease(f.rel, f.sums), f.rel, f.sums, fetchFn);
    const w = await app.tierRelease(app.WINPE_REPO, channel, fetchFn);
    const problems = [...fw.problems, ...app.winpeRelease(w.rel, w.sums).problems];
    if (problems.length) throw new Error(problems.join('; '));
    console.log(`${channel}: edk2-rk3576 ${f.rel.tag_name}, woa-rockchip ${w.rel.tag_name}`);
  }
  await app.loadDriverReleases(app.WINPE_REPO, fetchFn);
  await app.tierRelease(app.CHARSIU_REPO, 'stable', fetchFn);
  const rt = await app.tierRelease(app.TOOLS_REPO, 'stable', fetchFn);
  const tools = app.toolsRelease(rt.rel, rt.sums);
  if (typeof tools === 'string') throw new Error(`rockchip-tools: ${tools}`);
  for (const b of app.WOA_BOARDS) {
    if (!b.otherUefi) continue;
    const list = await (await fetchFn(`https://api.github.com/repos/${b.otherUefi.repo}/releases?per_page=50`)).json();
    const r = await app.otherUefiRelease(list, b.otherUefi, (rel) => app.releaseSums(rel, b.otherUefi.repo, fetchFn), { board: b.id, fetch: fetchFn });
    if (b.otherUefi.fromFile && r === app.noReleaseYet(b.otherUefi)) { console.log(`${b.id}: no release yet, its firmware is chosen as a file`); continue; }
    if (typeof r === 'string') throw new Error(r);
    if (r.features === 'failed') throw new Error(`${r.project} ${r.tag}: its FEATURES.json cannot be read`);
    console.log(`${b.id}: ${r.project} ${r.tag}`);
  }
  // The group "More boards" (src/woa/more-boards.ts): the app leaves a board without an image out, so that is said and no more.
  for (const b of app.MORE_BOARDS) {
    const o = b.otherUefi, url = `https://api.github.com/repos/${o.repo}/releases?per_page=50`;
    const r = await app.otherUefiRelease(await (await fetchFn(url)).json(), o, (rel) => app.releaseSums(rel, o.repo, fetchFn), { board: b.id, fetch: fetchFn });
    console.log(typeof r === 'string' ? `${b.id}: not offered: ${r}` : `${b.id}: ${r.project} ${r.tag}`);
  }
  // Nothing in it that is not there.
  const urls = Object.values(lists).flat().flatMap((r) => r.assets.map((a) => a.browser_download_url));
  const gone = [];
  for (let i = 0; i < urls.length; i += 12) {
    await Promise.all(urls.slice(i, i + 12).map(async (u) => {
      for (let n = 0; ; n++) {
        const r = await fetch(u, { method: 'HEAD' }).catch(() => null);
        if (r?.ok) return;
        if (r?.status === 404 || n === 3) { gone.push(`${u}: ${r?.status ?? 'no answer'}`); return; }
        await new Promise((x) => setTimeout(x, 2000 * (n + 1)));
      }
    }));
  }
  if (gone.length) throw new Error(`files that are not there:\n  ${gone.join('\n  ')}`);
  console.log(`${Object.keys(lists).length} repositories, ${Object.values(lists).flat().length} releases, ${urls.length} files, all there; ${Object.keys(files).length} small files`);
  const armbianPrereleases = await armbian();
  return { format: app.CATALOG_FORMAT, made: new Date().toISOString(), lists, files, features, windowsMaskrom, ...(armbianPrereleases ? { armbianPrereleases } : {}) };
}

/** The pre-releases of Armbian with images for our boards; null, and the app asks GitHub itself, when they cannot be read: that must not hold up the rest. */
async function armbian() {
  try {
    const list = await app.askPrereleases(async (url) => {
      const r = await fetch(url, { headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
      return { status: r.status, text: await r.text() };
    });
    for (const a of list.flatMap((r) => r.assets)) {
      const r = await fetch(a.browser_download_url, { method: 'HEAD' });
      if (!r.ok || Number(r.headers.get('content-length')) !== a.size) throw new Error(`${a.name}: HTTP ${r.status}, ${r.headers.get('content-length')} bytes instead of ${a.size}`);
    }
    for (const r of list) console.log(`armbian/community ${r.tag_name} (pre-release): ${r.assets.length} files for our boards`);
    return list;
  } catch (e) {
    console.log(`::warning::Without Armbian's pre-releases: ${e.message}`);
    return null;
  }
}

/** Where two catalogs differ, without their dates. */
function difference(a, b, at = '') {
  if (a === b) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return at || 'all';
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (at === '' && k === 'made') continue;
    const d = difference(a[k], b[k], `${at}/${k}`);
    if (d) return d;
  }
  return null;
}

const [first, second] = process.argv.slice(2);
if (first === '--check' && second) {
  const text = /^https:/.test(second) ? await (await fetch(second)).text() : readFileSync(second, 'utf8');
  const have = app.readCatalog(text);
  if (!have) { console.log(`FAIL: ${second} is not a catalog of format ${app.CATALOG_FORMAT}`); process.exit(1); }
  const now = await make();
  // One of the two without an answer from GitHub is no difference.
  if (!have.armbianPrereleases || !now.armbianPrereleases) { delete have.armbianPrereleases; delete now.armbianPrereleases; }
  const d = difference(have, now);
  console.log(d ? `FAIL: the catalog of ${have.made} differs from GitHub at ${d}` : `OK: the catalog of ${have.made} is what GitHub says now`);
  process.exit(d ? 1 : 0);
}
if (!first) { console.error('usage: catalog.mjs OUT.json | --check FILE|URL'); process.exit(2); }
const text = JSON.stringify(await make());
if (!app.readCatalog(text)) throw new Error('the app would not use this catalog');
writeFileSync(first, text);
console.log(`${first}: ${text.length} bytes`);
