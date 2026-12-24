// Compiles src/helper/windows/rawdisk.cpp for this Windows: g++ (MinGW-w64)
// on x64, Visual C++ on arm64, as GitHub's runners have them.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SOURCE = 'src/helper/windows/rawdisk.cpp';

export function buildRawdisk(out, defines = []) {
  if (process.arch === 'x64') {
    execFileSync('g++', ['-O2', '-s', '-Wall', '-Wextra', '-Werror', '-std=c++14', '-static', '-D_WIN32_WINNT=0x0601', ...defines.map((d) => `-D${d}`),
      '-o', out, SOURCE], { stdio: 'inherit' });
  } else {
    const dir = mkdtempSync(join(tmpdir(), 'rawdisk-'));
    msvcArm64(out, SOURCE, defines, dir);
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`disk helper: ${out}`);
}

/** Visual C++ for arm64, with `dir` for what it leaves behind. */
export function msvcArm64(out, source, defines, dir) {
  const vswhere = join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  const vs = execFileSync(vswhere, ['-latest', '-prerelease', '-products', '*', '-property', 'installationPath'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0];
  const bat = join(dir, 'build.bat');
  writeFileSync(bat, ['@echo off', `call "${join(vs, 'VC', 'Auxiliary', 'Build', 'vcvarsall.bat')}" arm64 || exit /b 1`,
    `cl /nologo /O2 /W3 /WX /EHsc /MT /D_WIN32_WINNT=0x0A00 /D_CRT_SECURE_NO_WARNINGS ${defines.map((d) => `/D${d}`).join(' ')} /Fo"${dir}\\\\" /Fe"${resolve(out)}" "${resolve(source)}" /link advapi32.lib`, ''].join('\r\n'));
  execFileSync('cmd.exe', ['/d', '/c', bat], { stdio: 'inherit' });
}
