// scripts/build-writer.mjs, up to the point where pkg packs its result: what
// the packed writer cannot do must not be in there. From 0.2.0 to 0.3.1 it had
// import('drivelist'), which a program made by pkg cannot run: Windows onto an
// SD card or an NVMe drive stopped with "Cannot find package 'drivelist'" on
// every Linux and Windows computer, while npm start and every test were fine.
// The packed program itself runs in CI (test/e2e/packed-jobs.mjs); this needs
// no pkg and takes a second.
//   npx vitest run test/writer-bundle.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(__dirname, '..');
let dir = '';
let code = '';

/** Every import() left in a bundle, with the code around it. Comments and text are not looked at. */
export function dynamicImports(js: string): string[] {
  const plain = js.replace(/\/\*[\s\S]*?\*\/|(["'`])(?:\\.|(?!\1)[^\\\n])*\1|(^|[\s;{}])\/\/[^\n]*/g, (m, q, before) => (q ? m : (before ?? '')));
  return [...plain.matchAll(/(?<![\w$.])import\s*\([^\n]{0,60}/g)].map((m) => m[0]);
}

// The macOS writer is a C program: this script takes another way there.
describe.skipIf(process.platform !== 'linux')('the writer before pkg packs it', () => {
  beforeAll(() => {
    // In a folder of its own: the script empties build-res/writer. A stand-in for npx, so nothing is packed.
    dir = mkdtempSync(join(tmpdir(), 'writer-bundle-'));
    for (const n of ['src', 'node_modules', 'packaging']) symlinkSync(join(root, n), join(dir, n));
    for (const n of ['scripts', 'package.json', 'tsconfig.json']) cpSync(join(root, n), join(dir, n), { recursive: true });
    writeFileSync(join(dir, 'npx'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(dir, 'npx'), 0o755);
    const r = spawnSync(process.execPath, ['scripts/build-writer.mjs'], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    if (r.status !== 0) throw new Error(`scripts/build-writer.mjs failed: ${r.stderr}`);
    code = readFileSync(join(dir, 'build', 'writer', 'writer.js'), 'utf8');
  }, 60000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('has no import(): pkg cannot run one ("Cannot find package ...")', () => {
    expect(dynamicImports('a = import("x"); b = "import(y)"; // import(z)')).toEqual(['import("x"); b = "import(y)"; ']);
    expect(dynamicImports(code)).toEqual([]);
  });
  // pkexec starts it with an environment of its own: PATH, HOME, USER and little more.
  it('starts by its arguments alone, without a variable of the app', async () => {
    const at = join(dir, 'helper.sock');
    const said = await new Promise<string>((done, no) => {
      const server = createServer((s) => { s.once('data', (d) => { done(d.toString()); s.destroy(); server.close(); }); });
      server.listen(at, () => {
        const w = spawn(process.execPath, [join(dir, 'build', 'writer', 'writer.js'), '--socket', at, '--token', 'abc', '--disk-session'], { cwd: root, env: { PATH: process.env.PATH }, stdio: ['ignore', 'inherit', 'inherit'] });
        w.on('error', no);
        w.on('exit', (c) => { server.close(); no(new Error(`the writer ended (${c}) without a word`)); });
      });
    });
    expect(JSON.parse(said)).toEqual({ type: 'hello', token: 'abc' });
  }, 60000);
});
