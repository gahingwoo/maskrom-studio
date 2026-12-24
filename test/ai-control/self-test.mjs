// Tests the harness: the mock as it should be passes everything, and each
// fault built into it is found by the check that is there for it.
//   node test/ai-control/self-test.mjs
import { mock } from './mock-driver.mjs';
import { run } from './run.mjs';

const FAULTS = {
  'no-discover': ['protocol', 'P01'], 'no-initialize': ['protocol', 'P05'], 'version-any': ['protocol', 'P03'], 'unsteady-list': ['protocol', 'P13'], 'write-says-read': ['protocol', 'P15'],
  'takes-anything': ['protocol', 'P16'], 'unknown-tool-ok': ['protocol', 'P20'], 'bad-args-ok': ['protocol', 'P22'], 'crash-on-garbage': ['protocol', 'P25'], 'answers-notifications': ['protocol', 'P26'], 'id-as-text': ['protocol', 'P29'],
  'stdout-noise': ['protocol', 'P30'], 'launcher-stays': ['protocol', 'P31'], 'on-by-default': ['offByDefault', 'R01'], 'launcher-hangs': ['offByDefault', 'R02'], 'off-keeps-clients': ['offByDefault', 'R07'],
  'listens-everywhere': ['localAndToken', 'L01'], 'token-readable': ['localAndToken', 'L02'], 'token-in-log': ['localAndToken', 'L03'], 'token-fixed': ['localAndToken', 'L04'], 'stale-socket': ['localAndToken', 'L04'], 'token-ignored': ['localAndToken', 'L05'],
  'many-clients': ['twoClients', 'T08'], 'place-stays': ['twoClients', 'T04'], 'no-allow': ['allow', 'N01'], 'allow-no-ignored': ['allow', 'N04'], 'allow-by-name': ['allow', 'N07'],
  'no-erase-list': ['readingIsFree', 'F04'], 'no-log': ['readingIsFree', 'F07'], 'cli-noise': ['readingIsFree', 'C01'], 'cli-exit-0': ['readingIsFree', 'C02'],
  'write-on-prepare': ['windows', 'W03'], 'confirm-arg': ['windows', 'W00'], 'cancel-answers': ['windows', 'W10'], 'progress-backwards': ['windows', 'W11'], 'progress-after': ['windows', 'W11'], 'progress-other-token': ['windows', 'W11'],
  'wrong-board-ok': ['refusals', 'E20'], 'closed-open': ['refusals', 'E40'], 'unstable-code': ['refusals', 'E70'], 'no-next': ['refusals', 'E10'], 'log-only-good': ['refusals', 'E40l'], 'stop-ignored': ['stop', 'S14'], 'tool-stops-write': ['stop', 'S12'], 'stop-says-done': ['stop', 'S11'], 'write-dies-with-client': ['clientDies', 'K01'],
};
const only = process.argv.slice(2);
let failures = 0;
const line = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}: ${what}`); if (!ok) failures++; };
const good = await run(mock());
for (const x of good.filter((y) => y.kind !== 'PASS')) console.log(`  ${x.kind} ${x.id}: ${x.what} ${JSON.stringify(x.more)}`);
line(!good.some((x) => x.kind === 'FAIL'), `the mock without a fault passes ${good.filter((x) => x.kind === 'PASS').length} checks`);
for (const [f, [scenario, id]] of Object.entries(FAULTS)) {
  if (only.length && !only.includes(f)) continue;
  // File rights are not looked at on Windows.
  // Nor does a named pipe stay behind when its process ends.
  if (['token-readable', 'stale-socket'].includes(f) && process.platform === 'win32') continue;
  const r = await run(mock(f), [scenario], true);
  const hit = r.filter((x) => x.kind === 'FAIL').map((x) => x.id);
  line(hit.includes(id), `${f} is found by ${id} (failed: ${hit.join(', ') || 'none'})`);
}
console.log(failures ? `${failures} failed` : 'the harness finds every fault');
process.exit(failures ? 1 : 0);
