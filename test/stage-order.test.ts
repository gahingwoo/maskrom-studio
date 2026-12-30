// The install on the board can be cut off at any time (stage-scripts.ts): what is on the disk then, and what the next
// start makes of it. The real script against a real disk is .github/workflows/stage-windows.yml.
import { describe, expect, it } from 'vitest';
import { CONFIGURE, HOST_BUILD, INSTALL } from '../src/woa/stage-scripts';
import { NO_TRIM, trimCmd } from '../src/woa/trim';
import { FIRSTBOOT_PS1 } from '../src/woa/firstboot-script';
import { selfTestScript } from '../src/woa/selftest';

const at = (s: string, x: string) => { const i = s.indexOf(x); expect(i, x).toBeGreaterThan(-1); return i; };
const code = (s: string) => s.split('\n').filter((l) => !/^\s*rem\b/i.test(l)).join('\n');

describe('the new Windows cannot be started before it is finished', () => {
  it('nothing goes into \\EFI of the ESP before the last optional step', () => {
    const c = code(CONFIGURE), last = at(c, 'type "%LEFT%" >> "%LOG%"\n  mkdir');
    for (const x of ['S:\\EFI', 'bcdboot', 'testsigning', 'bootaa64.efi']) expect(at(c, x), x).toBeGreaterThan(last);
  });
  it('the boot files are whole before they get the name the firmware looks for', () => {
    const c = code(CONFIGURE), name = at(c, 'ren S:\\EFI.new EFI');
    for (const x of ['/set {default} testsigning on', '/set {bootmgr} device partition=S:', 'xcopy W:\\EFI S:\\EFI.new\\', 'os-setup-pending\n', 'fsutil volume dismount S:']) expect(at(c, x), x).toBeLessThan(name);
    expect(at(c, 'set READY=1')).toBeGreaterThan(name);
  });
  it('WinPE goes first, and the first start of Windows knows what may be left', () => {
    const c = code(INSTALL), ready = at(c, 'set READY=1');
    const [ren, pe, data] = [at(c, 'ren "%PE%\\EFI\\Boot\\bootaa64.efi"'), at(c, 'echo select volume %PEL%'), at(c, 'echo select volume %STL%')];
    expect([ready, ren, pe, data]).toEqual([ready, ren, pe, data].sort((a, b) => a - b));
    expect(at(c, 'Maskrom Studio\\staging.ini"')).toBeLessThan(ready);
    expect(at(c, 'del /f /q "W:\\ProgramData\\Maskrom Studio\\staging.ini"')).toBeGreaterThan(data);
    // Both name the file, the offsets and the labels alike.
    expect(FIRSTBOOT_PS1).toContain("Join-Path $DataDir 'staging.ini'");
    for (const x of ["'boot_offset', 'WINPE'", "'data_offset', 'WOASTAGE'", '$ini.disk_guid', '$ini.windows_extend_mb']) expect(FIRSTBOOT_PS1).toContain(x);
    expect(selfTestScript({ appVersion: 'x' })).toContain("-in 'WINPE', 'WOASTAGE'");
  });
  it('a stop after that does not promise another install', () => {
    const fail = INSTALL.slice(at(INSTALL, '\n:fail\n'));
    expect(at(fail, 'if defined READY (')).toBeLessThan(at(fail, 'this install again.'));
  });
});

describe('the log says where it stopped', () => {
  it('every step, on the new Windows as soon as there is one', () => {
    const steps = [...INSTALL.matchAll(/^echo step (\S+) begins: /gm)].map((m) => m[1]);
    expect(steps).toEqual(['1', '2', '3', '4', '4a', '4b', '4c', '4d-trim', '4d-tools', '5', '6', '6']);
    expect(INSTALL.match(/copy \/y "%LOG%" W:\\Windows\\Logs\\%LOGCOPY%/g)).toHaveLength(steps.length);
    expect(INSTALL).toContain('set LOGCOPY=woa-stage.log');
    expect(HOST_BUILD).toContain('set LOGCOPY=woa-host-build.log');
    expect(HOST_BUILD).toMatch(/^set STEPS=$/m);
  });
  it('a step Windows can do without is left out after two cuts in it, and that is said', () => {
    for (const s of ['4c', '4d-trim', '4d-tools']) expect(CONFIGURE).toContain(`find /c "step ${s} begins" ^< "%STEPS%"`);
    expect(CONFIGURE.match(/>> "%LEFT%" echo [^\n]*: the install was cut off here %TRIES% times\./g)).toHaveLength(3);
  });
  it('what was chosen is noted under the names the self-test looks for', () => {
    const s = selfTestScript({ appVersion: 'x' });
    const chosen = [...CONFIGURE.matchAll(/>> "%CHOSEN%" echo (\S+)/g)].map((m) => m[1]);
    expect(chosen).toEqual(['rk3576-tools', 'charsiu-desktop', 'chrome']);
    for (const c of chosen) expect(s).toContain(`'${c}' = @(`);
  });
});

describe('trimming', () => {
  it('runs in a cmd of its own, and says when something was not done', () => {
    expect(CONFIGURE).toContain('cmd /c ""%STAGE%\\woa-trim.cmd"" || >> "%LEFT%" echo Trimming Windows');
    const t = trimCmd({ ...NO_TRIM, apps: true, chrome: true });
    expect(t.match(/set BAD=1/g)).toHaveLength(5);
    expect(t.trimEnd()).toMatch(/if defined BAD exit \/b 1\nexit \/b 0$/);
  });
});
