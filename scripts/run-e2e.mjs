// The page and the main process in Electron against pretend boards: every
// scripts/electron-<name>-e2e.mjs, one after the other or split over several
// machines. A new script is found by its name, so none is forgotten here.
//   npm run build && node scripts/run-e2e.mjs              all of them
//   node scripts/run-e2e.mjs retry scroll                  these two
//   node scripts/run-e2e.mjs woa@rockusb                   one through the Windows way (VIA_ROCKUSB=1)
//   node scripts/run-e2e.mjs --shard 1/4                   a quarter, for CI
//   node scripts/run-e2e.mjs --list                        what there is, with the time each takes
// On a computer without a screen put xvfb-run -a in front.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Seconds each takes on a GitHub runner (run 51298880305, 2026-12-23): only for an even split. A new one counts as 30. */
export const SECONDS = {
  maskrom: 21, woa: 11, rock4d: 18, 'rock4d-hybrid': 23, 'rock4d-armbian': 32, 'rock4d-simple': 8, 'simple-firmware': 79,
  'cm5io-hybrid': 27, 'tspi1m-armbian': 45, 'tspi1m-windows': 54, tspi4m: 2, 'tspi4m-dual': 90, 'release-lists': 20, retry: 52, rockusb: 62,
  'usb-disk': 29, 'windows-emmc': 20, 'maskrom-off': 80, drivers: 7, scroll: 19, 'setup-pickers': 6, layout: 190, home: 40, motion: 15, 'motion-choices': 400, 'step-numbers': 40, drop: 40,
};
/** What one needs besides: Armbian's pretend image unpacks to 4.5 GiB by itself, 512 MiB do here. */
const ENV = { 'windows-dual-boot': { ROOT_MIB: '512' }, 'tspi4m-dual': { SHOTS: 'e2e-shots' } };
/** Run again through the Windows way to a board (simulated driver, no WebUSB). */
export const AGAIN_VIA_ROCKUSB = ['woa', 'rock4d', 'rock4d-hybrid', 'rock4d-armbian', 'cm5io-hybrid', 'tspi1m-armbian', 'tspi1m-windows', 'partitions'];

const nameOf = (file) => /^electron-(.+)-e2e\.mjs$/.exec(file)?.[1];
export const seconds = (job) => SECONDS[job.replace('@rockusb', '')] ?? 30;

/** Every job there is, in a fixed order. */
export function allJobs(files = readdirSync(here)) {
  const names = files.map(nameOf).filter(Boolean).sort();
  return [...names, ...AGAIN_VIA_ROCKUSB.filter((n) => names.includes(n)).map((n) => `${n}@rockusb`)];
}

/** Part `n` of `of`: the longest first, each to the part with the least to do. Every job is in exactly one part. */
export function shard(jobs, n, of) {
  const parts = Array.from({ length: of }, () => ({ total: 0, jobs: [] }));
  for (const j of [...jobs].sort((a, b) => seconds(b) - seconds(a) || (a < b ? -1 : 1))) {
    const least = parts.reduce((x, y) => (y.total < x.total ? y : x));
    least.jobs.push(j);
    least.total += seconds(j);
  }
  return parts[n - 1].jobs;
}

/** How a person runs only this one. */
export function howToRun(job) {
  const [name, via] = job.split('@');
  return `npm run build && ${via ? 'VIA_ROCKUSB=1 ' : ''}${Object.entries(ENV[name] ?? {}).map(([k, v]) => `${k}=${v} `).join('')}xvfb-run -a node scripts/electron-${name}-e2e.mjs`;
}

function main(argv) {
  const all = allJobs();
  if (argv.includes('--list')) {
    for (const j of all) console.log(`${String(seconds(j)).padStart(4)} s  ${j}`);
    return 0;
  }
  let jobs = argv.filter((a) => !a.startsWith('--') && !/^\d+\/\d+$/.test(a));
  const unknown = jobs.filter((j) => !all.includes(j));
  if (unknown.length) {
    console.error(`There is no ${unknown.join(', ')}. There are: ${all.join(', ')}`);
    return 2;
  }
  if (!jobs.length) jobs = all;
  const at = argv.indexOf('--shard');
  if (at >= 0) {
    const m = /^(\d+)\/(\d+)$/.exec(argv[at + 1] ?? '');
    if (!m || +m[1] < 1 || +m[1] > +m[2]) { console.error('--shard takes for example 1/4'); return 2; }
    jobs = shard(jobs, +m[1], +m[2]);
  }
  const failed = [];
  const ci = !!process.env.GITHUB_ACTIONS;
  for (const j of jobs) {
    const [name, via] = j.split('@');
    const from = Date.now();
    console.log(ci ? `::group::${j}` : `\n=== ${j}`);
    // Ten times what it needs: one that hangs is named here and not only by the job's time limit.
    const r = spawnSync(process.execPath, [join(here, `electron-${name}-e2e.mjs`)], {
      stdio: 'inherit', timeout: Math.max(120, seconds(j) * 10) * 1000, killSignal: 'SIGKILL',
      env: { ...process.env, ...ENV[name], ...(via ? { VIA_ROCKUSB: '1' } : {}) },
    });
    if (ci) console.log('::endgroup::');
    const took = Math.round((Date.now() - from) / 1000);
    const why = r.error?.code === 'ETIMEDOUT' ? `did not end within ${took} s` : r.status !== 0 ? `failed (exit ${r.status ?? r.signal})` : null;
    console.log(`${why ? 'FAIL' : 'PASS'} ${j}, ${took} s`);
    if (why) failed.push(`${j} ${why}. The first line with FAIL or Error above says what. To run only this one:\n    ${howToRun(j)}`);
  }
  if (!failed.length) { console.log(`\nAll ${jobs.length} passed.`); return 0; }
  console.log(`\n${failed.length} of ${jobs.length} failed:`);
  for (const f of failed) console.log(ci ? `::error title=Electron test::${f.replaceAll('\n', '%0A')}` : `  ${f}`);
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.slice(2)));
