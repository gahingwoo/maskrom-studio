// Compiles the reader of the boot log, src/helper/serial/serial-read.c, into build-res/serial/. npm run writer does
// it too, so every package has it.
//   node scripts/build-serial.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { msvcArm64 } from './lib/rawdisk-win.mjs';

const SOURCE = 'src/helper/serial/serial-read.c';

export function buildSerial(out = `build-res/serial/maskrom-studio-serial${process.platform === 'win32' ? '.exe' : ''}`) {
  mkdirSync(join(out, '..'), { recursive: true });
  const run = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
  const strict = ['-O2', '-Wall', '-Wextra', '-Werror'];
  if (process.platform === 'darwin') run('cc', [...strict, '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=11.0', '-o', out, SOURCE]);
  else if (process.platform !== 'win32') run('cc', [...strict, '-s', '-o', out, SOURCE]);
  else if (process.arch === 'x64') run('gcc', [...strict, '-s', '-static', '-D_WIN32_WINNT=0x0601', '-o', out, SOURCE]);
  else {
    const dir = mkdtempSync(join(tmpdir(), 'serial-'));
    msvcArm64(out, SOURCE, [], dir);
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`serial reader: ${out}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) buildSerial();
