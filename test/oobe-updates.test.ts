import { describe, expect, it } from 'vitest';
import { FIRSTBOOT_PS1 } from '../src/woa/firstboot-script';
import { OOBE_SET_KEY, OOBE_UPDATES_FILE, oobeUpdatesCmd, oobeUpdateValues } from '../src/woa/oobe-updates';
import { CONFIGURE } from '../src/woa/stage-scripts';

const now = new Date('2026-12-24T10:00:00Z');
const values = oobeUpdateValues(now);
const at = (name: string) => values.find((v) => v.name === name)!;

describe('no search for updates during Windows setup', () => {
  it('gives the search of "Checking for updates" one second, and turns the update at the end of setup off by policy', () => {
    // 0 counts as not set (CZDPTask::_Search).
    expect(at('TestZDPScanTimeoutSeconds')).toMatchObject({ key: 'Microsoft\\Windows\\CurrentVersion\\OOBE\\TestHooks', type: 'REG_DWORD', data: '1' });
    expect(at('SkipZDP')).toMatchObject({ key: 'Microsoft\\Windows\\CurrentVersion\\Setup\\OOBE', data: '1' });
    expect(at('AllowOOBEUpdates')).toMatchObject({ key: 'Policies\\Microsoft\\Windows\\OOBE', data: '0' });
  });
  it('pauses quality updates only in a way that ends by itself: a start date in the past, and no deferral', () => {
    expect(at('PauseQualityUpdatesStartTime')).toMatchObject({ type: 'REG_SZ', data: '2026-12-17' });
    expect(at('DeferQualityUpdatesPeriodInDays').data).toBe('0');
  });
  it('never turns Windows Update off', () => {
    const all = JSON.stringify(values) + oobeUpdatesCmd(now);
    expect(all).not.toMatch(/NoAutoUpdate|wuauserv|UsoSvc|DisableWindowsUpdateAccess|DoNotConnect|UseWUServer|SetDisableUXWUAccess/i);
  });
  it('leaves a value the image has, and notes the others where the first-boot script finds them', () => {
    const cmd = oobeUpdatesCmd(now);
    for (const v of values) expect(cmd).toContain(`call :put "${v.key}" ${v.name} ${v.type} ${v.data}`);
    const put = cmd.slice(cmd.indexOf('\n:put\n'));
    expect(put.indexOf('reg query')).toBeLessThan(put.indexOf('reg add'));
    expect(put).toContain(`"HKLM\\WOAOFF\\${OOBE_SET_KEY}" /v "%~1|%2"`);
    // Noted before it is written: a value that is there is always taken out again.
    expect(put.indexOf(OOBE_SET_KEY)).toBeLessThan(put.indexOf('reg add "HKLM\\WOAOFF\\%~1"'));
    expect(FIRSTBOOT_PS1).toContain("$MachineKey = 'HKLM\\SOFTWARE\\Maskrom Studio\\FirstBoot'");
    expect(FIRSTBOOT_PS1).toContain('$OobeSetKey = "$MachineKey\\oobe-updates\\Set"');
    expect(OOBE_SET_KEY).toBe('Maskrom Studio\\FirstBoot\\oobe-updates\\Set');
  });
  it('runs while the offline SOFTWARE hive is loaded', () => {
    const i = CONFIGURE.indexOf(`call "%STAGE%\\${OOBE_UPDATES_FILE}"`);
    expect(i).toBeGreaterThan(CONFIGURE.indexOf('reg load HKLM\\WOAOFF'));
    expect(i).toBeLessThan(CONFIGURE.indexOf('reg unload HKLM\\WOAOFF'));
  });
});

describe('the window at the first sign-in', () => {
  it('is its own hidden process, asks nothing and holds nothing up', () => {
    expect(FIRSTBOOT_PS1).toContain('-Phase Window -From $PID" -WindowStyle Hidden');
    const w = FIRSTBOOT_PS1.slice(FIRSTBOOT_PS1.indexOf('function Show-StepWindow'), FIRSTBOOT_PS1.indexOf('function Invoke-Machine'));
    expect(w).not.toMatch(/ShowDialog|MessageBox\]|TopMost|WebRequest|http/i);
    expect(w).toContain('ShowWithoutActivation');
  });
  it('has Chinese beside English for everything it says', () => {
    const words = FIRSTBOOT_PS1.slice(FIRSTBOOT_PS1.indexOf('$Words = @{'), FIRSTBOOT_PS1.indexOf('$StepWords = @{'));
    const pairs = [...words.matchAll(/^ {4}(\w+) = @\('([^\n]*)', '([^\n]*)'\)$/gm)];
    expect(pairs.length).toBe(words.split('\n').filter((l) => / = @\(/.test(l)).length);
    for (const [, key, en, zh] of pairs) {
      if (key !== 'title') expect(zh, key).toMatch(/\\u[0-9a-f]{4}/);
      expect(zh.match(/\{\d\}/g)?.length ?? 0, key).toBe(en.match(/\{\d\}/g)?.length ?? 0);
    }
  });
});
