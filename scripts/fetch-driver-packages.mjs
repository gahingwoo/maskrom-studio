// The driver packages the app can offer (releases.ts loadDriverReleases: the newest eight woa-rockchip releases
// with one, the ci build included) and worproject's USB driver, for test/install-matrix.test.ts:
//
//   node scripts/fetch-driver-packages.mjs <dir> [release]      <dir>/<release>/<package>.zip; one release only when named
//   INSTALL_MATRIX_DIR=<dir> npx vitest run test/install-matrix.test.ts
//
// GITHUB_TOKEN is used for the API when it is set. A package of a branch build can be put there by hand.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/fetch-driver-packages.mjs <dir>'); process.exit(2); }
const headers = { accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
const get = async (url, h = {}) => {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: h });
      if (r.ok) return r;
      if (i === 5) throw new Error(`${url}: HTTP ${r.status}`);
    } catch (e) { if (i === 5) throw e; }
    await new Promise((r) => setTimeout(r, i * 10000));
  }
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
const rels = await (await get('https://api.github.com/repos/gahingwoo/woa-rockchip/releases?per_page=50', headers)).json();
// The pattern of src/woa/driver-package.ts DRIVERS_ASSET.
const list = rels.filter((r) => !r.draft).map((r) => ({ tag: r.tag_name, asset: r.assets.find((a) => /^(rockchip|rk3576)-drivers-arm64.*\.zip$/.test(a.name)) })).filter((x) => x.asset).slice(0, 8)
  .filter((x) => !process.argv[3] || x.tag === process.argv[3]);
if (!list.length || (!process.argv[3] && !list.some((x) => x.tag !== 'ci'))) throw new Error('no release with a driver package');
for (const { tag, asset } of list) {
  const b = Buffer.from(await (await get(asset.browser_download_url)).arrayBuffer());
  if (asset.digest && asset.digest !== `sha256:${sha(b)}`) throw new Error(`${tag} ${asset.name}: not the SHA-256 GitHub gives`);
  mkdirSync(join(dir, tag), { recursive: true });
  writeFileSync(join(dir, tag, asset.name), b);
  console.log(`${tag}: ${asset.name}, ${b.length} bytes`);
}
// worproject's package, as src/woa/third-party-drivers.ts pins it.
const pin = readFileSync('src/woa/third-party-drivers.ts', 'utf8');
const f = (k) => new RegExp(`\\b${k}: '([^']+)'`).exec(pin)[1];
const z = Buffer.from(await (await get(f('url'))).arrayBuffer());
if (sha(z) !== f('sha256')) throw new Error(`${f('file')}: not the pinned SHA-256`);
writeFileSync(join(dir, f('file')), z);
