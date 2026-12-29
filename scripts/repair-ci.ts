// "Repair Windows" on a disk image instead of a board, for the test on
// Windows (repair-windows-ci.ps1, repair-update-ci.ps1): the same code as the app's page.
//   node repair-ci.cjs state|logs|events|change IMAGE [ZIP or file with the action] [OUT]
import { closeSync, fsyncSync, openSync, readFileSync, readSync, writeFileSync, writeSync } from 'node:fs';
import { eventLines } from '../src/repair/evtx';
import { goForward } from '../src/repair/boot-task';
import { BoardWindows, type Action } from '../src/repair/windows';
import { zip } from '../src/repair/zip-write';

const [what, image, more, out] = process.argv.slice(2);
const main = async () => {
  if (what === 'events') { const l = eventLines(new Uint8Array(readFileSync(image)), 1e9); console.log(JSON.stringify({ events: l.length, bad: l.filter((x) => x.endsWith('(not readable)')).length })); return; }
  if (what === 'forward') { process.stdout.write(goForward(more, out)); return; }
  const fd = openSync(image, 'r+');
  let writes = 0;
  const w = await BoardWindows.open({
    read: async (at, n) => { const b = new Uint8Array(n); for (let d = 0; d < n;) { const x = readSync(fd, b, d, n - d, at + d); if (!x) break; d += x; } return b; },
    write: async (at, d) => { writes += d.length; writeSync(fd, d, 0, d.length, at); },
    flush: async () => fsyncSync(fd),
  }, (l) => console.error(l));
  if (what === 'state') console.log(JSON.stringify(await w.state()));
  else if (what === 'logs') writeFileSync(more, await zip(await w.collect('ci', () => {})));
  else if (what === 'change') {
    const a = JSON.parse(readFileSync(more, 'utf8').replace(/^\ufeff/, '')) as Action & { zipFile?: string };
    const c = await w.change(a.do === 'update' ? { ...a, zip: new Uint8Array(readFileSync(a.zipFile!)) } : a);
    const now = await w.write(c);
    // The command line of a task, for running it on this very Windows.
    if (out) writeFileSync(out, c.what.map((x) => / \(new\): (.*)$/.exec(x)?.[1]).find(Boolean) ?? '');
    console.log(JSON.stringify({ writes, state: await now.state() }));
  } else throw new Error(`what is "${what}"?`);
  closeSync(fd);
};
main().catch((e) => { console.error(e); process.exit(1); });
