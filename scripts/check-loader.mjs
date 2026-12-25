// Build every pinned Maskrom loader from Rockchip's rkbin, as the app does on
// first use, and check it against its pin (src/maskrom/loaders.ts). Needs
// the network; CI runs it so a pin that no longer resolves is caught. The
// boot loader block a factory restore makes from each is checked too.
//   node scripts/check-loader.mjs
//   node scripts/check-loader.mjs --into <folder>   keeps them there for the tests; one that is there and right is not fetched
import { build } from 'esbuild';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { blockProblem, storageParts } from './lib/rkns-check.mjs';

const dir = mkdtempSync(join(tmpdir(), 'check-loader-'));
const out = join(dir, 'loaders.mjs');
await build({ stdin: { contents: "export * from './src/maskrom/loaders'; export { loaderBlock } from './src/woa/loader-block';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'warning' });
const { LOADERS, buildLoader, isPinnedLoader, loaderBlock } = await import(pathToFileURL(out).href);
const into = process.argv[2] === '--into' ? process.argv[3] : null;
if (into) mkdirSync(into, { recursive: true });
const there = (pin) => { try { const b = new Uint8Array(readFileSync(join(into, pin.name))); return isPinnedLoader(pin, b) ? b : null; } catch { return null; } };
// The host answers 503 for minutes at times: nobody waits here, so it is asked for much longer than in the app.
const WAITS = [5, 10, 20, 40, 60, 60, 60].map((s) => s * 1000);
let failed = false;
for (const pin of Object.values(LOADERS)) {
  try {
    const had = into && there(pin);
    const data = had || await buildLoader(pin, fetch, WAITS);
    if (into && !had) writeFileSync(join(into, pin.name), data);
    console.log(`OK: ${pin.name} ${had ? 'kept from an earlier run,' : 'from'} rkbin ${pin.commit.slice(0, 12)}: ${data.length} bytes, sha256 ${pin.sha256}`);
    // What a factory restore would write at sector 64 from this loader: right by the format's own checksums?
    const block = loaderBlock(data);
    const problem = blockProblem(block);
    if (problem) throw new Error(`the block for sector 64: ${problem}`);
    const parts = storageParts(data);
    const three = Buffer.concat(['FlashHead', 'FlashData', 'FlashBoot'].map((n) => parts.find((p) => p.name === n).data));
    console.log(`    the block for sector 64 (${parts.map((p) => p.name).join(', ')}): ${block.length} bytes, header and parts match; as rkdeveloptool's ul writes it: ${blockProblem(three) ?? 'match too'}`);
  } catch (e) {
    console.log(`FAIL: ${pin.name}: ${e.message}`);
    failed = true;
  }
}
rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
