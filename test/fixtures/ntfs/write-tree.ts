// Writes the files of the made-up Windows into a folder (make.sh). SYSTEM and
// another file grow in turns, so that SYSTEM lies in several pieces.
import { closeSync, fsyncSync, mkdirSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tree } from '../../repair-fixture';

const root = process.argv[2];
for (const [path, data] of Object.entries(tree())) {
  const to = join(root, path);
  mkdirSync(dirname(to), { recursive: true });
  if (!path.endsWith('/SYSTEM')) { writeFileSync(to, data); continue; }
  const a = openSync(to, 'w'), b = openSync(join(root, 'between.bin'), 'w');
  for (let at = 0; at < data.length; at += 16384) {
    writeSync(a, data, at, Math.min(16384, data.length - at)); fsyncSync(a);
    writeSync(b, new Uint8Array(4096)); fsyncSync(b);
  }
  closeSync(a); closeSync(b);
}
// A folder with more names than fit into its record.
for (let i = 0; i < 120; i++) mkdirSync(join(root, 'Windows/System32/DriverStore/FileRepository', `other${i}.inf_arm64_${String(i).padStart(16, '0')}`));
