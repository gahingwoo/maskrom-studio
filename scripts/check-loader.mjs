// Build every pinned Maskrom loader from Rockchip's rkbin, as the app does on
// first use, and check it against its pin (src/maskrom/loaders.ts). Needs
// the network; CI runs it so a pin that no longer resolves is caught. The
// boot loader block a factory restore makes from each is checked too.
//   node scripts/check-loader.mjs
import { build } from 'esbuild';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { blockProblem, storageParts } from './lib/rkns-check.mjs';

const dir = mkdtempSync(join(tmpdir(), 'check-loader-'));
const out = join(dir, 'loaders.mjs');
await build({ stdin: { contents: "export * from './src/maskrom/loaders'; export { loaderBlock } from './src/woa/loader-block';", resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'warning' });
const { LOADERS, buildLoader, loaderBlock } = await import(pathToFileURL(out).href);
let failed = false;
for (const pin of Object.values(LOADERS)) {
  try {
    const data = await buildLoader(pin);
    console.log(`OK: ${pin.name} from rkbin ${pin.commit.slice(0, 12)}: ${data.length} bytes, sha256 ${pin.sha256}`);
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
