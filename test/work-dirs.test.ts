// What a job leaves on this computer: nothing, but the log of a Windows build that failed.
import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanJobTemps, clearHostBuild } from '../src/main/work-dirs';
import { tempDir } from './temp';

describe('the folder of a Windows build on this PC', () => {
  const made = () => {
    const d = tempDir('host-build-');
    mkdirSync(join(d, 'rk3576-drivers', 'dwcmshc'), { recursive: true });
    for (const f of ['woa-emmc.vhd', 'unattend.xml', 'woa-autologon.ps1', 'host-build.log', 'console.txt', 'rk3576-drivers/dwcmshc/dwcmshc.inf']) writeFileSync(join(d, f), 'x');
    return d;
  };
  it('goes after the job, and keeps only the log of a failed one', () => {
    const a = made();
    expect(clearHostBuild(a)).toBe(true);
    expect(readdirSync(a)).toEqual([]);
    const b = made();
    expect(clearHostBuild(b, { keepLog: true })).toBe(true);
    expect(readdirSync(b)).toEqual(['host-build.log']);
    expect(clearHostBuild(join(b, 'none'))).toBe(true);
    // At the start: a build of the app that was killed may still run.
    const c = made();
    expect(clearHostBuild(c, { idle: true })).toBe(false);
    expect(readdirSync(c)).toHaveLength(6);
    expect(clearHostBuild(c, { idle: true }, Date.now() + 2 * 3600e3)).toBe(true);
    expect(readdirSync(c)).toEqual([]);
  });
  it('is cleared on every way out of the job, when the page lets the disk go, at the start and at the end of the app', () => {
    const text = readFileSync(join(__dirname, '..', 'src', 'main', 'main.ts'), 'utf8');
    const job = text.slice(text.indexOf("ipcMain.handle('woa:host-build'"), text.indexOf('// --- this board'));
    // In the finally of the block that makes the folder; only the served disk keeps it.
    expect(job).toMatch(/\} finally \{\n\s*if \(!keep\) clearHostBuild\(dir, \{ keepLog: !built \}\);\n\s*\}/);
    expect(job.match(/keep = true/g)).toHaveLength(1);
    expect(text.slice(text.indexOf("ipcMain.handle('woa:release'")).slice(0, 400)).toContain('clearHostBuild(');
    expect(text.slice(text.indexOf('app.whenReady()')).slice(0, 400)).toContain('clearWorkDirs();');
    expect(text).toMatch(/app\.on\('will-quit', \(\) => \{ if \(!job\) clearHostBuild/);
  });
});

describe('job folders in the temp folder', () => {
  it('a killed app\'s go at the next start, a running writer\'s and other programs\' stay', () => {
    const tmp = tempDir('tmp-');
    const old = ['maskrom-studio-job-Ab12Cd', 'maskrom-studio-disk-Ab12Cd', 'maskrom-studio-spi-Ab12Cd', 'maskrom-studio-Ab12Cd'];
    const stay = ['maskrom-studio-update-Ab12Cd', 'maskrom-studio-dmg-Ab12Cd', 'maskrom-studio-notes', 'other-Ab12Cd'];
    for (const n of [...old, ...stay, 'maskrom-studio-job-New123']) {
      mkdirSync(join(tmp, n));
      writeFileSync(join(tmp, n, 'job.json'), '{}');
      if (n !== 'maskrom-studio-job-New123') utimesSync(join(tmp, n), new Date(Date.now() - 2 * 3600e3), new Date(Date.now() - 2 * 3600e3));
    }
    expect(cleanJobTemps(tmp).sort()).toEqual(old.map((n) => join(tmp, n)).sort());
    for (const n of [...stay, 'maskrom-studio-job-New123']) expect(existsSync(join(tmp, n)), n).toBe(true);
    expect(cleanJobTemps(join(tmp, 'none'))).toEqual([]);
  });
});
