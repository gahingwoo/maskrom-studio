import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ISSUES_URL, KNOWN_NO_DRIVER, SELFTEST_FILE, selfTestScript } from '../src/woa/selftest';
import { WOA_BOARDS } from '../src/woa/boards';
import { firstBootScript } from '../src/woa/firstboot';
import { setupComplete } from '../src/woa/setup-files';
import { tempDir } from './temp';

describe('first-desktop self-test', () => {
  const ps = selfTestScript({ appVersion: '9.9.9' });

  it('is UTF-8 with a BOM, so Windows PowerShell 5.1 reads the Chinese text', () => {
    expect(ps.charCodeAt(0)).toBe(0xfeff);
    expect(ps).toContain('$Soc 自检');
  });

  it('checks what was decided', () => {
    // The GPU's driver model and clock, a sound output and a network are for the report only: no number to be wrong about.
    expect(ps).toContain('GpuClkHz');
    expect(ps).not.toMatch(/expected WDDM|594000000|at least 594|Finding \(T 'GPU|Finding \(T 'Network|Finding \(T 'Sound/);
    expect(ps).toContain('-Class AudioEndpoint');
    expect(ps).toContain('Resolve-DnsName');
    expect(ps).toContain('WriteThrough');
    expect(ps).not.toMatch(/-Class ComputeAccelerator|rknn/i); // the NPU is named, never tested
  });

  it('lists hardware with no driver on purpose as known, only when no driver is installed', () => {
    // The photo of 2026-11-29: EC20 MI_00..MI_03 and the Wi-Fi chip's FN_2/FN_3, code 28.
    const like = (id: string, pat: string) => new RegExp('^' + pat.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(id);
    const match = (id: string, board: string, build: number) => KNOWN_NO_DRIVER.find((k) => like(id, k.id) && build >= (k.minBuild ?? 0)
      && (k.boards === null || k.boards.includes(board as never)));
    for (const mi of ['00', '01', '02', '03', '04']) expect(match(`USB\\VID_2C7C&PID_0125&MI_${mi}`, 'tspi3m', 19045)).toBeTruthy();
    for (const fn of ['2', '3']) {
      expect(match(`SD\\VID_02D0&PID_A9BF&FN_${fn}`, 'tspi3m', 19045)).toBeTruthy();
      expect(match(`SD\\VID_02D0&PID_AAE8&FN_${fn}`, 'cm5io', 19045)).toBeTruthy();
    }
    // The Wi-Fi function itself, and Bluetooth, have a driver on every Windows: without one it is a problem.
    for (const n of [19045, 22631]) {
      expect(match('SD\\VID_02D0&PID_A9BF&FN_1', 'tspi3m', n)).toBeFalsy();
      expect(match('SD\\VID_02D0&PID_AAE8&FN_1', 'cm5io', n)).toBeFalsy();
      expect(match('ACPI\\RKCP4362', 'cm5io', n)).toBeFalsy();
    }
    expect(match('SD\\VID_02D0&PID_A9A6&FN_2', 'tspi1m', 22631)).toBeTruthy();
    // The NPU never is known.
    expect(match('ACPI\\RKCP4362', 'tspi3m', 19045)).toBeFalsy();
    expect(match('ACPI\\RKNN3576', 'tspi3m', 19045)).toBeFalsy();
    // In the script: the table with the SMBIOS names, and the code 28 condition.
    expect(ps).toContain("@{ Boards = @(); Id = 'SD\\VID_02D0&PID_*&FN_[23]'; MinBuild = 0;");
    expect(ps).toContain("@{ Boards = @(); Id = 'USB\\VID_2C7C&PID_0125*'; MinBuild = 0;");
    expect(ps).toMatch(/if \(\$code -eq 28\) \{\s*\$k = \$noDriver/);
    expect(ps).toContain("'Known, no action needed:'");
    for (const k of KNOWN_NO_DRIVER) for (const b of k.boards ?? []) expect(WOA_BOARDS.some((x) => x.id === b)).toBe(true);
  });

  it('writes the storage test to TEMP and deletes it, never to the drive root', () => {
    expect(ps).toContain("$f = Join-Path $env:TEMP ('woa-selftest-'");
    expect(ps).not.toContain('SystemDrive');
    expect(ps).toMatch(/finally \{ Remove-Item -LiteralPath \$f -Force/);
  });

  it('shows nothing on the first run when there is nothing to act on', () => {
    const from = ps.indexOf('if ($problems.Count -eq 0) {');
    const block = ps.slice(from, ps.indexOf('\n  return\n', from));
    expect(from).toBeGreaterThan(0);
    expect(ps).toContain("$own = Join-Path $env:LOCALAPPDATA 'Maskrom Studio'");
    expect(block).toContain('$saved = SaveReport @($own)');
    // The only message box there is behind -Now, and there is no issue link.
    expect(block).toMatch(/if \(\$Now\) \{[\s\S]*MessageBox\]::Show/);
    expect(block.split('MessageBox]::Show').length).toBe(2);
    expect(block).not.toContain(ISSUES_URL);
    expect(block).not.toContain("GetFolderPath('Desktop')");
    // Not connected yet is a note, not a problem.
    expect(ps).toContain("$notes.Add((T 'Network: not connected");
  });

  it('names the place the report was really saved in', () => {
    expect(ps).not.toMatch(/on the desktop \(|在桌面上/);
    expect(ps).toContain('$saved = SaveReport @($desktop, $own)');
    for (const x of ['This report is saved here: $saved', '这份报告保存在：$saved', 'The full report is saved here: $saved', '完整报告保存在：$saved']) expect(ps).toContain(x);
    // The path names the user: it is shown here and is not in the issue.
    expect(ps).toContain('$issue = $report\n');
  });

  it('only opens a prefilled issue when asked, never sends anything itself', () => {
    expect(ps).toContain(`'${ISSUES_URL}?title='`);
    expect(ps).toMatch(/if \(\$r -eq 'Yes'\) \{[\s\S]*Start-Process \$url/);
    expect(ps).not.toMatch(/Invoke-WebRequest|Invoke-RestMethod|Net\.WebClient/);
    // No user name or computer name in the report.
    expect(ps).not.toMatch(/USERNAME|COMPUTERNAME|\$env:USER/);
  });

  it('is started once, for the first user, by the first-boot script, not by SetupComplete.cmd', () => {
    const sc = setupComplete({ skipSetup: null, ssh: false, sshKey: '' });
    expect(sc).not.toContain(SELFTEST_FILE);
    const fb = firstBootScript();
    expect(fb).toContain(`'selftest' = @{`);
    expect(fb).toContain(`Join-Path $Scripts '${SELFTEST_FILE}'`);
  });

  it('sends a board without working Wi-Fi to the Fix Wi-Fi shortcut, when it is there', () => {
    expect(ps).toContain("if (Test-Path (Join-Path $env:WINDIR 'Setup\\Scripts\\woa-wifi-fix.ps1')) { $fixWifi = T");
    expect(ps).toContain('"Fix Wi-Fi" in "Rockchip Tools" on the desktop');
    expect(ps).toContain('“Rockchip 工具”里的“修复 Wi-Fi”');
    expect(ps).toContain('restarts once.$fixWifi"');
    expect(ps).toContain("if ($id -match '^(SD\\\\VID_02D0|PCI\\\\VEN_10EC&DEV_B852)') { $wifiBad = $true;");
  });

  it('names a missing firmware file and what the install left out, and has a console mode', () => {
    expect(ps).toContain("'install-left-out.txt'");
    expect(ps).toContain("@{ Board = 'tspi1m'; Dir = 'bcm4345bt*'; File = 'brcm\\BCM43430A1.hcd'; Size = 33376 }");
    expect(ps).toContain("@{ Board = 'tspi4m'; Dir = 'maliwddm*'; File = 'mali_csffw.bin'; Size = 282624 }");
    expect(ps).toContain('[switch]$Console');
    // The console mode never opens a window.
    expect(ps.indexOf('if ($Console) {\n  $report')).toBeLessThan(ps.indexOf('MessageBox]::Show'));
  });

  it('parses in PowerShell where pwsh is installed', () => {
    const has = spawnSync('pwsh', ['-v']);
    if (has.error || has.status !== 0) return;
    const f = join(tempDir('selftest-'), 's.ps1');
    writeFileSync(f, ps);
    const r = spawnSync('pwsh', ['-NoProfile', '-Command', `$e=$null; [System.Management.Automation.Language.Parser]::ParseFile('${f}', [ref]$null, [ref]$e) | Out-Null; $e.Count`], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe('0');
  });

  // The script itself, with the cmdlets it asks replaced by this 4M's answers (pwsh on Linux, Windows PowerShell on Windows).
  const shell = ['pwsh', 'powershell.exe'].find((x) => { const r = spawnSync(x, ['-NoProfile', '-Command', 'exit 0']); return !r.error && r.status === 0; });
  const run = (devices: Array<[id: string, name: string, cls: string, code: number]>, o: { stamp?: string; model?: string; nics?: number; audio?: boolean } = {}) => {
    const dir = tempDir('selftest-run-');
    mkdirSync(join(dir, 'data', 'Maskrom Studio'), { recursive: true });
    mkdirSync(join(dir, 'win'), { recursive: true });
    writeFileSync(join(dir, 'data', 'Maskrom Studio', 'rk3576-drivers-VERSION.txt'), o.stamp ?? 'board=tspi4m\r\nleft_out=ACPI\\RKCP0580|Video encoder|optional\r\n');
    writeFileSync(join(dir, 'win', 's.ps1'), ps);
    const q = (x: string) => `'${x}'`;
    writeFileSync(join(dir, 'run.ps1'), `
$env:ProgramData = ${q(join(dir, 'data'))}; $env:WINDIR = ${q(join(dir, 'win'))}; $env:TEMP = ${q(dir)}
function global:Get-CimInstance { [pscustomobject]@{ Model = 'JLCLab TaishanPi 4M'; BuildNumber = '26100'; Caption = 'Windows 11'; Version = '10.0.26100'; SMBIOSBIOSVersion = 'v1' } }
function global:Get-PnpDevice { param([switch]$PresentOnly, $Class, $ErrorAction)
  if ($Class -eq 'Display') { return [pscustomobject]@{ FriendlyName = 'Mali-G610'; InstanceId = 'ACPI\\RKCP7410\\0'; Status = 'OK' } }
  if ($Class -eq 'AudioEndpoint') { ${o.audio === false ? 'return' : "return [pscustomobject]@{ Status = 'OK' }"} }
  ${devices.map(([id, name, cls, code]) => `[pscustomobject]@{ InstanceId = ${q(id)}; FriendlyName = ${q(name)}; Class = ${q(cls)}; ConfigManagerErrorCode = ${code}; Status = ${q(code ? 'Error' : 'OK')} }`).join('\n  ')} }
function global:Get-NetAdapter { ${Array.from({ length: o.nics ?? 1 }, () => "[pscustomobject]@{ Status = 'Disconnected' }").join('; ')} }
function global:Get-Partition { throw 'none' }
function global:Start-Process { Set-Content -Path (Join-Path $env:TEMP 'woa-dxdiag.txt') -Value '  Driver Model: ${o.model ?? 'WDDM 2.4'}'
  $p = [pscustomobject]@{ Id = 0 }; $p | Add-Member ScriptMethod WaitForExit { $true }; $p }
& ${q(join(dir, 'win', 's.ps1'))} -Console
`);
    const r = spawnSync(shell!, ['-NoProfile', ...(process.platform === 'win32' ? ['-ExecutionPolicy', 'Bypass'] : []), '-File', join(dir, 'run.ps1')], { encoding: 'utf8' });
    return { text: r.stdout, verdict: r.stdout.trim().split(/\r?\n/).pop() };
  };
  const fine: Array<[string, string, string, number]> = [['ACPI\\RKCP7410\\0', 'Mali-G610', 'Display', 0], ['PCI\\VEN_10EC&DEV_B852&SUBSYS_1\\1', 'RTL8852BE', 'Net', 0]];

  it.skipIf(!shell)('finds nothing on a TaishanPi 4M whose video encoder was not chosen', () => {
    const r = run([...fine, ['ACPI\\RKCP0580\\0', '', '', 28]]);
    expect(r.verdict, r.text).toBe('PASS');
    expect(r.text).toMatch(/Video encoder \(optional\): not installed \[ACPI\\RKCP0580\]/);
    expect(r.text).toContain('GPU: WDDM 2.4');
  }, 120_000);
  it.skipIf(!shell)('a board without a monitor, a network card and with a gadget plugged in has no finding either', () => {
    expect(run([...fine, ['USB\\VID_1234&PID_5678\\SERIAL', 'Gadget', '', 28]], { audio: false, nics: 0 }).verdict).toBe('PASS');
  }, 120_000);
  it.skipIf(!shell)('says a real one in words, with the ID in the report', () => {
    const r = run([['PCI\\VEN_10EC&DEV_B852&SUBSYS_1\\1', 'Network Controller', '', 28], ['ACPI\\RKCP0580\\0', 'Video encoder', 'MEDIA', 10]]);
    expect(r.verdict, r.text).toBe('FAIL: 2 problem(s)');
    expect(r.text).toContain('- Wi-Fi: Windows has no driver for it, so it does not work.');
    expect(r.text).toContain('- Video encoder: its driver is installed, but it does not start.');
    expect(r.text).toContain('code 10');
    // Chosen for the install, so the record does not have it: without a driver it is a finding.
    expect(run([...fine, ['ACPI\\RKCP0580\\0', '', '', 28]], { stamp: 'board=tspi4m\r\n' }).verdict).toBe('FAIL: 1 problem(s)');
  }, 180_000);
  it('comes last on the first desktop, and names Rockchip Tools before GitHub', () => {
    expect(ps).toContain('else { Start-Sleep -Seconds 60; WaitForSteps }');
    expect(ps.indexOf('$text = (T')).toBeGreaterThan(ps.indexOf('What to do first: open Rockchip Tools'));
    expect(ps.slice(ps.indexOf('$list = ('), ps.indexOf('MessageBoxStyle\n$r ='))).not.toMatch(/\$problems|\$report/);
  });
});
