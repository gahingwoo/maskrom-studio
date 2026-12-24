// CI: our SYSTEM hive against the one DISM made from the same WinPE.
//   hive-compare-ci.cjs <base> <DISM's> <ours>
// Every key and value has to be the same, but for what tells when and from where a driver was added.
import { readFileSync } from 'node:fs';
import { Hive } from '../src/woa/regf';

const [base, dism, ours] = process.argv.slice(2).map((p) => {
  const h = new Hive(new Uint8Array(readFileSync(p)));
  // Ours has these paths put right (winpe-local.ts); DISM leaves them.
  h.replaceText('X:\\$windows.~bt\\', 'X:\\');
  const out = new Map<string, string>();
  const walk = (path: string) => {
    out.set(path.toLowerCase(), 'key');
    for (const v of h.values(path)!) out.set(`${path}\\\\${v.name}`.toLowerCase(), `${v.type}:${Buffer.from(v.data).toString('hex')}`);
    for (const k of h.keys(path)!) walk(path ? `${path}\\${k}` : k);
  };
  // The parts drivers are written into; the whole hive has tens of thousands of keys that DISM does not touch.
  for (const p of ['ControlSet001\\Services', 'ControlSet001\\Control\\GroupOrderList', 'DriverDatabase']) walk(p);
  return out;
});
const EXPECTED = /\\\\(importdate|oempath|updatedate)$/;
let bad = 0, same = 0;
for (const k of new Set([...dism.keys(), ...ours.keys()])) {
  if (dism.get(k) === ours.get(k)) { if (base.get(k) !== ours.get(k)) same++; continue; }
  if (EXPECTED.test(k)) continue;
  bad++;
  console.log(`${k}\n  DISM ${dism.get(k)?.slice(0, 200)}\n  ours ${ours.get(k)?.slice(0, 200)}`);
}
console.log(`${same} keys and values are new and the same, ${bad} differ`);
process.exit(bad || same < 40 ? 1 : 0);
